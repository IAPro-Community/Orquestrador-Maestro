"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture } = require("./fixtures/interactive-session/setup");
const { loadTaskProfile, executeTaskSession } = require("../runtime/interaction/task-session");
const { createNexusAccounts } = require("../runtime/accounts/nexus");
const { createRuntimeApplication } = require("../cli/shared-context");

const write = (dir, profile) => { const file = path.join(dir, "profile.json"); fs.writeFileSync(file, JSON.stringify(profile)); return file; };
const base = { version: 2, id: "claude-claude",
  planner: { provider: "claude", model: "claude-haiku-5-5", account: "claude:work" },
  executor: { provider: "claude", model: "claude-haiku-5-5", account: "claude:balance" } };

test("profile v2: independent roles accepted; unknown fields, aliases, mismatched accounts and fallbacks refused", t => {
  const f = fixture(); t.after(f.cleanup);
  const ok = loadTaskProfile(write(f.tmp, { ...base, reviewer: { provider: "opencode", model: "opencode/deepseek-v4.1-flash" },
    limits: { planMaxTurns: 4, implementMaxTurns: 10, timeoutMs: 120000 }, budget: { maxCalls: 3 } }));
  assert.equal(ok.version, 2);
  assert.equal(ok.reviewer.provider, "opencode");
  assert.equal(Object.isFrozen(ok.planner), true);
  const bad = (patch, code = "PROFILE_INVALID") => assert.throws(() => loadTaskProfile(write(f.tmp, { ...base, ...patch })), { code });
  bad({ extra: 1 });
  bad({ planner: { ...base.planner, model: "default" } });
  bad({ planner: { ...base.planner, provider: "gpt" } });
  bad({ planner: { ...base.planner, account: "codex:perfil" } });
  bad({ planner: { ...base.planner, account: "claude:../x" } }, "ACCOUNT_REF_INVALID");
  bad({ executor: { provider: "opencode", model: "deepseek" } });
  bad({ fallback: "auto" });
  bad({ limits: { implementMaxTurns: 0 } });
  bad({ budget: { maxCalls: 99 } });
  // v1 stays strict and unchanged.
  assert.equal(loadTaskProfile().id, "neon-deepseek");
});

async function inFixture(t, scenario, profile, accountsOverride) {
  const f = fixture(scenario); t.after(f.cleanup);
  const saved = { ...process.env };
  Object.assign(process.env, f.env);
  t.after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); });
  const app = await createRuntimeApplication(f.root);
  const accounts = createNexusAccounts({ env: { MAESTRO_NEXUS_BIN: path.join(f.tmp, "bin", "nexus") } });
  const state = {};
  const stages = [];
  const attempt = async () => {
    try {
      await executeTaskSession({ app, projectPath: f.root, profile: loadTaskProfile(write(f.tmp, profile)), task: "ORIGINAL_TASK_MARKER corrigir",
        approvedPlannerUse: true, state, accounts: accountsOverride || accounts, approvePlan: async () => true,
        onStage: (stage, data) => stages.push([stage, data]) });
      return null;
    } catch (error) { return error; }
  };
  const events = async () => {
    const runs = JSON.parse(fs.readFileSync(path.join(f.root, ".orquestrador/runtime/runs.json"), "utf8"));
    return runs;
  };
  return { f, state, stages, attempt, events };
}

