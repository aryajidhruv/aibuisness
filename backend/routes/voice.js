const express = require('express');
const { z } = require('zod');
const config = require('../config/env');
const Lead = require('../Models/lead');
const CallResult = require('../Models/callResult');
const { requireAuth } = require('../middleware/auth');
const { verifyVapiSecret } = require('../middleware/vapiWebhook');
const { csvUpload } = require('../middleware/upload');
const { campaignLimiter } = require('../middleware/rateLimit');
const { uploadLeads } = require('../controllers/leadController');
const { getLatestBatch } = require('../services/leadService');
const { leadToLegacy } = require('../lib/serializers');

const router = express.Router();

// A call still "in flight" this recently is not dialed again (prevents double-clicks from double-calling)
const IN_FLIGHT_WINDOW_MS = 10 * 60 * 1000;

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
});

async function placeVapiCall(lead, { scriptTemplate, systemPrompt, language }) {
  const firstMessage = scriptTemplate ? scriptTemplate.replace(/\{\{firstName\}\}/g, lead.name) : undefined;

  const vapiRes = await fetch('https://api.vapi.ai/call', {
    method: 'POST',
    signal: AbortSignal.timeout(15000),
    headers: { Authorization: `Bearer ${config.VAPI_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      assistantId: config.VAPI_ASSISTANT_ID,
      phoneNumberId: config.VAPI_PHONE_NUMBER_ID,
      customer: { number: lead.phone, name: lead.name },
      assistantOverrides: {
        ...(firstMessage ? { firstMessage } : {}),
        ...(systemPrompt
          ? { model: { provider: 'openai', model: 'gpt-4o-mini', messages: [{ role: 'system', content: systemPrompt }] } }
          : {}),
        variableValues: { firstName: lead.name, language: language || 'Hindi' },
      },
    }),
  });

  const data = await vapiRes.json().catch(() => ({}));
  if (!vapiRes.ok) throw new Error(data.message || `Vapi responded ${vapiRes.status}`);
  return data.id;
}

router.post('/run-campaign', requireAuth, campaignLimiter, async (req, res) => {
  const options = campaignBody.parse(req.body);
  const batch = await getLatestBatch(req.user.id);
  const now = Date.now();

  const report = [];
  let callable = 0;

  for (const lead of batch) {
    const base = { leadId: lead._id, phone: lead.phone };

    if (lead.status === 'not_interested') {
      report.push({ ...base, status: 'skipped', reason: 'not_interested' });
      continue;
    }
    const inFlight = ['queued', 'in-progress'].includes(lead.lastCallStatus) &&
      lead.lastCalledAt && now - lead.lastCalledAt.getTime() < IN_FLIGHT_WINDOW_MS;
    if (inFlight) {
      report.push({ ...base, status: 'skipped', reason: 'call_in_progress' });
      continue;
    }

    callable += 1;
    try {
      const callId = await placeVapiCall(lead, options);
      await Lead.updateOne(
        { _id: lead._id },
        { $set: { status: 'contacted', lastCallId: callId, lastCallStatus: 'queued', lastCalledAt: new Date() }, $inc: { attempts: 1 } }
      );
      report.push({ ...base, status: 'queued', callId });
    } catch (err) {
      req.log.error({ err, leadId: lead._id }, 'Vapi call failed');
      await Lead.updateOne({ _id: lead._id }, { $set: { lastCallStatus: 'failed', lastCalledAt: new Date() } });
      report.push({ ...base, status: 'failed', error: err.message });
    }
  }

  res.json({ success: true, message: `Campaign fired! ${callable} calls attempted.`, report });
});

// ---- Vapi webhook (authenticated by shared secret, not by cookie) ----
const callStateFromVapi = (status) => {
  if (status === 'ended') return 'ended';
  if (['failed', 'busy', 'no-answer'].includes(status)) return 'failed';
  return 'in-progress';
};

router.post('/vapi-webhook', verifyVapiSecret, async (req, res) => {
  const message = req.body?.message;
  if (!message) return res.sendStatus(200);

  const callId = message.call?.id;
  if (!callId) return res.sendStatus(200);

  if (message.type === 'status-update') {
    await Lead.updateOne({ lastCallId: callId }, { $set: { lastCallStatus: callStateFromVapi(message.status) } });
  }

  if (message.type === 'end-of-call-report') {
    const lead = await Lead.findOneAndUpdate({ lastCallId: callId }, { $set: { lastCallStatus: 'ended' } });
    const { startedAt, endedAt } = message.call;

    // Calls we can't tie to a user are not stored: they'd be invisible and unowned.
    if (!lead) {
      req.log.warn({ callId }, 'end-of-call-report for unknown call');
      return res.sendStatus(200);
    }

    await CallResult.findOneAndUpdate(
      { callId },
      {
        userId: lead.userId,
        callId,
        leadId: String(lead._id),
        customerName: lead.name,
        phone: lead.phone,
        status: 'called',
        endedReason: message.endedReason,
        duration: endedAt && startedAt ? Math.round((new Date(endedAt) - new Date(startedAt)) / 1000) : null,
        transcript: message.transcript,
        recordingUrl: message.recordingUrl,
        summary: message.summary,
      },
      { upsert: true }
    );
    req.log.info({ callId }, 'Call result saved');
  }

  res.sendStatus(200);
});

// ---- Results ----
router.get('/results', requireAuth, async (req, res) => {
  const results = await CallResult.find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(200);
  res.json({ success: true, results });
});

module.exports = router;
