// middleware/rateLimiter.js
// ──────────────────────────────────────────────────────────────
// Rate limiting using express-rate-limit (in-memory store).
//
// DESIGN NOTE:
//   In-memory rate limiters work fine on a SINGLE EC2 instance.
//   If you later run behind a Load Balancer with multiple instances,
//   switch the store to Redis (ioredis + rate-limit-redis) so limits
//   are shared across all instances.
//
// Two tiers:
//   - uploadLimiter  : strict — 10 uploads per IP per 15 minutes
//   - apiLimiter     : lenient — 100 requests per IP per 15 minutes
// ──────────────────────────────────────────────────────────────

const rateLimit = require('express-rate-limit');

/**
 * Strict limiter for the /api/upload endpoint.
 * Upload involves S3 + DynamoDB writes — expensive to abuse.
 */
const uploadLimiter = rateLimit({
  windowMs:         15 * 60 * 1000, // 15-minute rolling window
  max:              10,              // max 10 uploads per IP per window
  standardHeaders:  true,           // return rate limit info in headers
  legacyHeaders:    false,
  message: {
    error: 'Too many portfolio uploads from this IP. Please try again in 15 minutes.'
  },
  // SECURITY: trust the X-Forwarded-For header from AWS ELB/ALB
  // so the real client IP is used (not the load balancer IP).
  // Only enable this if you are actually behind a trusted proxy.
  // On raw EC2 (no LB), comment this out.
  // skip: () => false, // never skip, even in development
});

/**
 * General API limiter for read endpoints (portfolio lookups, health).
 */
const apiLimiter = rateLimit({
  windowMs:        15 * 60 * 1000, // 15 minutes
  max:             100,             // 100 requests per IP
  standardHeaders: true,
  legacyHeaders:   false,
  message: {
    error: 'Too many requests from this IP. Please slow down.'
  }
});

module.exports = { uploadLimiter, apiLimiter };
