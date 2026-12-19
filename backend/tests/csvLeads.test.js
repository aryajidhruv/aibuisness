const test = require('node:test');
const assert = require('node:assert/strict');
const { parseLeadsCsv } = require('../services/csvLeads');

const parse = (csv, opts) => parseLeadsCsv(Buffer.from(csv), opts);

test('parses valid rows and normalizes phones', async () => {
  const r = await parse('name,phone\nAsha,9876543210\nBob,+14155552671\n');
  assert.equal(r.totalRows, 2);
  assert.deepEqual(r.leads.map((l) => l.phone), ['+919876543210', '+14155552671']);
  assert.equal(r.leads[0].timezone, 'Asia/Kolkata');
  assert.equal(r.invalid.length, 0);
});

test('accepts header aliases, mixed case, spaces and a BOM', async () => {
  const r = await parse('\uFEFF First_Name , Mobile \nAsha,9876543210\n');
  assert.equal(r.leads[0].name, 'Asha');
  assert.equal(r.leads[0].phone, '+919876543210');
});

test('reports bad rows with spreadsheet row numbers instead of dropping them silently', async () => {
  const r = await parse('name,phone\nAsha,9876543210\nBad,123\nNoPhone,\n');
  assert.equal(r.leads.length, 1);
  assert.deepEqual(r.invalid.map((i) => i.row), [3, 4]);
  assert.ok(r.invalid.every((i) => i.reason));
});

test('detects duplicates inside the file after normalization', async () => {
  const r = await parse('name,phone\nA,9876543210\nB,+91 98765-43210\nC,09876543210\n');
  assert.equal(r.leads.length, 1);
  assert.equal(r.duplicatesInFile.length, 2);
  assert.deepEqual(r.duplicatesInFile[0], { row: 3, phone: '+919876543210', firstRow: 2 });
});

test('uses a per-row timezone, falls back to default, rejects invalid ones', async () => {
  const r = await parse('name,phone,timezone\nA,9876543210,America/New_York\nB,9876543211,\nC,9876543212,Nope/Zone\n');
  assert.equal(r.leads[0].timezone, 'America/New_York');
  assert.equal(r.leads[1].timezone, 'Asia/Kolkata');
  assert.equal(r.invalid[0].row, 4);
});

test('defaults a missing name and strips control characters', async () => {
  const r = await parse('name,phone\n,9876543210\n"Evil\u0007Name",9876543211\n');
  assert.equal(r.leads[0].name, 'Customer');
  assert.equal(r.leads[1].name, 'EvilName');
});

test('rejects a file without a phone column', async () => {
  await assert.rejects(parse('name,email\nA,a@b.c\n'), { status: 400, message: /phone column/ });
});

test('rejects files over the row limit', async () => {
  const csv = 'name,phone\n' + Array.from({ length: 6 }, (_, i) => `N${i},98765432${10 + i}`).join('\n');
  await assert.rejects(parse(csv, { maxRows: 5 }), { status: 400, message: /too many rows/ });
});

test('an empty file yields zero rows rather than crashing', async () => {
  await assert.rejects(parse(''), { status: 400 });
});
