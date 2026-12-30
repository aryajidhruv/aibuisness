const { renderTemplate } = require('../script');
// Real outbound calls through Vapi.
//   placeCall(lead, { scriptTemplate, systemPrompt, language }) -> Promise<{ providerCallId }>
// The finished call arrives later on the /vapi-webhook route.
function createVapiCallProvider({ apiKey, assistantId, phoneNumberId, fetchImpl = fetch }) {
  // The assistant's own model (provider, model name, settings). Overriding the prompt must not switch models.
  let assistantModel;
  async function getAssistantModel() {
    if (assistantModel !== undefined) return assistantModel;
    try {
      const res = await fetchImpl(`https://api.vapi.ai/assistant/${assistantId}`, { signal: AbortSignal.timeout(10000), headers: { Authorization: `Bearer ${apiKey}` } });
      const data = await res.json();
      assistantModel = res.ok && data.model ? data.model : null;
    } catch {
      assistantModel = null;
    }
    return assistantModel;
  }

  return {
    name: 'vapi',
    async placeCall(lead, { scriptTemplate, systemPrompt: promptTemplate, language, maxDurationSeconds } = {}) {
      const fill = (t) => (t ? renderTemplate(t, { name: lead.name, firstName: String(lead.name || '').split(' ')[0] }) : t);
      const systemPrompt = fill(promptTemplate);
      const base = systemPrompt ? await getAssistantModel() : null;
      const firstMessage = fill(scriptTemplate) || undefined;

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
            ...(maxDurationSeconds ? { maxDurationSeconds } : {}),
            ...(systemPrompt
              ? { model: { ...(base || { provider: 'openai', model: 'gpt-4o-mini' }), messages: [{ role: 'system', content: systemPrompt }] } }
              : {}),
            variableValues: { firstName: lead.name, language: language || 'Hindi' },
          },
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Vapi responded ${res.status}`);
      return { providerCallId: data.id };
    },

    // Hang up a live call: Vapi ends it when we POST an end-call command to the call's controlUrl.
    // Quietly does nothing if the call is not live any more. The normal end-of-call webhook still arrives afterwards.
    async endCall(callId) {
      const res = await fetchImpl(`https://api.vapi.ai/call/${encodeURIComponent(callId)}`, {
        signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      const call = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(call.message || `Vapi responded ${res.status}`);
      const url = call.monitor?.controlUrl;
      if (!url || !['queued', 'ringing', 'in-progress'].includes(call.status)) return;
      await fetchImpl(url, { method: 'POST', signal: AbortSignal.timeout(15000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'end-call' }) });
    },

    // Used by the reconciler when a webhook never arrived
    async fetchCall(callId) {
      const res = await fetchImpl(`https://api.vapi.ai/call/${encodeURIComponent(callId)}`, {
        signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || `Vapi responded ${res.status}`);
      return data;
    },
  };
}

// Map Vapi's endedReason onto our outcomes (values: https://docs.vapi.ai/calls/call-ended-reason)
function outcomeFromVapi(endedReason = '', { duration = 0, transcript = '' } = {}) {
  const r = String(endedReason).toLowerCase();
  if (r.includes('voicemail')) return 'voicemail';
  if (r.includes('busy')) return 'busy';
  if (r.includes('did-not-answer') || r.includes('no-answer')) return 'no_answer';
  // The line never connected, or the call died technically before anyone spoke
  if (/failed-to-connect|sip-gateway|invalid-(number|destination)|twilio-failed/.test(r) && !transcript) return 'failed';
  const technical = ['error', 'failed', 'timeout', 'unreachable', 'invalid', 'misconfigured', 'rejected', 'blocked'];
  if (!transcript && duration < 3 && technical.some((t) => r.includes(t))) return 'failed';
  // Silence timeout with no words exchanged = nobody was really there
  if (r.includes('silence-timed-out') && !transcript) return 'no_answer';
  return 'connected';
}

/**
 * Turn a Vapi call into the input of handleCallCompleted. Vapi's docs show two payload shapes
 * (transcript/recording at the top level, or under `artifact`), so every field is read defensively.
 * Works for both the end-of-call-report webhook (`message`) and GET /call/{id} (the call itself).
 *
 * @param {object} message  webhook `message`, or a call object
 * @param {object} lead     the lead this call belongs to
 */
function completionFromVapi(message, lead) {
  const call = message.call && typeof message.call === 'object' ? message.call : message;
  const artifact = message.artifact || call.artifact || {};
  const analysis = message.analysis || call.analysis || {};
  const endedReason = message.endedReason || call.endedReason;

  const startedAt = message.startedAt || call.startedAt;
  const endedAt = message.endedAt || call.endedAt;
  const duration = Number.isFinite(message.durationSeconds)
    ? Math.round(message.durationSeconds)
    : startedAt && endedAt ? Math.max(0, Math.round((new Date(endedAt) - new Date(startedAt)) / 1000)) : 0;

  const transcript = [message.transcript, artifact.transcript, call.transcript].find((t) => typeof t === 'string' && t.trim()) || '';
  const recordingUrl = message.recordingUrl || artifact.recordingUrl || artifact.recording?.mono?.combinedUrl || call.recordingUrl || undefined;
  const summary = message.summary || analysis.summary || call.summary || undefined;
  const structured = analysis.structuredData;

  return {
    userId: lead.userId,
    leadId: lead._id,
    callId: call.id,
    provider: 'vapi',
    outcome: outcomeFromVapi(endedReason, { duration, transcript }),
    endedReason,
    duration,
    transcript,
    recordingUrl,
    summary,
    // Only trust a structured payload that actually has our fields; otherwise we analyze the transcript ourselves
    rawAnalysis: structured && typeof structured === 'object' && 'score' in structured ? structured : undefined,
  };
}

module.exports = { createVapiCallProvider, outcomeFromVapi, completionFromVapi };
