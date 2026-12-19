const crypto = require('crypto');

// Twilio signs every webhook: base64(HMAC-SHA1(authToken, fullUrl + each POST param as key+value, sorted by key)).
// https://www.twilio.com/docs/usage/security#validating-requests
function computeSignature(authToken, url, params = {}) {
  const data = Object.keys(params).sort().reduce((acc, key) => acc + key + params[key], url);
  return crypto.createHmac('sha1', authToken).update(Buffer.from(data, 'utf-8')).digest('base64');
}

function isValidSignature(authToken, signature, url, params) {
  if (!authToken || !signature) return false;
  const expected = Buffer.from(computeSignature(authToken, url, params));
  const received = Buffer.from(String(signature));
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

module.exports = { computeSignature, isValidSignature };
