// middleware/validate.js
// ──────────────────────────────────────────────────────────────
// Input validation and sanitization middleware.
//
// SECURITY GOALS:
//   1. Reject missing required fields early (before S3/DynamoDB calls)
//   2. Sanitize string inputs to prevent injection into HTML/DB
//   3. Validate email format
//   4. Enforce reasonable length limits
//
// Uses the 'validator' library for email checking.
// All other sanitization is manual (no bloated sanitize-html dep).
// ──────────────────────────────────────────────────────────────

const validator = require('validator');

/**
 * Middleware: validate and sanitize the /api/upload request body.
 * Attaches sanitized values back onto req.body.
 */
function validateUpload(req, res, next) {
  const { name, title, email, skills, summary } = req.body;

  // ── Required fields ──────────────────────────────────────────
  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    return res.status(400).json({ error: 'Name is required.' });
  }

  // ── Length limits ─────────────────────────────────────────────
  if (name.trim().length > 100) {
    return res.status(400).json({ error: 'Name must be 100 characters or fewer.' });
  }
  if (title && title.length > 120) {
    return res.status(400).json({ error: 'Title must be 120 characters or fewer.' });
  }
  if (summary && summary.length > 1500) {
    return res.status(400).json({ error: 'Summary must be 1500 characters or fewer.' });
  }

  // ── Email validation ──────────────────────────────────────────
  if (email && email.trim().length > 0) {
    if (!validator.isEmail(email.trim())) {
      return res.status(400).json({ error: 'Invalid email address.' });
    }
  }

  // ── Skills: parse and sanitize the comma-separated list ───────
  // Strip HTML tags and limit to 20 skills, each max 60 chars.
  let skillsArr = [];
  if (skills && typeof skills === 'string') {
    skillsArr = skills
      .split(',')
      .map(s => stripTags(s.trim()).slice(0, 60))
      .filter(Boolean)
      .slice(0, 20);
  }

  // ── Sanitize string fields (prevent HTML injection) ───────────
  req.body.name    = stripTags(name.trim());
  req.body.title   = stripTags((title || '').trim());
  req.body.email   = (email || '').trim().toLowerCase();
  req.body.summary = stripTags((summary || '').trim());
  req.body.skillsArr = skillsArr; // attach parsed array for downstream use

  next();
}

/**
 * Middleware: validate :slug parameter format.
 * Slugs must be lowercase alphanumeric + hyphens, 2–80 chars.
 */
function validateSlug(req, res, next) {
  const { slug } = req.params;
  if (!slug || !/^[a-z0-9-]{2,80}$/.test(slug)) {
    return res.status(400).json({ error: 'Invalid portfolio identifier.' });
  }
  next();
}

// ── Strip HTML tags (lightweight, no external dep) ───────────
function stripTags(str) {
  if (typeof str !== 'string') return '';
  // Remove script/style blocks first, then strip remaining tags
  return str
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '');
}

module.exports = { validateUpload, validateSlug };
