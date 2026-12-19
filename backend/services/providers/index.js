const config = require('../../config/env');
const logger = require('../../lib/logger');
const { createMockCallProvider } = require('./mockCallProvider');
const { createVapiCallProvider } = require('./vapiCallProvider');
const { createMockSmsProvider } = require('./mockSmsProvider');
const { createTwilioSmsProvider } = require('./twilioSmsProvider');
const { processCompletedCall } = require('../callPipeline');
const { parseAnalysis, analyzeTranscriptWithLlm } = require('../callAnalysis');
const Lead = require('../../Models/lead');
const { enqueueBulk, dialJobId } = require('../../queue');

const rules = Object.freeze({
  maxFollowUps: config.MAX_FOLLOW_UPS,
  maxAttempts: config.MAX_CALL_ATTEMPTS,
  callingStartHour: config.CALLING_START_HOUR,
  callingEndHour: config.CALLING_END_HOUR,
});

const smsProvider =
  config.SMS_PROVIDER === 'twilio'
    ? createTwilioSmsProvider({
        accountSid: config.TWILIO_ACCOUNT_SID,
        authToken: config.TWILIO_AUTH_TOKEN,
        from: config.TWILIO_FROM_NUMBER,
        messagingServiceSid: config.TWILIO_MESSAGING_SERVICE_SID,
        statusCallbackUrl: `${config.PUBLIC_BASE_URL.replace(/\/$/, '')}/api/sms/twilio-status`,
        logger,
      })
    : createMockSmsProvider({ logger });

if (config.TELEPHONY_PROVIDER === 'vapi' && !(config.LLM_API_KEY || config.OPENAI_API_KEY)) {
  logger.warn('TELEPHONY_PROVIDER=vapi but no LLM key (LLM_API_KEY / OPENAI_API_KEY) is set: connected calls cannot be scored unless Vapi returns structured data');
}

/**
 * Entry point for every finished call, real or simulated. It resolves the analysis
 * (validating whatever the provider or the LLM gave us) and runs the decision pipeline.
 */
async function handleCallCompleted(input) {
  let analysis = null;
  let analysisError;

  if (input.outcome === 'connected') {
    // Prefer an analysis supplied with the call; otherwise ask the LLM about the transcript.
    let result = input.rawAnalysis
      ? parseAnalysis(input.rawAnalysis)
      : await analyzeTranscriptWithLlm({
          transcript: input.transcript,
          timezone: (await Lead.findById(input.leadId).select('timezone'))?.timezone ?? config.DEFAULT_TIMEZONE,
          apiKey: config.LLM_API_KEY || config.OPENAI_API_KEY,
          baseUrl: config.LLM_BASE_URL,
          model: config.LLM_MODEL,
        });
    if (result.ok) analysis = result.data;
    else {
      analysisError = result.error;
      logger.warn({ callId: input.callId, analysisError }, 'Call analysis unavailable');
    }
  }

  // A call placed by a workflow run is only recorded: the workflow's nodes decide what happens next.
  // Every other call (campaign, scheduled follow-up) is decided by the rules engine.
  const placedBy = await Lead.findById(input.leadId).select('lastCallRunId').lean();
  const recordOnly = Boolean(placedBy?.lastCallRunId);

  return processCompletedCall({ ...input, analysis, analysisError }, { smsProvider, rules, logger, recordOnly });
}

const callProvider =
  config.TELEPHONY_PROVIDER === 'vapi'
    ? createVapiCallProvider({
        apiKey: config.VAPI_API_KEY,
        assistantId: config.VAPI_ASSISTANT_ID,
        phoneNumberId: config.VAPI_PHONE_NUMBER_ID,
      })
    : createMockCallProvider({ onCompleted: handleCallCompleted, delayMs: config.MOCK_CALL_DELAY_MS, logger });

// Real calls always respect calling hours. The mock skips them (so demos work at any time) unless told not to.
const enforceHours = config.TELEPHONY_PROVIDER === 'vapi' || config.ENFORCE_CALLING_HOURS_IN_MOCK;

// Everything a workflow run needs from the outside world
const workflowDeps = {
  smsProvider,
  rules,
  enforceHours,
  callTimeoutMs: config.WORKFLOW_CALL_TIMEOUT_MS,
  pollMs: 1000,
  dialLeads: (leadIds, { runId, nodeId, userId }) =>
    enqueueBulk(leadIds.map((leadId) => ({
      name: 'dial',
      data: { leadId, userId, runId },
      opts: { jobId: dialJobId('wf', leadId, `${runId}-${nodeId}`) },
    }))),
};

module.exports = { smsProvider, callProvider, handleCallCompleted, rules, enforceHours, workflowDeps };
