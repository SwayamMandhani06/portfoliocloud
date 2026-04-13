// middleware/upload.js
// ──────────────────────────────────────────────────────────────
// Multer configuration for in-memory file handling.
//
// STATELESS DESIGN:
//   Files are held in memory (never written to EC2 disk).
//   This is critical for horizontal scaling — if we write to
//   /tmp on one EC2 instance, other instances in the Auto Scaling
//   Group won't see the file. By using memoryStorage() and
//   immediately pushing to S3, we stay fully stateless.
//
// SECURITY:
//   - Hard limit: 10MB per file
//   - Only allow specific MIME types (no .exe, .sh etc.)
//   - Multer field names are whitelisted (photo + resume only)
// ──────────────────────────────────────────────────────────────

const multer = require('multer');

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const upload = multer({
  storage: multer.memoryStorage(), // ← STATELESS: no disk writes
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB per file
    files:    2,                  // max 2 files per request (photo + resume)
  },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_MIME_TYPES.has(file.mimetype)) {
      cb(null, true);
    } else {
      // Reject file, do NOT throw — multer will skip this file
      cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', file.fieldname));
    }
  }
});

// Export a pre-configured handler for /api/upload
// Accepts: photo (image) and resume (PDF), one of each
const uploadFields = upload.fields([
  { name: 'photo',  maxCount: 1 },
  { name: 'resume', maxCount: 1 },
]);

module.exports = { uploadFields };
