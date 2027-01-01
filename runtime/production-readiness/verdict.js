"use strict";
// The only place that says GO. Inputs are gate results, open findings and whether an independent review covered this commit.
const { approved } = require("./gates");

const OPEN = new Set(["open", "in_progress", "stuck", "waiting_human", "disputed", "fixed"]); // "fixed" still needs the reviewer
const isOpen = item => OPEN.has(item.status);

function evaluate({ config, gates = {}, items = [], review = null, head }) {
  const required = config.gates.filter(gate => gate.required);
  const current = id => gates[id]?.head === head ? gates[id] : null;
  const failed = required.filter(gate => current(gate.id)?.status === "failed").map(gate => gate.id);
  const unproven = required.filter(gate => !failed.includes(gate.id) && !approved(current(gate.id))).map(gate => gate.id);
  const blocking = items.filter(item => isOpen(item) && item.source !== "gate" && config.severities.blocking.includes(item.severity)).map(item => item.id);
  // A limitation somebody chose to keep does not block, but the result says so instead of a plain GO.
  const accepted = items.filter(item => item.status === "accepted" && config.severities.blocking.includes(item.severity)).map(item => item.id);
  const reviewed = review?.head === head && review.valid === true;
  const reasons = [...failed.map(id => "GATE_FAILED:" + id), ...blocking.map(id => "FINDING_OPEN:" + id), ...(reviewed ? [] : ["INDEPENDENT_REVIEW_MISSING"]),
    ...unproven.map(id => "GATE_UNPROVEN:" + id), ...accepted.map(id => "RISK_ACCEPTED:" + id)];
  const verdict = failed.length || blocking.length || !reviewed || !required.length ? "NO_GO" : unproven.length || accepted.length ? "GO_CONDITIONAL" : "GO";
  return Object.freeze({ verdict, head, reasons: required.length ? reasons : [...reasons, "NO_REQUIRED_GATES"], failed, unproven, blocking, accepted, reviewed,
    score: [failed.length, blocking.length, items.filter(isOpen).length] });
}

// Fewer failed gates first, then fewer blocking findings, then a smaller backlog.
function improved(score, best) {
  if (!best) return true;
  for (let i = 0; i < score.length; i++) if (score[i] !== best[i]) return score[i] < best[i];
  return false;
}

module.exports = { evaluate, improved, isOpen };
