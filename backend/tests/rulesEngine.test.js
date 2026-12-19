const test = require('node:test');
const assert = require('node:assert/strict');
const { decideNextStep } = require('../services/rulesEngine');

// 2026-03-10 11:30 IST (inside calling hours)
const NOW = new Date('2026-03-10T06:00:00Z');
const lead = (over = {}) => ({ name: 'Asha', timezone: 'Asia/Kolkata', status: 'contacted', attempts: 1, followUpCount: 0, ...over });
const analysis = (over = {}) => ({ score: 70, reason: 'ok', callback_time: null, do_not_call: false, language: 'Hindi', ...over });
const decide = (input) => decideNextStep({ now: NOW, outcome: 'connected', lead: lead(), analysis: analysis(), ...input });
const days = (d) => d.getTime() - NOW.getTime();
const DAY = 24 * 3600 * 1000;

// ---------- score <= 30 ----------
test('score 0, 15 and 30 -> not interested, never call again', () => {
  for (const score of [0, 15, 30]) {
    const d = decide({ analysis: analysis({ score }) });
    assert.equal(d.action, 'mark_not_interested', `score ${score}`);
    assert.equal(d.leadStatus, 'not_interested');
    assert.equal(d.nextCallAt, null);
    assert.equal(d.doNotCall, false);
    assert.match(d.reason, new RegExp(`Score ${score}`));
  }
});

// ---------- score 31-59 ----------
test('score 31, 45 and 59 -> SMS then stop calling', () => {
  for (const score of [31, 45, 59]) {
    const d = decide({ analysis: analysis({ score }) });
    assert.equal(d.action, 'send_sms', `score ${score}`);
    assert.equal(d.leadStatus, 'sms_sent');
    assert.equal(d.nextCallAt, null);
    assert.match(d.smsText, /Asha/);
    assert.match(d.smsText, /STOP/);
  }
});

// ---------- score >= 60 ----------
test('score 60 and 79 -> follow-up in +3 days', () => {
  for (const score of [60, 79]) {
    const d = decide({ analysis: analysis({ score }) });
    assert.equal(d.action, 'schedule_follow_up', `score ${score}`);
    assert.equal(d.leadStatus, 'follow_up');
    assert.equal(d.incrementFollowUp, true);
    assert.equal(days(d.nextCallAt), 3 * DAY, 'same local time, 3 days later');
  }
});

test('score 80 and 100 -> follow-up in +2 days', () => {
  for (const score of [80, 100]) {
    assert.equal(days(decide({ analysis: analysis({ score }) }).nextCallAt), 2 * DAY, `score ${score}`);
  }
});

test("customer's callback_time wins over the default", () => {
  const cb = '2026-03-12T10:30:00+05:30'; // Thursday 10:30 IST, inside window
  const d = decide({ analysis: analysis({ score: 90, callback_time: cb }) });
  assert.equal(d.nextCallAt.toISOString(), new Date(cb).toISOString());
  assert.match(d.reason, /customer-requested/);
});

test('callback_time outside calling hours is moved to the next window start', () => {
  const evening = decide({ analysis: analysis({ callback_time: '2026-03-12T20:00:00+05:30' }) }); // 8pm
  assert.equal(evening.nextCallAt.toISOString(), '2026-03-13T04:30:00.000Z'); // next day 10:00 IST
  assert.match(evening.reason, /calling hours/);

  const early = decide({ analysis: analysis({ callback_time: '2026-03-12T07:00:00+05:30' }) }); // 7am
  assert.equal(early.nextCallAt.toISOString(), '2026-03-12T04:30:00.000Z'); // same day 10:00 IST
});

test('callback_time in the past or absurdly far ahead is ignored (falls back to default)', () => {
  const past = decide({ analysis: analysis({ score: 90, callback_time: '2026-03-01T10:00:00+05:30' }) });
  assert.equal(days(past.nextCallAt), 2 * DAY);
  assert.match(past.reason, /ignored callback_time/);

  const far = decide({ analysis: analysis({ score: 90, callback_time: '2027-03-01T10:00:00+05:30' }) });
  assert.equal(days(far.nextCallAt), 2 * DAY);
});

test('default follow-up that lands outside calling hours is pushed into the window', () => {
  // 18:30 IST now -> +2 days is 18:30 (inside); use 18:59 then +2d stays inside; use a late case:
  const late = new Date('2026-03-10T13:20:00Z'); // 18:50 IST, still inside
  const d = decideNextStep({ now: late, outcome: 'connected', lead: lead(), analysis: analysis({ score: 85 }) });
  assert.equal(d.nextCallAt.getTime() - late.getTime(), 2 * DAY);
  const night = new Date('2026-03-10T16:00:00Z'); // 21:30 IST (e.g. processed late)
  const d2 = decideNextStep({ now: night, outcome: 'connected', lead: lead(), analysis: analysis({ score: 85 }) });
  assert.equal(d2.nextCallAt.toISOString(), '2026-03-13T04:30:00.000Z'); // pushed to 10:00 IST
});

