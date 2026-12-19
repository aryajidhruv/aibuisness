// Real SMS through Twilio's REST API (plain HTTPS, no SDK).
//   send({ to, body }) -> Promise<{ id }>      id is the message SID, used to match delivery callbacks
//
// Twilio trial accounts can only text numbers verified in the Twilio console and prefix every message
// with "Sent from your Twilio trial account". Sending to India also needs DLT registration.

const KNOWN_ERRORS = {
  21608: 'This number is not verified for your Twilio trial account. Verify it in the Twilio console, or upgrade the account.',
  21610: 'The recipient has opted out (replied STOP).',
  21211: 'The phone number is not a valid mobile number.',
  21614: 'The number cannot receive SMS.',
  30007: 'The carrier filtered the message.',
};

function createTwilioSmsProvider({ accountSid, authToken, from, messagingServiceSid, statusCallbackUrl, fetchImpl = fetch, logger }) {
  if (!from && !messagingServiceSid) throw new Error('Twilio needs TWILIO_FROM_NUMBER or TWILIO_MESSAGING_SERVICE_SID');

  return {
    name: 'twilio',
    async send({ to, body }) {
      const form = new URLSearchParams({ To: to, Body: body });
      if (messagingServiceSid) form.set('MessagingServiceSid', messagingServiceSid);
      else form.set('From', from);
      if (statusCallbackUrl) form.set('StatusCallback', statusCallbackUrl);

      let res;
      try {
        res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
          method: 'POST',
          signal: AbortSignal.timeout(15000),
          headers: {
            Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form,
        });
      } catch (err) {
        throw Object.assign(new Error(`Twilio request failed: ${err.message}`), { transient: true });
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = KNOWN_ERRORS[data.code] || data.message || `Twilio responded ${res.status}`;
        logger?.warn({ code: data.code, status: res.status }, 'Twilio rejected the message');
        throw Object.assign(new Error(message), { code: data.code, status: res.status });
      }
      return { id: data.sid };
    },
  };
}

module.exports = { createTwilioSmsProvider, KNOWN_ERRORS };
