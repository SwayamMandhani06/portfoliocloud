// routes/upload.js
// ──────────────────────────────────────────────────────────────
// POST /api/upload
// Accepts multipart form with photo + resume files.
// Uploads files to S3, then saves metadata to DynamoDB.
// ──────────────────────────────────────────────────────────────

const express = require('express');
const router  = express.Router();

const { uploadFields }       = require('../middleware/upload');
const { validateUpload }     = require('../middleware/validate');
const { uploadLimiter }      = require('../middleware/rateLimiter');
const s3                     = require('../services/s3Service');
const dynamo                 = require('../services/dynamoService');
const { buildPortfolioHTML } = require('../services/portfolioBuilder');

/**
 * POST /api/upload
 * Rate limited + validated.
 * Order of middleware matters: rate limit → multer → validate → handler
 */
router.post('/', uploadLimiter, uploadFields, validateUpload, async (req, res) => {
  try {
    const { name, title, email, summary, skillsArr } = req.body;

    // Slug is derived from the user's name only (no random suffix).
    // This ensures the S3 key for the portfolio HTML (portfolios/<slug>.html)
    // matches the key that getObjectStream looks up when serving /portfolio/:slug.
    const slug    = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
    const results = { slug, urls: {} };
    let   resumeKey = null;

    // ── 1. Upload profile photo (public) ─────────────────────
    if (req.files?.photo?.[0]) {
      const { buffer, mimetype } = req.files.photo[0];
      results.urls.photo = await s3.uploadPhoto(slug, buffer, mimetype);
      console.log(`[UPLOAD] Photo stored → ${results.urls.photo}`);
    }

    // ── 2. Upload resume PDF (PRIVATE) ───────────────────────
    // We store the S3 KEY, not a URL. The URL is generated on
    // demand as a pre-signed URL via GET /api/resume/:slug.
    if (req.files?.resume?.[0]) {
      const { buffer } = req.files.resume[0];
      resumeKey = await s3.uploadResume(slug, buffer);
      console.log(`[UPLOAD] Resume stored (private key) → ${resumeKey}`);
    }

    // ── 3. Generate + upload portfolio HTML (public) ─────────
    // `host` is derived from the request — see step 5 below for the rationale.
    // We compute it here (before buildPortfolioHTML) so the resume link
    // embedded in the HTML always points at the correct server.
    const host     = req.headers.host || process.env.EC2_HOST || 'localhost';
    const protocol = req.secure ? 'https' : 'http';

    const portfolioHTML = buildPortfolioHTML({
      name, title, email, summary,
      skills:    skillsArr,
      photoUrl:  results.urls.photo,
      hasResume: !!resumeKey,
      slug,
      host,
    });

    results.urls.portfolio = await s3.uploadPortfolioHTML(slug, portfolioHTML);
    console.log(`[UPLOAD] Portfolio HTML stored → ${results.urls.portfolio}`);

    // ── 4. Save metadata to DynamoDB ─────────────────────────
    await dynamo.savePortfolio({
      slug,
      name,
      email,
      title,
      summary,
      skills:       skillsArr,
      photoUrl:     results.urls.photo    || null,
      resumeKey:    resumeKey             || null,
      portfolioUrl: results.urls.portfolio,
    });

    console.log(`[UPLOAD] DynamoDB record created for slug: ${slug}`);

    // ── 5. Return success response ────────────────────────────
    // `host` and `protocol` are already set in step 3 above.
    // portfolioUrl is an absolute URL so the browser can open it directly.
    res.status(201).json({
      success:      true,
      message:      'Portfolio created successfully.',
      slug,
      portfolioUrl: `${protocol}://${host}/portfolio/${slug}`,
      s3Urls: {
        portfolio: results.urls.portfolio,
        photo:     results.urls.photo || null,
        // Never return the resume S3 key/URL directly in the response.
        // Use GET /api/resume/:slug to get a pre-signed URL.
        resume:    resumeKey ? `/api/resume/${slug}` : null,
      }
    });

  } catch (err) {
    // Multer errors (file too large, wrong type) have a specific code
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ error: 'File too large. Maximum size is 10MB.' });
    }
    if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      return res.status(400).json({ error: 'Unexpected file field. Only photo and resume are accepted.' });
    }

    console.error('[UPLOAD ERROR]', err);
    res.status(500).json({ error: 'Upload failed. Please try again.' });
  }
});

module.exports = router;
