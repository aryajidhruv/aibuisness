const express = require('express');
const mongoose = require('mongoose');
const { requireAuth } = require('../middleware/auth');
const Call = require('../Models/call');
const Lead = require('../Models/lead');
const Decision = require('../Models/decision');
const NotInterested = require('../Models/notInterested');
const INTERESTED_MIN = 60; // the rules engine's follow-up threshold

const router = express.Router();

/**
 * Everything the dashboard shows, computed from the database (never cached client-side).
 * Exported so it can be tested without HTTP.
 */
async function buildStats(userId, now = new Date()) {
  const uid = new mongoose.Types.ObjectId(String(userId));

  const [byOutcome, scoreAgg, leadStatus, smsAgg, followUps, notInterested, notInterestedCount, recent] = await Promise.all([
    Call.aggregate([{ $match: { userId: uid } }, { $group: { _id: '$outcome', n: { $sum: 1 } } }]),
    Call.aggregate([
      { $match: { userId: uid, score: { $ne: null } } },
      { $group: { _id: null, scored: { $sum: 1 }, interested: { $sum: { $cond: [{ $gte: ['$score', INTERESTED_MIN] }, 1, 0] } }, avg: { $avg: '$score' } } },
    ]),
    Lead.aggregate([{ $match: { userId: uid } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    Decision.aggregate([
      { $match: { userId: uid, smsText: { $ne: null } } },
      { $group: { _id: '$smsStatus', n: { $sum: 1 } } },
    ]),
    Lead.find({ userId: uid, status: 'follow_up', nextCallAt: { $ne: null } }).sort({ nextCallAt: 1 }).limit(20)
      .select('name phone nextCallAt followUpCount score timezone').lean(),
    NotInterested.find({ userId: uid }).sort({ date: -1 }).limit(20).select('phone reason score doNotCall date leadId').populate('leadId', 'name').lean(),
    NotInterested.countDocuments({ userId: uid }),
    Call.find({ userId: uid }).sort({ createdAt: -1 }).limit(10).lean(),
  ]);

  const count = (rows, key) => rows.find((r) => r._id === key)?.n ?? 0;
  const totalCalls = byOutcome.reduce((s, r) => s + r.n, 0);
  const connected = count(byOutcome, 'connected');
  const { scored = 0, interested = 0, avg = null } = scoreAgg[0] || {};

  const decisions = await Decision.find({ callId: { $in: recent.map((c) => c.callId) } }).select('callId action reason').lean();
  const decisionByCall = new Map(decisions.map((d) => [d.callId, d]));

  return {
    totalLeads: leadStatus.reduce((s, r) => s + r.n, 0),
    totalCalls,
    connected,
    notReached: totalCalls - connected,
    scored,
    interested,
    // of the conversations we could score, how many were warm (score >= 60)
    interestedRate: scored ? Math.round((interested / scored) * 100) : 0,
    averageScore: avg === null ? null : Math.round(avg),
    followUpsScheduled: count(leadStatus, 'follow_up'),
    smsSent: count(smsAgg, 'sent'),
    notInterestedCount,
    unreachable: count(leadStatus, 'unreachable'),
    leadsByStatus: Object.fromEntries(leadStatus.map((r) => [r._id, r.n])),
    upcomingFollowUps: followUps.map((l) => ({ id: l._id, name: l.name, phone: l.phone, at: l.nextCallAt, followUpCount: l.followUpCount, score: l.score })),
    notInterested: notInterested.map((n) => ({ id: n._id, name: n.leadId?.name ?? null, phone: n.phone, reason: n.reason, score: n.score, doNotCall: n.doNotCall, date: n.date })),
    recentCalls: recent.map((c) => ({
      ...c,
      decision: decisionByCall.get(c.callId) ? { action: decisionByCall.get(c.callId).action, reason: decisionByCall.get(c.callId).reason } : null,
    })),
    generatedAt: now,
    // kept for older clients
    called: connected,
    failed: totalCalls - connected,
  };
}

router.get('/stats', requireAuth, async (req, res) => {
  res.json({ success: true, stats: await buildStats(req.user.id) });
});

module.exports = router;
module.exports.buildStats = buildStats;
