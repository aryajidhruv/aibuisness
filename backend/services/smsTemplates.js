const OPT_OUT = 'Reply STOP to opt out.';

const smsTemplates = {
  // score 31-59: lukewarm, one message then we stop
  interestNudge: (name) =>
    `Hi ${name}, thanks for speaking with us. We've sent over more details - reach out any time if you'd like to continue. ${OPT_OUT}`,
  // no answer / busy / voicemail
  willCallLater: (name) => `Hi ${name}, we tried to reach you by phone. We'll call you again tomorrow. ${OPT_OUT}`,
};

module.exports = { smsTemplates };
