// routes/aiBio.js
// ──────────────────────────────────────────────────────────────
// POST /api/ai-bio
// Accepts { name, title, skills } and returns an AI-generated
// professional summary using the Anthropic Claude API.
//
// CLOUD FEATURE: EC2 → external AI API (HTTPS outbound call)
// This demonstrates how EC2 can call third-party cloud APIs
// as part of a serverless-style integration.
//
// SETUP: Set ANTHROPIC_API_KEY in your environment variables.
//   On EC2, store it in AWS SSM Parameter Store and fetch at startup:
//   export ANTHROPIC_API_KEY=$(aws ssm get-parameter \
//     --name /portfoliocloud/anthropic-key --with-decryption \
//     --query Parameter.Value --output text)
// ──────────────────────────────────────────────────────────────

const express   = require('express');
const router    = express.Router();
const { apiLimiter } = require('../middleware/rateLimiter');

/**
 * POST /api/ai-bio
 * Body: { name: string, title: string, skills: string }
 * Returns: { bio: string }
 */
router.post('/api/ai-bio', apiLimiter, async (req, res) => {
  const raw = req.body || {};

  // ── Input validation ──────────────────────────────────────────
  // Each field is optional individually, but at least one must be present.
  // Enforces type, length limits, and strips HTML tags before use.

  if (!raw.name && !raw.title && !raw.skills) {
    return res.status(400).json({ error: 'Provide at least one of: name, title, or skills.' });
  }

  if (raw.name !== undefined && typeof raw.name !== 'string') {
    return res.status(400).json({ error: 'name must be a string.' });
  }
  if (raw.title !== undefined && typeof raw.title !== 'string') {
    return res.status(400).json({ error: 'title must be a string.' });
  }
  if (raw.skills !== undefined && typeof raw.skills !== 'string') {
    return res.status(400).json({ error: 'skills must be a string.' });
  }

  if (raw.name && raw.name.trim().length > 100) {
    return res.status(400).json({ error: 'name must be 100 characters or fewer.' });
  }
  if (raw.title && raw.title.trim().length > 120) {
    return res.status(400).json({ error: 'title must be 120 characters or fewer.' });
  }
  if (raw.skills && raw.skills.length > 500) {
    return res.status(400).json({ error: 'skills must be 500 characters or fewer.' });
  }

  // Sanitize — strip any HTML tags before passing to the prompt builder / API
  const name   = stripTags((raw.name   || '').trim());
  const title  = stripTags((raw.title  || '').trim());
  const skills = stripTags((raw.skills || '').trim());

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    // Graceful fallback: generate a template bio when no key is set
    const fallbackBio = buildTemplateBio({ name, title, skills });
    return res.json({ bio: fallbackBio, source: 'template' });
  }

  try {
    const prompt = buildPrompt({ name, title, skills });

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type':      'application/json',
        'x-api-key':         apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model:      'claude-haiku-4-5-20251001', // Fast + cheap for short summaries
        max_tokens: 200,
        messages: [{ role: 'user', content: prompt }]
      })
    });

    if (!response.ok) {
      const errBody = await response.text();
      console.error('[AI-BIO] API error:', response.status, errBody);
      // Fall back to template on API failure — don't break the user flow
      return res.json({ bio: buildTemplateBio({ name, title, skills }), source: 'template' });
    }

    const data  = await response.json();
    const bio   = data?.content?.[0]?.text?.trim() || '';

    if (!bio) {
      return res.json({ bio: buildTemplateBio({ name, title, skills }), source: 'template' });
    }

    console.log(`[AI-BIO] Generated for: ${name || title}`);
    res.json({ bio, source: 'claude-ai' });

  } catch (err) {
    console.error('[AI-BIO] Error:', err.message);
    // Graceful fallback — never break the user flow
    res.json({ bio: buildTemplateBio({ name, title, skills }), source: 'template' });
  }
});

// ── Prompt builder ────────────────────────────────────────────
function buildPrompt({ name, title, skills }) {
  const parts = [];
  if (name)   parts.push(`Name: ${name}`);
  if (title)  parts.push(`Role: ${title}`);
  if (skills) parts.push(`Skills: ${skills}`);

  return `Write a professional portfolio summary (2–3 sentences, max 60 words) for a person with the following details:
${parts.join('\n')}

Requirements:
- Write in first person ("I am a...")
- Sound confident and professional, not generic
- Mention 2–3 specific skills naturally
- No buzzwords like "passionate", "dynamic", "innovative"
- Return ONLY the summary text, no labels or quotes`;
}

// ── Template fallback (no API key needed) ─────────────────────
function buildTemplateBio({ name, title, skills }) {
  const role     = title || 'professional';
  const skillArr = (skills || '').split(',').map(s => s.trim()).filter(Boolean);
  const top3     = skillArr.slice(0, 3).join(', ') || 'cloud technologies';
  const firstName = (name || '').split(' ')[0] || 'I';
  return `I am a ${role} with hands-on experience in ${top3}. I specialise in building reliable, scalable systems and take pride in writing clean, maintainable code. I am always looking to apply cloud-native approaches to solve real-world engineering challenges.`;
}

// ── Internal: strip HTML tags ─────────────────────────────────
// Mirrors the same helper in middleware/validate.js.
// Kept local to avoid coupling a route to validation middleware internals.
function stripTags(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '');
}

module.exports = router;
