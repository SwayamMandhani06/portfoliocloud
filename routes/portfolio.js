// routes/portfolio.js
// ──────────────────────────────────────────────────────────────
// GET /portfolio/:slug       → stream portfolio HTML from S3
// GET /api/portfolio/:slug   → return portfolio metadata (JSON)
// GET /api/resume/:slug      → redirect to pre-signed resume URL
// ──────────────────────────────────────────────────────────────

const express = require('express');
const router  = express.Router();

const { validateSlug }        = require('../middleware/validate');
const { apiLimiter }          = require('../middleware/rateLimiter');
const s3                      = require('../services/s3Service');
const { getPortfolioBySlug, incrementViewCount } = require('../services/dynamoService');

// ── GET /portfolio/:slug ──────────────────────────────────────
// Streams the portfolio HTML page directly from S3 through EC2.
// This keeps EC2 in the serving path (for analytics/logging)
// while assets (fonts, photo) are served directly from S3/CDN.
router.get('/portfolio/:slug', apiLimiter, validateSlug, async (req, res) => {
  const { slug } = req.params;

  try {
    const stream = await s3.getObjectStream(`portfolios/${slug}.html`);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');

    // Handle stream errors (e.g. client disconnects mid-stream).
    // Without this, an unhandled 'error' event on the stream would
    // crash the process.
    stream.on('error', (streamErr) => {
      console.error('[PORTFOLIO STREAM ERROR]', streamErr.message, { slug });
      // Response may have already started — can't send a new status code.
      // Just destroy the response to signal the client.
      if (!res.headersSent) {
        res.status(500).send('<h2>Stream error. Please try again.</h2>');
      } else {
        res.destroy();
      }
    });

    stream.pipe(res);

    // Fire-and-forget view counter increment in DynamoDB.
    // We don't await this — it must never delay the page response.
    incrementViewCount(slug).catch(err =>
      console.warn(`[VIEW COUNT] Could not increment for ${slug}:`, err.message)
    );

  } catch (err) {
    if (err.name === 'NoSuchKey' || err.$metadata?.httpStatusCode === 404) {
      return res.status(404).send(`
        <html><body style="font-family:sans-serif;padding:2rem;">
          <h2>Portfolio not found</h2>
          <p>The portfolio <strong>${slug}</strong> does not exist.</p>
          <a href="/">Create your portfolio →</a>
        </body></html>
      `);
    }
    console.error('[PORTFOLIO VIEW ERROR]', err);
    res.status(500).send('<h2>Server error. Please try again.</h2>');
  }
});

// ── GET /api/portfolio/:slug ─────────────────────────────────
// Returns portfolio metadata as JSON.
// NOTE: resumeKey is excluded from this response — use /api/resume/:slug.
router.get('/api/portfolio/:slug', apiLimiter, validateSlug, async (req, res) => {
  const { slug } = req.params;

  try {
    const record = await getPortfolioBySlug(slug);

    if (!record) {
      return res.status(404).json({ error: 'Portfolio not found.' });
    }

    // Return everything EXCEPT the private resumeKey
    const { resumeKey, ...publicData } = record;

    res.json({
      success: true,
      data: {
        ...publicData,
        // Tell the client whether a resume exists (not HOW to access it)
        hasResume: !!resumeKey,
        resumeUrl: resumeKey ? `/api/resume/${slug}` : null,
      }
    });

  } catch (err) {
    console.error('[PORTFOLIO API ERROR]', err);
    res.status(500).json({ error: 'Failed to fetch portfolio data.' });
  }
});

// ── GET /api/resume/:slug ─────────────────────────────────────
// Generates a time-limited pre-signed URL for the private resume PDF
// and redirects the browser directly to it.
//
// SECURITY DESIGN:
//   - Resume files have NO public S3 ACL
//   - The S3 key is never exposed in any API response
//   - This endpoint generates a fresh signed URL (1hr expiry) on demand
//   - res.redirect() hands the browser directly to the S3 URL —
//     the PDF downloads without EC2 proxying the file bytes
//   - Rate-limited to prevent URL farming
router.get('/api/resume/:slug', apiLimiter, validateSlug, async (req, res) => {
  const { slug } = req.params;

  try {
    const record = await getPortfolioBySlug(slug);

    if (!record) {
      return res.status(404).json({ error: 'Portfolio not found.' });
    }

    if (!record.resumeKey) {
      return res.status(404).json({ error: 'No resume found for this portfolio.' });
    }

    // Generate a fresh pre-signed URL for the PRIVATE S3 object
    const presignedUrl = await s3.generatePresignedUrl(record.resumeKey, 3600);

    // 302 redirect — browser follows it directly to S3.
    // The PDF downloads without EC2 streaming the bytes (saves bandwidth).
    res.redirect(presignedUrl);

  } catch (err) {
    console.error('[RESUME URL ERROR]', err);
    res.status(500).json({ error: 'Failed to generate resume download link.' });
  }
});

module.exports = router;
