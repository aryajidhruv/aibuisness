const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { testDbUri } = require('./helpers/db');
const URI = testDbUri(process.env.TEST_MONGO_URI, 'dash');
const opts = { skip: URI ? false : 'set TEST_MONGO_URI to run database tests' };

const Lead = require('../Models/lead');
const Call = require('../Models/call');
const Decision = require('../Models/decision');
const NotInterested = require('../Models/notInterested');
const { buildStats } = require('../routes/dashboard');

test.before(async () => { if (URI) await mongoose.connect(URI); });
test.after(async () => { if (URI) { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); } });

test('stats count only this user and compute the rates correctly', opts, async () => {
  const me = new mongoose.Types.ObjectId();
  const other = new mongoose.Types.ObjectId();
  let n = 0;
  const lead = (u, o) => Lead.create({ userId: u, name: `L${n}`, phone: `+9196000${10000 + n++}`, timezone: 'Asia/Kolkata', ...o });
  const call = (u, l, o) => Call.create({ userId: u, leadId: l._id, callId: `c${n++}`, provider: 'mock', outcome: 'connected', ...o });

  const a = await lead(me, { status: 'follow_up', nextCallAt: new Date('2026-04-01T05:00:00Z'), followUpCount: 1 });
  const b = await lead(me, { status: 'sms_sent' });
  const c = await lead(me, { status: 'not_interested' });
  const d = await lead(me, { status: 'unreachable' });
  const x = await lead(other, { status: 'follow_up', nextCallAt: new Date() });

  await call(me, a, { score: 85 });
  await call(me, b, { score: 45 });
  await call(me, c, { score: 10 });
  await call(me, d, { outcome: 'no_answer' });
  await call(other, x, { score: 99 });
  await NotInterested.create({ userId: me, leadId: c._id, phone: c.phone, reason: 'low', score: 10 });
  await Decision.create({ userId: me, leadId: b._id, callId: 'dec1', action: 'send_sms', leadStatus: 'sms_sent', reason: 'mid', smsText: 'hi', smsStatus: 'sent' });

  const s = await buildStats(me);
  assert.equal(s.totalLeads, 4);
  assert.equal(s.totalCalls, 4);
  assert.equal(s.connected, 3);
  assert.equal(s.notReached, 1);
  assert.equal(s.scored, 3);
  assert.equal(s.interested, 1);
  assert.equal(s.interestedRate, 33);
  assert.equal(s.averageScore, 47); // (85+45+10)/3
  assert.equal(s.followUpsScheduled, 1);
  assert.equal(s.smsSent, 1);
  assert.equal(s.notInterestedCount, 1);
  assert.equal(s.unreachable, 1);
  assert.equal(s.upcomingFollowUps.length, 1);
  assert.equal(s.notInterested[0].phone, c.phone);
  assert.equal(s.recentCalls.length, 4);
});

test('a brand-new user gets zeros, not errors', opts, async () => {
  const s = await buildStats(new mongoose.Types.ObjectId());
  assert.equal(s.totalCalls, 0);
  assert.equal(s.interestedRate, 0);
  assert.equal(s.averageScore, null);
  assert.deepEqual(s.upcomingFollowUps, []);
});
