const { z } = require('zod');

// The contract every call analysis must satisfy, whoever produced it.
const analysisSchema = z.object({
  score: z.number().min(0).max(100),
  reason: z.string().trim().min(1).max(1000),
  callback_time: z.string().datetime({ offset: true }).nullable(),
  do_not_call: z.boolean(),
  language: z.string().trim().min(2).max(40),
});

const stripFences = (s) => s.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');

// Accepts an object or a JSON string (optionally wrapped in ```json fences).
// Returns { ok: true, data } or { ok: false, error }.
function parseAnalysis(raw) {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(stripFences(raw));
    } catch {
      return { ok: false, error: 'Analysis is not valid JSON' };
    }
  }
  const result = analysisSchema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    return { ok: false, error: `${issue.path.join('.') || 'analysis'}: ${issue.message}` };
  }
  return { ok: true, data: { ...result.data, score: Math.round(result.data.score) } };
}

const SYSTEM_PROMPT = `You analyze transcripts of outbound sales phone calls.
Return ONLY a JSON object with exactly these keys:
- "score": integer 0-100, how interested the customer is in buying (0 = hostile/no interest, 100 = ready to buy)
- "reason": one or two sentences explaining the score
- "callback_time": ISO 8601 timestamp WITH timezone offset if the customer asked to be called at a specific time, resolved using the current time and timezone given by the user; otherwise null
- "do_not_call": true ONLY if the customer explicitly asked not to be called again or to be removed from the list; otherwise false
- "language": the main language the customer spoke, in English (e.g. "Hindi", "English")
Do not add any other keys or any text outside the JSON.`;

/**
 * Ask an OpenAI model to analyze a transcript, then validate the result.
 * `fetchImpl` is injectable for tests.
 */
async function analyzeTranscriptWithLlm({ transcript, timezone, now = new Date(), apiKey, model = 'gpt-4o-mini', baseUrl = 'https://api.openai.com/v1', fetchImpl = fetch, retryDelayMs = 1000 }) {
  if (!apiKey) return { ok: false, error: 'No LLM API key is configured (LLM_API_KEY or OPENAI_API_KEY)' };
  if (!transcript || !transcript.trim()) return { ok: false, error: 'Empty transcript' };

  const request = () =>
    fetchImpl(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: `Current time: ${now.toISOString()}\nCustomer timezone: ${timezone}\n\nTranscript:\n${transcript.slice(0, 20000)}` },
        ],
      }),
    });

  // Retry once on network errors, rate limits and 5xx; other 4xx (bad key, bad request) will not improve.
  let res;
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, retryDelayMs));
    try {
      res = await request();
    } catch (err) {
      lastError = `LLM request failed: ${err.message}`;
      res = null;
      continue;
    }
    if (res.status === 429 || res.status >= 500) { lastError = `LLM responded ${res.status}`; continue; }
    break;
  }
  if (!res) return { ok: false, error: lastError };

  if (!res.ok) return { ok: false, error: `LLM responded ${res.status}` };
  const body = await res.json().catch(() => null);
  const content = body?.choices?.[0]?.message?.content;
  if (!content) return { ok: false, error: 'LLM returned no content' };
  return parseAnalysis(content);
}

module.exports = { analysisSchema, parseAnalysis, analyzeTranscriptWithLlm };
