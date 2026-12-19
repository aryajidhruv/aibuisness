const Lead = require('../Models/lead');
const { dialJobId } = require('./index');
const { completionFromVapi } = require('../services/providers/vapiCallProvider');

const STALE_CALL_MS = 30 * 60 * 1000;
const RECONCILE_AFTER_MS = 45 * 1000; // a lost webhook is noticed within about a minute

/**
 * A webhook can be lost (deploy, outage, Vapi retry exhausted). For calls still open for about a minute,
 * ask the provider directly; if the call has ended, feed it through the normal pipeline (which is idempotent,
 * so a webhook arriving later is harmless).
 */
async function reconcileOpenCalls({ provider, onCompleted, now, logger, limit = 50 }) {
  if (!provider?.fetchCall || !onCompleted) return 0;
  const open = await Lead.find({
    lastCallStatus: { $in: ['queued', 'in-progress'] },
    lastCallId: { $ne: null },
    lastCalledAt: { $lt: new Date(now.getTime() - RECONCILE_AFTER_MS) },
  }).limit(limit);

  let reconciled = 0;
  for (const lead of open) {
    try {
      const call = await provider.fetchCall(lead.lastCallId);
      if (call?.status !== 'ended') continue;
      await onCompleted(completionFromVapi({ ...call, call }, lead));
      reconciled++;
    } catch (err) {
      logger?.warn({ err, callId: lead.lastCallId }, 'Could not reconcile call');
    }
  }
  return reconciled;
}

/**
 * The scheduler. MongoDB is the source of truth for "who is due"; this turns that into dial jobs.
 * Safe to run often and from several processes: job ids are derived from (lead, nextCallAt), so a
 * lead that is already queued is never queued twice.
 */
async function sweepDueLeads({ queue, now = new Date(), limit = 200, provider, onCompleted, logger }) {
  const due = await Lead.find({
    status: { $in: ['follow_up', 'contacted'] },
    nextCallAt: { $ne: null, $lte: now },
  })
    .sort({ nextCallAt: 1 })
    .limit(limit)
    .select('_id userId nextCallAt');

  if (due.length > 0) {
    await queue.addBulk(
      due.map((l) => ({
        name: 'dial',
        data: { leadId: String(l._id), userId: String(l.userId) },
        opts: { jobId: dialJobId('due', l._id, l.nextCallAt.getTime()) },
      }))
    );
  }

  const reconciled = await reconcileOpenCalls({ provider, onCompleted, now, logger });

  // A call that never reported back (lost webhook, process restart mid-call) must not look "in progress" forever.
  // No business decision is made here: we do not know what happened, so we never text or reschedule on a guess.
  const stale = await Lead.updateMany(
    { lastCallStatus: { $in: ['queued', 'in-progress'] }, lastCalledAt: { $lt: new Date(now.getTime() - STALE_CALL_MS) } },
    { $set: { lastCallStatus: 'failed' } }
  );

  return { due: due.length, staleReset: stale.modifiedCount, reconciled };
}

module.exports = { sweepDueLeads, reconcileOpenCalls };
