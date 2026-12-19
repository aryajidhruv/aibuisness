const test = require('node:test');
const assert = require('node:assert/strict');
const twilio = require('twilio'); // dev-only: an independent implementation to check ours against
const { computeSignature, isValidSignature } = require('../lib/twilioSignature');
const { createTwilioSmsProvider } = require('../services/providers/twilioSmsProvider');

const TOKEN = 'test-auth-token-123';
const URL_ = 'https://api.example.com/api/sms/twilio-status?x=1';
const PARAMS = { MessageSid: 'SM123', MessageStatus: 'delivered', To: '+919876543210', From: '+15005550006', Body: 'héllo wörld' };

test('our signature matches Twilio\'s own library byte for byte', () => {
  assert.equal(computeSignature(TOKEN, URL_, PARAMS), twilio.getExpectedTwilioSignature(TOKEN, URL_, PARAMS));
  assert.equal(computeSignature(TOKEN, URL_, {}), twilio.getExpectedTwilioSignature(TOKEN, URL_, {}));
});

test('accepts a genuine signature and agrees with the library validator', () => {
  const sig = twilio.getExpectedTwilioSignature(TOKEN, URL_, PARAMS);
  assert.equal(isValidSignature(TOKEN, sig, URL_, PARAMS), true);
  assert.equal(twilio.validateRequest(TOKEN, sig, URL_, PARAMS), true);
});

test('rejects tampering: params, url, token, missing or garbage signature', () => {
  const sig = twilio.getExpectedTwilioSignature(TOKEN, URL_, PARAMS);
  assert.equal(isValidSignature(TOKEN, sig, URL_, { ...PARAMS, MessageStatus: 'failed' }), false);
  assert.equal(isValidSignature(TOKEN, sig, URL_.replace('x=1', 'x=2'), PARAMS), false);
  assert.equal(isValidSignature('other-token', sig, URL_, PARAMS), false);
  assert.equal(isValidSignature(TOKEN, undefined, URL_, PARAMS), false);
  assert.equal(isValidSignature(TOKEN, 'short', URL_, PARAMS), false);
  assert.equal(isValidSignature('', sig, URL_, PARAMS), false);
});

// ---------------- provider ----------------
const okFetch = (capture) => async (url, init) => { capture.url = url; capture.init = init; return { ok: true, status: 201, json: async () => ({ sid: 'SMabc' }) }; };
const errFetch = (status, body) => async () => ({ ok: false, status, json: async () => body });
const make = (fetchImpl, extra = {}) => createTwilioSmsProvider({ accountSid: 'ACxyz', authToken: 'tok', from: '+15005550006', fetchImpl, ...extra });

test('posts a correct Messages request and returns the message SID', async () => {
  const seen = {};
  const r = await make(okFetch(seen), { statusCallbackUrl: 'https://api.example.com/api/sms/twilio-status' }).send({ to: '+919876543210', body: 'Hi' });
  assert.equal(r.id, 'SMabc');
  assert.equal(seen.url, 'https://api.twilio.com/2010-04-01/Accounts/ACxyz/Messages.json');
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.headers.Authorization, `Basic ${Buffer.from('ACxyz:tok').toString('base64')}`);
  const form = new URLSearchParams(seen.init.body);
  assert.equal(form.get('To'), '+919876543210');
  assert.equal(form.get('From'), '+15005550006');
  assert.equal(form.get('Body'), 'Hi');
  assert.equal(form.get('StatusCallback'), 'https://api.example.com/api/sms/twilio-status');
});

test('a messaging service replaces the From number', async () => {
  const seen = {};
  await make(okFetch(seen), { from: undefined, messagingServiceSid: 'MG123' }).send({ to: '+1', body: 'x' });
  const form = new URLSearchParams(seen.init.body);
  assert.equal(form.get('MessagingServiceSid'), 'MG123');
  assert.equal(form.has('From'), false);
});

test('needs a sender', () => {
  assert.throws(() => createTwilioSmsProvider({ accountSid: 'a', authToken: 'b' }), /TWILIO_FROM_NUMBER/);
});

test('translates well-known Twilio errors into actionable messages and keeps the code', async () => {
  await assert.rejects(make(errFetch(400, { code: 21608, message: 'raw' })).send({ to: '+1', body: 'x' }),
    (e) => e.code === 21608 && /verify/i.test(e.message) && /trial/i.test(e.message));
  await assert.rejects(make(errFetch(400, { code: 21610, message: 'raw' })).send({ to: '+1', body: 'x' }), (e) => e.code === 21610 && /opted out/.test(e.message));
  await assert.rejects(make(errFetch(500, {})).send({ to: '+1', body: 'x' }), /Twilio responded 500/);
});

test('network failures are marked transient', async () => {
  await assert.rejects(make(async () => { throw new Error('ECONNRESET'); }).send({ to: '+1', body: 'x' }), (e) => e.transient === true && /ECONNRESET/.test(e.message));
});
