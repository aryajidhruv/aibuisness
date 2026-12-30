// Needs MongoDB: TEST_MONGO_URI=mongodb://127.0.0.1:27017/calliq_test npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { testDbUri } = require('./helpers/db');

const MONGO = testDbUri(process.env.TEST_MONGO_URI, 'workflow');
const opts = { skip: MONGO ? false : 'set TEST_MONGO_URI to run database tests' };

const Lead = require('../Models/lead');
const Call = require('../Models/call');
const Decision = require('../Models/decision');
const NotInterested = require('../Models/notInterested');
const Workflow = require('../Models/workflow');
const WorkflowRun = require('../Models/workflowRun');
const Campaign = require('../Models/campaign');
const { processCompletedCall } = require('../services/callPipeline');
const { compileGraph } = require('../services/workflow/compile');
const { validScript } = require('./helpers/script');
const { executeRun } = require('../services/workflow/engine');

const userId = new mongoose.Types.ObjectId();
const NOW = new Date('2026-03-10T06:00:00Z'); // 11:30 IST
const analysis = (o) => ({ score: 70, reason: 'interested', callback_time: null, do_not_call: false, language: 'Hindi', ...o });

// What each phone number's call turns out to be
const SCRIPT = {
  hot: { outcome: 'connected', analysis: analysis({ score: 92 }) },
  mid: { outcome: 'connected', analysis: analysis({ score: 45 }) },
  low: { outcome: 'connected', analysis: analysis({ score: 12 }) },
  dnc: { outcome: 'connected', analysis: analysis({ score: 80, do_not_call: true }) },
  none: { outcome: 'no_answer' },
};

const node = (id, nodeType, config = {}) => ({ id, type: 'calliq', position: { x: 0, y: 0 }, data: { nodeType, label: nodeType, config } });
const edge = (source, target, sourceHandle) => ({ id: `${source}-${target}-${sourceHandle || ''}`, source, target, ...(sourceHandle && { sourceHandle }) });

const sent = [];
const smsProvider = { send: async (m) => { sent.push(m); return { id: `sms${sent.length}` }; } };
const rules = undefined;

// Stand-in for the queue + worker + provider: "dials" each lead and records the call exactly as the real path would
function fakeDial(scriptFor, { silent = false } = {}) {
  const dialed = [];
  return {
    dialed,
    dialLeads: async (leadIds, { runId, userId: uid }) => {
      if (silent) return;
      for (const id of leadIds) {
        const lead = await Lead.findById(id);
        const s = SCRIPT[scriptFor(lead)];
        const callId = `fake-${runId}-${id}`;
        dialed.push(id);
        await Lead.updateOne({ _id: id }, { $set: { status: 'contacted', lastCallId: callId, lastCallRunId: runId, lastCallStatus: 'queued', lastCalledAt: new Date() }, $inc: { attempts: 1 } });
        await processCompletedCall({ userId: uid, leadId: id, callId, provider: 'mock', outcome: s.outcome, analysis: s.analysis || null }, { smsProvider, recordOnly: true });
      }
    },
  };
}

const makeDeps = (dial, extra = {}) => ({ smsProvider, rules, enforceHours: false, dialLeads: dial.dialLeads, callTimeoutMs: 2000, pollMs: 5, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => NOW, ...extra });

let seq = 0;
async function makeLeads(kinds, uploadId) {
  const out = {};
  for (const kind of kinds) {
    out[kind] = await Lead.create({ userId, name: `Lead-${kind}`, phone: `+9196000${String(10000 + seq++)}`, timezone: 'Asia/Kolkata', status: 'new', uploadId, uploadedAt: new Date() });
  }
  return out;
}
const kindOf = (lead) => lead.name.replace('Lead-', '');

const specGraph = () => ({
  nodes: [node('up', 'upload_list'), node('call', 'voice_call'), node('score', 'score_lead'), node('filter', 'score_filter'),
    node('fu', 'schedule_follow_up'), node('sms', 'send_sms'), node('ni', 'not_interested')],
  edges: [edge('up', 'call'), edge('call', 'score'), edge('score', 'filter'), edge('filter', 'fu', 'high'), edge('filter', 'sms', 'mid'), edge('filter', 'ni', 'low')],
});

