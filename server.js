// server.js
// ──────────────────────────────────────────────────────────────
// PortfolioCloud v2 — Production Entry Point
//
// This file is intentionally lean. All logic lives in:
//   config/    → AWS client setup
//   routes/    → HTTP route handlers
//   services/  → S3, DynamoDB, HTML generation
//   middleware → validation, rate limiting, file upload
//
// STATELESS DESIGN:
//   Nothing is written to disk. Files go directly to S3.
//   All user data lives in DynamoDB.
//   Any number of EC2 instances can run this code behind an ALB.
// ──────────────────────────────────────────────────────────────

// Load .env file in development. In production on EC2,
// set environment variables via user data script or SSM Parameter Store.
if (process.env.NODE_ENV !== 'production') {
  try { require('dotenv').config(); } catch (_) { /* optional in dev */ }
}

const express  = require('express');
const helmet   = require('helmet');
const path     = require('path');
const session  = require('express-session');

const healthRoutes    = require('./routes/health');
const uploadRoutes    = require('./routes/upload');
const portfolioRoutes = require('./routes/portfolio');
const aiBioRoutes     = require('./routes/aiBio');
const adminRoutes     = require('./routes/admin');

const app  = express();
const PORT = process.env.PORT || 80;

// ── Security headers (Helmet) ─────────────────────────────────
// Sets X-Content-Type-Options, X-Frame-Options, HSTS, etc.
// SECURITY: Prevents clickjacking, MIME sniffing, etc. by default.
app.use(helmet({
  hsts:                      false,
  crossOriginOpenerPolicy:   false,
  crossOriginEmbedderPolicy: false,
  contentSecurityPolicy: {
    directives: {
      defaultSrc:              ["'self'"],
      scriptSrc:               ["'self'", "'unsafe-inline'"],
      scriptSrcAttr:           ["'unsafe-inline'"],
      styleSrc:                ["'self'", 'https://fonts.googleapis.com', "'unsafe-inline'"],
      fontSrc:                 ["'self'", 'https://fonts.gstatic.com'],
      imgSrc:                  ["'self'", 'data:',
        `https://${process.env.S3_BUCKET || 'portfoliocloud-files'}.s3.amazonaws.com`,
        `https://${process.env.S3_BUCKET || 'portfoliocloud-files'}.s3.ap-southeast-2.amazonaws.com`,
      ],
      connectSrc:              ["'self'"],
      // null removes the directive entirely from the CSP header.
      // Helmet adds upgrade-insecure-requests by default, which instructs
      // browsers to silently rewrite all HTTP sub-resource URLs to HTTPS.
      // On a plain HTTP server this breaks every fetch(), image, and font load.
      upgradeInsecureRequests: null,
    }
  }
}));

// ── Body parsing ──────────────────────────────────────────────
app.use(express.json({ limit: '64kb' }));   // Reject oversized JSON bodies
app.use(express.urlencoded({ extended: true, limit: '64kb' }));

// ── Trust proxy (required when behind AWS ALB) ────────────────
// This tells express-rate-limit to use X-Forwarded-For for real IPs.
// Only enable this when you ARE behind a trusted proxy (ALB).
// Comment this out if running EC2 directly without a load balancer.
app.set('trust proxy', 1);

// ── Static files ──────────────────────────────────────────────
// express.static already serves index.html for GET / — the explicit
// app.get('/') below is intentionally removed (it was dead code).
app.use(express.static(path.join(__dirname, 'public')));

// ── Session (required for admin panel) ───────────────────────
// MemoryStore is the default — fine for a single EC2 instance.
// For multi-instance deployments behind an ALB, replace with a
// DynamoDB-backed store (connect-dynamodb) or ElastiCache.
app.use(session({
  secret:            process.env.SESSION_SECRET || 'portfoliocloud-secret-2024',
  resave:            false,          // don't write session if it wasn't changed
  saveUninitialized: false,          // don't create empty sessions
  cookie: {
    httpOnly: true,  // not accessible from client-side JS
    secure:   false, // true only when behind HTTPS (set to true with ALB + ACM)
    maxAge:   2 * 60 * 60 * 1000, // 2 hours — admin session expires on inactivity
  },
}));

// ── Routes ────────────────────────────────────────────────────
app.use('/',           healthRoutes);    // GET /health, GET /health/deep
app.use('/api/upload', uploadRoutes);   // POST /api/upload
app.use('/',           portfolioRoutes); // GET /portfolio/:slug, /api/portfolio/:slug, /api/resume/:slug
app.use('/',           aiBioRoutes);    // POST /api/ai-bio
app.use('/admin',      adminRoutes);    // GET/POST /admin/*, /api/portfolios (admin-protected)

// ── 404 handler ───────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: 'Not found.' });
});

// ── Global error handler ──────────────────────────────────────
// Catches any unhandled errors thrown in async route handlers.
// Returns a safe error response (no stack traces in production).
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[UNHANDLED ERROR]', err);
  res.status(err.status || 500).json({
    error: process.env.NODE_ENV === 'production'
      ? 'An unexpected error occurred.'
      : err.message
  });
});

// ── Start ─────────────────────────────────────────────────────
app.listen(PORT, '0.0.0.0', () => {
  const bucket  = process.env.S3_BUCKET      || 'portfoliocloud-files';
  const table   = process.env.DYNAMODB_TABLE || 'PortfolioUsers';
  const region  = process.env.AWS_REGION     || 'ap-southeast-2';
  const env     = process.env.NODE_ENV       || 'development';
  const host    = process.env.EC2_HOST       || 'localhost';

  // Dynamic padding so the banner stays aligned regardless of value lengths.
  const pad = (str, len) => str + ' '.repeat(Math.max(0, len - str.length));
  const W = 51; // total inner width of the banner box

  console.log([
    '╔' + '═'.repeat(W) + '╗',
    `║  ${pad('PortfolioCloud v2 — Production', W - 4)}  ║`,
    '╠' + '═'.repeat(W) + '╣',
    `║  Port     : ${pad(String(PORT),   W - 15)}  ║`,
    `║  Host     : ${pad(host,           W - 15)}  ║`,
    `║  S3 Bucket: ${pad(bucket,         W - 15)}  ║`,
    `║  DynamoDB : ${pad(table,          W - 15)}  ║`,
    `║  Region   : ${pad(region,         W - 15)}  ║`,
    `║  Env      : ${pad(env,            W - 15)}  ║`,
    '╚' + '═'.repeat(W) + '╝',
  ].join('\n'));
});

module.exports = app; // Export for testing
