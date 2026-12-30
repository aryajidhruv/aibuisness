const { validateScript } = require('./../script');
const WorkflowRun = require('../../Models/workflowRun');
const Lead = require('../../Models/lead');
const { compileGraph } = require('./compile');
const { nodeRunners, MAX_REPORTED_ERRORS } = require('./nodes');
const { RunCancelled } = require('./cancel');

async function sampleOf(leadIds) {
  const leads = await Lead.find({ _id: { $in: leadIds.slice(0, 5) } }).select('name phone').lean();
  return leads.map((l) => ({ id: String(l._id), name: l.name, phone: l.phone }));
}

/**
 * Execute a queued WorkflowRun node by node.
 *
 * Leads flow along the edges: each node gets the union of what its incoming edges carry and
 * hands each of its output handles a list of lead ids. Every node's output is saved as it
 * finishes, so a run interrupted by a restart resumes at the first unfinished step instead of
 * starting over (and every action is idempotent, so repeating a step is harmless).
 *
 * deps: { dialLeads, cancelCalls, smsProvider, rules, enforceHours, sleep, pollMs, callTimeoutMs, logger, now }
 */
async function executeRun(runId, deps) {
  const run = await WorkflowRun.findById(runId);
  if (!run) throw new Error(`Workflow run ${runId} not found`);
  if (['completed', 'failed', 'cancelled'].includes(run.status)) return run;

  const plan = compileGraph(run.graph);
  if (!plan.ok) {
    await WorkflowRun.updateOne({ _id: runId }, { $set: { status: 'failed', error: plan.errors.map((e) => e.message).join('; '), finishedAt: new Date() } });
    return WorkflowRun.findById(runId);
  }

  // Calls are never placed without a complete script (the API checks too; this covers runs created any other way)
  const scriptCheck = validateScript(run.graph?.script);
  if (!scriptCheck.ready) {
    await WorkflowRun.updateOne({ _id: runId }, { $set: { status: 'failed', error: `A valid call script is required before running: ${scriptCheck.errors[0].message}`, finishedAt: new Date() } });
    return WorkflowRun.findById(runId);
  }

  const now = deps.now || (() => new Date());
  const isCancelled = async () => Boolean(await WorkflowRun.exists({ _id: runId, cancelRequested: true }));
  const ctx = { userId: run.userId, runId: run._id, script: run.graph?.script || {}, now, isCancelled, deps: { sleep: (ms) => new Promise((r) => setTimeout(r, ms)), pollMs: 1000, ...deps } };
  const outputs = run.state?.outputs || {};

  // Stop pressed: hang up and un-queue anything still going, then close the run (steps that never started stay "pending")
  const finishCancelled = async (stepIndex, step) => {
    await deps.cancelCalls?.(String(runId));
    // Free the leads this run was calling. Otherwise a call whose result never arrived keeps them "in progress"
    // and the next run skips them as already being called for the next 10 minutes. A late result is still recorded.
    await Lead.updateMany({ lastCallRunId: runId, lastCallStatus: { $in: ['queued', 'in-progress'] } }, { $set: { lastCallStatus: 'ended' } });
    if (step) await WorkflowRun.updateOne({ _id: runId }, { $set: { [`steps.${stepIndex}`]: { ...step, status: 'cancelled', finishedAt: now() } } });
    await WorkflowRun.updateOne({ _id: runId }, { $set: { status: 'cancelled', finishedAt: now() } });
    deps.logger?.info({ runId }, 'Workflow run cancelled');
    return WorkflowRun.findById(runId);
  };

  await WorkflowRun.updateOne({ _id: runId }, { $set: { status: 'running', startedAt: run.startedAt || now() } });

  for (let i = 0; i < plan.order.length; i += 1) {
    const nodeId = plan.order[i];
    const node = plan.nodes.get(nodeId);
    const step = run.steps[i].toObject();
    if (step.status === 'completed' || step.status === 'skipped') continue; // finished before a restart
    if (await isCancelled()) return finishCancelled(i, null);

    // Leads arriving from every incoming edge (a lead reaching a node by two paths is processed once)
    const inputIds = [...new Set(plan.incoming.get(nodeId).flatMap(({ from, handle }) => outputs[from]?.[handle] || []))];

    if (node.def.inputs > 0 && inputIds.length === 0) {
      Object.assign(step, { status: 'skipped', finishedAt: now(), input: { count: 0 }, output: { reason: 'No leads reached this node' } });
      await WorkflowRun.updateOne({ _id: runId }, { $set: { [`steps.${i}`]: step, [`state.outputs.${nodeId}`]: {} } });
      outputs[nodeId] = {};
      continue;
    }

    step.startedAt = step.startedAt || now();
    step.status = 'running';
    step.input = { count: inputIds.length, sample: await sampleOf(inputIds) };
    await WorkflowRun.updateOne({ _id: runId }, { $set: { [`steps.${i}`]: step } });

    try {
      const result = await nodeRunners[node.type]({ node, config: node.config, leadIds: inputIds, ctx, step });
      outputs[nodeId] = result.outputs;
      Object.assign(step, {
        status: 'completed', finishedAt: now(),
        output: { ...result.summary, handles: Object.fromEntries(Object.entries(result.outputs).map(([h, l]) => [h, l.length])) },
        errors: (result.errors || []).slice(0, MAX_REPORTED_ERRORS),
      });
      await WorkflowRun.updateOne({ _id: runId }, { $set: { [`steps.${i}`]: step, [`state.outputs.${nodeId}`]: result.outputs } });
      deps.logger?.info({ runId, node: nodeId, type: node.type, output: step.output }, 'Workflow step done');
    } catch (err) {
      if (err instanceof RunCancelled) return finishCancelled(i, step);
      Object.assign(step, { status: 'failed', finishedAt: now(), error: err.message });
      deps.logger?.error({ runId, node: nodeId, err: err.message }, 'Workflow step failed');
      await WorkflowRun.updateOne({ _id: runId }, { $set: { [`steps.${i}`]: step, status: 'failed', error: `${node.label}: ${err.message}`, finishedAt: now() } });
      return WorkflowRun.findById(runId);
    }
  }

  await WorkflowRun.updateOne({ _id: runId }, { $set: { status: 'completed', finishedAt: now() } });
  return WorkflowRun.findById(runId);
}

module.exports = { executeRun };
