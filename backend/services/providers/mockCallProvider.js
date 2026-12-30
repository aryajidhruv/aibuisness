const crypto = require('crypto');

const iso = (daysAhead, hourUtc) => {
  const d = new Date(Date.now() + daysAhead * 86400000);
  d.setUTCHours(hourUtc, 0, 0, 0);
  return d.toISOString();
};

// Each scenario is a believable conversation plus the analysis an LLM would produce for it.
const SCENARIOS = {
  hot_lead: (n) => ({
    outcome: 'connected',
    transcript: `AI: Hi ${n}, this is an AI assistant calling from CallIQ. Do you have a minute?\nCustomer: Yes, tell me more.\nAI: We help businesses automate follow-ups.\nCustomer: That's exactly what we need. Please send a quote, I'd like to start this week.`,
    analysis: { score: 92, reason: 'Customer is ready to start this week and asked for a quote', callback_time: null, do_not_call: false, language: 'English' },
  }),
  interested_callback: (n) => ({
    outcome: 'connected',
    transcript: `AI: Hi ${n}, this is an AI assistant calling from CallIQ.\nCustomer: I'm interested but I'm driving. Can you call me day after tomorrow at 4 pm?\nAI: Of course, I'll call then.`,
    analysis: { score: 74, reason: 'Interested, asked for a callback at a specific time', callback_time: iso(2, 10), do_not_call: false, language: 'English' },
  }),
  lukewarm: (n) => ({
    outcome: 'connected',
    transcript: `AI: Hi ${n}, this is an AI assistant calling from CallIQ.\nCustomer: Hmm, maybe. We already use something else. Send me something and I'll look.`,
    analysis: { score: 45, reason: 'Some curiosity but already has a solution', callback_time: null, do_not_call: false, language: 'English' },
  }),
  not_interested: (n) => ({
    outcome: 'connected',
    transcript: `AI: Hi ${n}, this is an AI assistant calling from CallIQ.\nCustomer: Not interested, thanks.`,
    analysis: { score: 12, reason: 'Politely declined', callback_time: null, do_not_call: false, language: 'English' },
  }),
  do_not_call: (n) => ({
    outcome: 'connected',
    transcript: `AI: Hi ${n}, this is an AI assistant calling from CallIQ.\nCustomer: Stop calling me. Remove my number from your list.`,
    analysis: { score: 5, reason: 'Customer explicitly asked to be removed from the call list', callback_time: null, do_not_call: true, language: 'English' },
  }),
  no_answer: () => ({ outcome: 'no_answer', endedReason: 'customer-did-not-answer' }),
  busy: () => ({ outcome: 'busy', endedReason: 'customer-busy' }),
  voicemail: () => ({ outcome: 'voicemail', endedReason: 'voicemail' }),
};

const SCENARIO_NAMES = Object.keys(SCENARIOS);

// Same phone -> same scenario, so demos are repeatable
function pickScenario(phone) {
  const hash = crypto.createHash('sha1').update(phone).digest()[0];
  return SCENARIO_NAMES[hash % SCENARIO_NAMES.length];
}

/**
 * Simulated telephony: no network, no cost. After a short delay it reports a finished call
 * through `onCompleted`, exactly like the real webhook does.
 *   placeCall(lead, { scenario? }) -> Promise<{ providerCallId }>
 */
function createMockCallProvider({ onCompleted, delayMs = 1500, logger } = {}) {
  return {
    name: 'mock',
    async placeCall(lead, options = {}) {
      const scenarioName = SCENARIOS[options.scenario] ? options.scenario : pickScenario(lead.phone);
      const providerCallId = `mock_${crypto.randomUUID()}`;
      const result = SCENARIOS[scenarioName](lead.name);

      setTimeout(async () => {
        try {
          const connected = result.outcome === 'connected';
          await onCompleted({
            userId: lead.userId, leadId: lead._id, callId: providerCallId, provider: 'mock', outcome: result.outcome,
            endedReason: result.endedReason || 'customer-ended-call',
            duration: connected ? 20 + (providerCallId.charCodeAt(5) % 40) : 0,
            transcript: result.transcript, summary: result.analysis?.reason,
            rawAnalysis: result.analysis, // goes through the same validation as a real LLM result
          });
        } catch (err) {
          logger?.error({ err, providerCallId }, 'Mock call completion failed');
        }
      }, Math.max(delayMs, 300)).unref();

      logger?.info({ scenario: scenarioName, providerCallId }, 'MOCK call placed');
      return { providerCallId };
    },
    // Simulated calls finish on their own a moment later; there is nothing to hang up
    async endCall() {},
  };
}

module.exports = { createMockCallProvider, SCENARIO_NAMES, pickScenario };
