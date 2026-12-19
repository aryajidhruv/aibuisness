const test = require('node:test');
const assert = require('node:assert/strict');
const { parseAnalysis, analyzeTranscriptWithLlm } = require('../services/callAnalysis');

const valid = { score: 72, reason: 'Wants a demo', callback_time: null, do_not_call: false, language: 'Hindi' };

test('accepts a valid analysis object', () => {
  assert.deepEqual(parseAnalysis(valid), { ok: true, data: valid });
});

test('accepts JSON strings, including markdown-fenced ones', () => {
  assert.equal(parseAnalysis(JSON.stringify(valid)).ok, true);
  assert.equal(parseAnalysis('```json\n' + JSON.stringify(valid) + '\n```').ok, true);
});

test('accepts an ISO callback_time with offset', () => {
  const r = parseAnalysis({ ...valid, callback_time: '2026-03-12T16:00:00+05:30' });
  assert.equal(r.ok, true);
});

test('rounds fractional scores', () => {
  assert.equal(parseAnalysis({ ...valid, score: 59.6 }).data.score, 60);
});

test('rejects every kind of malformed analysis', () => {
  const bad = [
    null, 'not json', '{"score":', [],
    { ...valid, score: 101 },
    { ...valid, score: -1 },
    { ...valid, score: '80' },
    { ...valid, reason: '' },
    { ...valid, callback_time: 'tomorrow 5pm' },
    { ...valid, callback_time: '2026-03-12T16:00:00' }, // no offset
    { ...valid, do_not_call: 'false' },
    { ...valid, language: '' },
    (({ language, ...rest }) => rest)(valid), // missing key
  ];
  for (const b of bad) assert.equal(parseAnalysis(b).ok, false, `should reject ${JSON.stringify(b)}`);
});

test('strips unexpected keys instead of passing them through', () => {
  const r = parseAnalysis({ ...valid, confidence: 0.9 });
  assert.equal(r.ok, true);
  assert.equal('confidence' in r.data, false);
});

const fakeFetch = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });
const llm = (fetchImpl, extra = {}) => analyzeTranscriptWithLlm({ transcript: 'Customer: yes interested', timezone: 'Asia/Kolkata', apiKey: 'k', fetchImpl, ...extra });

test('LLM path: parses and validates the model output', async () => {
  const r = await llm(fakeFetch(200, { choices: [{ message: { content: JSON.stringify(valid) } }] }));
  assert.deepEqual(r, { ok: true, data: valid });
});

test('LLM path: invalid model output is reported, never trusted', async () => {
  const r = await llm(fakeFetch(200, { choices: [{ message: { content: '{"score": 500}' } }] }));
  assert.equal(r.ok, false);
});

test('LLM path: handles HTTP errors, network errors, missing key and empty transcript', async () => {
  assert.equal((await llm(fakeFetch(500, {}))).ok, false);
  assert.equal((await llm(async () => { throw new Error('boom'); })).ok, false);
  assert.match((await llm(fakeFetch(200, {}), { apiKey: '' })).error, /OPENAI_API_KEY/);
  assert.match((await llm(fakeFetch(200, {}), { transcript: '  ' })).error, /Empty transcript/);
});

test('LLM path: sends current time and timezone so relative callbacks can be resolved', async () => {
  let sent;
  await llm(async (url, init) => { sent = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({}) }; },
    { now: new Date('2026-03-10T06:00:00Z') });
  assert.match(sent.messages[1].content, /2026-03-10T06:00:00.000Z/);
  assert.match(sent.messages[1].content, /Asia\/Kolkata/);
  assert.equal(sent.model, 'gpt-4o-mini');
  assert.equal(sent.temperature, 0);
});
