const Lead = require('../Models/lead');
const Campaign = require('../Models/campaign');
const WorkflowRun = require('../Models/workflowRun');
const { checkCallable, STOPPED_STATUSES } = require('../services/callEligibility');

const IN_FLIGHT_MS = 10 * 60 * 1000;

/**
 * Place one call for one lead. Runs inside a BullMQ worker, so it must be safe to run twice
 * (two jobs for the same lead) and safe to retry (provider errors).
 *
 * deps: { provider, onCompleted, rules, enforceHours, logger, now }
 */
async function processDial(job, { provider, onCompleted, rules, enforceHours, logger, now = () => new Date() }) {
  const { leadId, userId, runId = null } = job.data;
  const t = now();

  const lead = await Lead.findOne({ _id: leadId, userId });
  if (!lead) return { skipped: 'lead_not_found' };

  // The user pressed Stop on the workflow run that queued this call
  const runCancelled = async () => Boolean(runId && (await WorkflowRun.exists({ _id: runId, cancelRequested: true })));
  if (await runCancelled()) return { skipped: 'run_cancelled' };

  // The world may have changed since the job was queued (opted out, called already, window closed)
  const check = checkCallable(lead, { now: t, rules, enforceHours, checkInFlight: false });
  if (!check.ok) {
    if (check.reason === 'outside_calling_hours') {
      await Lead.updateOne({ _id: leadId }, { $set: { nextCallAt: check.retryAt } });
    } else if (STOPPED_STATUSES.includes(check.reason)) {
      await Lead.updateOne({ _id: leadId }, { $set: { nextCallAt: null } });
    }
    return { skipped: check.reason };
  }

  // Atomic claim: if another job is already dialing this lead, this one steps aside
  const claimed = await Lead.findOneAndUpdate(
    {
      _id: leadId,
      $or: [{ lastCallStatus: { $nin: ['queued', 'in-progress'] } }, { lastCalledAt: { $lt: new Date(t.getTime() - IN_FLIGHT_MS) } }],
    },
    { $set: { lastCallStatus: 'queued', lastCalledAt: t } },
    { returnDocument: 'after' }
  );
  if (!claimed) return { skipped: 'call_in_progress' };

  const campaign = claimed.campaignId ? await Campaign.findById(claimed.campaignId).lean() : null;
  const options = campaign
    ? { scriptTemplate: campaign.scriptTemplate, systemPrompt: campaign.systemPrompt, language: campaign.language, scenario: campaign.scenario, maxDurationSeconds: campaign.maxDurationSeconds }
    : {};

  let providerCallId;
  try {
    ({ providerCallId } = await provider.placeCall(claimed, options));
  } catch (err) {
    const finalAttempt = job.attemptsMade + 1 >= (job.opts?.attempts ?? 1);
    if (!finalAttempt) {
      await Lead.updateOne({ _id: leadId }, { $set: { lastCallStatus: 'failed' } }); // release the claim; BullMQ retries with backoff
      logger?.warn({ leadId, err: err.message, attempt: job.attemptsMade + 1 }, 'Dial failed, will retry');
      throw err;
    }

    // Retries exhausted: count it as a failed attempt and let the rules decide (retry tomorrow, or unreachable).
    // Bounded by maxAttempts, so a broken provider can never create an endless loop.
    logger?.error({ leadId, err: err.message }, 'Dial failed permanently');
    const failedCallId = `dialfail-${job.id}`;
    await Lead.updateOne(
      { _id: leadId },
      { $set: { lastCallStatus: 'failed', lastCalledAt: t, lastCallId: failedCallId, lastCallRunId: runId }, $inc: { attempts: 1 } }
    );
    await onCompleted({
      userId, leadId, callId: failedCallId, provider: provider.name, outcome: 'failed',
      endedReason: `dial-failed: ${err.message}`.slice(0, 200), duration: 0,
    });
    return { failed: err.message };
  }

  // Stop was pressed while this call was being placed: hang it up straight away
  if (await runCancelled()) provider.endCall?.(providerCallId)?.catch((err) => logger?.warn({ err: err.message, leadId }, 'Could not hang up call'));

  try {
    await Lead.updateOne(
      { _id: leadId },
      {
        $set: { status: claimed.status === 'follow_up' ? 'follow_up' : 'contacted', nextCallAt: null, lastCallId: providerCallId, lastCallRunId: runId, lastCallStatus: 'queued', lastCalledAt: new Date() },
        $inc: { attempts: 1 },
      }
    );
  } catch (err) {
    // The call is already placed; throwing would make BullMQ dial a second time.
    logger?.error({ err: err.message, leadId, providerCallId }, 'Call placed but lead update failed');
  }

  return { called: providerCallId };
}

module.exports = { processDial };
