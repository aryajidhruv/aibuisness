// Real outbound calls through Vapi.
//   placeCall(lead, { scriptTemplate, systemPrompt, language }) -> Promise<{ providerCallId }>
// The finished call arrives later on the /vapi-webhook route.
function createVapiCallProvider({ apiKey, assistantId, phoneNumberId, fetchImpl = fetch }) {
  return {
    name: 'vapi',
    async placeCall(lead, { scriptTemplate, systemPrompt, language } = {}) {
      const firstMessage = scriptTemplate ? scriptTemplate.replace(/\{\{firstName\}\}/g, lead.name) : undefined;

      const res = await fetchImpl('https://api.vapi.ai/call', {
        method: 'POST',
        signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assistantId,
          phoneNumberId,
          customer: { number: lead.phone, name: lead.name },
          assistantOverrides: {
            ...(firstMessage ? { firstMessage } : {}),
            ...(systemPrompt
              ? { model: { provider: 'openai', model: 'gpt-4o-mini', messages: [{ role: 'system', content: systemPrompt }] } }
              : {}),
            variableValues: { firstName: lead.name, language: language || 'Hindi' },
          },
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Vapi responded ${res.status}`);
      return { providerCallId: data.id };
    },
  };
}

// Map Vapi's endedReason onto our outcomes
function outcomeFromVapi(endedReason = '', { duration = 0, transcript = '' } = {}) {
  const r = String(endedReason).toLowerCase();
  if (r.includes('voicemail')) return 'voicemail';
  if (r.includes('busy')) return 'busy';
  if (r.includes('did-not-answer') || r.includes('no-answer')) return 'no_answer';
  const technical = ['error', 'failed', 'timeout', 'unreachable', 'invalid', 'misconfigured', 'rejected', 'blocked'];
  if (!transcript && duration < 3 && technical.some((t) => r.includes(t))) return 'failed';
  return 'connected';
}

module.exports = { createVapiCallProvider, outcomeFromVapi };
