const { Worker } = require('bullmq');
const config = require('../config/env');
const { redisConnection } = require('./connection');
const { getQueue } = require('./index');
const { processDial } = require('./dialProcessor');
const { sweepDueLeads } = require('./sweeper');

function startWorker({ provider, onCompleted, rules, enforceHours, logger }) {
  const queue = getQueue();
  const deps = { provider, onCompleted, rules, enforceHours, logger };

  const worker = new Worker(
    config.QUEUE_NAME,
    (job) => (job.name === 'sweep' ? sweepDueLeads({ queue }) : processDial(job, deps)),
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

  return { worker, close: () => worker.close() };
}

module.exports = { startWorker };
