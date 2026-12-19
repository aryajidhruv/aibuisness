const test = require('node:test');
const assert = require('node:assert/strict');
const { validScript } = require('./helpers/script');
const S = require('../services/script');

test('a complete script is ready; an empty one lists what is missing', () => {
  assert.deepEqual(S.validateScript(validScript()).errors, []);
  assert.equal(S.validateScript(validScript()).ready, true);
  const empty = S.validateScript({});
  assert.equal(empty.ready, false);
  const paths = empty.errors.map((e) => e.path);
  for (const p of ['business.company', 'business.offer', 'business.agentName', 'opening.greeting', 'opening.aiDisclosure', 'pitch', 'questions', 'closing.interested', 'closing.notInterested']) assert.ok(paths.includes(p), p);
});

test('the AI disclosure line is mandatory and must actually say it is an AI', () => {
  const bad = S.validateScript(validScript({ opening: { greeting: 'Hello', aiDisclosure: 'Calling about solar.' } }));
  assert.equal(bad.ready, false);
  assert.match(bad.errors.find((e) => e.path === 'opening.aiDisclosure').message, /AI assistant/);
  for (const ok of ['I am an AI assistant.', 'This is a virtual assistant calling.', 'You are speaking with an automated assistant.']) {
    assert.equal(S.validateScript(validScript({ opening: { greeting: 'Hello', aiDisclosure: ok } })).ready, true, ok);
  }
  assert.equal(S.disclosesAI('We said no mail'), false); // "ai" inside a word does not count
});

test('unknown placeholders are errors and name the field', () => {
  const r = S.validateScript(validScript({ pitch: 'Dear {{customer}}, we offer {{ company }} deals' }));
  assert.equal(r.ready, false);
  const e = r.errors.find((x) => x.path === 'pitch');
  assert.match(e.message, /\{\{customer\}\}/);
  assert.equal(r.errors.filter((x) => x.path === 'pitch').length, 1, '{{ company }} with spaces is fine');
  assert.deepEqual(S.validateScript(validScript()).allowedPlaceholders, S.ALLOWED_PLACEHOLDERS);
});

test('an objection needs both halves; blank questions do not count', () => {
  assert.equal(S.validateScript(validScript({ objections: [{ objection: 'too expensive', response: '' }] })).ready, false);
  assert.equal(S.validateScript(validScript({ questions: ['', '  '] })).ready, false);
  assert.equal(S.validateScript(validScript({ questions: ['', 'Real question?'] })).ready, true);
});

test('rendering fills known placeholders and leaves unknown ones visible', () => {
  assert.equal(S.renderTemplate('Hi {{name}} from {{company}} {{nope}}', { name: 'Asha', company: 'SolarMax' }), 'Hi Asha from SolarMax {{nope}}');
  assert.equal(S.renderTemplate('Hi {{name}}', {}), 'Hi {{name}}', 'a missing value is not replaced with "undefined"');
});

test('opening line = greeting + disclosure, company and agent filled in, name left for each lead', () => {
  assert.equal(S.openingLine(validScript()), 'Hi {{name}}, this is Riya from SolarMax. I am an AI assistant.');
});

test('the prompt carries the business info, ordered questions, objections, closings and the fixed rules', () => {
  const p = S.buildSystemPrompt(validScript());
  assert.match(p, /You are Riya, an AI phone assistant calling a customer on behalf of SolarMax/);
  assert.match(p, /1\. Do you pay more than 3000[\s\S]*2\. Do you own your home/);
  assert.match(p, /If they say "too expensive": Most customers recover/);
  assert.match(p, /CLOSING IF INTERESTED: Great, we will call you/);
  assert.match(p, /CLOSING IF NOT INTERESTED: Thank you for your time/);
  assert.match(p, /Never be pushy/);
  assert.match(p, /don't call me/);
  assert.match(p, /must not run longer than 5 minutes/);
  assert.match(p, /Never invent prices/);
});

test('older {opening, pitch} scripts are treated as missing, not as valid', () => {
  assert.equal(S.validateScript({ opening: 'Hi', pitch: 'We sell things' }).ready, false);
  assert.equal(S.normalizeScript({ opening: 'Hi', pitch: 'We sell things' }).pitch, '');
});

test('callConfigFromScript gives the dialer everything it needs', () => {
  const c = S.callConfigFromScript(validScript({ rules: { maxCallMinutes: 3, extra: '' }, business: { ...validScript().business, language: 'Hindi' } }));
  assert.equal(c.maxDurationSeconds, 180);
  assert.equal(c.language, 'Hindi');
  assert.match(c.firstMessage, /AI assistant/);
});

test('the mock conversation follows the script and the persona, with the lead\'s name filled in', () => {
  const t = S.simulateConversation(validScript(), { name: 'Asha', persona: 'interested' });
  assert.match(t[0].text, /^Hi Asha, this is Riya from SolarMax\. I am an AI assistant\./);
  assert.ok(t.some((x) => x.speaker === 'AI' && /Do you pay more than 3000/.test(x.text)));
  assert.match(t[t.length - 2].text, /free site visit/);

  const obj = S.simulateConversation(validScript(), { persona: 'objection' });
  assert.ok(obj.some((x) => x.speaker === 'Customer' && x.text === 'too expensive'));
  assert.ok(obj.some((x) => x.speaker === 'AI' && /recover the cost/.test(x.text)));

  const no = S.simulateConversation(validScript(), { persona: 'not_interested' });
  assert.match(no[no.length - 1].text, /Thank you for your time/);
  assert.ok(!no.some((x) => /Do you pay/.test(x.text)));
});