async function createRun(graph, name = 'wf') {
  const wf = await Workflow.create({ userId, name, nodes: graph.nodes, edges: graph.edges });
  const plan = compileGraph(graph);
  assert.equal(plan.ok, true, JSON.stringify(plan.errors));
  return WorkflowRun.create({
    userId, workflowId: wf._id, workflowName: name, graph: { script: validScript(), ...graph },
    steps: plan.order.map((id) => ({ nodeId: id, type: plan.nodes.get(id).type, label: plan.nodes.get(id).label, status: 'pending' })),
  });
}
const stepOf = (run, id) => run.steps.find((s) => s.nodeId === id);

test.before(async () => {
  if (!MONGO) return;
  await mongoose.connect(MONGO);
  await Promise.all([Lead, Call, Decision, NotInterested, Workflow, WorkflowRun, Campaign].map((m) => m.init()));
});
test.after(async () => { if (MONGO) { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); } });

test('the spec workflow routes each lead to the right action', opts, async () => {
  const uploadId = `up-${Date.now()}-a`;
  const L = await makeLeads(['hot', 'mid', 'low', 'dnc'], uploadId);
  const graph = specGraph();
  graph.nodes[0] = node('up', 'upload_list', { uploadId });
  const run = await createRun(graph);
  sent.length = 0;

  const done = await executeRun(run._id, makeDeps(fakeDial(kindOf)));
  assert.equal(done.status, 'completed', done.error);
  assert.deepEqual(done.steps.map((s) => s.status), Array(7).fill('completed'));

  const fresh = async (k) => Lead.findById(L[k]._id);
  const hot = await fresh('hot');
  assert.equal(hot.status, 'follow_up');
  assert.equal(hot.followUpCount, 1);
  assert.equal(hot.nextCallAt.getTime() - NOW.getTime(), 2 * 86400000, 'score 92 -> +2 days');

  const mid = await fresh('mid');
  assert.equal(mid.status, 'sms_sent');
  assert.equal(mid.nextCallAt, null);
  assert.equal(sent.length, 1, 'exactly one SMS, to the mid lead only');
  assert.equal(sent[0].to, L.mid.phone);
  assert.match(sent[0].body, /STOP/);

  assert.equal((await fresh('low')).status, 'not_interested');
  assert.equal((await NotInterested.findOne({ leadId: L.low._id })).doNotCall, false);

  // asked not to be called: suppressed despite a score of 80
  assert.equal((await fresh('dnc')).status, 'not_interested');
  assert.equal((await NotInterested.findOne({ leadId: L.dnc._id })).doNotCall, true);

  // every step logs input and output
  const filter = stepOf(done, 'filter');
  assert.equal(filter.input.count, 4);
  assert.deepEqual({ high: filter.output.high, mid: filter.output.mid, low: filter.output.low, doNotCall: filter.output.doNotCall }, { high: 1, mid: 1, low: 2, doNotCall: 1 });
  assert.equal(stepOf(done, 'call').output.connected, 4);
  assert.ok(stepOf(done, 'call').input.sample.length > 0);

  // each action is recorded with its reason
  const decisions = await Decision.find({ runId: run._id });
  assert.equal(decisions.length, 4);
  assert.ok(decisions.every((d) => d.reason.length > 10 && d.applied));
});

test('calls placed by a workflow are recorded but not auto-decided by the rules engine', opts, async () => {
  const uploadId = `up-${Date.now()}-b`;
  const L = await makeLeads(['hot'], uploadId);
  const graph = { nodes: [node('up', 'upload_list', { uploadId }), node('call', 'voice_call')], edges: [edge('up', 'call')] };
  const done = await executeRun((await createRun(graph))._id, makeDeps(fakeDial(kindOf)));
  assert.equal(done.status, 'completed');
  const lead = await Lead.findById(L.hot._id);
  assert.equal(lead.status, 'contacted', 'no node decided anything, so the lead is untouched');
  assert.equal(lead.followUpCount, 0);
  assert.equal(await Decision.countDocuments({ leadId: L.hot._id }), 0);
  assert.equal(await Call.countDocuments({ leadId: L.hot._id }), 1);
});

