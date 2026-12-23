"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { HINTS, hint } = require("../cli/extensions/omp/hints.cjs");

const root = path.resolve(__dirname, "..");
const sources = ["runtime/interaction/task-session.js", "runtime/interaction/session-modes.js", "runtime/interaction/session-scope.js",
  "runtime/interaction/apply-result.js", "runtime/accounts/nexus.js", "runtime/application/maestro-application.js"];

test("every code a session can end with has a plain-language hint", () => {
  const emitted = new Set();
  for (const file of sources) {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    for (const [, code] of text.matchAll(/blocked\("([A-Z][A-Z0-9_]+)"/g)) emitted.add(code);
    for (const [, code] of text.matchAll(/accountError\("([A-Z][A-Z0-9_]+)"/g)) emitted.add(code);
    for (const [, code] of text.matchAll(/return "((?:PROVIDER|SESSION|OPENCODE|MODEL_LOCK|VERIFICATION|RUN|PLANNER|REVIEWER)_[A-Z0-9_]+)"/g)) emitted.add(code);
  }
  for (const code of ["MODEL_LOCK_MISMATCH", "MODEL_LOCK_UNVERIFIED", "SESSION_NO_CHANGES", "SESSION_SCOPE_VIOLATION", "VERIFICATION_FAILED", "TRANSPORT_FAILURE", "SESSION_ERROR"]) emitted.add(code);
  const internal = new Set(["NEXUS_COMMAND_FAILED", "NEXUS_OUTPUT_INVALID", "ACCOUNT_REF_INVALID"]);
  const missing = [...emitted].filter(code => !HINTS[code] && !internal.has(code));
  assert.deepEqual(missing, []);
});
test("hints name the failing harness and never leak an unknown provider string", () => {
  assert.match(hint("PROVIDER_AUTH_REQUIRED", { provider: "claude" }).action, /`claude`/);
  assert.doesNotMatch(hint("PROVIDER_AUTH_REQUIRED", { provider: "x; rm -rf /" }).what, /rm -rf/);
  assert.deepEqual(hint("NOT_A_CODE"), hint("SESSION_ERROR"));
});
test("the troubleshooting table in the docs is generated from the same hints", () => {
  const { render, file } = require("../scripts/render-maestro-hints.js");
  const text = fs.readFileSync(file, "utf8");
  assert.equal(render(text), text, "run: node scripts/render-maestro-hints.js");
});
