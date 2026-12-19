const { scriptSchema, normalizeScript, disclosesAI, ALLOWED_PLACEHOLDERS, LANGUAGES, TONES } = require('./script');

const STANDARD_DISCLOSURE = 'I am an AI assistant calling on behalf of {{company}}.';

const businessOf = (b = {}) => ({
  company: String(b.company || '').trim().slice(0, 120),
  offer: String(b.offer || '').trim().slice(0, 1000),
  agentName: String(b.agentName || '').trim().slice(0, 60),
  language: LANGUAGES.includes(b.language) ? b.language : 'English',
  tone: TONES.includes(b.tone) ? b.tone : 'friendly',
});

function buildPrompt(b) {
  return `Draft a phone-call script for an AI voice agent. Business details (from the business owner):
- Company: ${b.company}
- What they offer: ${b.offer}
- Agent name: ${b.agentName}
- Language: ${b.language}
- Tone: ${b.tone}

Write the script in ${b.language}. Return ONLY a JSON object, no commentary, with exactly this shape:
{
  "opening": { "greeting": string, "aiDisclosure": string },
  "pitch": string,
  "questions": [string, ...],
  "objections": [ { "objection": string, "response": string }, ... ],
  "closing": { "interested": string, "notInterested": string },
  "rules": { "maxCallMinutes": number, "extra": string }
}
Requirements:
- "aiDisclosure" must clearly say the caller is an AI assistant.
- "pitch": 2-4 short sentences explaining the purpose of the call, using only the details above. Do not invent prices, discounts or claims.
- "questions": 3-5 short questions, in order, that reveal whether the customer is interested.
- "objections": 3-4 common ones such as "too expensive" and "not now", each with a polite, non-pushy response.
- "closing.interested": offer a follow-up (a callback or a visit). "closing.notInterested": a polite goodbye.
- "maxCallMinutes": an integer between 2 and 10.
- You may use only these placeholders: ${ALLOWED_PLACEHOLDERS.map((p) => `{{${p}}}`).join(', ')}. Address the customer as {{name}}.
- Keep every sentence short enough to speak naturally.`;
}

// Models sometimes wrap JSON in prose or code fences
function extractJson(textBlock) {
  const t = String(textBlock || '').trim();
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : t;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('The AI did not return a script');
  return JSON.parse(candidate.slice(start, end + 1));
}

async function callAnthropic({ apiKey, model, prompt, fetchImpl }) {
  const res = await fetchImpl('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal: AbortSignal.timeout(60000),
    headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 3000, messages: [{ role: 'user', content: prompt }] }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error?.message || `Claude responded ${res.status}`);
  return (body.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
}

async function callOpenAiCompatible({ apiKey, baseUrl, model, prompt, fetchImpl }) {
  const res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(60000),
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, temperature: 0.4, response_format: { type: 'json_object' }, messages: [{ role: 'user', content: prompt }] }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error?.message || `The AI service responded ${res.status}`);
  return body?.choices?.[0]?.message?.content || '';
}

/**
 * Draft every script section from the business info. Uses Claude when ANTHROPIC_API_KEY is set; otherwise the
 * configured scoring model (Gemini / OpenAI-compatible). Only the business details the user typed are sent.
 * Throws an Error with a user-safe message on failure.
 */
async function generateScript(business, { anthropic, llm, fetchImpl = fetch } = {}) {
  const b = businessOf(business);
  if (!b.company || !b.offer || !b.agentName) throw Object.assign(new Error('Fill in company name, what you offer, and the agent name first'), { status: 400 });

  const prompt = buildPrompt(b);
  let raw;
  if (anthropic?.apiKey) raw = await callAnthropic({ ...anthropic, prompt, fetchImpl });
  else if (llm?.apiKey) raw = await callOpenAiCompatible({ ...llm, prompt, fetchImpl });
  else throw Object.assign(new Error('AI drafting is not configured: set ANTHROPIC_API_KEY (or an LLM key) on the server'), { status: 503 });

  let draft;
  try { draft = extractJson(raw); } catch { throw Object.assign(new Error('The AI returned something that is not a script. Try again.'), { status: 502 }); }

  const parsed = scriptSchema.safeParse({ ...draft, business: b });
  if (!parsed.success) throw Object.assign(new Error('The AI returned an incomplete script. Try again.'), { status: 502 });

  const script = normalizeScript(parsed.data);
  // The disclosure is mandatory: never ship a draft without it
  if (!disclosesAI(script.opening.aiDisclosure)) script.opening.aiDisclosure = STANDARD_DISCLOSURE;
  script.rules.maxCallMinutes = Math.min(10, Math.max(2, script.rules.maxCallMinutes));
  return script;
}

module.exports = { generateScript, extractJson, STANDARD_DISCLOSURE };
