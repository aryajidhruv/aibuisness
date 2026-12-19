const crypto = require('crypto');

// Vapi sends the shared secret configured on the assistant/server credential
// in the "x-vapi-secret" header. Compared in constant time.
function verifyVapiSecret(req, res, next) {
  const expected = process.env.VAPI_WEBHOOK_SECRET;

  if (!expected) {
    if (process.env.NODE_ENV === 'production') {
      return res.status(500).json({ message: 'Webhook secret not configured' });
    }
    return next(); // local dev only: unauthenticated webhooks allowed
  }

  const received = Buffer.from(req.get('x-vapi-secret') || '');
  const wanted = Buffer.from(expected);
  const ok = received.length === wanted.length && crypto.timingSafeEqual(received, wanted);

  if (!ok) return res.status(401).json({ message: 'Invalid webhook secret' });
  next();
}

module.exports = { verifyVapiSecret };
