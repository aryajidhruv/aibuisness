const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSystemPrompt, MAX_SCRIPT_CHARS } = require('../services/callPrompt');
const { createVapiCallProvider } = require('../services/providers/vapiCallProvider');

test('no script means no override: the assistant keeps its own prompt', () => {
  assert.equal(buildSystemPrompt(''), undefined);
  assert.equal(buildSystemPrompt('   \n '), undefined);
  assert.equal(buildSystemPrompt(undefined), undefined);
});

test('the prompt embeds the script and the safety rules (AI disclosure, no invented facts, opt-out)', () => {
  const p = buildSystemPrompt('We sell solar panels. 20% off this month.', { language: 'Hindi' });
  assert.match(p, /We sell solar panels\. 20% off this month\./);
  assert.match(p, /AI assistant/);
  assert.match(p, /Never invent/);
  assert.match(p, /not to be called again/);
  assert.match(p, /Speak in Hindi/);
});

test('an overlong script is cut, not rejected', () => {
  const p = buildSystemPrompt('x'.repeat(MAX_SCRIPT_CHARS + 500));
  assert.equal((p.match(/x/g) || []).length, MAX_SCRIPT_CHARS);
});

test('Vapi overrides keep the assistant\'s own model and only replace the prompt', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, body: init.body && JSON.parse(init.body) });
    if (url.includes('/assistant/')) return { ok: true, json: async () => ({ model: { provider: 'google', model: 'gemini-x', temperature: 0.3, messages: [{ role: 'system', content: 'old' }] } }) };
    return { ok: true, json: async () => ({ id: 'call_1' }) };
  };
  const p = createVapiCallProvider({ apiKey: 'k', assistantId: 'a1', phoneNumberId: 'p1', fetchImpl });
  await p.placeCall({ name: 'Asha', phone: '+919800000001' }, { systemPrompt: 'NEW PROMPT', scriptTemplate: 'Hi {{firstName}}' });
  await p.placeCall({ name: 'Ravi', phone: '+919800000002' }, { systemPrompt: 'NEW PROMPT' });

  const placed = calls.filter((c) => c.url.endsWith('/call'));
  assert.deepEqual(placed[0].body.assistantOverrides.model, { provider: 'google', model: 'gemini-x', temperature: 0.3, messages: [{ role: 'system', content: 'NEW PROMPT' }] });
  assert.equal(placed[0].body.assistantOverrides.firstMessage, 'Hi Asha');
  assert.equal(calls.filter((c) => c.url.includes('/assistant/')).length, 1, 'the assistant is fetched once and cached');
});

test('without a script, the assistant is left completely alone', async () => {
  let body;
  const fetchImpl = async (url, init) => { body = JSON.parse(init.body); return { ok: true, json: async () => ({ id: 'c' }) }; };
  await createVapiCallProvider({ apiKey: 'k', assistantId: 'a', phoneNumberId: 'p', fetchImpl }).placeCall({ name: 'A', phone: '+1' }, {});
  assert.equal(body.assistantOverrides.model, undefined);
});
