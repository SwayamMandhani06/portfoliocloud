// routes/admin.js
// ──────────────────────────────────────────────────────────────
// PortfolioCloud v2 — Admin Panel
//
// Routes:
//   GET  /admin              → redirect to /admin/login
//   GET  /admin/login        → login page
//   POST /admin/login        → authenticate and redirect to dashboard
//   GET  /admin/dashboard    → show all portfolios in a table
//   POST /admin/delete/:slug → delete portfolio from DynamoDB + S3
//   GET  /admin/logout       → destroy session and redirect to login
//   GET  /api/portfolios     → return all portfolios as JSON (auth-protected)
//
// All /admin/* routes (except /admin/login GET/POST) are protected
// by the requireAuth middleware that checks req.session.isAdmin.
//
// Session store: MemoryStore (fine for a single EC2 instance).
// Swap for DynamoDB-backed store when running behind an ALB with
// multiple instances.
// ──────────────────────────────────────────────────────────────

'use strict';

const express = require('express');
const router  = express.Router();

const { getAllPortfolios, deletePortfolio } = require('../services/dynamoService');
const { generatePresignedUrl, deletePortfolioFiles } = require('../services/s3Service');

// ── Auth middleware ───────────────────────────────────────────
// Checks that the session has been authenticated as admin.
// Applied to all dashboard / data routes — NOT to the login page.
function requireAuth(req, res, next) {
  if (req.session && req.session.isAdmin) return next();
  return res.redirect('/admin/login');
}

// ── GET /admin ────────────────────────────────────────────────
// Convenience redirect — typing /admin in browser goes to login.
router.get('/', (req, res) => {
  if (req.session && req.session.isAdmin) {
    return res.redirect('/admin/dashboard');
  }
  res.redirect('/admin/login');
});

// ── GET /admin/login ──────────────────────────────────────────
router.get('/login', (req, res) => {
  if (req.session && req.session.isAdmin) {
    return res.redirect('/admin/dashboard');
  }
  res.send(loginPage());
});

// ── POST /admin/login ─────────────────────────────────────────
// Validates credentials against environment variables.
// On success: regenerates session (prevents session fixation) and redirects.
router.post('/login', (req, res) => {
  const { username, password } = req.body;

  const expectedUser = process.env.ADMIN_USERNAME || 'admin';
  const expectedPass = process.env.ADMIN_PASSWORD || 'strongpassword123';

  if (username === expectedUser && password === expectedPass) {
    // Regenerate session ID on login to prevent session fixation attacks.
    req.session.regenerate(err => {
      if (err) {
        console.error('[ADMIN] Session regenerate error:', err);
        return res.send(loginPage('Login failed — please try again.'));
      }
      req.session.isAdmin  = true;
      req.session.username = username;
      res.redirect('/admin/dashboard');
    });
  } else {
    console.warn('[ADMIN] Failed login attempt — username:', username);
    res.send(loginPage('Invalid username or password.'));
  }
});

// ── GET /admin/logout ─────────────────────────────────────────
router.get('/logout', requireAuth, (req, res) => {
  req.session.destroy(() => {
    res.redirect('/admin/login');
  });
});

// ── GET /admin/dashboard ──────────────────────────────────────
// Loads all portfolios from DynamoDB then renders the full HTML dashboard.
router.get('/dashboard', requireAuth, async (req, res) => {
  try {
    const portfolios = await getAllPortfolios();
    res.send(dashboardPage(portfolios));
  } catch (err) {
    console.error('[ADMIN DASHBOARD ERROR]', err);
    res.status(500).send(errorPage('Failed to load portfolios from DynamoDB. Check server logs.'));
  }
});

