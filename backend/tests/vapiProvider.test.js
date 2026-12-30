const test = require('node:test');
const assert = require('node:assert/strict');
const { createVapiCallProvider } = require('../services/providers/vapiCallProvider');

test('Vapi overrides keep the assistant\'s own model and only replace the prompt', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: init.body && JSON.parse(init.body) });
    if (url.includes('/assistant/')) return { ok: true, json: async () => ({ model: { provider: 'google', model: 'gemini-x', temperature: 0.3, messages: [{ role: 'system', content: 'old' }] } }) };
    return { ok: true, json: async () => ({ id: 'call_1' }) };
  };
  const p = createVapiCallProvider({ apiKey: 'k', assistantId: 'a1', phoneNumberId: 'p1', fetchImpl });
  await p.placeCall({ name: 'Asha', phone: '+919800000001' }, { systemPrompt: 'NEW PROMPT for {{name}}', scriptTemplate: 'Hi {{name}}', maxDurationSeconds: 240 });
  await p.placeCall({ name: 'Ravi', phone: '+919800000002' }, { systemPrompt: 'NEW PROMPT for {{name}}' });

  const placed = calls.filter((c) => c.url.endsWith('/call'));
  assert.deepEqual(placed[0].body.assistantOverrides.model, { provider: 'google', model: 'gemini-x', temperature: 0.3, messages: [{ role: 'system', content: 'NEW PROMPT for Asha' }] });
  assert.equal(placed[0].body.assistantOverrides.firstMessage, 'Hi Asha', '{{name}} is filled per lead');
  assert.equal(placed[0].body.assistantOverrides.maxDurationSeconds, 240);
  assert.equal(placed[1].body.assistantOverrides.model.messages[0].content, 'NEW PROMPT for Ravi');
  assert.equal(calls.filter((c) => c.url.includes('/assistant/')).length, 1, 'the assistant is fetched once and cached');
});

test('without a script, the assistant is left completely alone', async () => {
  let body;
  const fetchImpl = async (url, init) => { body = JSON.parse(init.body); return { ok: true, json: async () => ({ id: 'c' }) }; };
  await createVapiCallProvider({ apiKey: 'k', assistantId: 'a', phoneNumberId: 'p', fetchImpl }).placeCall({ name: 'A', phone: '+1' }, {});
  assert.equal(body.assistantOverrides.model, undefined);
});

test('endCall sends end-call to a live call\'s controlUrl, and does nothing for a call that already ended', async () => {
  const posts = [];
  const live = { 'call-live': { status: 'in-progress', monitor: { controlUrl: 'https://control.example/live' } }, 'call-done': { status: 'ended', monitor: { controlUrl: 'https://control.example/done' } } };
  const fetchImpl = async (url, init = {}) => {
    if (init.method === 'POST') { posts.push({ url, body: JSON.parse(init.body) }); return { ok: true, json: async () => ({}) }; }
    return { ok: true, json: async () => live[decodeURIComponent(url.split('/call/')[1])] };
  };
  const p = createVapiCallProvider({ apiKey: 'k', assistantId: 'a', phoneNumberId: 'p', fetchImpl });
  await p.endCall('call-live');
  await p.endCall('call-done');
  assert.deepEqual(posts, [{ url: 'https://control.example/live', body: { type: 'end-call' } }]);
});
