"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { fixture } = require("./fixtures/interactive-session/setup");
const { checkModelLock } = require("../runtime/providers/model-lock");
const { CodexAdapter } = require("../runtime/providers");
const cli = path.resolve(__dirname, "../bin/orquestrador-maestro.js");

function run(t, scenario, approval = "sim", planApproval = "sim") {
  const f = fixture(scenario);
  t.after(f.cleanup);
  const response = spawnSync(process.execPath, [cli, "session", "--project-path", f.root, "--profile", "neon-deepseek"], {
    env: f.env, cwd: f.root, encoding: "utf8", timeout: 30000,
    input: ["1", "ORIGINAL_TASK_MARKER: rejeitar nome vazio ou espaços; aceitar Matemática e preservar UI",
      approval, planApproval, "/plan", "/diff", "/tests", "/exit", ""].join("\n")
  });
  assert.ifError(response.error);
  const output = response.stdout + response.stderr;
  assert.equal(fs.readFileSync(path.join(f.root, "form.js"), "utf8"), "exports.validName = function(name) { return true; };\n");
  assert.match(fs.readFileSync(path.join(f.root, "view.html"), "utf8"), /local uncommitted/);
  const match = output.match(/Worktree: (.+) \| (maestro-session-[^\s]+)/);
  const storePath = path.join(f.root, ".orquestrador/runtime/runs.json");
  return { output, status: response.status, f, workspace: match?.[1],
    store: fs.existsSync(storePath) ? JSON.parse(fs.readFileSync(storePath, "utf8")) : null };
}

test("full interactive CLI: two simulated CLIs, plan, diff, real final tests, isolated worktree, recorded models", { skip: process.platform === "win32" }, t => {
  const result = run(t, "success");
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /CONCLUÍDO/);
  assert.match(result.output, /gemini-4-neon-medium \[confirmado\]/);
  assert.match(result.output, /opencode\/deepseek-v4\.1-flash \[confirmado\]/);
  assert.match(result.output, /Validar → Maestro/);
  assert.match(result.output, /\+exports.validName.*name.trim/);
  assert.match(result.output, /Testes: passed/);
  assert.match(result.output, /Matemática/);
  assert.match(result.output, /nome vazio/);
  assert.match(result.output, /interface preservada/);
  assert.doesNotMatch(result.output, /skipping running files/);
  assert.ok(result.workspace);
  assert.notEqual(result.workspace, result.f.root);
  assert.equal(fs.readFileSync(path.join(result.workspace, "view.html"), "utf8"), "<label>Nome</label><input name='nome'>\n");
  assert.equal(result.store.runs.length, 2);
  assert.ok(result.store.runs.every(item => item.metadata.modelLock.verified));
  assert.equal(result.store.verifications.find(item => item.status === "passed").checks.length, 1);
});

test("a plan that also lists a test file keeps only the editable files", { skip: process.platform === "win32" }, t => {
  const result = run(t, "plan-mixed-scope");
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /CONCLUÍDO/);
  assert.match(result.output, /Arquivos:\n  - form\.js\nRestrições:/);
});

for (const [scenario, reason, validatorRan] of [
  ["mismatch-planner", "MODEL_LOCK_MISMATCH", false],
  ["unverified-planner", "MODEL_LOCK_UNVERIFIED", false],
  ["planner-write", "PLANNER_WRITE_DETECTED", false],
  ["plan-test-scope", "PLAN_INVALID", false],
  ["mismatch-executor", "MODEL_LOCK_MISMATCH", false],
  ["unverified-executor", "MODEL_LOCK_UNVERIFIED", false],
  ["execution-error", "PROVIDER_EXECUTION_FAILED", false],
  ["quota", "PROVIDER_QUOTA_OR_RATE_LIMIT", false],
  ["auth", "PROVIDER_AUTH_REQUIRED", false],
  ["outside-scope", "SESSION_SCOPE_VIOLATION", false],
  ["tamper", "SESSION_SCOPE_VIOLATION", false],
  ["test-tamper", "SESSION_SCOPE_VIOLATION", false],
  ["error-event", "PROVIDER_REPORTED_ERROR", false],
  ["test-fail", "VERIFICATION_FAILED", true],
  ["v2-policy-tamper", "OPENCODE_POLICY_CHANGED", false]
]) {
  test("session refuses " + scenario, { skip: process.platform === "win32" }, t => {
    const result = run(t, scenario);
    assert.equal(result.status, 1, result.output);
    assert.match(result.output, new RegExp("BLOQUEADO: " + reason), result.output);
    assert.doesNotMatch(result.output, /CONCLUÍDO/);
    assert.equal(result.output.includes("Validar → Maestro"), validatorRan, result.output);
    if (validatorRan) { assert.match(result.output, /Testes: failed/); assert.match(result.output, /Matemática/); }
  });
}

