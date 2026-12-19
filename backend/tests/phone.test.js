const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizePhone, isValidTimezone } = require('../lib/phone');

test('normalizes a 10-digit Indian number using the default country', () => {
  assert.deepEqual(normalizePhone('98765 43210', 'IN'), { ok: true, e164: '+919876543210' });
});

test('keeps an explicit country code', () => {
  assert.equal(normalizePhone('+1 (415) 555-2671', 'IN').e164, '+14155552671');
});

test('rejects empty, short and garbage input', () => {
  for (const bad of ['', '   ', null, '12345', 'abcdefghij', '+0000000000']) {
    assert.equal(normalizePhone(bad, 'IN').ok, false, `should reject ${JSON.stringify(bad)}`);
  }
});

test('flags Excel scientific notation specifically', () => {
  const r = normalizePhone('9.18E+11', 'IN');
  assert.equal(r.ok, false);
  assert.match(r.reason, /scientific notation/);
});

test('validates IANA timezones', () => {
  assert.equal(isValidTimezone('Asia/Kolkata'), true);
  assert.equal(isValidTimezone('Mars/Olympus'), false);
});
