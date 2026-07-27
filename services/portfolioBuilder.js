// services/portfolioBuilder.js
// ──────────────────────────────────────────────────────────────
// Generates the portfolio HTML page.
// Extracted from server.js into its own module for testability
// and to keep route handlers thin.
// ──────────────────────────────────────────────────────────────

// The `host` passed into buildPortfolioHTML() is taken from the incoming
// HTTP request (req.headers.host) so the resume link always points at the
// correct server — no IP or domain ever needs to be hardcoded here.

/**
 * Build a self-contained portfolio HTML string.
 * This HTML is uploaded to S3 and also streamed to the browser
 * from EC2 via GET /portfolio/:slug.
 *
 * @param {Object} params
 * @param {string}   params.name
 * @param {string}   params.title
 * @param {string}   params.email
 * @param {string}   params.summary
 * @param {string[]} params.skills
 * @param {string}   [params.photoUrl]   - Public S3 photo URL
 * @param {boolean}  [params.hasResume]  - Whether a resume key exists
 * @param {string}   [params.slug]       - Slug for the resume download link
 * @param {string}   [params.host]       - Originating request host (req.headers.host)
 * @returns {string} HTML string
 */
function buildPortfolioHTML({ name, title, email, summary, skills, photoUrl, hasResume, slug, host }) {
  const initials = name.trim().split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();

  const avatarContent = photoUrl
    ? `<img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(name)}" style="width:100%;height:100%;border-radius:50%;object-fit:cover;">`
    : initials;

  // Resume button hits the EC2 API to get a fresh pre-signed URL.
  // Must use an absolute URL because this HTML is also uploaded to S3
  // and served from there — relative paths would resolve against
  // s3.amazonaws.com and fail. `host` comes from req.headers.host so
  // the correct server address is always used without any hardcoding.
  const resumeBtn = hasResume
    ? `<a href="http://${host}/api/resume/${escapeHtml(slug)}"
          target="_blank"
          style="background:#c9a84c;color:#0d0d0d;padding:0.7rem 1.5rem;border-radius:4px;
                 font-weight:600;text-decoration:none;display:inline-block;margin-top:1rem;">
         ⬇ Download Resume
       </a>
       <p style="font-size:0.72rem;color:#718096;margin-top:0.4rem;">
         Download link expires in 1 hour for security.
       </p>`
    : '';

  const skillsHtml = (skills || []).length
    ? `<div class="label">Skills</div>
       <div class="skills">
         ${skills.map(s => `<span class="skill">${escapeHtml(s)}</span>`).join('')}
       </div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(name)} — Portfolio</title>
  <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700;900&family=DM+Sans:wght@400;600&display=swap" rel="stylesheet">
  <style>
    body { font-family:'DM Sans',sans-serif; background:#f5f1eb; color:#0d0d0d; margin:0; padding:2rem; }
    .card { max-width:640px; margin:0 auto; background:#fff; border-radius:12px; overflow:hidden; box-shadow:0 16px 60px rgba(0,0,0,0.12); }
    .card-top { background:linear-gradient(135deg,#0d0d0d,#2d3748); padding:2rem; display:flex; gap:1.5rem; align-items:center; }
    .avatar { width:80px; height:80px; border-radius:50%; border:3px solid #c9a84c; background:linear-gradient(135deg,#e8d5a3,#c9a84c); display:flex; align-items:center; justify-content:center; font-family:'Playfair Display',serif; font-size:1.8rem; font-weight:700; color:#0d0d0d; flex-shrink:0; overflow:hidden; }
    .name { color:#fff; font-family:'Playfair Display',serif; font-size:1.6rem; font-weight:700; }
    .role { color:#e8d5a3; font-size:0.85rem; margin-top:0.3rem; }
    .card-body { padding:2rem; }
    .label { font-size:0.7rem; letter-spacing:0.14em; text-transform:uppercase; color:#c9a84c; margin-bottom:0.5rem; font-weight:600; }
    .skills { display:flex; flex-wrap:wrap; gap:0.4rem; margin-bottom:1.5rem; }
    .skill { background:#ede8e0; padding:0.3rem 0.8rem; border-radius:2rem; font-size:0.8rem; }
    .summary { font-size:0.9rem; line-height:1.7; color:#4a5568; margin-bottom:1.5rem; }
    .email { font-size:0.85rem; color:#4a5568; }
    .s3-note { margin-top:1.5rem; padding:0.8rem; background:rgba(201,168,76,0.08); border:1px solid rgba(201,168,76,0.25); border-radius:6px; font-size:0.75rem; color:#4a5568; }
  </style>
</head>
<body>
  <div class="card">
    <div class="card-top">
      <div class="avatar">${avatarContent}</div>
      <div>
        <div class="name">${escapeHtml(name)}</div>
        <div class="role">${escapeHtml(title || '')}</div>
      </div>
    </div>
    <div class="card-body">
      ${summary ? `<div class="label">About</div><p class="summary">${escapeHtml(summary)}</p>` : ''}
      ${skillsHtml}
      ${email ? `<div class="label">Contact</div><p class="email">✉ ${escapeHtml(email)}</p>` : ''}
      ${resumeBtn}
      <div class="s3-note">
        ☁ This page &amp; assets are stored on <strong>Amazon S3</strong>
        and served via an <strong>EC2</strong> Node.js server.
      </div>
    </div>
  </div>
</body>
</html>`;
}

// ── HTML escaping to prevent XSS in generated pages ──────────
function escapeHtml(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/&/g,  '&amp;')
    .replace(/</g,  '&lt;')
    .replace(/>/g,  '&gt;')
    .replace(/"/g,  '&quot;')
    .replace(/'/g,  '&#x27;');
}

module.exports = { buildPortfolioHTML };