test("session refuses unapproved model use and unapproved plan", { skip: process.platform === "win32" }, t => {
  const denied = run(t, "success", "n");
  assert.equal(denied.status, 1);
  assert.match(denied.output, /MODEL_USE_NOT_APPROVED/);
  assert.equal(denied.workspace, undefined);
  const deniedPlan = run(t, "success", "sim", "n");
  assert.equal(deniedPlan.status, 1, deniedPlan.output);
  assert.match(deniedPlan.output, /PLAN_NOT_APPROVED/);
  assert.doesNotMatch(deniedPlan.output, /Implementar →/);
});
test("model lock never treats requested model, assistant text or partial attribution as proof", () => {
  const expected = "opencode/deepseek-v4.1-flash";
  const json = value => JSON.stringify(value);
  assert.equal(checkModelLock("opencode", expected, json({ type: "text", part: {text: expected} })).code, "MODEL_LOCK_UNVERIFIED");
  assert.equal(checkModelLock("opencode", expected, [
    json({ type: "step_finish", sessionID: "ses_1", modelID: "deepseek-v4.1-flash", providerID: "opencode" }),
    json({ type: "step_finish", sessionID: "ses_1" })
  ].join("\n")).code, "MODEL_LOCK_UNVERIFIED");
  assert.equal(checkModelLock("agy", "neon", json({ event: "result", result: { status: "SUCCESS", response: "neon" } })).code, "MODEL_LOCK_UNVERIFIED");
  assert.equal(new CodexAdapter().supportsExplicitModelLock, undefined);
});

test("official sanitized session metadata fallback confirms the executor without inference", { skip: process.platform === "win32" }, t => {
  const result = run(t, "export-model");
  assert.equal(result.status, 0, result.output);
  assert.equal(result.store.runs.find(run => run.providerId === "opencode").metadata.modelLock.source, "sanitized-session-metadata");
});

test("runtime refuses explicit model lock on uncertified adapter before detection or dispatch", async () => {
  const { MaestroApplication, ProviderRegistry } = require("../runtime/application");
  const provider = new CodexAdapter();
  provider.detect = () => { throw new Error("must not detect"); };
  const app = new MaestroApplication({ providers: new ProviderRegistry([provider]),
    store: { initialize: async () => {} } });
  await assert.rejects(app.createRun({ providerId: "codex", model: "gpt-test", description: "fixture",
    interactiveScope: { stage: "plan" } }), { code: "MODEL_LOCK_DISPATCH_UNSUPPORTED" });
});

test("OpenCode v2 documented workspace policy is temporary and scope-bound", { skip: process.platform === "win32" }, t => {
  const result = run(t, "v2-success");
  assert.equal(result.status, 0, result.output);
  assert.equal(fs.existsSync(path.join(result.workspace, ".opencode/opencode.json")), false);
});

test("missing official provider blocks before creating a worktree", async () => {
  const { executeTaskSession, loadTaskProfile } = require("../runtime/interaction/task-session");
  const app = { providers: { get: () => ({ supportsExplicitModelLock: () => true,
    observeModelLock() {}, detect: async () => ({ installed: false }) }) } };
  await assert.rejects(executeTaskSession({ app, task: "fixture", profile: loadTaskProfile(),
    approvedPlannerUse: true }), { code: "PROVIDER_NOT_INSTALLED" });
});
