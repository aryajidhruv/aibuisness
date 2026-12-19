// Needs MongoDB. Run with: TEST_MONGO_URI=mongodb://127.0.0.1:27017/calliq_test npm test
// The last test also needs Redis: TEST_REDIS_URL=redis://127.0.0.1:6379
// The queue test must run on its own private queue, never the real "calls" queue a dev server may be consuming.
// config/env.js is validated once at import time, so these have to be set before ANY other require.
if (process.env.TEST_REDIS_URL) {
  Object.assign(process.env, {
    REDIS_URL: process.env.TEST_REDIS_URL,
    QUEUE_NAME: `test-${process.pid}-${Date.now()}`,
    SWEEP_INTERVAL_MS: '1000',
    LOG_LEVEL: process.env.LOG_LEVEL || 'silent',
  });
}
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { testDbUri } = require('./helpers/db');
const MONGO = testDbUri(process.env.TEST_MONGO_URI, 'queue');
const REDIS = process.env.TEST_REDIS_URL;
const dbOpts = { skip: MONGO ? false : 'set TEST_MONGO_URI to run database tests' };
const redisOpts = { skip: MONGO && REDIS ? false : 'set TEST_MONGO_URI and TEST_REDIS_URL to run queue tests' };

const Lead = require('../Models/lead');
const Call = require('../Models/call');
const Decision = require('../Models/decision');
const Campaign = require('../Models/campaign');
const NotInterested = require('../Models/notInterested');
const { processDial } = require('../queue/dialProcessor');
const { sweepDueLeads } = require('../queue/sweeper');
const { processCompletedCall } = require('../services/callPipeline');

const userId = new mongoose.Types.ObjectId();
const NOW = new Date('2026-03-10T06:00:00Z'); // 11:30 IST
let seq = 0;
const makeLead = (o = {}) =>
  Lead.create({ userId, name: 'Asha', phone: `+9197000${String(10000 + seq++)}`, timezone: 'Asia/Kolkata', status: 'new', ...o });

function fakeProvider({ failTimes = 0 } = {}) {
  const calls = [];
  let failures = 0;
  return {
    name: 'mock', calls,
    async placeCall(lead, options) {
      if (failures < failTimes) { failures += 1; throw new Error('provider down'); }
      calls.push({ phone: lead.phone, options });
      return { providerCallId: `pc-${calls.length}-${lead.phone}` };
    },
  };
}
const completed = [];
const onCompleted = async (input) => {
  completed.push(input);
  return processCompletedCall({ ...input, analysis: null }, { smsProvider: { send: async () => ({ id: 's' }) }, now: NOW });
};
const job = (lead, { attemptsMade = 0, attempts = 3, id = `j-${lead._id}` } = {}) => ({ id, data: { leadId: String(lead._id), userId: String(userId) }, attemptsMade, opts: { attempts } });
const deps = (provider, extra = {}) => ({ provider, onCompleted, rules: undefined, enforceHours: true, now: () => NOW, ...extra });

test.before(async () => {
  if (!MONGO) return;
  await mongoose.connect(MONGO);
  await Promise.all([Lead, Call, Decision, Campaign, NotInterested].map((m) => m.init()));
});
test.after(async () => { if (MONGO) { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); } });

// ---------------- dial processor ----------------
test('dials a callable lead, records the call id, counts the attempt, clears nextCallAt', dbOpts, async () => {
  const lead = await makeLead({ status: 'follow_up', nextCallAt: new Date(NOW.getTime() - 1000), followUpCount: 1 });
  const provider = fakeProvider();
  assert.deepEqual(await processDial(job(lead), deps(provider)), { called: `pc-1-${lead.phone}` });

  const fresh = await Lead.findById(lead._id);
  assert.equal(fresh.attempts, 1);
  assert.equal(fresh.nextCallAt, null);
  assert.equal(fresh.status, 'follow_up', 'a follow-up stays a follow-up until the result decides otherwise');
  assert.equal(fresh.lastCallStatus, 'queued');
  assert.equal(fresh.lastCallId, `pc-1-${lead.phone}`);
});

test('uses the original campaign script for follow-up calls', dbOpts, async () => {
  const campaign = await Campaign.create({ userId, scriptTemplate: 'Hi {{firstName}}', systemPrompt: 'Be brief', language: 'Hindi' });
  const lead = await makeLead({ campaignId: campaign._id });
  const provider = fakeProvider();
  await processDial(job(lead), deps(provider));
  assert.equal(provider.calls[0].options.scriptTemplate, 'Hi {{firstName}}');
  assert.equal(provider.calls[0].options.language, 'Hindi');
});

