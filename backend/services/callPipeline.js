const Lead = require('../Models/lead');
const Call = require('../Models/call');
const Decision = require('../Models/decision');
const NotInterested = require('../Models/notInterested');
const { decideNextStep, DEFAULT_RULES } = require('./rulesEngine');

const isDuplicateKey = (err) => err?.code === 11000;

// Lead field changes for a decision. Pure: easy to reason about and to test.
function leadChangesFor(decision, key, lastCallStatus) {
  const set = { status: decision.leadStatus, lastProcessedCallId: key };
  if (!decision.keepSchedule) set.nextCallAt = decision.nextCallAt;
  if (lastCallStatus) set.lastCallStatus = lastCallStatus;
  if (decision.score !== null && decision.score !== undefined) set.score = decision.score;
  return { $set: set, ...(decision.incrementFollowUp && { $inc: { followUpCount: 1 } }) };
}

/**
 * Record a finished call. First writer wins; retries leave it untouched.
 * `lead` supplies the denormalised name/phone.
 */
async function recordCall(call, lead) {
  const { userId, leadId, callId, outcome, analysis = null } = call;
  const connected = outcome === 'connected';

  await Call.updateOne(
    { callId },
    {
      $setOnInsert: {
        userId, leadId, callId, provider: call.provider, customerName: lead.name, phone: lead.phone,
        outcome, status: connected ? 'called' : 'failed',
        endedReason: call.endedReason, duration: call.duration, transcript: call.transcript,
        recordingUrl: call.recordingUrl, summary: call.summary,
        score: analysis?.score ?? null, reason: analysis?.reason,
        callbackTime: analysis?.callback_time ? new Date(analysis.callback_time) : null,
        doNotCall: analysis?.do_not_call ?? false, language: analysis?.language,
        analysisStatus: !connected ? 'not_applicable' : analysis ? 'ok' : 'failed',
        analysisError: analysis ? undefined : call.analysisError,
      },
    },
    { upsert: true }
  ).catch((err) => { if (!isDuplicateKey(err)) throw err; });
}

/**
 * Apply one decision to a lead, exactly once.
 *   claim the decision (unique key) -> update the lead -> suppression list -> SMS.
 * The same key applied twice (webhook retry, racing deliveries, crash + resume) has the effect of once.
 *
 * @param {object} p
 * @param {string} p.key       idempotency key (unique per decision)
 * @param {object} p.decision  { action, leadStatus, reason, score, nextCallAt, smsText, doNotCall, incrementFollowUp, keepSchedule }
 * @param {string} [p.lastCallStatus] value for lead.lastCallStatus, if this decision also ends a call
 */
async function suppressLead({ userId, lead, reason, now = new Date() }) {
  await Lead.updateOne({ _id: lead._id }, { $set: { status: 'not_interested', nextCallAt: null } });
  await NotInterested.updateOne(
    { userId, leadId: lead._id },
    { $set: { doNotCall: true }, $setOnInsert: { phone: lead.phone, score: null, reason, date: now } },
    { upsert: true }
  );
}

async function applyDecision({ userId, lead, key, callRef = null, runId, nodeId, decision: d, lastCallStatus, smsProvider, logger, now = new Date() }) {
  let decision;
  try {
    decision = await Decision.create({ userId, leadId: lead._id, callId: key, callRef, runId, nodeId, ...d });
  } catch (err) {
    if (!isDuplicateKey(err)) throw err;
    decision = await Decision.findOne({ callId: key });
    if (decision.applied) {
      logger?.info({ key }, 'Duplicate decision ignored');
      return { duplicate: true, decision };
    }
    logger?.warn({ key }, 'Resuming a decision that was recorded but not fully applied');
  }

  // Guarded by lastProcessedCallId so the lead update can never apply twice
  await Lead.updateOne({ _id: lead._id, lastProcessedCallId: { $ne: key } }, leadChangesFor(decision, key, lastCallStatus));

  if (decision.leadStatus === 'not_interested' && decision.action !== 'ignore_already_not_interested') {
    await NotInterested.updateOne(
      { userId, leadId: lead._id },
      { $setOnInsert: { phone: lead.phone, score: decision.score, reason: decision.reason, doNotCall: decision.doNotCall, date: now } },
      { upsert: true }
    );
  }

  // SMS: at most once per decision. The send is claimed atomically *before* sending, so racing
  // deliveries (or a resume after a crash) can never text the customer twice. If the process
  // dies mid-send the claim stays as 'sending' and no retry happens: a missed text beats a duplicate.
  if (decision.smsText) {
    const claimed = await Decision.findOneAndUpdate({ _id: decision._id, smsStatus: null }, { $set: { smsStatus: 'sending' } });
    if (claimed) {
      try {
        const { id } = await smsProvider.send({ to: lead.phone, body: decision.smsText });
        await Decision.updateOne({ _id: decision._id }, { $set: { smsStatus: 'sent', smsId: id } });
      } catch (err) {
        logger?.error({ err, key }, 'SMS failed');
        await Decision.updateOne({ _id: decision._id }, { $set: { smsStatus: 'failed', smsError: err.message, ...(err.code ? { smsErrorCode: Number(err.code) } : {}) } });
        // The recipient replied STOP at some point: never contact them again, by call or text.
        if (Number(err.code) === 21610) {
          await suppressLead({ userId, lead, reason: 'Recipient opted out of SMS (Twilio 21610)', now });
        }
      }
    }
  }

  await Decision.updateOne({ _id: decision._id }, { $set: { applied: true } });
  logger?.info({ key, action: decision.action, leadStatus: decision.leadStatus }, 'Decision applied');

  return { duplicate: false, decision: await Decision.findById(decision._id) };
}

/**
 * Everything that happens after a call ends.
 *   automatic mode:  save the call -> rules engine decides -> applyDecision
 *   recordOnly mode: save the call and stop; a workflow's nodes decide what happens next
 *
 * @param {object} call  { userId, leadId, callId, provider, outcome, analysis (validated|null),
 *                         analysisError, transcript, duration, endedReason, recordingUrl, summary }
 * @param {object} deps  { smsProvider, rules, logger, now, recordOnly }
 */
async function processCompletedCall(call, { smsProvider, rules = DEFAULT_RULES, logger, now = new Date(), recordOnly = false } = {}) {
  const { userId, leadId, callId, outcome, analysis = null } = call;

  const lead = await Lead.findOne({ _id: leadId, userId });
  if (!lead) throw new Error(`Lead ${leadId} not found for user`);

  await recordCall(call, lead);
  const lastCallStatus = outcome === 'connected' ? 'ended' : 'failed';

  if (recordOnly) {
    await Lead.updateOne({ _id: leadId }, { $set: { lastCallStatus } });
    return { duplicate: false, recorded: true };
  }

  const d = decideNextStep({ outcome, analysis, lead, now, rules });
  return applyDecision({ userId, lead, key: callId, callRef: callId, decision: d, lastCallStatus, smsProvider, logger, now });
}

module.exports = { processCompletedCall, applyDecision, recordCall, suppressLead };
