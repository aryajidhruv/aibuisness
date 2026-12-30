// Needs MongoDB. Exercises the real HTTP API: saving a script, and that Run refuses without a valid one.
process.env.RUN_WORKER = 'false';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const { testDbUri } = require('./helpers/db');
const URI = testDbUri(process.env.TEST_MONGO_URI, 'scripthttp');
const opts = { skip: URI ? false : 'set TEST_MONGO_URI to run database tests' };
const { validScript } = require('./helpers/script');

let server, base, cookie;
const userId = new mongoose.Types.ObjectId();

test.before(async () => {
  if (!URI) return;
  await mongoose.connect(URI);
  server = http.createServer(require('../app'));
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  cookie = `token=${jwt.sign({ id: String(userId) }, process.env.JWT_SECRET)}`;
});
test.after(async () => {
  if (!URI) return;
  server.close();
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

const api = (method, path, body) => fetch(`${base}/api/workflows${path}`, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body && JSON.stringify(body) });
const graph = { name: 'wf', nodes: [{ id: 'up', type: 'calliq', position: { x: 0, y: 0 }, data: { nodeType: 'upload_list', label: 'Upload List', config: {} } }, { id: 'call', type: 'calliq', position: { x: 1, y: 1 }, data: { nodeType: 'voice_call', label: 'Voice Call', config: {} } }], edges: [{ id: 'e', source: 'up', target: 'call' }] };

test('Run is refused (400, SCRIPT_REQUIRED) until a valid script is saved', opts, async () => {
  const created = await (await api('POST', '', graph)).json();
  const id = created.workflow.id;
  assert.equal(created.workflow.scriptReady, false);

  let res = await api('POST', `/${id}/run`);
  let body = await res.json();
  assert.equal(res.status, 400);
  assert.equal(body.code, 'SCRIPT_REQUIRED');
  assert.ok(body.errors.length > 0);

  // an incomplete draft can be saved, but still cannot run
  res = await api('PUT', `/${id}`, { ...graph, script: validScript({ opening: { greeting: 'Hi', aiDisclosure: 'Call about solar' } }) });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).workflow.scriptReady, false);
  assert.equal((await api('POST', `/${id}/run`)).status, 400);

  // a complete script is saved and returned in full
  res = await api('PUT', `/${id}`, { ...graph, script: validScript() });
  const saved = (await res.json()).workflow;
  assert.equal(saved.scriptReady, true);
  assert.equal(saved.script.business.company, 'SolarMax');
  const reopened = (await (await api('GET', `/${id}`)).json()).workflow;
  assert.deepEqual(reopened.script.questions, validScript().questions);

  // saving without a script field does not wipe the stored one
  await api('PUT', `/${id}`, graph);
  assert.equal((await (await api('GET', `/${id}`)).json()).workflow.scriptReady, true);
});

test('malformed scripts are rejected on save, and validate / test endpoints work', opts, async () => {
  const created = await (await api('POST', '', graph)).json();
  const res = await api('PUT', `/${created.workflow.id}`, { ...graph, script: { business: { language: 'Klingon' } } });
  assert.equal(res.status, 400);

  const v = await (await api('POST', '/script/validate', { script: validScript({ pitch: 'Hello {{who}}' }) })).json();
  assert.equal(v.ready, false);
  assert.match(v.errors[0].message, /\{\{who\}\}/);

  const t = await (await api('POST', '/script/test', { script: validScript(), persona: 'objection', name: 'Meera' })).json();
  assert.match(t.transcript[0].text, /Meera/);
});

test('AI drafting fails clearly when no key is configured, and rejects missing business info', opts, async () => {
  const res = await api('POST', '/script/generate', { business: { company: 'X' } });
  assert.equal(res.status, 400);
  assert.match((await res.json()).message, /Fill in company/);
});

test('the endpoints need a login', opts, async () => {
  const res = await fetch(`${base}/api/workflows/script/validate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 401);
});

test('POST /runs/:id/cancel stops a queued run, refuses a finished one, and is private to its owner', opts, async () => {
  const WorkflowRun = require('../Models/workflowRun');
  const wfId = new mongoose.Types.ObjectId();
  const mk = (owner, status) => WorkflowRun.create({ userId: owner, workflowId: wfId, workflowName: 'wf', status, graph: {}, steps: [] });

  const queued = await mk(userId, 'queued');
  let res = await api('POST', `/runs/${queued._id}/cancel`);
  assert.equal(res.status, 200);
  const after = await WorkflowRun.findById(queued._id);
  assert.equal(after.status, 'cancelled');
  assert.equal(after.cancelRequested, true);

  const running = await mk(userId, 'running');
  assert.equal((await api('POST', `/runs/${running._id}/cancel`)).status, 200);
  const flagged = await WorkflowRun.findById(running._id);
  assert.equal(flagged.status, 'running', 'a running run is closed by the worker, not the API');
  assert.equal(flagged.cancelRequested, true);

  const finished = await mk(userId, 'completed');
  assert.equal((await api('POST', `/runs/${finished._id}/cancel`)).status, 409);

  const others = await mk(new mongoose.Types.ObjectId(), 'running');
  assert.equal((await api('POST', `/runs/${others._id}/cancel`)).status, 404);
});
