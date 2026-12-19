const crypto = require('crypto');
const Lead = require('../Models/lead');

/**
 * Upsert parsed CSV leads for a user. Re-uploading the same file never creates
 * duplicates: existing leads keep their name/status/history and are just
 * attached to the new batch.
 */
async function importLeads(userId, parsedLeads) {
  const uploadId = crypto.randomUUID();
  const uploadedAt = new Date();

  if (parsedLeads.length === 0) {
    return { uploadId, created: 0, existing: 0, leads: [] };
  }

  const ops = parsedLeads.map((l) => ({
    updateOne: {
      filter: { userId, phone: l.phone },
      update: {
        $setOnInsert: { name: l.name, timezone: l.timezone, status: 'new', attempts: 0, followUpCount: 0 },
        $set: { uploadId, uploadedAt },
      },
      upsert: true,
    },
  }));

  const result = await Lead.bulkWrite(ops, { ordered: false });
  const created = result.upsertedCount;
  const leads = await Lead.find({ userId, uploadId }).sort({ _id: 1 });

  return { uploadId, created, existing: leads.length - created, leads };
}

// The most recent import for this user (what the campaign pages operate on)
async function getLatestBatch(userId) {
  const latest = await Lead.findOne({ userId, uploadedAt: { $ne: null } }).sort({ uploadedAt: -1 }).select('uploadId');
  if (!latest) return [];
  return Lead.find({ userId, uploadId: latest.uploadId }).sort({ _id: 1 });
}

module.exports = { importLeads, getLatestBatch };