test('If/Else on "call connected": no-answers get a retry, answered calls get scored', opts, async () => {
  const uploadId = `up-${Date.now()}-c`;
  const L = await makeLeads(['hot', 'none'], uploadId);
  const graph = {
    nodes: [node('up', 'upload_list', { uploadId }), node('call', 'voice_call'), node('ie', 'if_else', { condition: 'connected' }),
      node('fu', 'schedule_follow_up'), node('sms', 'send_sms')],
    edges: [edge('up', 'call'), edge('call', 'ie'), edge('ie', 'fu', 'yes'), edge('ie', 'sms', 'no'), edge('sms', 'fu')],
  };
  sent.length = 0;
  const done = await executeRun((await createRun(graph))._id, makeDeps(fakeDial(kindOf)));
  assert.equal(done.status, 'completed', done.error);
  assert.deepEqual([stepOf(done, 'ie').output.yes, stepOf(done, 'ie').output.no], [1, 1]);

  const none = await Lead.findById(L.none._id);
  assert.equal(none.status, 'contacted');
  assert.equal(none.nextCallAt.getTime() - NOW.getTime(), 86400000, 'no answer -> retry tomorrow');
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /call you again/);
  assert.equal((await Lead.findById(L.hot._id)).status, 'follow_up');
});

test('Interested filter: score >= minimum goes to follow-up, the rest never do', opts, async () => {
  const uploadId = `up-${Date.now()}-i`;
  const L = await makeLeads(['hot', 'mid'], uploadId);
  const graph = {
    nodes: [node('up', 'upload_list', { uploadId }), node('call', 'voice_call'), node('score', 'score_lead'),
      node('int', 'interested_filter', { minScore: 60 }), node('fu', 'schedule_follow_up'), node('ni', 'not_interested')],
    edges: [edge('up', 'call'), edge('call', 'score'), edge('score', 'int'), edge('int', 'fu', 'interested'), edge('int', 'ni', 'not_interested')],
  };
  const done = await executeRun((await createRun(graph))._id, makeDeps(fakeDial(kindOf)));
  assert.equal(done.status, 'completed', done.error);
  assert.deepEqual([stepOf(done, 'int').output.interested, stepOf(done, 'int').output.notInterested], [1, 1]);
  assert.equal((await Lead.findById(L.hot._id)).status, 'follow_up');
  assert.equal((await Lead.findById(L.mid._id)).status, 'not_interested');
});

test('the workflow script reaches the call: opening, prompt, language and max duration', opts, async () => {
  const uploadId = `up-${Date.now()}-s`;
  await makeLeads(['hot'], uploadId);
  const graph = { nodes: [node('up', 'upload_list', { uploadId }), node('call', 'voice_call')], edges: [edge('up', 'call')] };
  const run = await createRun(graph);
  const done = await executeRun(run._id, makeDeps(fakeDial(kindOf)));
  assert.equal(done.status, 'completed', done.error);
  const c = await Campaign.findOne({ workflowRunId: run._id });
  assert.equal(c.scriptTemplate, 'Hi {{name}}, this is Riya from SolarMax. I am an AI assistant.'); // {{name}} is filled per lead at dial time
  assert.match(c.systemPrompt, /rooftop solar/);
  assert.match(c.systemPrompt, /Do you pay more than 3000/);
  assert.match(c.systemPrompt, /too expensive/);
  assert.equal(c.language, 'English');
  assert.equal(c.maxDurationSeconds, 300);
});

test('a run without a complete script is refused and places no call', opts, async () => {
  const uploadId = `up-${Date.now()}-ns`;
  const L = await makeLeads(['hot'], uploadId);
  const graph = { nodes: [node('up', 'upload_list', { uploadId }), node('call', 'voice_call')], edges: [edge('up', 'call')], script: validScript({ pitch: '' }) };
  const dial = fakeDial(kindOf);
  const done = await executeRun((await createRun(graph))._id, makeDeps(dial));
  assert.equal(done.status, 'failed');
  assert.match(done.error, /valid call script/);
  assert.equal(await Call.countDocuments({ leadId: L.hot._id }), 0);
});

