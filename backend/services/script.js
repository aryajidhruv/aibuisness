const { z } = require('zod');

/**
 * The call script: a structured document the business fills in (or has drafted by AI) and the voice agent follows.
 * Saving a *draft* only needs the right shape; a workflow may only RUN when validateScript() says it is ready.
 */

// Placeholders the app can fill in. {{name}} is the lead's name; the rest come from the script's business info.
const ALLOWED_PLACEHOLDERS = ['name', 'firstName', 'company', 'agentName'];
const LANGUAGES = ['Hindi', 'English', 'Hinglish'];
const TONES = ['friendly', 'professional', 'casual'];

const text = (max) => z.string().max(max).default('');

const scriptSchema = z.object({
  business: z.object({
    company: text(120), offer: text(1000), agentName: text(60),
    language: z.enum(LANGUAGES).default('English'),
    tone: z.enum(TONES).default('friendly'),
  }).prefault({}),
  opening: z.object({ greeting: text(500), aiDisclosure: text(300) }).prefault({}),
  pitch: text(3000),
  questions: z.array(z.string().max(300)).max(10).default([]),
  objections: z.array(z.object({ objection: text(200), response: text(600) })).max(10).default([]),
  closing: z.object({ interested: text(600), notInterested: text(600) }).prefault({}),
  // "Never be pushy" and "stop at 'don't call me'" are always on; they are not settings.
  rules: z.object({ maxCallMinutes: z.number().int().min(1).max(30).default(5), extra: text(600) }).prefault({}),
}).prefault({});

/** Accepts anything stored (including the older {opening, pitch} shape) and returns a full script object. */
function normalizeScript(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const legacy = typeof input.opening === 'string' || (typeof input.pitch === 'string' && !input.business);
  const parsed = scriptSchema.safeParse(legacy ? {} : input);
  return parsed.success ? parsed.data : scriptSchema.parse({});
}

const PLACEHOLDER_RE = /\{\{\s*([^{}]*?)\s*\}\}/g;
const placeholdersIn = (s) => [...String(s || '').matchAll(PLACEHOLDER_RE)].map((m) => m[1]);
const AI_WORDS = /\b(ai|a\.i\.|artificial intelligence|virtual assistant|automated|digital assistant|voice assistant)\b/i;
const disclosesAI = (s) => AI_WORDS.test(String(s || ''));

// Every free-text field, with its address, for placeholder checks and rendering
function textFields(script) {
  const out = [
    ['business.offer', script.business.offer], ['opening.greeting', script.opening.greeting], ['opening.aiDisclosure', script.opening.aiDisclosure],
    ['pitch', script.pitch], ['closing.interested', script.closing.interested], ['closing.notInterested', script.closing.notInterested],
    ['rules.extra', script.rules.extra],
  ];
  script.questions.forEach((q, i) => out.push([`questions.${i}`, q]));
  script.objections.forEach((o, i) => { out.push([`objections.${i}.objection`, o.objection]); out.push([`objections.${i}.response`, o.response]); });
  return out;
}

/** @returns {{ ready: boolean, errors: {path: string, message: string}[], allowedPlaceholders: string[] }} */
function validateScript(raw) {
  const s = normalizeScript(raw);
  const errors = [];
  const need = (path, value, message) => { if (!String(value || '').trim()) errors.push({ path, message }); };

  need('business.company', s.business.company, 'Add your company name');
  need('business.offer', s.business.offer, 'Describe what you offer');
  need('business.agentName', s.business.agentName, 'Give the AI agent a name');
  need('opening.greeting', s.opening.greeting, 'Add an opening greeting');
  if (!s.opening.aiDisclosure.trim()) errors.push({ path: 'opening.aiDisclosure', message: 'Required: tell the customer they are talking to an AI assistant' });
  else if (!disclosesAI(s.opening.aiDisclosure)) errors.push({ path: 'opening.aiDisclosure', message: 'This line must say the caller is an AI assistant (for example "I am an AI assistant")' });
  need('pitch', s.pitch, 'Add the main pitch / purpose of the call');
  if (!s.questions.some((q) => q.trim())) errors.push({ path: 'questions', message: 'Add at least one question to judge interest' });
  need('closing.interested', s.closing.interested, 'Add a closing for interested customers');
  need('closing.notInterested', s.closing.notInterested, 'Add a closing for customers who are not interested');

  s.objections.forEach((o, i) => {
    if (!!o.objection.trim() !== !!o.response.trim()) errors.push({ path: `objections.${i}`, message: 'An objection needs both the objection and a response' });
  });

  for (const [path, value] of textFields(s)) {
    for (const name of placeholdersIn(value)) {
      if (!ALLOWED_PLACEHOLDERS.includes(name)) errors.push({ path, message: `Unknown placeholder {{${name}}}. Use: ${ALLOWED_PLACEHOLDERS.map((p) => `{{${p}}}`).join(', ')}` });
    }
  }
  return { ready: errors.length === 0, errors, allowedPlaceholders: ALLOWED_PLACEHOLDERS };
}

/** Fill known placeholders; unknown ones are left as typed. */
function renderTemplate(str, vars = {}) {
  return String(str || '').replace(PLACEHOLDER_RE, (whole, name) => (ALLOWED_PLACEHOLDERS.includes(name) && vars[name] != null && vars[name] !== '' ? String(vars[name]) : whole));
}

