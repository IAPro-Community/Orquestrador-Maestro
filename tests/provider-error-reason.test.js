"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { resultReason } = require("../runtime/interaction/task-session");
const { hint } = require("../cli/extensions/omp/hints.cjs");

const claude = (events, { exitCode = 1, stderr = "" } = {}) => ({
  execution: { exitCode, stderr, stdout: events.map(event => JSON.stringify(event)).join("\n") },
  stageBlock: "PROVIDER_REPORTED_ERROR"
});

test("Claude max turns is not misclassified as quota because of the benign rate_limit_event", () => {
  const reason = resultReason(claude([
    { type: "system", subtype: "init", model: "claude-haiku-5-5" },
    { type: "assistant", message: { model: "claude-haiku-5-5", content: [] } },
    { type: "rate_limit_event" },
    { type: "result", subtype: "error_max_turns", is_error: true, errors: ["Reached maximum number of turns (2)"] }
  ]));
  assert.equal(reason, "PROVIDER_MAX_TURNS");
});

test("a generic provider error with rate_limit_event is not reported as quota", () => {
  const reason = resultReason(claude([
    { type: "rate_limit_event" },
    { type: "result", subtype: "error_during_execution", is_error: true, result: "The provider failed." }
  ], { exitCode: 0 }));
  assert.equal(reason, "PROVIDER_REPORTED_ERROR");
});

test("real quota and auth failures still win from error fields or stderr", () => {
  assert.equal(resultReason({ execution: { exitCode: 1, stdout: "", stderr: "429 quota exceeded" } }),
    "PROVIDER_QUOTA_OR_RATE_LIMIT");
  assert.equal(resultReason({ execution: { exitCode: 1, stdout: "", stderr: "401 authentication required" } }),
    "PROVIDER_AUTH_REQUIRED");
  assert.equal(resultReason(claude([
    { type: "rate_limit_event" },
    { type: "error", error: { message: "resource_exhausted" } }
  ])), "PROVIDER_QUOTA_OR_RATE_LIMIT");
});

test("max-turn hint explains the turn budget instead of suggesting quota wait", () => {
  const text = hint("PROVIDER_MAX_TURNS", { provider: "claude" });
  assert.match(text.what, /limite máximo de turnos/);
  assert.match(text.action, /planMaxTurns/);
  assert.doesNotMatch(text.action, /Aguarde/);
});

test("the error_max_turns subtype is enough when Claude sends no error text", () => {
  for (const is_error of [true, false]) {
    assert.equal(resultReason(claude([
      { type: "rate_limit_event" },
      { type: "result", subtype: "error_max_turns", is_error }
    ])), "PROVIDER_MAX_TURNS");
  }
});