test('Upload List holds back suppressed leads, except numbers listed in TEST_PHONE_NUMBERS', opts, async () => {
  const uploadId = `up-${Date.now()}-t`;
  const L = await makeLeads(['hot', 'low'], uploadId);
  await Lead.updateMany({ uploadId }, { $set: { status: 'not_interested' } });
  const graph = { nodes: [node('up', 'upload_list', { uploadId })], edges: [] };

  let done = await executeRun((await createRun(graph))._id, makeDeps(fakeDial(kindOf)));
  assert.deepEqual([stepOf(done, 'up').output.leads, stepOf(done, 'up').output.suppressed], [0, 2]);

  process.env.TEST_PHONE_NUMBERS = L.hot.phone;
  try {
    done = await executeRun((await createRun(graph))._id, makeDeps(fakeDial(kindOf)));
    assert.deepEqual([stepOf(done, 'up').output.leads, stepOf(done, 'up').output.suppressed], [1, 1]);
  } finally { delete process.env.TEST_PHONE_NUMBERS; }
});

test('after 3 attempts a lead that never answers becomes unreachable', opts, async () => {
  const uploadId = `up-${Date.now()}-d`;
  const L = await makeLeads(['none'], uploadId);
  await Lead.updateOne({ _id: L.none._id }, { $set: { attempts: 2 } }); // this call will be the 3rd
  const graph = { nodes: [node('up', 'upload_list', { uploadId }), node('call', 'voice_call'), node('fu', 'schedule_follow_up')], edges: [edge('up', 'call'), edge('call', 'fu')] };
  await executeRun((await createRun(graph))._id, makeDeps(fakeDial(kindOf)));
  const lead = await Lead.findById(L.none._id);
  assert.equal(lead.status, 'unreachable');
  assert.equal(lead.nextCallAt, null);
});

test('resuming a finished run changes nothing: no second follow-up, no second SMS', opts, async () => {
  const uploadId = `up-${Date.now()}-e`;
  const L = await makeLeads(['hot', 'mid'], uploadId);
  const graph = specGraph(); graph.nodes[0] = node('up', 'upload_list', { uploadId });
  const run = await createRun(graph);
  sent.length = 0;
  const dial = fakeDial(kindOf);
  await executeRun(run._id, makeDeps(dial));
  assert.equal(sent.length, 1);

  // Simulate a crash right after the call step: everything after it is "not done yet", run marked running
  const r = await WorkflowRun.findById(run._id);
  r.status = 'running';
  r.steps.forEach((s, i) => { if (i >= 2) { s.status = 'pending'; s.finishedAt = undefined; } });
  await r.save();
  const dialedBefore = dial.dialed.length;

  const resumed = await executeRun(run._id, makeDeps(dial));
  assert.equal(resumed.status, 'completed');
  assert.equal(dial.dialed.length, dialedBefore, 'no lead is dialed twice');
  assert.equal(sent.length, 1, 'no second SMS');
  assert.equal((await Lead.findById(L.hot._id)).followUpCount, 1, 'no second follow-up');
  assert.equal(await Decision.countDocuments({ runId: run._id }), 2);
});

test('a Voice Call step that gets no results times out with a per-lead error instead of hanging', opts, async () => {
  const uploadId = `up-${Date.now()}-f`;
  const L = await makeLeads(['hot'], uploadId);
  const graph = { nodes: [node('up', 'upload_list', { uploadId }), node('call', 'voice_call'), node('ni', 'not_interested')], edges: [edge('up', 'call'), edge('call', 'ni')] };
  const done = await executeRun((await createRun(graph))._id, makeDeps(fakeDial(kindOf, { silent: true }), { callTimeoutMs: 80 }));
  const call = stepOf(done, 'call');
  assert.equal(call.status, 'completed');
  assert.equal(call.output.timedOut, 1);
  assert.match(call.errors[0].message, /No call result/);
  assert.equal(stepOf(done, 'ni').status, 'skipped', 'nothing reached the next node');
  assert.equal((await Lead.findById(L.hot._id)).status, 'new');
});

test('Voice Call never dials suppressed or already-scheduled leads', opts, async () => {
  const uploadId = `up-${Date.now()}-g`;
  const L = await makeLeads(['hot', 'mid', 'low'], uploadId);
  await Lead.updateOne({ _id: L.mid._id }, { $set: { status: 'follow_up', nextCallAt: new Date(NOW.getTime() + 86400000) } });
  await Lead.updateOne({ _id: L.low._id }, { $set: { status: 'not_interested' } });
  const dial = fakeDial(kindOf);
  const graph = { nodes: [node('up', 'upload_list', { uploadId }), node('call', 'voice_call')], edges: [edge('up', 'call')] };
  const done = await executeRun((await createRun(graph))._id, makeDeps(dial));
  assert.deepEqual(dial.dialed, [String(L.hot._id)]);
  assert.equal(stepOf(done, 'up').output.suppressed, 1, 'trigger drops opted-out leads');
  assert.equal(stepOf(done, 'call').output.skipped.scheduled_for_later, 1);
});

