const express = require('express');
const { z } = require('zod');
const config = require('../config/env');
const Lead = require('../Models/lead');
const Call = require('../Models/call');
const Decision = require('../Models/decision');
const { requireAuth } = require('../middleware/auth');
const { verifyVapiSecret } = require('../middleware/vapiWebhook');
const { csvUpload } = require('../middleware/upload');
const { campaignLimiter } = require('../middleware/rateLimit');
const { uploadLeads } = require('../controllers/leadController');
const { getLatestBatch } = require('../services/leadService');
const { checkCallable } = require('../services/callEligibility');
const { outcomeFromVapi } = require('../services/providers/vapiCallProvider');
const { SCENARIO_NAMES } = require('../services/providers/mockCallProvider');
const { callProvider, handleCallCompleted, rules } = require('../services/providers');
const { leadToLegacy } = require('../lib/serializers');

const router = express.Router();

// Real calls always respect calling hours. The mock skips them (so demos work at any time) unless told not to.
const enforceHours = config.CALL_PROVIDER === 'vapi' || config.ENFORCE_CALLING_HOURS_IN_MOCK;

// ---- Upload / list (kept compatible with the existing campaign pages) ----
router.post('/upload', requireAuth, csvUpload, uploadLeads(leadToLegacy));

router.get('/leads', requireAuth, async (req, res) => {
  const leads = await getLatestBatch(req.user.id);
  res.json({ success: true, leads: leads.map(leadToLegacy) });
});

// ---- Run campaign ----
const campaignBody = z.object({
  scriptTemplate: z.string().max(1000).optional(),
  systemPrompt: z.string().max(4000).optional(),
  language: z.string().max(30).optional(),
  scenario: z.enum(SCENARIO_NAMES).optional(), // mock provider only: force an outcome for demos
});

router.post('/run-campaign', requireAuth, campaignLimiter, async (req, res) => {
  const options = campaignBody.parse(req.body);
  const batch = await getLatestBatch(req.user.id);
  const now = new Date();

  const report = [];
  let attempted = 0;

  for (const lead of batch) {
    const base = { leadId: lead._id, phone: lead.phone };

    const check = checkCallable(lead, { now, rules, enforceHours });
    if (!check.ok) {
      // Remember when to try again so the scheduler (Phase 3) can pick it up
      if (check.reason === 'outside_calling_hours' && !lead.nextCallAt) {
        await Lead.updateOne({ _id: lead._id }, { $set: { nextCallAt: check.retryAt } });
      }
      report.push({ ...base, status: 'skipped', reason: check.reason, ...(check.retryAt && { retryAt: check.retryAt }) });
      continue;
    }

    attempted += 1;
    try {
      const { providerCallId } = await callProvider.placeCall(lead, options);
      await Lead.updateOne(
        { _id: lead._id },
        {
          $set: { status: lead.status === 'follow_up' ? 'follow_up' : 'contacted', nextCallAt: null, lastCallId: providerCallId, lastCallStatus: 'queued', lastCalledAt: new Date() },
          $inc: { attempts: 1 },
        }
      );
      report.push({ ...base, status: 'queued', callId: providerCallId });
    } catch (err) {
      req.log.error({ err, leadId: lead._id }, 'Placing call failed');
      await Lead.updateOne({ _id: lead._id }, { $set: { lastCallStatus: 'failed', lastCalledAt: new Date() } });
      report.push({ ...base, status: 'failed', error: err.message });
    }
  }

  res.json({
    success: true,
    message: `Campaign fired! ${attempted} calls attempted (${callProvider.name}).`,
    provider: callProvider.name,
    report,
  });
});

// ---- Vapi webhook (authenticated by shared secret, not by cookie) ----
const callStateFromVapi = (status) => {
  if (status === 'ended') return 'ended';
  if (['failed', 'busy', 'no-answer'].includes(status)) return 'failed';
  return 'in-progress';
};

router.post('/vapi-webhook', verifyVapiSecret, async (req, res) => {
  const message = req.body?.message;
  const callId = message?.call?.id;
  if (!message || !callId) return res.sendStatus(200);

  if (message.type === 'status-update') {
    await Lead.updateOne({ lastCallId: callId }, { $set: { lastCallStatus: callStateFromVapi(message.status) } });
  }

  if (message.type === 'end-of-call-report') {
    const lead = await Lead.findOne({ lastCallId: callId });
    if (!lead) {
      req.log.warn({ callId }, 'end-of-call-report for unknown call');
      return res.sendStatus(200);
    }

    const { startedAt, endedAt } = message.call;
    const duration = endedAt && startedAt ? Math.round((new Date(endedAt) - new Date(startedAt)) / 1000) : 0;

    const result = await handleCallCompleted({
      userId: lead.userId,
      leadId: lead._id,
      callId,
      provider: 'vapi',
      outcome: outcomeFromVapi(message.endedReason, { duration, transcript: message.transcript }),
      endedReason: message.endedReason,
      duration,
      transcript: message.transcript,
      recordingUrl: message.recordingUrl,
      summary: message.summary,
      rawAnalysis: message.analysis?.structuredData, // used if Vapi supplies one; otherwise we analyze the transcript
    });
    req.log.info({ callId, duplicate: result.duplicate }, 'end-of-call-report processed');
  }

  res.sendStatus(200);
});

// ---- Results ----
router.get('/results', requireAuth, async (req, res) => {
  const calls = await Call.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(200).lean();
  const decisions = await Decision.find({ callId: { $in: calls.map((c) => c.callId) } }).lean();
  const byCall = new Map(decisions.map((d) => [d.callId, d]));

  const results = calls.map((c) => {
    const d = byCall.get(c.callId);
    return { ...c, decision: d && { action: d.action, reason: d.reason, leadStatus: d.leadStatus, nextCallAt: d.nextCallAt, smsStatus: d.smsStatus } };
  });
  res.json({ success: true, results });
});

module.exports = router;