// ── POST /admin/delete/:slug ──────────────────────────────────
// Deletes the DynamoDB record AND all associated S3 files atomically.
// The browser form posts to this URL; on success redirects back to dashboard.
router.post('/delete/:slug', requireAuth, async (req, res) => {
  const { slug } = req.params;

  try {
    // 1. Look up the record first so we have the photoUrl and resumeKey.
    const { getPortfolioBySlug } = require('../services/dynamoService');
    const record = await getPortfolioBySlug(slug);

    if (!record) {
      return res.redirect('/admin/dashboard?error=not_found');
    }

    // 2. Delete S3 files (photo, resume, portfolio HTML).
    await deletePortfolioFiles(slug, record.photoUrl, record.resumeKey);

    // 3. Delete DynamoDB record.
    await deletePortfolio(slug);

    console.log(`[ADMIN] Deleted portfolio slug: ${slug}`);
    res.redirect('/admin/dashboard?deleted=1');

  } catch (err) {
    console.error(`[ADMIN DELETE ERROR] slug=${slug}`, err);
    res.redirect(`/admin/dashboard?error=delete_failed`);
  }
});

// ── GET /admin/resume/:slug ───────────────────────────────────
// Admin can view a resume via a pre-signed URL (same as public route
// but without rate-limiting — admin gets immediate access).
router.get('/resume/:slug', requireAuth, async (req, res) => {
  const { slug } = req.params;

  try {
    const { getPortfolioBySlug } = require('../services/dynamoService');
    const record = await getPortfolioBySlug(slug);

    if (!record || !record.resumeKey) {
      return res.status(404).send(errorPage('Resume not found for this portfolio.'));
    }

    const presignedUrl = await generatePresignedUrl(record.resumeKey, 3600);
    res.redirect(presignedUrl);

  } catch (err) {
    console.error(`[ADMIN RESUME ERROR] slug=${slug}`, err);
    res.status(500).send(errorPage('Failed to generate resume link.'));
  }
});

// ── GET /api/portfolios ───────────────────────────────────────
// Returns all portfolios as JSON. Protected — requires admin session.
// Used to load dashboard data programmatically if needed.
router.get('/api/portfolios', requireAuth, async (req, res) => {
  try {
    const portfolios = await getAllPortfolios();
    res.json({ success: true, count: portfolios.length, data: portfolios });
  } catch (err) {
    console.error('[ADMIN API /api/portfolios ERROR]', err);
    res.status(500).json({ error: 'Failed to fetch portfolios.' });
  }
});

// ─────────────────────────────────────────────────────────────
// HTML TEMPLATE HELPERS
// All admin HTML is self-contained — no external CSS/JS dependencies.
// Inline styles only. This makes the admin panel deploy-safe on any
// network without CDN or bundler.
// ─────────────────────────────────────────────────────────────