const businessVars = (s) => ({ company: s.business.company.trim(), agentName: s.business.agentName.trim() });

/** What the agent says first: greeting, then the mandatory AI disclosure. {{name}} is still open (filled per lead). */
function openingLine(raw) {
  const s = normalizeScript(raw);
  return renderTemplate(`${s.opening.greeting.trim()} ${s.opening.aiDisclosure.trim()}`.trim(), businessVars(s));
}

/** The instructions the voice AI follows. Company/agent are filled in; {{name}} stays open until each call. */
function buildSystemPrompt(raw) {
  const s = normalizeScript(raw);
  const v = businessVars(s);
  const r = (t) => renderTemplate(t, v);
  const qs = s.questions.map((q) => q.trim()).filter(Boolean);
  const objs = s.objections.filter((o) => o.objection.trim() && o.response.trim());

  return [
    `You are ${v.agentName || 'an assistant'}, an AI phone assistant calling a customer on behalf of ${v.company || 'the business'}. Your tone is ${s.business.tone}. Speak in ${s.business.language} unless the customer prefers another language.`,
    '',
    `WHAT WE OFFER: ${r(s.business.offer)}`,
    `PURPOSE OF THE CALL / PITCH: ${r(s.pitch)}`,
    '',
    'HOW THE CALL GOES:',
    '1. You have already greeted the customer and said you are an AI assistant. Never claim to be human.',
    '2. Ask if it is a good time to talk. If not, ask when to call back and confirm the time.',
    '3. Give the pitch briefly, then ask these questions one at a time, in order, to judge interest:',
    ...qs.map((q, i) => `   ${i + 1}. ${r(q)}`),
    '4. Listen to the answers. Interest means they want details, a follow-up, a visit or a quote.',
    ...(objs.length ? ['', 'OBJECTION HANDLING (use these, in your own words):', ...objs.map((o) => `- If they say "${r(o.objection)}": ${r(o.response)}`)] : []),
    '',
    `CLOSING IF INTERESTED: ${r(s.closing.interested)}`,
    `CLOSING IF NOT INTERESTED: ${r(s.closing.notInterested)}`,
    '',
    'RULES (always):',
    '- Never be pushy. Ask once about an objection at most; if they still decline, accept it and close politely.',
    '- If the customer says "don\'t call me", "stop calling", "remove my number" or similar, stop immediately, apologise, confirm you will not call again, and end the call.',
    '- Keep each turn to one or two short sentences. This is a phone call.',
    '- Use only the facts above. If asked something not covered, say you do not have that detail and offer a follow-up. Never invent prices, features or promises.',
    `- The call must not run longer than ${s.rules.maxCallMinutes} minutes; wrap up politely before that.`,
    ...(s.rules.extra.trim() ? [`- ${r(s.rules.extra)}`] : []),
  ].join('\n');
}

/** Everything a Voice Call needs from a ready script. */
function callConfigFromScript(raw) {
  const s = normalizeScript(raw);
  return { firstMessage: openingLine(s), systemPrompt: buildSystemPrompt(s), language: s.business.language, maxDurationSeconds: s.rules.maxCallMinutes * 60 };
}

const PERSONAS = ['interested', 'objection', 'not_interested'];

/**
 * A scripted, offline simulation of how the call would go (no AI, no cost): the agent follows the script's order
 * and the "customer" behaves like the chosen persona. It shows the structure of the call, not the model's wording.
 */
function simulateConversation(raw, { name = 'Asha', persona = 'interested' } = {}) {
  const s = normalizeScript(raw);
  const vars = { ...businessVars(s), name, firstName: name.split(' ')[0] };
  const r = (t) => renderTemplate(t, vars);
  const qs = s.questions.map((q) => q.trim()).filter(Boolean);
  const objs = s.objections.filter((o) => o.objection.trim() && o.response.trim());
  const turns = [];
  const ai = (t) => t && turns.push({ speaker: 'AI', text: r(t) });
  const customer = (t) => turns.push({ speaker: 'Customer', text: t });

  ai(`${s.opening.greeting} ${s.opening.aiDisclosure}`.trim());
  customer('Yes, tell me.');
  ai(`Is this a good time to talk for a minute? ${s.pitch}`);

  if (persona === 'not_interested') {
    customer("I'm not interested, thanks.");
    ai(s.closing.notInterested);
  } else {
    customer('Okay, go on.');
    qs.slice(0, 3).forEach((q, i) => {
      ai(q);
      if (persona === 'objection' && i === 0 && objs[0]) {
        customer(objs[0].objection);
        ai(objs[0].response);
        customer(i === 0 ? 'Hmm, alright, that makes sense.' : 'Yes.');
      } else {
        customer(['Yes, definitely.', 'That sounds useful.', 'Please send me the details.'][i] || 'Yes.');
      }
    });
    ai(s.closing.interested);
    customer('Great, thank you.');
  }
  return turns;
}

module.exports = {
  ALLOWED_PLACEHOLDERS, LANGUAGES, TONES, PERSONAS, scriptSchema, normalizeScript, validateScript, renderTemplate,
  openingLine, buildSystemPrompt, callConfigFromScript, simulateConversation, placeholdersIn, disclosesAI,
};
