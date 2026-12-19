const pino = require('pino');
const config = require('../config/env');

module.exports = pino({
  level: config.LOG_LEVEL,
  redact: ['req.headers.cookie', 'req.headers.authorization', 'req.headers["x-vapi-secret"]'],
  ...(config.NODE_ENV === 'development' && { transport: { target: 'pino-pretty', options: { colorize: true } } }),
});
