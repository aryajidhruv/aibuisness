// A complete, valid call script for tests
const validScript = (over = {}) => ({
  business: { company: 'SolarMax', offer: 'Rooftop solar panels with a free site visit', agentName: 'Riya', language: 'English', tone: 'friendly' },
  opening: { greeting: 'Hi {{name}}, this is {{agentName}} from {{company}}.', aiDisclosure: 'I am an AI assistant.' },
  pitch: 'We help homeowners cut their electricity bill with rooftop solar. This month we offer a free site visit.',
  questions: ['Do you pay more than 3000 rupees a month for electricity?', 'Do you own your home?'],
  objections: [{ objection: 'too expensive', response: 'Most customers recover the cost in about four years, and there is no obligation for the site visit.' }, { objection: 'not now', response: 'No problem, when would be a better time to call?' }],
  closing: { interested: 'Great, we will call you to book your free site visit.', notInterested: 'Thank you for your time, have a lovely day.' },
  rules: { maxCallMinutes: 5, extra: '' },
  ...over,
});
module.exports = { validScript };