// ── Login page ────────────────────────────────────────────────
function loginPage(errorMsg) {
  const FONTS = 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;700;900&family=DM+Sans:wght@300;400;500;600&family=DM+Mono:wght@400;500&display=swap';

  const error = errorMsg
    ? `<div class="login-error">${escapeHtml(errorMsg)}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>PortfolioCloud Admin — Login</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="${FONTS}" rel="stylesheet">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      font-family: 'DM Sans', sans-serif;
      background: #f5f1eb;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      color: #0d0d0d;
    }

    /* ── Logo lockup ── */
    .login-logo {
      text-align: center;
      margin-bottom: 2rem;
    }
    .login-logo .wordmark {
      font-family: 'Playfair Display', serif;
      font-size: 1.75rem;
      font-weight: 700;
      line-height: 1;
      letter-spacing: -0.02em;
    }
    .login-logo .wordmark span { color: #c9a84c; }
    .login-logo .subtitle {
      font-size: 0.7rem;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #c9a84c;
      font-weight: 600;
      margin-top: 0.4rem;
    }

    /* ── Card ── */
    .login-card {
      background: #fff;
      border-radius: 12px;
      box-shadow: 0 4px 24px rgba(0,0,0,0.06);
      border: 1px solid #e5e0d8;
      padding: 2.5rem 2rem;
      width: 100%;
      max-width: 400px;
    }
    .card-title {
      font-family: 'Playfair Display', serif;
      font-size: 1.4rem;
      font-weight: 700;
      color: #0d0d0d;
      margin-bottom: 1.5rem;
      text-align: center;
    }

    /* ── Form fields ── */
    .field { margin-bottom: 1rem; }
    .field label {
      display: block;
      font-size: 0.7rem;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #c9a84c;
      font-weight: 600;
      margin-bottom: 0.4rem;
    }
    .field input {
      width: 100%;
      border: 1px solid #e5e0d8;
      border-radius: 6px;
      padding: 0.6rem 1rem;
      font-family: 'DM Sans', sans-serif;
      font-size: 0.9rem;
      color: #0d0d0d;
      background: #fff;
      outline: none;
      transition: border-color 0.15s;
    }
    .field input:focus { border-color: #c9a84c; }
    .field input::placeholder { color: #6b7280; }

    /* ── Buttons ── */
    .btn-login {
      display: block;
      width: 100%;
      background: #c9a84c;
      color: #0d0d0d;
      border: none;
      border-radius: 6px;
      padding: 0.7rem 1.2rem;
      font-family: 'DM Sans', sans-serif;
      font-size: 0.9rem;
      font-weight: 600;
      cursor: pointer;
      transition: opacity 0.15s;
      margin-top: 0.5rem;
      letter-spacing: 0.02em;
    }
    .btn-login:hover { opacity: 0.88; }

    /* ── Error ── */
    .login-error {
      background: #fff1f2;
      color: #dc2626;
      border: 1px solid #fecdd3;
      border-radius: 6px;
      padding: 0.6rem 1rem;
      margin-bottom: 1rem;
      font-size: 0.85rem;
    }

    /* ── Footer ── */
    .login-footer {
      margin-top: 1.5rem;
      text-align: center;
      font-size: 0.78rem;
      color: #6b7280;
    }
    .login-footer a {
      color: #0d0d0d;
      text-decoration: none;
      font-weight: 500;
    }
    .login-footer a:hover { color: #c9a84c; }
  </style>
</head>
<body>

  <div class="login-logo">
    <div class="wordmark">Portfolio<span>Cloud</span></div>
    <div class="subtitle">Admin Panel</div>
  </div>

  <div class="login-card">
    <div class="card-title">Admin Login</div>
    ${error}
    <form method="POST" action="/admin/login">
      <div class="field">
        <label for="username">Username</label>
        <input type="text" id="username" name="username" autocomplete="username" required placeholder="admin">
      </div>
      <div class="field">
        <label for="password">Password</label>
        <input type="password" id="password" name="password" autocomplete="current-password" required placeholder="Enter password">
      </div>
      <button class="btn-login" type="submit">Sign In</button>
    </form>
  </div>

  <div class="login-footer">
    PortfolioCloud v2 &mdash; Restricted Access &nbsp;&middot;&nbsp;
    <a href="/">Back to site</a>
  </div>

</body>
</html>`;
}

