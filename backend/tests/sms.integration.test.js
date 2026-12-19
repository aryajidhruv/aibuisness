// Needs MongoDB: TEST_MONGO_URI=mongodb://127.0.0.1:27017/calliq_test npm test
process.env.TWILIO_AUTH_TOKEN = 'sms-test-token';
process.env.PUBLIC_BASE_URL = 'https://api.example.com';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const mongoose = require('mongoose');
const twilio = require('twilio');

const { testDbUri } = require('./helpers/db');
const URI = testDbUri(process.env.TEST_MONGO_URI, 'sms');
const opts = { skip: URI ? false : 'set TEST_MONGO_URI to run database tests' };

const Lead = require('../Models/lead');
const Decision = require('../Models/decision');
const NotInterested = require('../Models/notInterested');
const { applyDecision } = require('../services/callPipeline');

const userId = new mongoose.Types.ObjectId();
let server, base;

test.before(async () => {
  if (!URI) return;
  await mongoose.connect(URI);
  await Promise.all([Lead, Decision, NotInterested].map((m) => m.init()));
  const app = express();
  app.use((req, _res, next) => { req.log = { info() {}, warn() {} }; next(); });
  app.use('/api/sms', require('../routes/sms'));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  if (!URI) return;
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

async function post(path, params, { sign = true, token = process.env.TWILIO_AUTH_TOKEN } = {}) {
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (sign) headers['X-Twilio-Signature'] = twilio.getExpectedTwilioSignature(token, `https://api.example.com/api/sms${path}`, params);
  return fetch(`${base}/api/sms${path}`, { method: 'POST', headers, body: new URLSearchParams(params) });
}

let seq = 0;
const makeLead = (o = {}) => Lead.create({ userId, name: 'Ravi', phone: `+9197000${10000 + seq++}`, timezone: 'Asia/Kolkata', status: 'sms_sent', ...o });
const makeDecision = (lead, smsId) =>
  Decision.create({ userId, leadId: lead._id, callId: `d-${smsId}`, action: 'send_sms', leadStatus: 'sms_sent', reason: 'r', smsText: 't', smsStatus: 'sent', smsId, applied: true });

test('rejects unsigned, wrongly signed and tampered requests', opts, async () => {
  const p = { MessageSid: 'SMx', MessageStatus: 'delivered' };
  assert.equal((await post('/twilio-status', p, { sign: false })).status, 403);
  assert.equal((await post('/twilio-status', p, { token: 'wrong' })).status, 403);
  const sig = twilio.getExpectedTwilioSignature(process.env.TWILIO_AUTH_TOKEN, 'https://api.example.com/api/sms/twilio-status', p);
  const res = await fetch(`${base}/api/sms/twilio-status`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': sig },
    body: new URLSearchParams({ ...p, MessageStatus: 'failed' }),
  });
  assert.equal(res.status, 403);
});

test('delivery status updates the decision and never moves backwards', opts, async () => {
  const lead = await makeLead();
  await makeDecision(lead, 'SM_mono');
  const send = (status, extra = {}) => post('/twilio-status', { MessageSid: 'SM_mono', MessageStatus: status, ...extra });

  assert.equal((await send('delivered')).status, 204);
  assert.equal((await Decision.findOne({ smsId: 'SM_mono' })).smsDeliveryStatus, 'delivered');
  await send('sent'); // a late, older callback
  assert.equal((await Decision.findOne({ smsId: 'SM_mono' })).smsDeliveryStatus, 'delivered');
  await send('delivered'); // duplicate
  assert.equal((await Decision.findOne({ smsId: 'SM_mono' })).smsDeliveryStatus, 'delivered');
});

test('records the error code of an undelivered message; unknown sids are acknowledged', opts, async () => {
  const lead = await makeLead();
  await makeDecision(lead, 'SM_fail');
  await post('/twilio-status', { MessageSid: 'SM_fail', MessageStatus: 'undelivered', ErrorCode: '30007' });
  const d = await Decision.findOne({ smsId: 'SM_fail' });
  assert.deepEqual([d.smsDeliveryStatus, d.smsErrorCode], ['undelivered', 30007]);
  assert.equal((await post('/twilio-status', { MessageSid: 'SM_nope', MessageStatus: 'sent' })).status, 204);
});

test('a STOP reply suppresses the number for every business that has it, and returns empty TwiML', opts, async () => {
  const other = new mongoose.Types.ObjectId();
  const phone = '+919700099999';
  const a = await makeLead({ phone, status: 'follow_up', nextCallAt: new Date() });
  const b = await Lead.create({ userId: other, name: 'Ravi', phone, timezone: 'Asia/Kolkata', status: 'new' });
  const bystander = await makeLead();

  const res = await post('/twilio-inbound', { From: phone, Body: ' Stop ' });
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<Response><\/Response>/);

  for (const l of [a, b]) {
    const fresh = await Lead.findById(l._id);
    assert.equal(fresh.status, 'not_interested');
    assert.equal(fresh.nextCallAt, null);
    assert.equal((await NotInterested.findOne({ leadId: l._id })).doNotCall, true);
  }
  assert.equal((await Lead.findById(bystander._id)).status, 'sms_sent');
});

test('an ordinary reply changes nothing', opts, async () => {
  const lead = await makeLead({ phone: '+919700088888' });
  await post('/twilio-inbound', { From: lead.phone, Body: 'Please call me tomorrow' });
  assert.equal((await Lead.findById(lead._id)).status, 'sms_sent');
});

test('Twilio error 21610 on send suppresses the lead permanently', opts, async () => {
  const lead = await makeLead({ status: 'contacted' });
  const smsProvider = { send: async () => { throw Object.assign(new Error('opted out'), { code: 21610 }); } };
  const r = await applyDecision({
    userId, lead, key: 'k-21610', decision: { action: 'send_sms', leadStatus: 'sms_sent', reason: 'mid score', smsText: 'hi' }, smsProvider,
  });
  assert.equal(r.decision.smsStatus, 'failed');
  assert.equal(r.decision.smsErrorCode, 21610);
  assert.equal((await Lead.findById(lead._id)).status, 'not_interested');
  assert.equal((await NotInterested.findOne({ leadId: lead._id })).doNotCall, true);
});
