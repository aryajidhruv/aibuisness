const { Worker } = require('bullmq');
const config = require('../config/env');
const { redisConnection } = require('./connection');
const { getQueue } = require('./index');
const { executeRun } = require('../services/workflow/engine');
const { processDial } = require('./dialProcessor');
const { sweepDueLeads } = require('./sweeper');
const WorkflowRun = require('../Models/workflowRun');

function startWorker({ provider, onCompleted, rules, enforceHours, logger, workflowDeps }) {
  const queue = getQueue();
  const deps = { provider, onCompleted, rules, enforceHours, logger };

  const worker = new Worker(
    config.QUEUE_NAME,
    (job) => (job.name === 'sweep' ? sweepDueLeads({ queue, provider, onCompleted, logger }) : processDial(job, deps)),
    {
      connection: redisConnection(),
      concurrency: config.WORKER_CONCURRENCY,
      limiter: { max: config.CALLS_PER_SECOND, duration: 1000 }, // protects the telephony provider's rate limit
    }
  );

  worker.on('completed', (job, result) => {
    if (job.name === 'dial') logger.info({ jobId: job.id, result }, 'Dial job done');
    else if (result?.due || result?.staleReset) logger.info({ result }, 'Sweep');
  });
  worker.on('failed', (job, err) => logger.warn({ jobId: job?.id, err: err.message }, 'Job failed'));
  worker.on('error', (err) => logger.error({ err: err.message }, 'Worker error'));

  // Idempotent: many processes can call this, there is still exactly one schedule
  queue.waitUntilReady() // the producer connection fails fast, so make sure it is connected first
    .then(() => queue.upsertJobScheduler('sweep', { every: config.SWEEP_INTERVAL_MS }, { name: 'sweep', opts: { attempts: 1 } }))
    .catch((err) => logger.error({ err: err.message }, 'Could not register sweep schedule'));

  // Workflow runs: long-lived jobs on their own queue (see getWorkflowQueue)
  const workflowWorker = new Worker(
    `${config.QUEUE_NAME}-workflows`,
    (job) => executeRun(job.data.runId, { ...workflowDeps, logger }).then((r) => ({ status: r.status })),
    { connection: redisConnection(), concurrency: config.WORKFLOW_CONCURRENCY }
  );
  workflowWorker.on('completed', (job, r) => logger.info({ runId: job.data.runId, status: r?.status }, 'Workflow run finished'));
  workflowWorker.on('failed', (job, err) => {
    logger.error({ runId: job?.data?.runId, err: err.message }, 'Workflow run crashed');
    // The queue gave up on this run (for example the process restarted twice mid-run). Leaving it "running" would
    // block the workflow from ever starting again, so close it as failed with the reason.
    if (job?.data?.runId) {
      WorkflowRun.updateOne(
        { _id: job.data.runId, status: { $in: ['queued', 'running'] } },
        { $set: { status: 'failed', error: `The run was interrupted (${err.message}). Press Run to start again.`, finishedAt: new Date() } }
      ).catch((e) => logger.error({ err: e.message }, 'Could not close the crashed run'));
    }
  });
  workflowWorker.on('error', (err) => logger.error({ err: err.message }, 'Workflow worker error'));

  return { worker, workflowWorker, close: () => Promise.all([worker.close(), workflowWorker.close()]) };
}

module.exports = { startWorker };
