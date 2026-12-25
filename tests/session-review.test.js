"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture } = require("./fixtures/interactive-session/setup");
const { loadTaskProfile, executeTaskSession } = require("../runtime/interaction/task-session");
const { createRuntimeApplication } = require("../cli/shared-context");

const role = { provider: "claude", model: "claude-haiku-5-5" };
const SKIP = { skip: process.platform === "win32", timeout: 90000 };

async function attempt(t, scenario, profile, extra = {}) {
  const f = fixture(scenario); t.after(f.cleanup);
  const saved = { ...process.env };
  Object.assign(process.env, f.env);
  t.after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); });
  const app = await createRuntimeApplication(f.root);
  const file = path.join(f.tmp, "profile.json");
  fs.writeFileSync(file, JSON.stringify({ version: 2, id: "rev", planner: role, executor: role, ...profile }));
  const state = {};
  let error = null;
  try {
    await executeTaskSession({ app, projectPath: f.root, profile: loadTaskProfile(file), task: "Validar nome do cadastro",
      approvedPlannerUse: true, approvePlan: async () => true, state, ...extra });
  } catch (e) { error = e; }
  const calls = fs.existsSync(path.join(f.home, "claude-calls.log")) ? fs.readFileSync(path.join(f.home, "claude-calls.log"), "utf8").trim().split("\n") : [];
  return { f, state, error, calls };
}

test("reviewer is optional and review:always needs one", t => {
  const f = fixture(); t.after(f.cleanup);
  const file = path.join(f.tmp, "p.json");
  fs.writeFileSync(file, JSON.stringify({ version: 2, id: "x", planner: role, executor: role, review: "always" }));
  assert.throws(() => loadTaskProfile(file), { code: "PROFILE_INVALID" });
  fs.writeFileSync(file, JSON.stringify({ version: 2, id: "x", planner: role, executor: role, review: "sometimes" }));
  assert.throws(() => loadTaskProfile(file), { code: "PROFILE_INVALID" });
});

test("review:always runs an independent read-only reviewer after passing tests; approval ends the session", SKIP, async t => {
  const r = await attempt(t, "success", { reviewer: role, review: "always" });
  assert.equal(r.error, null, r.error?.code);
  assert.deepEqual(r.calls, ["plan", "implement", "review"]);
  assert.equal(r.state.review.verdict, "approve");
  assert.equal(r.state.review.findings.length, 0);
  assert.equal(r.state.review && r.state.implement.verification.status, "passed");
});

test("auto review stays off for a small change (token economy) and on for risky/wide ones", SKIP, async t => {
  const small = await attempt(t, "success", { reviewer: role });
  assert.deepEqual(small.calls, ["plan", "implement"]);
  const risky = await attempt(t, "success", { reviewer: role }, { riskLevel: "COMPLEX" });
  assert.deepEqual(risky.calls, ["plan", "implement", "review"]);
  const never = await attempt(t, "success", { reviewer: role, review: "never" }, { riskLevel: "DEEP" });
  assert.deepEqual(never.calls, ["plan", "implement"]);
});

test("reviewer requesting changes blocks the result with its findings; reviewer writes are detected", SKIP, async t => {
  const changes = await attempt(t, "claude-review-changes", { reviewer: role, review: "always" });
  assert.equal(changes.error.code, "REVIEW_CHANGES_REQUESTED");
  assert.match(changes.error.message, /espaços/);
  assert.equal(changes.state.review.verdict, "changes");
  const writes = await attempt(t, "claude-review-write", { reviewer: role, review: "always" });
  assert.equal(writes.error.code, "REVIEWER_WRITE_DETECTED");
});

test("a required review cannot silently accept a prefix of the implementation", SKIP, async t => {
  const r = await attempt(t, "claude-oversize-review", { reviewer:role, review:"always" });
  assert.equal(r.state.implement.verification.status,"passed");
  assert.deepEqual(r.calls, ["plan","implement"]);
  assert.equal(r.error?.code,"REVIEW_INCOMPLETE_DIFF");
  assert.equal(r.state.review,undefined);
});
