// Needs a MongoDB. Run with: TEST_MONGO_URI=mongodb://127.0.0.1:27017/calliq_test npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { testDbUri } = require('./helpers/db');
const URI = testDbUri(process.env.TEST_MONGO_URI, 'pipeline');
const opts = { skip: URI ? false : 'set TEST_MONGO_URI to run database tests' };

const Lead = require('../Models/lead');
const Call = require('../Models/call');
const Decision = require('../Models/decision');
const NotInterested = require('../Models/notInterested');
const { processCompletedCall } = require('../services/callPipeline');

const userId = new mongoose.Types.ObjectId();
const NOW = new Date('2026-03-10T06:00:00Z'); // 11:30 IST
const analysis = (o = {}) => ({ score: 70, reason: 'interested', callback_time: null, do_not_call: false, language: 'Hindi', ...o });

let phoneSeq = 0;
const makeLead = (o = {}) =>
  Lead.create({ userId, name: 'Asha', phone: `+9198000${String(10000 + phoneSeq++)}`, timezone: 'Asia/Kolkata', attempts: 1, status: 'contacted', ...o });

function fakeSms() {
  const sent = [];
  return { sent, send: async (m) => { sent.push(m); return { id: `sms_${sent.length}` }; } };
}
const run = (lead, callId, extra, sms) =>
  processCompletedCall({ userId, leadId: lead._id, callId, provider: 'mock', outcome: 'connected', analysis: analysis(), ...extra }, { smsProvider: sms, now: NOW });

test.before(async () => { if (URI) { await mongoose.connect(URI); await Promise.all([Lead, Call, Decision, NotInterested].map((m) => m.init())); } });
test.after(async () => { if (URI) { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); } });

test('score >= 60 schedules exactly one follow-up and records the decision with its reason', opts, async () => {
  const lead = await makeLead();
  const r = await run(lead, 'c-follow-1', {}, fakeSms());
  assert.equal(r.duplicate, false);

  const fresh = await Lead.findById(lead._id);
  assert.equal(fresh.status, 'follow_up');
  assert.equal(fresh.followUpCount, 1);
  assert.equal(fresh.score, 70);
  assert.equal(fresh.nextCallAt.getTime() - NOW.getTime(), 3 * 86400000);

  const d = await Decision.findOne({ callId: 'c-follow-1' });
  assert.equal(d.action, 'schedule_follow_up');
  assert.ok(d.reason.length > 10);
  assert.equal(d.applied, true);
  assert.equal((await Call.findOne({ callId: 'c-follow-1' })).analysisStatus, 'ok');
});

test('the same call delivered twice does not create a second follow-up', opts, async () => {
  const lead = await makeLead();
  await run(lead, 'c-dup-1', {}, fakeSms());
  const second = await run(lead, 'c-dup-1', {}, fakeSms());

  assert.equal(second.duplicate, true);
  assert.equal((await Lead.findById(lead._id)).followUpCount, 1);
  assert.equal(await Decision.countDocuments({ callId: 'c-dup-1' }), 1);
  assert.equal(await Call.countDocuments({ callId: 'c-dup-1' }), 1);
});

test('ten concurrent deliveries of one call still produce one follow-up and one SMS', opts, async () => {
  const lead = await makeLead();
  const sms = fakeSms();
  await Promise.allSettled(Array.from({ length: 10 }, () => run(lead, 'c-race-1', { analysis: analysis({ score: 45 }) }, sms)));

  assert.equal(sms.sent.length, 1, 'exactly one SMS');
  assert.equal(await Decision.countDocuments({ callId: 'c-race-1' }), 1);
  assert.equal((await Lead.findById(lead._id)).status, 'sms_sent');
});

test('score <= 30 moves the lead to not_interested and into the suppression table', opts, async () => {
  const lead = await makeLead();
  await run(lead, 'c-ni-1', { analysis: analysis({ score: 20, reason: 'not interested' }) }, fakeSms());

  assert.equal((await Lead.findById(lead._id)).status, 'not_interested');
  const row = await NotInterested.findOne({ leadId: lead._id });
  assert.equal(row.score, 20);
  assert.equal(row.doNotCall, false);
  assert.equal(row.phone, lead.phone);
});