test("Claude planner + Claude executor, each through its own Nexus account, model verified, no identity persisted", { skip: process.platform === "win32", timeout: 60000 }, async t => {
  const s = await inFixture(t, "success", base);
  const error = await s.attempt();
  assert.equal(error, null, error?.code || error?.message);
  assert.equal(s.state.implement.verification.status, "passed");
  assert.match(fs.readFileSync(path.join(s.state.workspace, "form.js"), "utf8"), /trim\(\)/);
  assert.match(fs.readFileSync(path.join(s.f.root, "form.js"), "utf8"), /return true/, "original checkout untouched");
  // planner ran in claude:work; the balance ref was pinned to Nexus's pick (spare) before the executor ran.
  assert.deepEqual(fs.readFileSync(path.join(s.f.home, "claude-profiles.log"), "utf8").trim().split("\n"), ["claude:work", "claude:spare"]);
  assert.deepEqual(s.stages.filter(([stage]) => stage === "plan" || stage === "implement").map(([, data]) => data.account), ["claude:work", "claude:spare"]);
  for (const run of [s.state.plan, s.state.implement]) assert.equal(run.modelLock.verified, true);
  const raw = fs.readFileSync(path.join(s.f.root, ".orquestrador/runtime/runs.json"), "utf8");
  assert.match(raw, /"provider.account"|provider\.account/);
  assert.match(raw, /"profile": "spare"/);
  assert.match(raw, /"requested": "claude:balance"/);
  assert.match(raw, /"balanced": true/);
  assert.doesNotMatch(raw, /example\.invalid|person@/, "account identity persisted in RunStore");
});

test("exhausted account blocks before any provider runs; Maestro never switches account by itself", { skip: process.platform === "win32", timeout: 60000 }, async t => {
  const s = await inFixture(t, "success", { ...base, planner: { ...base.planner, account: "claude:empty" } });
  const error = await s.attempt();
  assert.equal(error.code, "ACCOUNT_EXHAUSTED");
  assert.equal(fs.existsSync(path.join(s.f.home, "claude-profiles.log")), false);
  assert.equal(s.stages.length, 0);
});

test("Claude reporting a different model than requested is blocked (no silent substitution)", { skip: process.platform === "win32", timeout: 60000 }, async t => {
  const s = await inFixture(t, "claude-mismatch", base);
  const error = await s.attempt();
  assert.equal(error.code, "MODEL_LOCK_MISMATCH");
  assert.equal(s.state.implement, undefined);
});

test("an expired Claude login is reported as PROVIDER_AUTH_REQUIRED, not a generic failure", { skip: process.platform === "win32", timeout: 60000 }, async t => {
  const s = await inFixture(t, "claude-oauth-expired", base);
  const error = await s.attempt();
  assert.equal(error.code, "PROVIDER_AUTH_REQUIRED");
  assert.equal(s.state.implement, undefined);
});

const codexBase = { version: 2, id: "luna-haiku",
  planner: { provider: "codex", model: "gpt-6-luna", account: "codex:lab" },
  executor: { provider: "claude", model: "claude-haiku-5-5", account: "claude:work" } };

test("Codex (Luna) plans through Nexus; model confirmed from its session record, which is the only file read", { skip: process.platform === "win32", timeout: 60000 }, async t => {
  const s = await inFixture(t, "success", codexBase);
  const error = await s.attempt();
  assert.equal(error, null, error?.code || error?.message);
  assert.equal(s.state.plan.modelLock.source, "codex-session-record");
  assert.deepEqual(s.state.plan.modelLock.observed, ["gpt-6-luna"]);
  assert.equal(s.state.implement.verification.status, "passed");
  const raw = fs.readFileSync(path.join(s.f.root, ".orquestrador/runtime/runs.json"), "utf8");
  assert.doesNotMatch(raw, /SECRET_MARKER|PRIVATE_CONTENT_MARKER|secret-account-id|codex-home-lab/, "session record content or home path persisted");
});
test("Codex that ran a different model than requested is blocked", { skip: process.platform === "win32", timeout: 60000 }, async t => {
  const error = await (await inFixture(t, "codex-mismatch", codexBase)).attempt();
  assert.equal(error.code, "MODEL_LOCK_MISMATCH");
});
test("Codex without a readable session record stays unverified and blocks", { skip: process.platform === "win32", timeout: 60000 }, async t => {
  const error = await (await inFixture(t, "codex-no-record", codexBase)).attempt();
  assert.equal(error.code, "MODEL_LOCK_UNVERIFIED");
});
test("Codex aliases are refused before dispatch", { skip: process.platform === "win32", timeout: 60000 }, async t => {
  const s = await inFixture(t, "success", { ...codexBase, planner: { ...codexBase.planner, model: "luna" } });
  assert.equal((await s.attempt()).code, "MODEL_LOCK_DISPATCH_UNSUPPORTED");
});
