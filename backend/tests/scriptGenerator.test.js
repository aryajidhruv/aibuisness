const test = require('node:test');
const assert = require('node:assert/strict');
const { generateScript, extractJson, STANDARD_DISCLOSURE } = require('../services/scriptGenerator');
const { validateScript } = require('../services/script');

const business = { company: 'SolarMax', offer: 'Rooftop solar panels', agentName: 'Riya', language: 'English', tone: 'professional' };
const draft = {
  opening: { greeting: 'Hi {{name}}, this is {{agentName}} from {{company}}.', aiDisclosure: 'I am an AI assistant.' },
  pitch: 'We help you cut your electricity bill with rooftop solar.',
  questions: ['Do you own your home?', 'What is your monthly bill?', 'Would a free site visit help?'],
  objections: [{ objection: 'too expensive', response: 'There is no obligation for the visit.' }, { objection: 'not now', response: 'When is a better time?' }],
  closing: { interested: 'We will call to book your visit.', notInterested: 'Thank you, goodbye.' },
  rules: { maxCallMinutes: 4, extra: '' },
};
const claudeReply = (obj) => async () => ({ ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] }) });

test('drafts every section with Claude and the result is a ready script', async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, init, body: JSON.parse(init.body) }; return claudeReply(draft)(); };
  const s = await generateScript(business, { anthropic: { apiKey: 'sk-ant-x', model: 'm1' }, fetchImpl });
  assert.equal(seen.url, 'https://api.anthropic.com/v1/messages');
  assert.equal(seen.init.headers['x-api-key'], 'sk-ant-x');
  assert.equal(seen.body.model, 'm1');
  assert.match(seen.body.messages[0].content, /Company: SolarMax/);
  assert.equal(s.business.company, 'SolarMax', 'business info is the user\'s, not the model\'s');
  assert.equal(validateScript(s).ready, true);
});

test('only the business details are sent, nothing else', async () => {
  let prompt;
  await generateScript({ ...business, secret: 'hunter2', phone: '+919999999999' }, { anthropic: { apiKey: 'k', model: 'm' }, fetchImpl: async (u, i) => { prompt = JSON.parse(i.body).messages[0].content; return claudeReply(draft)(); } });
  assert.doesNotMatch(prompt, /hunter2|\+919999999999/);
});

test('falls back to the configured OpenAI-compatible model (Gemini) when there is no Claude key', async () => {
  let seen;
  const fetchImpl = async (url, init) => { seen = { url, body: JSON.parse(init.body) }; return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify(draft) } }] }) }; };
  const s = await generateScript(business, { llm: { apiKey: 'g', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/', model: 'gemini-flash-latest' }, fetchImpl });
  assert.equal(seen.url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
  assert.equal(validateScript(s).ready, true);
});

test('a missing AI disclosure is replaced with the standard one, never shipped without it', async () => {
  const s = await generateScript(business, { anthropic: { apiKey: 'k', model: 'm' }, fetchImpl: claudeReply({ ...draft, opening: { greeting: 'Hello', aiDisclosure: 'Calling about solar.' } }) });
  assert.equal(s.opening.aiDisclosure, STANDARD_DISCLOSURE);
  assert.equal(validateScript(s).ready, true);
});

test('JSON wrapped in prose or code fences is accepted', async () => {
  assert.deepEqual(extractJson('Here you go:\n```json\n{"a":1}\n```\nEnjoy'), { a: 1 });
  assert.deepEqual(extractJson('{"a":2}'), { a: 2 });
  assert.throws(() => extractJson('no json here'));
});

test('clear, user-safe errors: missing info, no key, API failure, garbage reply', async () => {
  const ok = { anthropic: { apiKey: 'k', model: 'm' } };
  await assert.rejects(generateScript({ company: 'X' }, { ...ok, fetchImpl: claudeReply(draft) }), (e) => e.status === 400 && /Fill in company/.test(e.message));
  await assert.rejects(generateScript(business, { fetchImpl: claudeReply(draft) }), (e) => e.status === 503 && /not configured/.test(e.message));
  await assert.rejects(generateScript(business, { ...ok, fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({ error: { message: 'rate limited' } }) }) }), /rate limited/);
  await assert.rejects(generateScript(business, { ...ok, fetchImpl: claudeReply('sorry, I cannot') }), (e) => e.status === 502);
});