test('do_not_call goes to not_interested even with a perfect score', opts, async () => {
  const lead = await makeLead();
  await run(lead, 'c-dnc-1', { analysis: analysis({ score: 100, do_not_call: true }) }, fakeSms());

  assert.equal((await Lead.findById(lead._id)).status, 'not_interested');
  assert.equal((await NotInterested.findOne({ leadId: lead._id })).doNotCall, true);
});

test('31-59 sends one SMS and stops; no further call is scheduled', opts, async () => {
  const lead = await makeLead();
  const sms = fakeSms();
  await run(lead, 'c-sms-1', { analysis: analysis({ score: 50 }) }, sms);

  const fresh = await Lead.findById(lead._id);
  assert.equal(fresh.status, 'sms_sent');
  assert.equal(fresh.nextCallAt, null);
  assert.equal(sms.sent.length, 1);
  assert.equal(sms.sent[0].to, lead.phone);
  assert.equal((await Decision.findOne({ callId: 'c-sms-1' })).smsStatus, 'sent');
});

test('no answer: SMS + retry tomorrow on attempt 1, unreachable on attempt 3', opts, async () => {
  const sms = fakeSms();
  const first = await makeLead({ attempts: 1 });
  await run(first, 'c-na-1', { outcome: 'no_answer', analysis: null }, sms);
  const f1 = await Lead.findById(first._id);
  assert.equal(f1.status, 'contacted');
  assert.equal(f1.nextCallAt.getTime() - NOW.getTime(), 86400000);
  assert.equal(sms.sent.length, 1);
  assert.equal((await Call.findOne({ callId: 'c-na-1' })).analysisStatus, 'not_applicable');

  const third = await makeLead({ attempts: 3 });
  await run(third, 'c-na-3', { outcome: 'voicemail', analysis: null }, sms);
  const f3 = await Lead.findById(third._id);
  assert.equal(f3.status, 'unreachable');
  assert.equal(f3.nextCallAt, null);
  assert.equal(sms.sent.length, 1, 'no SMS on the final attempt');
});

test('follow-up cap stops the loop', opts, async () => {
  const lead = await makeLead({ status: 'follow_up', followUpCount: 3 });
  await run(lead, 'c-cap-1', { analysis: analysis({ score: 95 }) }, fakeSms());
  const fresh = await Lead.findById(lead._id);
  assert.equal(fresh.followUpCount, 3);
  assert.equal(fresh.nextCallAt, null);
  assert.equal((await Decision.findOne({ callId: 'c-cap-1' })).action, 'stop_follow_up_cap');
});

test('a connected call with no valid analysis is recorded as failed analysis, not guessed', opts, async () => {
  const lead = await makeLead();
  await run(lead, 'c-af-1', { analysis: null, analysisError: 'score: too big' }, fakeSms());
  const call = await Call.findOne({ callId: 'c-af-1' });
  assert.equal(call.analysisStatus, 'failed');
  assert.equal(call.analysisError, 'score: too big');
  assert.equal((await Decision.findOne({ callId: 'c-af-1' })).action, 'analysis_failed');
  assert.equal((await Lead.findById(lead._id)).nextCallAt, null);
});

test('recovers when a crash left a decision recorded but not applied', opts, async () => {
  const lead = await makeLead();
  // Simulate: decision row written, process died before updating the lead
  await Decision.create({ userId, leadId: lead._id, callId: 'c-crash-1', action: 'schedule_follow_up', leadStatus: 'follow_up',
    reason: 'x'.repeat(20), score: 70, nextCallAt: new Date('2026-03-13T06:00:00Z'), incrementFollowUp: true, applied: false });

  const r = await run(lead, 'c-crash-1', {}, fakeSms());
  assert.equal(r.duplicate, false);
  const fresh = await Lead.findById(lead._id);
  assert.equal(fresh.status, 'follow_up');
  assert.equal(fresh.followUpCount, 1);

  const again = await run(lead, 'c-crash-1', {}, fakeSms());
  assert.equal(again.duplicate, true);
  assert.equal((await Lead.findById(lead._id)).followUpCount, 1, 'resuming twice must not double count');
});

test('a late result cannot revive a lead that is already not interested', opts, async () => {
  const lead = await makeLead({ status: 'not_interested' });
  await run(lead, 'c-late-1', { analysis: analysis({ score: 99 }) }, fakeSms());
  const fresh = await Lead.findById(lead._id);
  assert.equal(fresh.status, 'not_interested');
  assert.equal(fresh.nextCallAt, null);
});
