"use strict";
// What a certification run may claim. Refused requests prove that Maestro fails closed, not that a provider works: PASS
// needs, for every requested provider, at least one execution that completed and was persisted.
function certificationVerdict({ cases, requested, available }) {
  if (!cases.length) return "NOT_EXECUTED";
  const completed = new Set(cases.filter(item => item.status === "PASS" && item.runStatus === "completed").map(item => item.providerId));
  if (!completed.size) return "NOT_EXECUTED";
  return cases.every(item => item.status === "PASS") && available.length === requested.length &&
    requested.every(id => completed.has(id)) ? "PASS" : "PARTIAL";
}
module.exports = { certificationVerdict };
