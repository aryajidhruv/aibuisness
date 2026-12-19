const crypto = require('crypto');

// Logs instead of sending. Swapped for Twilio in a later phase behind the same interface:
//   send({ to, body }) -> Promise<{ id }>
function createMockSmsProvider({ logger } = {}) {
  return {
    name: 'mock',
    async send({ to, body }) {
      const id = `mock_sms_${crypto.randomUUID()}`;
      logger?.info({ to, body, id }, 'MOCK SMS (not actually sent)');
      return { id };
    },
  };
}

module.exports = { createMockSmsProvider };
