const express = require('express');
const { requireAuth } = require('../middleware/auth');
const Call = require('../Models/call');

const router = express.Router();

router.get('/stats', requireAuth, async (req, res) => {
  const results = await Call.find({ userId: req.user.id }).sort({ createdAt: -1 });

  res.json({
    success: true,
    stats: {
      totalCalls: results.length,
      called: results.filter((r) => r.status === 'called').length,
      failed: results.filter((r) => r.status === 'failed').length,
      recentCalls: results.slice(0, 10),
    },
  });
});

module.exports = router;
