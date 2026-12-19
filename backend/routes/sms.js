const express = require('express');
const Decision = require('../Models/decision');
const Lead = require('../Models/lead');
const NotInterested = require('../Models/notInterested');
const { verifyTwilioSignature } = require('../middleware/twilioWebhook');

const router = express.Router();
router.use(express.urlencoded({ extended: false, limit: '20kb' }));
router.use(verifyTwilioSignature);

// Delivery statuses only move forward: Twilio may deliver callbacks late or out of order.
const RANK = { accepted: 1, scheduled: 1, queued: 1, sending: 2, sent: 3, delivered: 4, undelivered: 4, failed: 4, read: 5 };

router.post('/twilio-status', async (req, res) => {
  const { MessageSid: sid, MessageStatus: status, ErrorCode: errorCode } = req.body;
  if (sid && status) {
    const rank = RANK[status] ?? 0;
    const doc = await Decision.findOne({ smsId: sid }).select('smsDeliveryStatus');
    if (doc && (RANK[doc.smsDeliveryStatus] ?? 0) < rank) {
      await Decision.updateOne(
        { _id: doc._id },
        { $set: { smsDeliveryStatus: status, ...(errorCode ? { smsErrorCode: Number(errorCode) } : {}) } }
      );
    }
  }
  res.sendStatus(204);
});

// Standard opt-out keywords (Twilio also enforces these itself on the sending number)
const STOP_WORDS = new Set(['stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit']);

router.post('/twilio-inbound', async (req, res) => {
  const text = String(req.body.Body || '').trim().toLowerCase();
  const from = String(req.body.From || '').trim();

  if (from && STOP_WORDS.has(text)) {
    // The same number may be a lead for several businesses: opt out of all of them.
    const leads = await Lead.find({ phone: from }).select('_id userId phone');
    for (const lead of leads) {
      await Lead.updateOne({ _id: lead._id }, { $set: { status: 'not_interested', nextCallAt: null } });
      await NotInterested.updateOne(
        { userId: lead.userId, leadId: lead._id },
        { $set: { doNotCall: true }, $setOnInsert: { phone: lead.phone, score: null, reason: 'Replied STOP to an SMS', date: new Date() } },
        { upsert: true }
      );
    }
    req.log.info({ leads: leads.length }, 'SMS opt-out processed');
  }
  res.type('text/xml').send('<?xml version="1.0" encoding="UTF-8"?><Response></Response>');
});

module.exports = router;