test('follow-up cap: no more follow-ups once the limit is reached', () => {
  const d = decide({ lead: lead({ followUpCount: 3 }), analysis: analysis({ score: 95 }) });
  assert.equal(d.action, 'stop_follow_up_cap');
  assert.equal(d.nextCallAt, null);
  assert.equal(d.incrementFollowUp, false);
  assert.equal(decide({ lead: lead({ followUpCount: 2 }), analysis: analysis({ score: 95 }) }).action, 'schedule_follow_up');
});

test('follow-up cap is configurable', () => {
  const d = decideNextStep({ now: NOW, outcome: 'connected', lead: lead({ followUpCount: 1 }), analysis: analysis(), rules: { maxFollowUps: 1 } });
  assert.equal(d.action, 'stop_follow_up_cap');
});

// ---------- do_not_call ----------
test('do_not_call beats every score, including 100', () => {
  for (const score of [0, 45, 100]) {
    const d = decide({ analysis: analysis({ score, do_not_call: true }) });
    assert.equal(d.action, 'mark_not_interested', `score ${score}`);
    assert.equal(d.doNotCall, true);
    assert.equal(d.nextCallAt, null);
    assert.equal(d.smsText, null);
  }
});

// ---------- not connected ----------
test('no answer / busy / voicemail on attempts 1 and 2 -> SMS and retry tomorrow', () => {
  for (const outcome of ['no_answer', 'busy', 'voicemail']) {
    for (const attempts of [1, 2]) {
      const d = decide({ outcome, analysis: null, lead: lead({ attempts }) });
      assert.equal(d.action, 'retry_later', `${outcome} #${attempts}`);
      assert.equal(d.leadStatus, 'contacted');
      assert.equal(days(d.nextCallAt), DAY);
      assert.match(d.smsText, /call you again/);
    }
  }
});

test('third failed attempt -> unreachable, no retry', () => {
  const d = decide({ outcome: 'no_answer', analysis: null, lead: lead({ attempts: 3 }) });
  assert.equal(d.action, 'mark_unreachable');
  assert.equal(d.leadStatus, 'unreachable');
  assert.equal(d.nextCallAt, null);
  assert.equal(d.smsText, null);
});

test('retry at evening time is pushed to 10:00 the next morning', () => {
  const evening = new Date('2026-03-10T13:00:00Z'); // 18:30 IST
  const d = decideNextStep({ now: evening, outcome: 'busy', analysis: null, lead: lead() });
  assert.equal(d.nextCallAt.toISOString(), '2026-03-11T13:00:00.000Z'); // 18:30 next day is still inside the window
  const late = new Date('2026-03-10T14:30:00Z'); // 20:00 IST
  assert.equal(decideNextStep({ now: late, outcome: 'busy', analysis: null, lead: lead() }).nextCallAt.toISOString(), '2026-03-12T04:30:00.000Z');
});

test('technical call failure retries without texting the customer', () => {
  const d = decide({ outcome: 'failed', analysis: null, lead: lead({ attempts: 1 }) });
  assert.equal(d.action, 'retry_later');
  assert.equal(d.smsText, null);
});

// ---------- safety nets ----------
test('connected call with no valid analysis is flagged, not guessed', () => {
  const d = decide({ analysis: null });
  assert.equal(d.action, 'analysis_failed');
  assert.equal(d.nextCallAt, null);
  assert.equal(d.smsText, null);
});

test('a lead already not interested is never revived by a late call result', () => {
  const d = decide({ lead: lead({ status: 'not_interested' }), analysis: analysis({ score: 99 }) });
  assert.equal(d.action, 'ignore_already_not_interested');
  assert.equal(d.leadStatus, 'not_interested');
  assert.equal(d.nextCallAt, null);
});

test('follow-ups respect the lead\'s own timezone', () => {
  const ny = decide({ lead: lead({ timezone: 'America/New_York' }), analysis: analysis({ score: 90 }) });
  // NOW is 01:00 in New York (outside the window) so the +2 day target is pushed to 10:00 local
  assert.equal(ny.nextCallAt.toISOString(), '2026-03-12T14:00:00.000Z'); // 10:00 EDT
});

test('every decision explains itself', () => {
  const inputs = [
    { analysis: analysis({ score: 10 }) }, { analysis: analysis({ score: 50 }) }, { analysis: analysis({ score: 90 }) },
    { analysis: analysis({ do_not_call: true }) }, { outcome: 'busy', analysis: null }, { analysis: null },
  ];
  for (const i of inputs) assert.ok(decide(i).reason.length > 10);
});
