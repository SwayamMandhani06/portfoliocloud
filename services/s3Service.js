// services/s3Service.js
// ──────────────────────────────────────────────────────────────
// All Amazon S3 operations live here.
// The rest of the app imports these helper functions —
// no S3 SDK calls are scattered across routes.
//
// SECURITY DESIGN:
//   - Photos are stored WITHOUT ACL (S3 Block Public Access compatible)
//   - Resumes are PRIVATE (served only via pre-signed URLs)
//   - Portfolios (HTML) are stored WITHOUT ACL
//   - Public access for photos/portfolios is controlled via S3 Bucket
//     Policy, not object-level ACLs — compatible with modern S3 defaults.
//
// URL FORMAT:
//   https://<bucket>.s3.<region>.amazonaws.com/<key>
//   (region-specific endpoint — avoids global redirect latency and signature
//    mismatch errors for non-us-east-1 buckets)
// ──────────────────────────────────────────────────────────────

const crypto = require('crypto');

const {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { s3Client }     = require('../config/aws');

const BUCKET = process.env.S3_BUCKET  || 'portfoliocloud-files';
const REGION = process.env.AWS_REGION || 'ap-southeast-2';

// ── Folder structure ──────────────────────────────────────────
// portfoliocloud-files/
//   photos/        ← profile images (public via bucket policy)
//   resumes/       ← PRIVATE PDF resumes (pre-signed URL only)
//   portfolios/    ← generated HTML pages (public via bucket policy)
//
// Photos and resumes use a random hex suffix to prevent cache collisions
// across re-uploads. Portfolios use a fixed key (slug.html) so that
// getObjectStream can deterministically retrieve them by slug.

/**
 * Build a region-specific S3 public URL.
 * Using the regional endpoint avoids the global S3 endpoint redirect
 * and prevents signature mismatch errors for buckets outside us-east-1.
 * @param {string} key - S3 object key
 * @returns {string} HTTPS URL
 */
function s3Url(key) {
  return `https://${BUCKET}.s3.${REGION}.amazonaws.com/${key}`;
}

/**
 * Upload a profile photo to S3.
 * No ACL set — bucket policy must grant public read for the photos/ prefix.
 * @param {string} slug       - User's slug identifier
 * @param {Buffer} buffer     - File buffer from multer
 * @param {string} mimetype   - image/jpeg | image/png | image/webp
 * @returns {Promise<string>} Public HTTPS URL
 */
async function uploadPhoto(slug, buffer, mimetype) {
  const ext = mimetype === 'image/png' ? 'png' : mimetype === 'image/webp' ? 'webp' : 'jpg';
  const key = `photos/${slug}-${randomHex()}.${ext}`;

  try {
    await s3Client.send(new PutObjectCommand({
      Bucket:      BUCKET,
      Key:         key,
      Body:        buffer,
      ContentType: mimetype,
      // No ACL — S3 Block Public Access must have a bucket policy
      // granting s3:GetObject on photos/* for public visibility.
      Metadata:    { owner: slug, service: 'portfoliocloud' },
    }));
  } catch (err) {
    console.error('[S3] uploadPhoto failed:', err.message, { slug, key });
    throw err;
  }

  return s3Url(key);
}

/**
 * Upload a resume PDF to S3 (PRIVATE — no public access).
 * Access is granted only through pre-signed URLs generated on demand.
 * @param {string} slug   - User's slug identifier
 * @param {Buffer} buffer - PDF buffer from multer
 * @returns {Promise<string>} S3 key (stored in DynamoDB, not exposed directly)
 */
async function uploadResume(slug, buffer) {
  const key = `resumes/${slug}-${randomHex()}.pdf`;

  try {
    await s3Client.send(new PutObjectCommand({
      Bucket:      BUCKET,
      Key:         key,
      Body:        buffer,
      ContentType: 'application/pdf',
      // Intentionally NO ACL and NO public bucket policy for resumes/
      Metadata:    { owner: slug, service: 'portfoliocloud' },
    }));
  } catch (err) {
    console.error('[S3] uploadResume failed:', err.message, { slug, key });
    throw err;
  }

  // Return the KEY (not the URL) — this key is stored in DynamoDB.
  // The actual URL is only generated as a pre-signed URL when requested.
  return key;
}

/**
 * Upload the generated portfolio HTML to S3.
 * No ACL set — bucket policy must grant public read for the portfolios/ prefix.
 * Key is deterministic: portfolios/<slug>.html — so retrieval by slug always works.
 * @param {string} slug  - User's slug identifier
 * @param {string} html  - Portfolio HTML string
 * @returns {Promise<string>} Public HTTPS URL
 */
async function uploadPortfolioHTML(slug, html) {
  const key = `portfolios/${slug}.html`;

  try {
    await s3Client.send(new PutObjectCommand({
      Bucket:      BUCKET,
      Key:         key,
      Body:        Buffer.from(html, 'utf-8'),
      ContentType: 'text/html; charset=utf-8',
      // No ACL — bucket policy handles public read for portfolios/
      Metadata:    { owner: slug, service: 'portfoliocloud' },
    }));
  } catch (err) {
    console.error('[S3] uploadPortfolioHTML failed:', err.message, { slug, key });
    throw err;
  }

  return s3Url(key);
}

/**
 * Stream an S3 object back to an HTTP response.
 * Used to serve the portfolio HTML from EC2 for /portfolio/:slug.
 * @param {string} key  - S3 object key
 * @returns {Promise<ReadableStream>}
 */
async function getObjectStream(key) {
  try {
    const cmd      = new GetObjectCommand({ Bucket: BUCKET, Key: key });
    const response = await s3Client.send(cmd);
    return response.Body;
  } catch (err) {
    console.error('[S3] getObjectStream failed:', err.message, { key });
    throw err;
  }
}

/**
 * Generate a pre-signed URL for a PRIVATE S3 object.
 * This is the ONLY way resumes should ever be accessed.
 *
 * SECURITY NOTE: The URL expires after 1 hour (3600 seconds).
 * This ensures even if a URL leaks, it becomes invalid quickly.
 * For longer-lived access, consider CloudFront + signed cookies instead.
 *
 * @param {string} s3Key             - The S3 key of the private object
 * @param {number} [expiresIn=3600]  - Expiry in seconds (default 1hr)
 * @returns {Promise<string>} Temporary pre-signed URL
 */
async function generatePresignedUrl(s3Key, expiresIn = 3600) {
  try {
    const command = new GetObjectCommand({ Bucket: BUCKET, Key: s3Key });
    return getSignedUrl(s3Client, command, { expiresIn });
  } catch (err) {
    console.error('[S3] generatePresignedUrl failed:', err.message, { s3Key });
    throw err;
  }
}

/**
 * Delete all S3 objects belonging to a portfolio (photo, resume, HTML).
 * Called by the admin panel when an admin deletes a portfolio entry.
 *
 * @param {string} slug      - Portfolio slug (used to derive the portfolio HTML key)
 * @param {string} photoKey  - S3 key of the profile photo (may be a full URL — we parse it)
 * @param {string} resumeKey - S3 key of the private resume PDF
 * @returns {Promise<void>}
 */
async function deletePortfolioFiles(slug, photoKey, resumeKey) {
  // photoKey stored in DynamoDB may be a full URL like:
  //   https://bucket.s3.region.amazonaws.com/photos/slug-abc123.jpg
  // We need just the S3 key (the path portion after the bucket host).
  function extractKey(urlOrKey) {
    if (!urlOrKey) return null;
    try {
      const u = new URL(urlOrKey);
      // pathname starts with '/' — remove it
      return u.pathname.slice(1);
    } catch {
      // Already a plain key, not a URL
      return urlOrKey;
    }
  }

  const portfolioHtmlKey = `portfolios/${slug}.html`;
  const resolvedPhotoKey = extractKey(photoKey);

  // Build the list of objects to delete (filter out nulls)
  const toDelete = [
    resolvedPhotoKey  ? { Key: resolvedPhotoKey }  : null,
    resumeKey         ? { Key: resumeKey }          : null,
    { Key: portfolioHtmlKey },
  ].filter(Boolean);

  console.log(`[S3] deletePortfolioFiles — deleting ${toDelete.length} objects for slug: ${slug}`);

  // Delete each key individually (simpler than DeleteObjects + access-control)
  await Promise.allSettled(
    toDelete.map(obj =>
      s3Client.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: obj.Key }))
        .then(() => console.log(`[S3]   Deleted: ${obj.Key}`))
        .catch(err => console.warn(`[S3]   Failed to delete ${obj.Key}:`, err.message))
    )
  );
}

// ── Internal helper ───────────────────────────────────────────
// crypto is imported at the top of the file (not inline per-call)
// to avoid repeated module resolution overhead.
function randomHex(bytes = 4) {
  return crypto.randomBytes(bytes).toString('hex');
}

module.exports = {
  uploadPhoto,
  uploadResume,
  uploadPortfolioHTML,
  getObjectStream,
  generatePresignedUrl,
  deletePortfolioFiles,
};
