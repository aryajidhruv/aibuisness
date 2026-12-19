const { Readable } = require('stream');
const csvParser = require('csv-parser');
const { AppError } = require('../middleware/errorHandler');
const { normalizePhone, isValidTimezone } = require('../lib/phone');

const MAX_ROWS = 5000;

const HEADER_ALIASES = {
  name: ['name', 'firstname', 'first_name', 'first name', 'full_name', 'full name', 'customer', 'customer_name'],
  phone: ['phone', 'number', 'mobile', 'phone_number', 'phone number', 'mobile_number', 'contact'],
  timezone: ['timezone', 'time_zone', 'tz'],
};

const canonicalHeader = (header) => {
  const h = header.replace(/^\uFEFF/, '').trim().toLowerCase();
  return Object.keys(HEADER_ALIASES).find((key) => HEADER_ALIASES[key].includes(h)) || h;
};

// eslint-disable-next-line no-control-regex
const cleanName = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);

/**
 * Parse and validate a CSV buffer. Pure: no database access.
 * Row numbers are spreadsheet-style (header = row 1, first data row = row 2).
 *
 * @returns {{ totalRows, leads: {row,name,phone,timezone}[],
 *            invalid: {row,reason,data}[], duplicatesInFile: {row,phone,firstRow}[] }}
 */
function parseLeadsCsv(buffer, { defaultCountry = 'IN', defaultTimezone = 'Asia/Kolkata', maxRows = MAX_ROWS } = {}) {
  return new Promise((resolve, reject) => {
    const leads = [];
    const invalid = [];
    const duplicatesInFile = [];
    const seen = new Map(); // e164 -> first row number
    let totalRows = 0;
    let settled = false;
    let sawHeaders = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const stream = Readable.from([buffer]).pipe(csvParser({ mapHeaders: ({ header }) => canonicalHeader(header) }));

    stream
      .on('headers', (headers) => {
        sawHeaders = true;
        if (!headers.includes('phone')) {
          fail(new AppError(400, 'CSV must have a phone column (accepted: phone, number, mobile, phone_number)'));
          stream.destroy();
        }
      })
      .on('data', (data) => {
        totalRows += 1;
        if (totalRows > maxRows) {
          fail(new AppError(400, `CSV has too many rows (max ${maxRows})`));
          stream.destroy();
          return;
        }

        const row = totalRows + 1;
        const phone = normalizePhone(data.phone, defaultCountry);
        if (!phone.ok) return invalid.push({ row, reason: phone.reason, data });

        const rawTz = String(data.timezone ?? '').trim();
        if (rawTz && !isValidTimezone(rawTz)) {
          return invalid.push({ row, reason: `Invalid timezone: ${rawTz}`, data });
        }

        if (seen.has(phone.e164)) {
          return duplicatesInFile.push({ row, phone: phone.e164, firstRow: seen.get(phone.e164) });
        }
        seen.set(phone.e164, row);

        leads.push({
          row,
          name: cleanName(data.name) || 'Customer',
          phone: phone.e164,
          timezone: rawTz || defaultTimezone,
        });
      })
      .on('error', (err) => fail(new AppError(400, `Malformed CSV: ${err.message}`)))
      .on('end', () => {
        if (settled) return;
        if (!sawHeaders) return fail(new AppError(400, 'CSV file is empty'));
        settled = true;
        resolve({ totalRows, leads, invalid, duplicatesInFile });
      });
  });
}

module.exports = { parseLeadsCsv, MAX_ROWS };
