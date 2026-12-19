const { parsePhoneNumberFromString } = require('libphonenumber-js');

// Returns { ok: true, e164 } or { ok: false, reason }
function normalizePhone(raw, defaultCountry = 'IN') {
  const value = String(raw ?? '').trim();
  if (!value) return { ok: false, reason: 'Phone is empty' };

  // Excel turns long numbers into 9.18E+11 - the digits are already lost
  if (/^\d+(\.\d+)?e\+?\d+$/i.test(value)) {
    return { ok: false, reason: 'Phone looks like scientific notation (format the column as text)' };
  }
  if (value.length > 20) return { ok: false, reason: 'Phone is too long' };

  const parsed = parsePhoneNumberFromString(value, defaultCountry);
  if (!parsed || !parsed.isValid()) return { ok: false, reason: `Invalid phone number: ${value}` };

  return { ok: true, e164: parsed.number };
}

function isValidTimezone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

module.exports = { normalizePhone, isValidTimezone };
