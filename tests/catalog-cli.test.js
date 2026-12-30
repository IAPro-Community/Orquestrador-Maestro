"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { fixture } = require("./fixtures/interactive-session/setup");
const { loadTaskProfile } = require("../runtime/interaction/task-session");
const { runMode } = require("../runtime/interaction/session-modes");
const { createRuntimeApplication } = require("../cli/shared-context");

const catalog = path.resolve(__dirname, "../cli/extensions/omp/catalog.cjs");
const call = (f, args, input) => {
  const result = spawnSync(process.execPath, [catalog, ...args], { cwd: f.root, env: f.env, encoding: "utf8", input, timeout: 60000 });
  return { status: result.status, json: JSON.parse(result.stdout.trim().split("\n")[0]) };
};
const SKIP = { skip: process.platform === "win32", timeout: 90000 };

test("catalog CLI: state, set, models, accounts (no identity), save-profile, errors as JSON", SKIP, t => {
  const f = fixture(); t.after(f.cleanup);
  const state = call(f, ["state"]).json;
  // First launch: a working profile is built from what is installed (Claude shim + an eligible Nexus account).
  assert.deepEqual(state.active, { profile: "auto", mode: "maestro", accounts: { claude: "claude:work" } });
  assert.equal(state.firstRun.created, true);
  assert.equal(state.current.planner, "claude/claude-opus-5-5 @claude:work");
  assert.equal(state.current.executor, "claude/claude-haiku-5-5 @claude:work");
  assert.equal(call(f, ["state"]).json.firstRun.created, false, "only on the very first launch");
  assert.ok(state.profiles.some(p => p.id === "haiku-haiku") && state.modes.includes("plan") && !state.modes.includes("goal"));
  assert.deepEqual(call(f, ["set", "haiku-haiku", "plan"]).json.active, { profile: "haiku-haiku", mode: "plan", accounts: { claude: "claude:work" } });
  assert.equal(call(f, ["state"]).json.current.id, "haiku-haiku");
  assert.ok(call(f, ["models", "claude"]).json.models.some(m => m.id === "claude-haiku-5-5" && m.source === "configured"));
  const accounts = call(f, ["accounts"]);
  assert.equal(accounts.json.installed, true);
  assert.ok(accounts.json.accounts.some(a => a.provider === "claude" && a.profile === "work" && a.eligible));
  assert.doesNotMatch(JSON.stringify(accounts.json), /example\.invalid|person@/);
  const raw = { version: 2, id: "saved-one", planner: { provider: "claude", model: "claude-haiku-5-5" }, executor: { provider: "claude", model: "claude-haiku-5-5" } };
  assert.equal(call(f, ["save-profile"], JSON.stringify(raw)).json.saved.id, "saved-one");
  assert.ok(fs.existsSync(path.join(f.home, ".orquestrador/profiles/saved-one.json")));
  const bad = call(f, ["save-profile"], JSON.stringify({ ...raw, id: "bad", fallback: "auto" }));
  assert.equal(bad.status, 1);
  assert.equal(bad.json.error.code, "PROFILE_INVALID");
  assert.equal(call(f, ["set", "ghost", "-"]).json.error.code, "PROFILE_NOT_FOUND");
  assert.equal(call(f, ["frobnicate"]).json.error.code, "CATALOG_USAGE");
});

test("catalog CLI: runs lists this project's session runs by id with no prompt, plan or path content", SKIP, async t => {
  const f = fixture(); t.after(f.cleanup);
  assert.deepEqual(call(f, ["runs"]).json.runs, []);
  const saved = { ...process.env };
  Object.assign(process.env, f.env);
  t.after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); });
  const app = await createRuntimeApplication(f.root);
  const file = path.join(f.tmp, "p.json");
  fs.writeFileSync(file, JSON.stringify({ version: 2, id: "h", planner: { provider: "claude", model: "claude-haiku-5-5" }, executor: { provider: "claude", model: "claude-haiku-5-5" } }));
  await runMode({ app, projectPath: f.root, profile: loadTaskProfile(file), task: "Validar nome do cadastro", mode: "maestro", approvedPlannerUse: true, approvePlan: async () => true });
  const { runs } = call(f, ["runs"]).json;
  assert.deepEqual(runs.map(r => r.stage).sort(), ["implement", "plan"]);
  assert.ok(runs.every(r => r.status === "completed" && r.provider === "claude" && r.model === "claude-haiku-5-5" && /^run-/.test(r.id) && /^maestro-session-/.test(r.branch)));
  assert.deepEqual(Object.keys(runs[0]).sort(), ["branch", "id", "model", "provider", "stage", "startedAt", "status"]);
});