test('an upload that no longer has leads falls back to the latest upload', opts, async () => {
  // Re-uploading a number moves it to the new upload, so the id pinned on the node can end up empty
  const latest = `up-${Date.now()}-latest`;
  const L = await makeLeads(['hot'], latest);
  const graph = { nodes: [node('up', 'upload_list', { uploadId: 'does-not-exist' }), node('call', 'voice_call')], edges: [edge('up', 'call')] };
  const done = await executeRun((await createRun(graph))._id, makeDeps(fakeDial(kindOf)));
  assert.equal(done.status, 'completed');
  assert.ok(stepOf(done, 'up').output.leads >= 1);
  assert.ok(L.hot._id);
});

test('Stop while calls are in flight: hangs up, closes the run as cancelled, and later steps never start', opts, async () => {
  const uploadId = `up-${Date.now()}-stop`;
  const stuck = (await makeLeads(['hot'], uploadId)).hot;
  const graph = { nodes: [node('up', 'upload_list', { uploadId }), node('call', 'voice_call'), node('score', 'score_lead')], edges: [edge('up', 'call'), edge('call', 'score')] };
  const run = await createRun(graph);
  const hungUp = [];
  // "silent" dialing never reports a result, so the Voice Call step sits waiting for the call, like a live call would
  const pending = executeRun(run._id, makeDeps(fakeDial(kindOf, { silent: true }), { callTimeoutMs: 10000, cancelCalls: async (id) => { hungUp.push(id); } }));
  await new Promise((r) => setTimeout(r, 150));
  // a call that was placed but whose result never arrived, so the lead is stuck "in progress"
  await Lead.updateOne({ _id: stuck._id }, { $set: { lastCallRunId: run._id, lastCallStatus: 'in-progress', lastCalledAt: new Date(), lastCallId: 'never-reported' } });
  await WorkflowRun.updateOne({ _id: run._id }, { $set: { cancelRequested: true } });
  const done = await pending;
  assert.equal(done.status, 'cancelled');
  assert.equal((await Lead.findById(stuck._id)).lastCallStatus, 'ended', 'the lead is free to be called again straight away');
  assert.deepEqual(hungUp, [String(run._id)]);
  assert.equal(stepOf(done, 'up').status, 'completed');
  assert.equal(stepOf(done, 'call').status, 'cancelled');
  assert.equal(stepOf(done, 'score').status, 'pending', 'the next step never started');
  assert.ok(done.finishedAt);
});

test('a run stopped before it started places no calls', opts, async () => {
  const uploadId = `up-${Date.now()}-stop2`;
  await makeLeads(['hot'], uploadId);
  const graph = { nodes: [node('up', 'upload_list', { uploadId }), node('call', 'voice_call')], edges: [edge('up', 'call')] };
  const run = await createRun(graph);
  await WorkflowRun.updateOne({ _id: run._id }, { $set: { cancelRequested: true } });
  const dial = fakeDial(kindOf);
  const done = await executeRun(run._id, makeDeps(dial));
  assert.equal(done.status, 'cancelled');
  assert.equal(dial.dialed.length, 0);
});

test('the SMS node honours a custom template, adds the opt-out line, and can leave calls running', opts, async () => {
  const uploadId = `up-${Date.now()}-h`;
  const L = await makeLeads(['hot'], uploadId);
  const graph = { nodes: [node('up', 'upload_list', { uploadId }), node('sms', 'send_sms', { template: 'Hello {{firstName}}, 20% off today', stopCalling: false })], edges: [edge('up', 'sms')] };
  sent.length = 0;
  await executeRun((await createRun(graph))._id, makeDeps(fakeDial(kindOf)));
  assert.equal(sent[0].body, 'Hello Lead-hot, 20% off today Reply STOP to opt out.');
  assert.equal((await Lead.findById(L.hot._id)).status, 'new', 'stopCalling=false keeps the lead active');
});
