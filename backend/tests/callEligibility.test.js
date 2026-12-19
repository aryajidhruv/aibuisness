const test = require('node:test');
const assert = require('node:assert/strict');
const { checkCallable } = require('../services/callEligibility');

const NOW = new Date('2026-03-10T06:00:00Z'); // 11:30 IST
const lead = (o = {}) => ({ status: 'new', timezone: 'Asia/Kolkata', nextCallAt: null, lastCallStatus: null, lastCalledAt: null, ...o });

test('a fresh lead inside calling hours is callable', () => {
  assert.deepEqual(checkCallable(lead(), { now: NOW }), { ok: true });
});

test('never call stopped leads: not_interested, unreachable, sms_sent', () => {
  for (const status of ['not_interested', 'unreachable', 'sms_sent']) {
    assert.deepEqual(checkCallable(lead({ status }), { now: NOW }), { ok: false, reason: status });
  }
});

test('follow-ups are only callable once due', () => {
  const later = new Date(NOW.getTime() + 3600e3);
  const notDue = checkCallable(lead({ status: 'follow_up', nextCallAt: later }), { now: NOW });
  assert.equal(notDue.reason, 'scheduled_for_later');
  assert.equal(notDue.retryAt, later);
  assert.equal(checkCallable(lead({ status: 'follow_up', nextCallAt: new Date(NOW.getTime() - 1) }), { now: NOW }).ok, true);
});

test('does not double-dial a call that is still in flight, but recovers after 10 minutes', () => {
  const recent = lead({ lastCallStatus: 'queued', lastCalledAt: new Date(NOW.getTime() - 60e3) });
  assert.equal(checkCallable(recent, { now: NOW }).reason, 'call_in_progress');
  const stale = lead({ lastCallStatus: 'queued', lastCalledAt: new Date(NOW.getTime() - 11 * 60e3) });
  assert.equal(checkCallable(stale, { now: NOW }).ok, true);
});

test('outside calling hours is blocked and reports when to retry', () => {
  const night = new Date('2026-03-10T16:00:00Z'); // 21:30 IST
  const r = checkCallable(lead(), { now: night });
  assert.equal(r.reason, 'outside_calling_hours');
  assert.equal(r.retryAt.toISOString(), '2026-03-11T04:30:00.000Z');
});

test('calling hours can be switched off (mock mode)', () => {
  assert.equal(checkCallable(lead(), { now: new Date('2026-03-10T16:00:00Z'), enforceHours: false }).ok, true);
});

test("hours are judged in the lead's own timezone", () => {
  // 06:00Z is 11:30 in Kolkata (open) but 02:00 in New York (closed)
  assert.equal(checkCallable(lead({ timezone: 'America/New_York' }), { now: NOW }).reason, 'outside_calling_hours');
});

test('in-flight check can be skipped (the worker claims the lead atomically instead)', () => {
  const recent = lead({ lastCallStatus: 'queued', lastCalledAt: new Date(NOW.getTime() - 60e3) });
  assert.equal(checkCallable(recent, { now: NOW, checkInFlight: false }).ok, true);
});

test('TEST_PHONE_NUMBERS can be called repeatedly at any hour, but only when not already in a call', () => {
  const { isTestNumber } = require('../services/callEligibility');
  const NIGHT = new Date('2026-03-10T20:00:00Z'); // 01:30 IST
  const lead = { phone: '+919220289043', status: 'sms_sent', timezone: 'Asia/Kolkata', nextCallAt: new Date('2027-01-01') };
  assert.equal(checkCallable(lead, { now: NIGHT }).ok, false);
  process.env.TEST_PHONE_NUMBERS = ' +911111111111, +919220289043 ';
  try {
    assert.equal(isTestNumber('+919220289043'), true);
    assert.equal(isTestNumber('+919999999999'), false);
    assert.equal(checkCallable(lead, { now: NIGHT }).ok, true);
    assert.equal(checkCallable({ ...lead, phone: '+919999999999' }, { now: NIGHT }).ok, false, 'other numbers keep every rule');
    const live = { ...lead, lastCallStatus: 'in-progress', lastCalledAt: new Date(NIGHT.getTime() - 60000) };
    assert.equal(checkCallable(live, { now: NIGHT }).reason, 'call_in_progress');
  } finally {
    delete process.env.TEST_PHONE_NUMBERS;
  }
});