test('two jobs racing for one lead place exactly one call', dbOpts, async () => {
  const lead = await makeLead();
  const provider = fakeProvider();
  const results = await Promise.all(Array.from({ length: 6 }, (_, i) => processDial(job(lead, { id: `race-${i}` }), deps(provider))));
  assert.equal(provider.calls.length, 1);
  assert.equal(results.filter((r) => r.called).length, 1);
  assert.equal((await Lead.findById(lead._id)).attempts, 1);
});

test('never dials someone who opted out meanwhile, and clears their schedule', dbOpts, async () => {
  const lead = await makeLead({ status: 'not_interested', nextCallAt: new Date(NOW.getTime() - 1000) });
  const provider = fakeProvider();
  assert.deepEqual(await processDial(job(lead), deps(provider)), { skipped: 'not_interested' });
  assert.equal(provider.calls.length, 0);
  assert.equal((await Lead.findById(lead._id)).nextCallAt, null);
});

test('outside calling hours: does not dial, reschedules to the next window', dbOpts, async () => {
  const night = new Date('2026-03-10T16:00:00Z'); // 21:30 IST
  const lead = await makeLead({ status: 'follow_up', nextCallAt: new Date(night.getTime() - 1000) });
  const provider = fakeProvider();
  const r = await processDial(job(lead), deps(provider, { now: () => night }));
  assert.equal(r.skipped, 'outside_calling_hours');
  assert.equal(provider.calls.length, 0);
  assert.equal((await Lead.findById(lead._id)).nextCallAt.toISOString(), '2026-03-11T04:30:00.000Z');
});

test('provider error on a non-final attempt: releases the claim and rethrows so BullMQ retries', dbOpts, async () => {
  const lead = await makeLead();
  const provider = fakeProvider({ failTimes: 1 });
  await assert.rejects(processDial(job(lead, { attemptsMade: 0 }), deps(provider)), /provider down/);
  const mid = await Lead.findById(lead._id);
  assert.equal(mid.attempts, 0, 'a failed placement is not a call attempt yet');
  assert.equal(mid.lastCallStatus, 'failed');

  // the retry succeeds: the released claim lets it through
  assert.ok((await processDial(job(lead, { attemptsMade: 1 }), deps(provider))).called);
  assert.equal((await Lead.findById(lead._id)).attempts, 1);
});

test('retries exhausted: counts one failed attempt and the rules schedule a retry (no endless loop)', dbOpts, async () => {
  const lead = await makeLead();
  const provider = fakeProvider({ failTimes: 99 });
  const r = await processDial(job(lead, { attemptsMade: 2, attempts: 3 }), deps(provider));
  assert.match(r.failed, /provider down/);

  const fresh = await Lead.findById(lead._id);
  assert.equal(fresh.attempts, 1);
  assert.equal(fresh.status, 'contacted');
  assert.equal(fresh.nextCallAt.getTime() - NOW.getTime(), 86400000, 'retry tomorrow');
  const d = await Decision.findOne({ leadId: lead._id });
  assert.equal(d.action, 'retry_later');
  assert.equal(d.smsText, null, 'no SMS for a technical failure');
});

test('after the 3rd permanent failure the lead is unreachable, not retried forever', dbOpts, async () => {
  const lead = await makeLead({ attempts: 2, status: 'contacted' });
  await processDial(job(lead, { attemptsMade: 2, attempts: 3, id: 'final' }), deps(fakeProvider({ failTimes: 99 })));
  const fresh = await Lead.findById(lead._id);
  assert.equal(fresh.attempts, 3);
  assert.equal(fresh.status, 'unreachable');
  assert.equal(fresh.nextCallAt, null);
});

test('a missing lead is a clean skip, not a crash', dbOpts, async () => {
  const ghost = { _id: new mongoose.Types.ObjectId() };
  assert.deepEqual(await processDial(job(ghost), deps(fakeProvider())), { skipped: 'lead_not_found' });
});

// ---------------- sweeper ----------------
function fakeQueue() {
  const added = [];
  return { added, addBulk: async (jobs) => { added.push(...jobs); } };
}

