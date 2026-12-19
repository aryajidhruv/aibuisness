const config = require('../config/env');

// BullMQ takes plain connection options; derive them from REDIS_URL (supports redis:// and rediss://)
function redisConnection(extra = {}) {
  const u = new URL(config.REDIS_URL);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username ? decodeURIComponent(u.username) : undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname && u.pathname !== '/' ? Number(u.pathname.slice(1)) : undefined,
    ...(u.protocol === 'rediss:' && { tls: {} }),
    ...extra,
  };
}

module.exports = { redisConnection };
