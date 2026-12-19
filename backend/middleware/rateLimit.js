const { rateLimit } = require('express-rate-limit');

const base = { standardHeaders: 'draft-7', legacyHeaders: false };
const tooMany = { success: false, message: 'Too many requests, please try again later.' };

// Applies to everything except the Vapi webhook (called by Vapi, not browsers)
const globalLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 600,
  message: tooMany,
  skip: (req) => req.path === '/api/voice/vapi-webhook',
});

// Brute-force protection for login / signup
const authLimiter = rateLimit({ ...base, windowMs: 15 * 60 * 1000, limit: 20, message: tooMany });

// Triggers real, billed phone calls
const campaignLimiter = rateLimit({ ...base, windowMs: 60 * 1000, limit: 5, message: tooMany });

module.exports = { globalLimiter, authLimiter, campaignLimiter };
