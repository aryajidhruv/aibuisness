const Lead = require('../Models/lead');
const { dialJobId } = require('./index');

const STALE_CALL_MS = 30 * 60 * 1000;

/**
 * The scheduler. MongoDB is the source of truth for "who is due"; this turns that into dial jobs.
 * Safe to run often and from several processes: job ids are derived from (lead, nextCallAt), so a
 * lead that is already queued is never queued twice.
 */
async function sweepDueLeads({ queue, now = new Date(), limit = 200 }) {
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

  // A call that never reported back (lost webhook, process restart mid-call) must not look "in progress" forever.
  // No business decision is made here: we do not know what happened, so we never text or reschedule on a guess.
  const stale = await Lead.updateMany(
    { lastCallStatus: { $in: ['queued', 'in-progress'] }, lastCalledAt: { $lt: new Date(now.getTime() - STALE_CALL_MS) } },
    { $set: { lastCallStatus: 'failed' } }
  );

  return { due: due.length, staleReset: stale.modifiedCount };
}

module.exports = { sweepDueLeads };
