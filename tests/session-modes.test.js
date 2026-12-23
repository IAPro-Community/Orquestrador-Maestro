"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture } = require("./fixtures/interactive-session/setup");
const { loadTaskProfile } = require("../runtime/interaction/task-session");
const { runMode, extractMentions, chooseStrategy, goalLimits, MODES } = require("../runtime/interaction/session-modes");
const { createRuntimeApplication } = require("../cli/shared-context");

const PROFILE = { version: 2, id: "claude-claude",
  planner: { provider: "claude", model: "claude-haiku-5-5" }, executor: { provider: "claude", model: "claude-haiku-5-5" } };

async function setup(t, scenario = "success") {
  const f = fixture(scenario); t.after(f.cleanup);
  const saved = { ...process.env };
  Object.assign(process.env, f.env);
  t.after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); });
  const app = await createRuntimeApplication(f.root);
  const file = path.join(f.tmp, "profile.json");
  fs.writeFileSync(file, JSON.stringify(PROFILE));
  const calls = () => fs.existsSync(path.join(f.home, "claude-calls.log")) ? fs.readFileSync(path.join(f.home, "claude-calls.log"), "utf8").trim().split("\n") : [];
  const base = { app, projectPath: f.root, profile: loadTaskProfile(file), approvedPlannerUse: true, approvePlan: async () => true };
  return { f, calls, base };
}
const SKIP = { skip: process.platform === "win32", timeout: 90000 };

test("mention parsing and strategy: only tiny file-scoped tasks go direct; risk/complexity go planned", () => {
  assert.deepEqual(extractMentions("ajuste @src/a.js e @b.html. veja @c/d.test.ts, fim @"), ["src/a.js", "b.html", "c/d.test.ts"]);
  assert.equal(chooseStrategy("Corrija o texto do label", ["form.js"]).strategy, "direct");
  assert.equal(chooseStrategy("Corrija o texto do label", []).strategy, "planned", "no files, nothing to scope");
  assert.equal(chooseStrategy("Corrija o texto do label", ["a", "b", "c", "d"]).strategy, "planned");
  assert.equal(chooseStrategy("migrar a autenticação do módulo", ["a.js"]).strategy, "planned");
  assert.deepEqual([...MODES], ["native", "maestro", "plan", "goal"]);
  assert.throws(() => goalLimits({ maxIterations: 9 }), { code: "GOAL_LIMITS_INVALID" });
});

test("Plan mode: planner only, no implementation, no change in any checkout", SKIP, async t => {
  const s = await setup(t);
  const result = await runMode({ ...s.base, mode: "plan", task: "Validar nome do cadastro" });
  assert.deepEqual(s.calls(), ["plan"]);
  assert.ok(result.state.planArtifact.files.includes("form.js"));
  assert.equal(result.state.implement, undefined);
  assert.match(fs.readFileSync(path.join(result.state.workspace, "form.js"), "utf8"), /return true/);
  assert.match(fs.readFileSync(path.join(s.f.root, "form.js"), "utf8"), /return true/);
});

test("direct strategy: executor only, scoped to the @files", SKIP, async t => {
  const s = await setup(t);
  const result = await runMode({ ...s.base, mode: "maestro", task: "Corrija o texto do label em @form.js" });
  assert.deepEqual(s.calls(), ["implement"]);
  assert.equal(result.state.plan, undefined);
  assert.deepEqual(result.state.planArtifact.files, ["form.js"]);
  assert.equal(result.state.implement.verification.status, "passed");
  await assert.rejects(runMode({ ...s.base, mode: "maestro", task: "Corrija o label em @view.html @nao-existe.js" }), { code: "BUILD_FILES_INVALID" });
});

test("Maestro mode picks the strategy: simple+file = 1 call (direct); otherwise plan + implement", SKIP, async t => {
  const direct = await setup(t);
  const a = await runMode({ ...direct.base, mode: "maestro", task: "Corrija o texto do label em @form.js" });
  assert.equal(a.strategy, "direct");
  assert.deepEqual(direct.calls(), ["implement"]);
  const planned = await setup(t);
  const b = await runMode({ ...planned.base, mode: "maestro", task: "Validar nome do cadastro" });
  assert.equal(b.strategy, "planned");
  assert.deepEqual(planned.calls(), ["plan", "implement"]);
});

test("Native mode is not a Maestro execution", SKIP, async t => {
  const s = await setup(t);
  await assert.rejects(runMode({ ...s.base, mode: "native", task: "x" }), { code: "MODE_UNSUPPORTED" });
});

test("Goal mode: fails once, needs approval to continue, then PASS with the Maestro policy decision", SKIP, async t => {
  const s = await setup(t, "claude-fail-first");
  const asked = [];
  const result = await runMode({ ...s.base, mode: "goal", task: "Validar nome do cadastro",
    approveContinue: async info => { asked.push(info); return true; } });
  assert.equal(result.decision, "PASS");
  assert.deepEqual(result.iterations.map(i => [i.iteration, i.decision]), [[1, "BLOCKED_NEEDS_USER"], [2, "PASS"]]);
  assert.equal(result.iterations[0].reason, "COST_USAGE_UNAVAILABLE", "unknown USD never unlocks unattended continuation");
  assert.deepEqual(asked.map(a => a.failure), ["VERIFICATION_FAILED"]);
  assert.deepEqual(s.calls(), ["plan", "implement", "plan", "implement"]);
  assert.equal(result.calls, 4);
});

test("Goal mode never continues without approval", SKIP, async t => {
  const s = await setup(t, "claude-fail-first");
  const result = await runMode({ ...s.base, mode: "goal", task: "Validar nome do cadastro", approveContinue: async () => false });
  assert.equal(result.decision, "BLOCKED_NEEDS_USER");
  assert.equal(result.reason, "CONTINUATION_NOT_APPROVED");
  assert.equal(s.calls().length, 2);
});

test("Goal mode stops a repeated identical failure and honours the call budget", SKIP, async t => {
  const repeated = await setup(t, "claude-fail-always");
  const a = await runMode({ ...repeated.base, mode: "goal", task: "Validar nome do cadastro", approveContinue: async () => true,
    limits: { maxRepeatSameFailure: 2 } });
  assert.equal(a.reason, "REPEATED_FAILURE_LIMIT");
  assert.equal(a.iterations.length, 2);
  const budget = await setup(t, "claude-fail-always");
  const b = await runMode({ ...budget.base, mode: "goal", task: "Validar nome do cadastro", approveContinue: async () => true,
    limits: { maxCalls: 3, maxRepeatSameFailure: 5 } });
  assert.equal(b.reason, "CALL_BUDGET_EXHAUSTED");
  assert.equal(budget.calls().length, 2);
});
