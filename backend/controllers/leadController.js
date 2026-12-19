const { z } = require('zod');
const config = require('../config/env');
const Lead = require('../Models/lead');
const { LEAD_STATUSES } = require('../Models/lead');
const { AppError } = require('../middleware/errorHandler');
const { parseLeadsCsv } = require('../services/csvLeads');
const { importLeads } = require('../services/leadService');
const { leadToApi } = require('../lib/serializers');

const MAX_REPORTED_ROWS = 200;

// Builds the upload handler; `serialize` lets the legacy /api/voice route keep its response shape.
const uploadLeads = (serialize) => async (req, res) => {
  if (!req.file) throw new AppError(400, 'File missing (form field name must be "file")');

  const parsed = await parseLeadsCsv(req.file.buffer, {
    defaultCountry: config.DEFAULT_COUNTRY,
    defaultTimezone: config.DEFAULT_TIMEZONE,
  });
  if (parsed.totalRows === 0) throw new AppError(400, 'CSV has a header but no data rows');

  const imported = await importLeads(req.user.id, parsed.leads);
  const skippedNotInterested = imported.leads.filter((l) => l.status === 'not_interested').length;

  const report = {
    totalRows: parsed.totalRows,
    imported: imported.created,
    alreadyExisted: imported.existing,
    duplicatesInFile: parsed.duplicatesInFile.length,
    invalid: parsed.invalid.length,
    skippedNotInterested,
    invalidRows: parsed.invalid.slice(0, MAX_REPORTED_ROWS),
    duplicateRows: parsed.duplicatesInFile.slice(0, MAX_REPORTED_ROWS),
  };

  req.log.info({ userId: req.user.id, ...report, invalidRows: undefined, duplicateRows: undefined }, 'CSV imported');

  res.json({
    success: true,
    message: `${imported.leads.length} leads ready (${imported.created} new, ${report.invalid} invalid rows skipped)`,
    uploadId: imported.uploadId,
    leads: imported.leads.map(serialize),
    report,
  });
};

const listQuery = z.object({
  status: z.enum(LEAD_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

async function listLeads(req, res) {
  const { status, page, limit } = listQuery.parse(req.query);
  const filter = { userId: req.user.id, ...(status && { status }) };

  const [leads, total] = await Promise.all([
    Lead.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    Lead.countDocuments(filter),
  ]);

  res.json({ success: true, leads: leads.map(leadToApi), page, limit, total });
}

module.exports = { uploadLeads, listLeads, leadToApi };
