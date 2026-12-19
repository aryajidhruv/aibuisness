const config = require('../config/env');
const { isValidSignature } = require('../lib/twilioSignature');

// Rejects anything Twilio did not sign. The signed URL must be the public one Twilio called,
// so it is rebuilt from PUBLIC_BASE_URL rather than from (proxy-rewritten) request headers.
function verifyTwilioSignature(req, res, next) {
  if (!config.TWILIO_AUTH_TOKEN) return res.status(503).json({ success: false, message: 'Twilio is not configured' });

  const url = `${config.PUBLIC_BASE_URL.replace(/\/$/, '')}${req.originalUrl}`;
  if (!isValidSignature(config.TWILIO_AUTH_TOKEN, req.get('x-twilio-signature'), url, req.body)) {
    req.log.warn({ url }, 'Rejected webhook with a bad Twilio signature');
    return res.status(403).json({ success: false, message: 'Invalid signature' });
  }
  next();
}

module.exports = { verifyTwilioSignature };