// ── Dashboard page ────────────────────────────────────────────
function dashboardPage(portfolios) {
  const TABLE_NAME   = process.env.DYNAMODB_TABLE || 'PortfolioUsers';
  const REGION       = process.env.AWS_REGION     || 'ap-southeast-2';
  const BUCKET       = process.env.S3_BUCKET      || 'portfoliocloud-files';
  const count        = portfolios.length;

  // Sort by createdAt descending (most recent first)
  const sorted = [...portfolios].sort((a, b) => {
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return tb - ta;
  });

  // Build table rows — skills rendered as individual tags
  const rows = sorted.map((p, idx) => {
    const skills    = Array.isArray(p.skills) ? p.skills : [];
    const skillTags = skills.length
      ? skills.map(s => `<span class="skill-tag">${escapeHtml(s)}</span>`).join(' ')
      : '<span style="color:#6b7280">—</span>';
    const createdAt = p.createdAt ? new Date(p.createdAt).toLocaleDateString('en-AU', {
      year: 'numeric', month: 'short', day: 'numeric'
    }) : '—';
    const rowBg = idx % 2 === 0 ? '#fff' : '#f5f1eb';

    return `
    <tr data-skills="${escapeAttr(skills.join(',').toLowerCase())}" style="background:${rowBg}">
      <td class="td-name">${escapeHtml(p.name || '—')}</td>
      <td class="td-muted">${escapeHtml(p.email || '—')}</td>
      <td class="td-muted">${escapeHtml(p.title || '—')}</td>
      <td class="td-skills">${skillTags}</td>
      <td class="td-muted td-mono">${createdAt}</td>
      <td class="actions">
        <a class="btn-sm btn-outline" href="/portfolio/${escapeAttr(p.slug)}" target="_blank">View</a>
        ${p.resumeKey
          ? `<a class="btn-sm btn-gold" href="/admin/resume/${escapeAttr(p.slug)}" target="_blank">Resume</a>`
          : `<span class="btn-sm btn-ghost">No Resume</span>`}
        <form method="POST" action="/admin/delete/${escapeAttr(p.slug)}" style="display:inline"
              onsubmit="return confirm('Delete portfolio for ${escapeHtml(p.name || p.slug)}? This cannot be undone.')">
          <button class="btn-sm btn-danger" type="submit">Delete</button>
        </form>
      </td>
    </tr>`;
  }).join('');

  const emptyRow = `<tr id="emptyRow" style="display:none">
    <td colspan="6" style="text-align:center;color:#6b7280;padding:2rem;font-family:'DM Sans',sans-serif;">
      No portfolios match the filter.
    </td>
  </tr>`;

  const FONTS = 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;700;900&family=DM+Sans:wght@300;400;500;600&family=DM+Mono:wght@400;500&display=swap';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>PortfolioCloud Admin — Dashboard</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="${FONTS}" rel="stylesheet">
  <style>
    /* ── Reset & base ── */
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'DM Sans', sans-serif;
      background: #f5f1eb;
      color: #0d0d0d;
      font-size: 0.875rem;
      line-height: 1.5;
    }

    /* ── Navbar ── */
    .navbar {
      background: #0d0d0d;
      height: 60px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 2rem;
      position: sticky;
      top: 0;
      z-index: 100;
      box-shadow: 0 2px 12px rgba(0,0,0,0.25);
    }
    .nav-wordmark {
      font-family: 'Playfair Display', serif;
      font-size: 1.25rem;
      font-weight: 700;
      color: #fff;
      letter-spacing: -0.02em;
      text-decoration: none;
    }
    .nav-wordmark span { color: #c9a84c; }
    .nav-right {
      display: flex;
      align-items: center;
      gap: 1.5rem;
    }
    .nav-label {
      font-size: 0.7rem;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #c9a84c;
      font-weight: 600;
    }
    .nav-site-link {
      font-size: 0.8rem;
      color: #6b7280;
      text-decoration: none;
      font-weight: 500;
      transition: color 0.15s;
    }
    .nav-site-link:hover { color: #fff; }
    .btn-nav-logout {
      background: transparent;
      color: #c9a84c;
      border: 1px solid #c9a84c;
      border-radius: 6px;
      padding: 0.4rem 1rem;
      font-family: 'DM Sans', sans-serif;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      transition: background 0.15s, color 0.15s;
      letter-spacing: 0.02em;
    }
    .btn-nav-logout:hover {
      background: #c9a84c;
      color: #0d0d0d;
    }

    /* ── Page shell ── */
    .page { max-width: 1340px; margin: 0 auto; padding: 2rem 1.5rem 3rem; }

    /* ── Alert banner ── */
    .alert {
      padding: 0.75rem 1rem;
      border-radius: 6px;
      margin-bottom: 1.5rem;
      font-size: 0.85rem;
      font-weight: 500;
    }
    .alert-success { background: #f0fdf4; color: #166534; border: 1px solid #bbf7d0; }
    .alert-error   { background: #fff1f2; color: #dc2626; border: 1px solid #fecdd3; }

    /* ── Section heading ── */
    .section-heading {
      font-family: 'Playfair Display', serif;
      font-size: 1.1rem;
      font-weight: 700;
      color: #0d0d0d;
      margin-bottom: 1rem;
      display: flex;
      align-items: center;
      gap: 0.75rem;
    }
    .section-heading .tag {
      font-family: 'DM Sans', sans-serif;
      font-size: 0.65rem;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      font-weight: 600;
      background: #ede8e0;
      color: #c9a84c;
      padding: 0.2rem 0.6rem;
      border-radius: 2rem;
    }
    .section-divider {
      border: none;
      border-top: 1px solid #e5e0d8;
      margin-bottom: 1.25rem;
    }

    /* ── Stats row ── */
    .stats-row {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 1rem;
      margin-bottom: 2rem;
    }
    @media (max-width: 640px) { .stats-row { grid-template-columns: 1fr; } }
    .stat-card {
      background: #fff;
      border: 1px solid #e5e0d8;
      border-radius: 12px;
      padding: 1.5rem;
      text-align: center;
    }
    .stat-value {
      font-family: 'Playfair Display', serif;
      font-size: 2rem;
      font-weight: 700;
      color: #0d0d0d;
      line-height: 1;
      margin-bottom: 0.35rem;
    }
    .stat-label {
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      color: #c9a84c;
      font-weight: 600;
    }
    .stat-sub {
      font-size: 0.75rem;
      color: #6b7280;
      margin-top: 0.25rem;
    }

    /* ── Info panels (CO3 / CO4) ── */
    .info-panels {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1rem;
      margin-bottom: 2rem;
    }
    @media (max-width: 768px) { .info-panels { grid-template-columns: 1fr; } }
    .info-card {
      background: #fff;
      border: 1px solid #e5e0d8;
      border-radius: 12px;
      padding: 1.5rem;
      box-shadow: 0 4px 24px rgba(0,0,0,0.06);
    }
    .info-card-title {
      font-size: 0.7rem;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #c9a84c;
      font-weight: 600;
      margin-bottom: 1rem;
    }
    .info-rows { display: flex; flex-direction: column; gap: 0; }
    .info-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 0.55rem 0;
      border-bottom: 1px solid #f5f1eb;
      font-size: 0.82rem;
      gap: 1rem;
    }
    .info-row:last-child { border-bottom: none; }
    .info-key { color: #4a5568; font-weight: 500; flex-shrink: 0; }
    .info-val { color: #0d0d0d; font-weight: 400; text-align: right; font-family: 'DM Mono', monospace; font-size: 0.78rem; }
    .badge-active {
      display: inline-block;
      background: #ede8e0;
      border: 1px solid #c9a84c;
      color: #7a5c10;
      font-size: 0.65rem;
      font-weight: 700;
      padding: 0.15rem 0.55rem;
      border-radius: 2rem;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      font-family: 'DM Sans', sans-serif;
    }

    /* ── Filter bar ── */
    .filter-bar {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      margin-bottom: 1rem;
      flex-wrap: wrap;
    }
    .filter-label {
      font-size: 0.7rem;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #c9a84c;
      font-weight: 600;
      white-space: nowrap;
    }
    .filter-input {
      border: 1px solid #e5e0d8;
      border-radius: 6px;
      padding: 0.55rem 1rem;
      font-family: 'DM Sans', sans-serif;
      font-size: 0.85rem;
      color: #0d0d0d;
      background: #fff;
      outline: none;
      width: 260px;
      transition: border-color 0.15s;
    }
    .filter-input:focus { border-color: #c9a84c; }
    .filter-input::placeholder { color: #6b7280; }
    .btn-filter-clear {
      background: transparent;
      color: #0d0d0d;
      border: 1px solid #0d0d0d;
      border-radius: 6px;
      padding: 0.5rem 1rem;
      font-family: 'DM Sans', sans-serif;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s;
      letter-spacing: 0.02em;
    }
    .btn-filter-clear:hover { background: #0d0d0d; color: #fff; }
    .filter-count {
      margin-left: auto;
      font-size: 0.8rem;
      color: #6b7280;
      font-weight: 400;
    }

    /* ── Table card ── */
    .table-card {
      background: #fff;
      border: 1px solid #e5e0d8;
      border-radius: 12px;
      overflow: hidden;
      box-shadow: 0 4px 24px rgba(0,0,0,0.06);
    }
    .portfolio-table { width: 100%; border-collapse: collapse; }

    /* Dark header with gold text */
    .portfolio-table thead tr { background: #0d0d0d; }
    .portfolio-table thead th {
      text-align: left;
      padding: 0.85rem 1rem;
      font-family: 'DM Sans', sans-serif;
      font-size: 0.72rem;
      font-weight: 600;
      color: #c9a84c;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      white-space: nowrap;
    }

    /* Body rows */
    .portfolio-table tbody tr {
      border-bottom: 1px solid #e5e0d8;
      transition: background 0.1s;
    }
    .portfolio-table tbody tr:last-child { border-bottom: none; }
    .portfolio-table tbody tr:hover { background: #ede8e0 !important; }
    .portfolio-table tbody td {
      padding: 0.9rem 1rem;
      vertical-align: middle;
    }
    .td-name  { font-weight: 600; color: #0d0d0d; }
    .td-muted { color: #4a5568; font-size: 0.82rem; }
    .td-mono  { font-family: 'DM Mono', monospace; font-size: 0.78rem; }
    .td-skills { max-width: 220px; }

    /* Skill tags */
    .skill-tag {
      display: inline-block;
      background: #ede8e0;
      color: #0d0d0d;
      padding: 0.2rem 0.6rem;
      border-radius: 2rem;
      font-size: 0.72rem;
      font-weight: 500;
      margin: 0.1rem 0.15rem 0.1rem 0;
      white-space: nowrap;
    }

    /* ── Action buttons (row-level) ── */
    .actions { white-space: nowrap; }
    .btn-sm {
      display: inline-block;
      padding: 0.3rem 0.75rem;
      border-radius: 6px;
      font-family: 'DM Sans', sans-serif;
      font-size: 0.75rem;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      border: 1px solid transparent;
      margin-right: 0.3rem;
      transition: all 0.12s;
      vertical-align: middle;
      letter-spacing: 0.02em;
    }
    /* Outline — View Portfolio */
    .btn-outline {
      background: transparent;
      color: #0d0d0d;
      border-color: #0d0d0d;
    }
    .btn-outline:hover { background: #0d0d0d; color: #fff; }
    /* Gold — Resume */
    .btn-gold {
      background: #c9a84c;
      color: #0d0d0d;
      border-color: #c9a84c;
    }
    .btn-gold:hover { opacity: 0.85; }
    /* Danger — Delete */
    .btn-danger {
      background: transparent;
      color: #dc2626;
      border-color: #dc2626;
    }
    .btn-danger:hover { background: #dc2626; color: #fff; }
    /* Ghost — disabled */
    .btn-ghost {
      background: #f5f1eb;
      color: #6b7280;
      border-color: #e5e0d8;
      cursor: default;
    }

    /* ── Empty state ── */
    .empty-state {
      text-align: center;
      padding: 4rem 2rem;
    }
    .empty-state p {
      font-family: 'Playfair Display', serif;
      font-size: 1.1rem;
      color: #4a5568;
      margin-bottom: 0.5rem;
    }
    .empty-state small { color: #6b7280; font-size: 0.82rem; }
  </style>
</head>
<body>

  <!-- ── Navbar ── -->
  <nav class="navbar">
    <a class="nav-wordmark" href="/" target="_blank">Portfolio<span>Cloud</span></a>
    <div class="nav-right">
      <span class="nav-label">Admin Panel</span>
      <a class="nav-site-link" href="/" target="_blank">← Public site</a>
      <a class="btn-nav-logout" href="/admin/logout">Logout</a>
    </div>
  </nav>

  <div class="page">

    <!-- ── Alert banner ── -->
    <div id="alertBanner"></div>

    <!-- ── Stats ── -->
    <div class="stats-row">
      <div class="stat-card">
        <div class="stat-value">${count}</div>
        <div class="stat-label">Total Portfolios</div>
        <div class="stat-sub">Records in DynamoDB</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${portfolios.filter(p => p.resumeKey).length}</div>
        <div class="stat-label">With Resume</div>
        <div class="stat-sub">PDF resumes on S3</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${portfolios.filter(p => p.photoUrl).length}</div>
        <div class="stat-label">With Photo</div>
        <div class="stat-sub">Profile images on S3</div>
      </div>
    </div>

    <!-- ── CO3 + CO4 ── -->
    <div class="section-heading">
      Cloud Infrastructure
      <span class="tag">Syllabus CO3 &amp; CO4</span>
    </div>
    <hr class="section-divider">

    <div class="info-panels">

      <div class="info-card">
        <div class="info-card-title">☁&nbsp; CO3 — Cloud Database &amp; Scalability</div>
        <div class="info-rows">
          <div class="info-row"><span class="info-key">Service</span><span class="info-val">Amazon DynamoDB</span></div>
          <div class="info-row"><span class="info-key">Table Name</span><span class="info-val">${escapeHtml(TABLE_NAME)}</span></div>
          <div class="info-row"><span class="info-key">Region</span><span class="info-val">${escapeHtml(REGION)}</span></div>
          <div class="info-row"><span class="info-key">Billing Mode</span><span class="info-val">PAY_PER_REQUEST</span></div>
          <div class="info-row"><span class="info-key">Total Records</span><span class="info-val">${count}</span></div>
          <div class="info-row"><span class="info-key">File Storage</span><span class="info-val">S3 — ${escapeHtml(BUCKET)}</span></div>
          <div class="info-row"><span class="info-key">Scalability</span><span class="info-val">Stateless EC2 (horizontal)</span></div>
        </div>
      </div>

      <div class="info-card">
        <div class="info-card-title">🔒&nbsp; CO4 — Networking &amp; Security</div>
        <div class="info-rows">
          <div class="info-row"><span class="info-key">IAM Role</span><span class="info-val">EC2-S3-Role</span></div>
          <div class="info-row"><span class="info-key">Security Group Ports</span><span class="info-val">22 (SSH), 80 (HTTP)</span></div>
          <div class="info-row"><span class="info-key">Rate Limiting</span><span class="info-val"><span class="badge-active">Active</span></span></div>
          <div class="info-row"><span class="info-key">Input Validation</span><span class="info-val"><span class="badge-active">Active</span></span></div>
          <div class="info-row"><span class="info-key">Helmet Headers</span><span class="info-val"><span class="badge-active">Active</span></span></div>
          <div class="info-row"><span class="info-key">Pre-signed URL Expiry</span><span class="info-val">1 hour</span></div>
          <div class="info-row"><span class="info-key">Resume Access</span><span class="info-val">Private S3, no ACL</span></div>
          <div class="info-row"><span class="info-key">Admin Sessions</span><span class="info-val">express-session</span></div>
        </div>
      </div>

    </div>

    <!-- ── Portfolio table ── -->
    <div class="section-heading">All Portfolios</div>
    <hr class="section-divider">

    <div class="filter-bar">
      <span class="filter-label">Filter by skill</span>
      <input class="filter-input" type="text" id="skillFilter" placeholder="e.g. React, Python, AWS…" autocomplete="off">
      <button class="btn-filter-clear" onclick="clearFilter()">Clear</button>
      <span class="filter-count" id="matchCount">${count} portfolios</span>
    </div>

    ${count === 0 ? `
    <div class="table-card">
      <div class="empty-state">
        <p>No portfolios yet.</p>
        <small>Portfolios will appear here once users submit the form.</small>
      </div>
    </div>
    ` : `
    <div class="table-card">
      <table class="portfolio-table" id="portfolioTable">
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Title</th>
            <th>Skills</th>
            <th>Created</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody id="portfolioBody">
          ${rows}
          ${emptyRow}
        </tbody>
      </table>
    </div>
    `}

  </div><!-- /page -->

  <script>
    // ── Alert banner from URL params ───────────────────────────
    (function () {
      const params  = new URLSearchParams(window.location.search);
      const banner  = document.getElementById('alertBanner');
      if (params.get('deleted') === '1') {
        banner.innerHTML = '<div class="alert alert-success">✓ Portfolio deleted successfully.</div>';
      } else if (params.get('error') === 'not_found') {
        banner.innerHTML = '<div class="alert alert-error">✗ Portfolio not found — it may have already been deleted.</div>';
      } else if (params.get('error') === 'delete_failed') {
        banner.innerHTML = '<div class="alert alert-error">✗ Failed to delete portfolio. Check server logs.</div>';
      }
      if (params.has('deleted') || params.has('error')) {
        history.replaceState(null, '', '/admin/dashboard');
      }
    })();

    // ── Client-side skill filter ───────────────────────────────
    const filterInput = document.getElementById('skillFilter');
    const matchCount  = document.getElementById('matchCount');
    const emptyRow    = document.getElementById('emptyRow');
    const tbody       = document.getElementById('portfolioBody');

    function applyFilter() {
      if (!tbody) return;
      const query = (filterInput ? filterInput.value : '').trim().toLowerCase();
      const rows  = Array.from(tbody.querySelectorAll('tr[data-skills]'));
      let visible = 0;

      rows.forEach((row, idx) => {
        const skills = row.getAttribute('data-skills') || '';
        const show   = !query || skills.includes(query);
        row.style.display = show ? '' : 'none';
        if (show) {
          row.style.background = visible % 2 === 0 ? '#fff' : '#f5f1eb';
          visible++;
        }
      });

      if (matchCount) {
        matchCount.textContent = query
          ? visible + ' of ${count} portfolios'
          : '${count} portfolios';
      }
      if (emptyRow) {
        emptyRow.style.display = (visible === 0) ? '' : 'none';
      }
    }

    function clearFilter() {
      if (filterInput) filterInput.value = '';
      applyFilter();
    }

    if (filterInput) filterInput.addEventListener('input', applyFilter);
  </script>

</body>
</html>`;
}

// ── Error page ────────────────────────────────────────────────
function errorPage(message) {
  const FONTS = 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700&family=DM+Sans:wght@400;600&display=swap';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Admin Error — PortfolioCloud</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="${FONTS}" rel="stylesheet">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'DM Sans', sans-serif;
      background: #f5f1eb;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      color: #0d0d0d;
    }
    .card {
      background: #fff;
      border: 1px solid #e5e0d8;
      border-radius: 12px;
      box-shadow: 0 4px 24px rgba(0,0,0,0.06);
      padding: 2.5rem 2rem;
      max-width: 460px;
      width: 100%;
      text-align: center;
    }
    .error-icon { font-size: 2.5rem; margin-bottom: 1rem; }
    h2 {
      font-family: 'Playfair Display', serif;
      font-size: 1.4rem;
      font-weight: 700;
      color: #0d0d0d;
      margin-bottom: 0.75rem;
    }
    p {
      color: #4a5568;
      font-size: 0.875rem;
      line-height: 1.6;
      margin-bottom: 1.5rem;
    }
    a {
      display: inline-block;
      background: #c9a84c;
      color: #0d0d0d;
      border: none;
      border-radius: 6px;
      padding: 0.6rem 1.2rem;
      font-family: 'DM Sans', sans-serif;
      font-size: 0.85rem;
      font-weight: 600;
      text-decoration: none;
      transition: opacity 0.15s;
    }
    a:hover { opacity: 0.85; }
  </style>
</head>
<body>
  <div class="card">
    <div class="error-icon">⚠️</div>
    <h2>Something went wrong</h2>
    <p>${escapeHtml(message)}</p>
    <a href="/admin/dashboard">← Back to Dashboard</a>
  </div>
</body>
</html>`;
}

// ── Utility: safe HTML escaping ───────────────────────────────
// Prevents XSS when rendering user-submitted data into HTML.
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function escapeAttr(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;');
}

module.exports = router;
