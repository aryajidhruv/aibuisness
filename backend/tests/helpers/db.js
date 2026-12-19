// Test files run in parallel processes. Give each its own database so one file's
// cleanup (dropDatabase) can never delete another file's data mid-run.
function testDbUri(baseUri, suffix) {
  if (!baseUri) return undefined;
  return baseUri.replace(/(\/[^/?]*)(\?|$)/, `$1_${suffix}$2`);
}
module.exports = { testDbUri };
