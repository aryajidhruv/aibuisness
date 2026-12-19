const Lead = require('../Models/lead');
const Call = require('../Models/call');
const Decision = require('../Models/decision');
const NotInterested = require('../Models/notInterested');
const { decideNextStep, DEFAULT_RULES } = require('./rulesEngine');

const isDuplicateKey = (err) => err?.code === 11000;

// Lead field changes for each decision. Pure: easy to reason about and to test.
function leadChangesFor(decision, callId, lastCallStatus) {
  const set = {
    status: decision.leadStatus,
    nextCallAt: decision.nextCallAt,
    lastProcessedCallId: callId,
    lastCallStatus,
  };
  if (decision.score !== null) set.score = decision.score;
  return { $set: set, ...(decision.incrementFollowUp && { $inc: { followUpCount: 1 } }) };
}

/**
 * Everything that happens after a call ends:
 *   save the call -> decide -> record the decision -> update the lead / suppression list -> send SMS.
 *
 * Idempotent: the same callId processed twice (webhook retry, duplicate delivery, crash + retry)
 * yields exactly one decision, one follow-up, one SMS.
 *
 * @param {object} call  { userId, leadId, callId, provider, outcome, analysis (validated|null),
 *                         analysisError, transcript, duration, endedReason, recordingUrl, summary }
 * @param {object} deps  { smsProvider, rules, logger, now }
 */
async function processCompletedCall(call, { smsProvider, rules = DEFAULT_RULES, logger, now = new Date() } = {}) {
  const { userId, leadId, callId, outcome, analysis = null } = call;

  const lead = await Lead.findOne({ _id: leadId, userId });
  if (!lead) throw new Error(`Lead ${leadId} not found for user`);

  // 1. Record the call itself (first writer wins; retries leave it untouched)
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

  // 2. Claim the decision. The unique callId makes this the idempotency gate.
  let decision;
  try {
    const d = decideNextStep({ outcome, analysis, lead, now, rules });
    decision = await Decision.create({ userId, leadId, callId, ...d });
  } catch (err) {
    if (!isDuplicateKey(err)) throw err;
    decision = await Decision.findOne({ callId });
    if (decision.applied) {
      logger?.info({ callId }, 'Duplicate call result ignored');
      return { duplicate: true, decision };
    }
    logger?.warn({ callId }, 'Resuming a decision that was recorded but not fully applied');
  }

  // 3. Apply to the lead. Guarded by lastProcessedCallId so it can never apply twice.
  await Lead.updateOne(
    { _id: leadId, lastProcessedCallId: { $ne: callId } },
    leadChangesFor(decision, callId, connected ? 'ended' : 'failed')
  );

  if (decision.leadStatus === 'not_interested' && decision.action !== 'ignore_already_not_interested') {
    await NotInterested.updateOne(
      { userId, leadId },
      { $setOnInsert: { phone: lead.phone, score: decision.score, reason: decision.reason, doNotCall: decision.doNotCall, date: now } },
      { upsert: true }
    );
  }

  // 4. SMS: at most once per decision. The send is claimed atomically *before* sending, so racing
  //    deliveries (or a resume after a crash) can never text the customer twice. If the process
  //    dies mid-send the claim stays as 'sending' and no retry happens: a missed text beats a duplicate.
  if (decision.smsText) {
    const claimed = await Decision.findOneAndUpdate({ _id: decision._id, smsStatus: null }, { $set: { smsStatus: 'sending' } });
    if (claimed) {
      try {
        const { id } = await smsProvider.send({ to: lead.phone, body: decision.smsText });
        await Decision.updateOne({ _id: decision._id }, { $set: { smsStatus: 'sent', smsId: id } });
      } catch (err) {
        logger?.error({ err, callId }, 'SMS failed');
        await Decision.updateOne({ _id: decision._id }, { $set: { smsStatus: 'failed', smsError: err.message } });
      }
    }
  }

  await Decision.updateOne({ _id: decision._id }, { $set: { applied: true } });
  logger?.info({ callId, action: decision.action, leadStatus: decision.leadStatus }, 'Call decision applied');

  return { duplicate: false, decision: await Decision.findById(decision._id) };
}

module.exports = { processCompletedCall };
