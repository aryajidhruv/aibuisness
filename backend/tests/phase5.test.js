const test = require('node:test');
const assert = require('node:assert/strict');
const { completionFromVapi, outcomeFromVapi } = require('../services/providers/vapiCallProvider');
const { analyzeTranscriptWithLlm } = require('../services/callAnalysis');

const lead = { _id: 'L1', userId: 'U1' };

test('completionFromVapi reads the nested artifact shape', () => {
  const c = completionFromVapi({
    type: 'end-of-call-report', endedReason: 'customer-ended-call',
    call: { id: 'c1', startedAt: '2026-01-01T10:00:00Z', endedAt: '2026-01-01T10:01:30Z' },
    artifact: { transcript: 'AI: hi\nUser: yes', recordingUrl: 'https://rec/1.wav' },
    analysis: { summary: 'Interested', structuredData: { score: 80, reason: 'x', callback_time: null, do_not_call: false, language: 'English' } },
  }, lead);
  assert.equal(c.callId, 'c1');
  assert.equal(c.outcome, 'connected');
  assert.equal(c.duration, 90);
  assert.equal(c.transcript, 'AI: hi\nUser: yes');
  assert.equal(c.recordingUrl, 'https://rec/1.wav');
  assert.equal(c.summary, 'Interested');
  assert.equal(c.rawAnalysis.score, 80);
});

test('completionFromVapi reads the flat top-level shape', () => {
  const c = completionFromVapi({ endedReason: 'assistant-ended-call', transcript: 'hello', recordingUrl: 'u', summary: 's', call: { id: 'c2' } }, lead);
  assert.deepEqual([c.callId, c.transcript, c.recordingUrl, c.summary, c.rawAnalysis], ['c2', 'hello', 'u', 's', undefined]);
});

test('completionFromVapi handles a bare call object (GET /call/{id}) and ignores foreign structuredData', () => {
  const c = completionFromVapi({ id: 'c3', status: 'ended', endedReason: 'customer-did-not-answer', analysis: { structuredData: { foo: 1 } } }, lead);
  assert.equal(c.callId, 'c3');
  assert.equal(c.outcome, 'no_answer');
  assert.equal(c.rawAnalysis, undefined);
  assert.equal(c.transcript, '');
});

test('outcomeFromVapi covers the documented ended reasons', () => {
  assert.equal(outcomeFromVapi('customer-busy'), 'busy');
  assert.equal(outcomeFromVapi('voicemail'), 'voicemail');
  assert.equal(outcomeFromVapi('customer-did-not-answer'), 'no_answer');
  assert.equal(outcomeFromVapi('twilio-failed-to-connect-call'), 'failed');
  assert.equal(outcomeFromVapi('silence-timed-out'), 'no_answer');
  assert.equal(outcomeFromVapi('silence-timed-out', { transcript: 'AI: hello\nUser: hi' }), 'connected');
  assert.equal(outcomeFromVapi('customer-ended-call', { transcript: 'x' }), 'connected');
});

test('LLM analysis retries a 429 once, then succeeds', async () => {
  let n = 0;
  const good = JSON.stringify({ score: 70, reason: 'ok', callback_time: null, do_not_call: false, language: 'English' });
  const fetchImpl = async () => (++n === 1
    ? { ok: false, status: 429, json: async () => ({}) }
    : { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: good } }] }) });
  const r = await analyzeTranscriptWithLlm({ transcript: 'hi', timezone: 'Asia/Kolkata', apiKey: 'k', fetchImpl, retryDelayMs: 1 });
  assert.equal(r.ok, true);
  assert.equal(n, 2);
});

test('LLM analysis does not retry a 401 and gives up after two failures', async () => {
  let n = 0;
  const bad = (status) => async () => { n++; return { ok: false, status, json: async () => ({}) }; };
  let r = await analyzeTranscriptWithLlm({ transcript: 'hi', timezone: 'UTC', apiKey: 'k', fetchImpl: bad(401), retryDelayMs: 1 });
  assert.equal(r.ok, false); assert.equal(n, 1);
  n = 0;
  r = await analyzeTranscriptWithLlm({ transcript: 'hi', timezone: 'UTC', apiKey: 'k', fetchImpl: bad(503), retryDelayMs: 1 });
  assert.equal(r.ok, false); assert.equal(n, 2); assert.match(r.error, /503/);
});

// ---- reconciler (needs MongoDB) ----
const mongoose = require('mongoose');
const { testDbUri } = require('./helpers/db');
const URI = testDbUri(process.env.TEST_MONGO_URI, 'reconcile');
const opts = { skip: URI ? false : 'set TEST_MONGO_URI to run database tests' };

test('reconciler finishes calls whose webhook never arrived, and only those that have ended', opts, async () => {
  const Lead = require('../Models/lead');
  const { reconcileOpenCalls } = require('../queue/sweeper');
  await mongoose.connect(URI);
  try {
    const NOW = new Date('2026-03-10T06:00:00Z');
    const old = new Date(NOW.getTime() - 10 * 60 * 1000);
    const mk = (n, o) => Lead.create({ userId: new mongoose.Types.ObjectId(), name: n, phone: `+91970001${n.length}${Math.random().toString().slice(2, 6)}`, timezone: 'Asia/Kolkata', status: 'contacted', lastCallStatus: 'in-progress', lastCalledAt: old, ...o });
    const ended = await mk('ended', { lastCallId: 'vc-ended' });
    const running = await mk('running', { lastCallId: 'vc-running' });
    const fresh = await mk('fresh', { lastCallId: 'vc-fresh', lastCalledAt: new Date(NOW.getTime() - 30 * 1000) });

    const asked = [];
    const provider = { fetchCall: async (id) => { asked.push(id); return id === 'vc-ended' ? { id, status: 'ended', endedReason: 'customer-busy' } : { id, status: 'in-progress' }; } };
    const completed = [];
    const n = await reconcileOpenCalls({ provider, onCompleted: async (c) => completed.push(c), now: NOW });

    assert.equal(n, 1);
    assert.deepEqual(asked.sort(), ['vc-ended', 'vc-running']); // the fresh call is left alone
    assert.equal(completed[0].callId, 'vc-ended');
    assert.equal(completed[0].outcome, 'busy');
    assert.equal(String(completed[0].leadId), String(ended._id));
    void running; void fresh;

    // a provider failure must not break the sweep
    const boom = { fetchCall: async () => { throw new Error('vapi down'); } };
    assert.equal(await reconcileOpenCalls({ provider: boom, onCompleted: async () => {}, now: NOW }), 0);
    // providers without fetchCall (mock) are skipped
    assert.equal(await reconcileOpenCalls({ provider: {}, onCompleted: async () => {}, now: NOW }), 0);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});

test('LLM analysis can target another OpenAI-compatible API (e.g. Gemini) with its own model', async () => {
  const seen = {};
  const good = JSON.stringify({ score: 70, reason: 'ok', callback_time: null, do_not_call: false, language: 'English' });
  const fetchImpl = async (url, init) => { seen.url = url; seen.body = JSON.parse(init.body); seen.auth = init.headers.Authorization; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: good } }] }) }; };
  const r = await analyzeTranscriptWithLlm({
    transcript: 'hi', timezone: 'UTC', apiKey: 'gem-key', fetchImpl,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/', model: 'some-gemini-model',
  });
  assert.equal(r.ok, true);
  assert.equal(seen.url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(seen.body.model, 'some-gemini-model');
  assert.equal(seen.auth, 'Bearer gem-key');
});
