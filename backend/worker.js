// Standalone worker process: places scheduled calls and runs the follow-up sweeper.
// Run it as its own service in production (set RUN_WORKER=false on the API): `npm run worker`
const mongoose = require('mongoose');
const config = require('./config/env');
const logger = require('./lib/logger');
const { closeQueue } = require('./queue');
const { startWorker } = require('./queue/worker');
const { callProvider, handleCallCompleted, rules, enforceHours, workflowDeps } = require('./services/providers');

async function main() {
  await mongoose.connect(config.MONGO_URI);
  logger.info('MongoDB connected');

  const { close } = startWorker({ provider: callProvider, onCompleted: handleCallCompleted, rules, enforceHours, logger, workflowDeps });
  logger.info({ queue: config.QUEUE_NAME, provider: callProvider.name }, 'Worker running');

  const shutdown = async (signal) => {
    logger.info({ signal }, 'Worker shutting down');
    await close();
    await closeQueue();
    await mongoose.disconnect();
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Worker failed to start');
  process.exit(1);
});
