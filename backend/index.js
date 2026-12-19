const mongoose = require('mongoose');
const config = require('./config/env');
const logger = require('./lib/logger');
const app = require('./app');

async function main() {
  await mongoose.connect(config.MONGO_URI);
  logger.info('MongoDB connected');

  // Make sure unique indexes (e.g. one lead per phone per user) exist before serving traffic
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

  const server = app.listen(config.PORT, () => logger.info(`Server running on ${config.PORT} (${config.NODE_ENV})`));

  const shutdown = (signal) => {
    logger.info({ signal }, 'Shutting down');
    server.close(async () => {
      await mongoose.disconnect();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start');
  process.exit(1);
});
