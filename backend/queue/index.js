const { Queue } = require('bullmq');
const config = require('../config/env');
const logger = require('../lib/logger');
const { redisConnection } = require('./connection');

let queue;
let workflowQueue;

// Producer side. Fails fast (instead of hanging) when Redis is down so API requests can answer 503.
function getQueue() {
  if (!queue) {
    queue = new Queue(config.QUEUE_NAME, {
      connection: redisConnection({ enableOfflineQueue: false }),
      defaultJobOptions: {
        attempts: config.DIAL_ATTEMPTS,
        backoff: { type: 'exponential', delay: config.DIAL_BACKOFF_MS },
        removeOnComplete: { age: 3600, count: 1000 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    });
    queue.on('error', (err) => logger.error({ err: err.message }, 'Queue error'));
  }
  return queue;
}

// Workflow runs wait for calls to finish, so they live on their own queue: a slow run can
// never occupy the slots the dial jobs it is waiting for need.
function getWorkflowQueue() {
  if (!workflowQueue) {
    workflowQueue = new Queue(`${config.QUEUE_NAME}-workflows`, {
      connection: redisConnection({ enableOfflineQueue: false }),
      defaultJobOptions: { attempts: 1, removeOnComplete: { age: 3600, count: 200 }, removeOnFail: { age: 7 * 24 * 3600 } },
    });
    workflowQueue.on('error', (err) => logger.error({ err: err.message }, 'Workflow queue error'));
  }
  return workflowQueue;
}

// Job ids may not contain ":" in BullMQ
const dialJobId = (kind, leadId, suffix) => `${kind}-${leadId}-${suffix}`;

// BullMQ waits for the Redis connection to be ready before running any command, so with Redis
// down a call would hang. Everything the API awaits therefore gets a hard deadline.
function withTimeout(promise, ms, message) {
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

// A real Redis round trip: if this answers, jobs can be queued
async function queueHealth() {
  try {
    await withTimeout(getQueue().getJobCounts('waiting'), 1500, 'queue health timeout');
    return true;
  } catch {
    return false;
  }
}

// Throws if the jobs could not be queued within `timeoutMs`
function enqueueBulk(jobs, timeoutMs = 3000) {
  return withTimeout(getQueue().addBulk(jobs), timeoutMs, 'queue unavailable');
}

function enqueueWorkflowRun(runId, timeoutMs = 3000) {
  return withTimeout(getWorkflowQueue().add('workflow-run', { runId: String(runId) }, { jobId: `run-${runId}` }), timeoutMs, 'queue unavailable');
}

async function closeQueue() {
  await Promise.all([queue?.close(), workflowQueue?.close()]);
  queue = undefined;
  workflowQueue = undefined;
}

module.exports = { getQueue, getWorkflowQueue, dialJobId, queueHealth, enqueueBulk, enqueueWorkflowRun, closeQueue };
