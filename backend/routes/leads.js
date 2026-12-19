const express = require('express');
const { requireAuth } = require('../middleware/auth');
const { csvUpload } = require('../middleware/upload');
const { uploadLeads, listLeads, leadToApi } = require('../controllers/leadController');

const router = express.Router();
router.use(requireAuth);

router.post('/upload', csvUpload, uploadLeads(leadToApi));
router.get('/', listLeads);

module.exports = router;