test('sweeper queues only leads that are due and still active', dbOpts, async () => {
  const past = new Date(NOW.getTime() - 60000);
  const future = new Date(NOW.getTime() + 3600000);
  const due1 = await makeLead({ status: 'follow_up', nextCallAt: past });
  const due2 = await makeLead({ status: 'contacted', nextCallAt: past });
  await makeLead({ status: 'follow_up', nextCallAt: future }); // not due yet
  await makeLead({ status: 'new', nextCallAt: null });
  await makeLead({ status: 'not_interested', nextCallAt: past }); // suppressed
  await makeLead({ status: 'unreachable', nextCallAt: past });

  const queue = fakeQueue();
  const r = await sweepDueLeads({ queue, now: NOW });
  const ids = queue.added.map((j) => j.data.leadId);
  assert.ok(ids.includes(String(due1._id)) && ids.includes(String(due2._id)));
  assert.equal(r.due, queue.added.length);
  for (const j of queue.added) assert.equal(j.name, 'dial');
});

test('sweeper job ids are stable per (lead, nextCallAt) so repeated sweeps cannot double-queue', dbOpts, async () => {
  const lead = await makeLead({ status: 'follow_up', nextCallAt: new Date(NOW.getTime() - 5000) });
  const a = fakeQueue(); const b = fakeQueue();
  await sweepDueLeads({ queue: a, now: NOW });
  await sweepDueLeads({ queue: b, now: new Date(NOW.getTime() + 1000) });
  const idOf = (q) => q.added.find((j) => j.data.leadId === String(lead._id)).opts.jobId;
  assert.equal(idOf(a), idOf(b));
  assert.ok(!idOf(a).includes(':'), 'BullMQ job ids cannot contain colons');
});

test('sweeper unsticks calls that never reported back, without inventing a decision', dbOpts, async () => {
  const stuck = await makeLead({ status: 'contacted', lastCallStatus: 'queued', lastCalledAt: new Date(NOW.getTime() - 31 * 60000) });
  const recent = await makeLead({ status: 'contacted', lastCallStatus: 'queued', lastCalledAt: new Date(NOW.getTime() - 5 * 60000) });
  const r = await sweepDueLeads({ queue: fakeQueue(), now: NOW });
  assert.ok(r.staleReset >= 1);
  assert.equal((await Lead.findById(stuck._id)).lastCallStatus, 'failed');
  assert.equal((await Lead.findById(recent._id)).lastCallStatus, 'queued');
  assert.equal(await Decision.countDocuments({ leadId: stuck._id }), 0);
});

// ---------------- real Redis + real worker ----------------
test('end to end: a due follow-up is picked up by the sweeper, dialed by a real worker and decided', redisOpts, async () => {
  // config requires these to exist; the values are irrelevant to this test
  for (const [k, v] of Object.entries({ MONGO_URI: MONGO, JWT_SECRET: 'x'.repeat(20), CLIENT_URL: 'http://localhost:5173', PUBLIC_BASE_URL: 'http://localhost:5001',
    GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'x', GOOGLE_CALLBACK_URL: 'http://localhost:5001/cb' })) process.env[k] ??= v;
  const config = require('../config/env');
  assert.match(config.QUEUE_NAME, /^test-/, 'test must not use a real queue');
  const { startWorker } = require('../queue/worker');
  const { getQueue, closeQueue } = require('../queue');
  const logger = require('../lib/logger');

  const lead = await makeLead({ status: 'follow_up', nextCallAt: new Date(Date.now() - 1000), attempts: 1, followUpCount: 1 });
  const provider = fakeProvider();
  const real = { ...deps(provider), now: undefined, enforceHours: false, logger };
  const { close } = startWorker({ provider, onCompleted: real.onCompleted, rules: undefined, enforceHours: false, logger });

  try {
    const deadline = Date.now() + 10000;
    let fresh;
    while (Date.now() < deadline) {
      fresh = await Lead.findById(lead._id);
      if (fresh.lastCallId) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(fresh.lastCallId, 'worker should have dialed the due lead');
    assert.equal(provider.calls.filter((c) => c.phone === lead.phone).length, 1, 'exactly one call');
    assert.equal(fresh.nextCallAt, null);
    assert.equal(fresh.attempts, 2);
    await new Promise((r) => setTimeout(r, 2500)); // several more sweeps must not dial again
    assert.equal(provider.calls.filter((c) => c.phone === lead.phone).length, 1, 'later sweeps must not re-dial');
  } finally {
    await close();
    await getQueue().obliterate({ force: true }).catch(() => {});
    await closeQueue();
  }
});
