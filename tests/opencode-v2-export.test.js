"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { fixture } = require("./fixtures/interactive-session/setup");
const { checkOpenCodeExport } = require("../runtime/providers/model-lock");
const { loadTaskProfile } = require("../runtime/interaction/task-session");
const { runMode } = require("../runtime/interaction/session-modes");
const { createRuntimeApplication } = require("../cli/shared-context");

const SID = "ses_d672844c0ffeOYOwSXtmhhqBFP";
const model = { id: "deepseek-v4.1-flash", providerID: "flatt", variant: "default" };
// Shape of a real `opencode session export --sanitize --standalone` (OpenCode 2.4.6), content removed.
const real = (patch = {}, assistant = {}) => ({ info: { id: SID, model, outcome: "succeeded", ...patch },
  messages: [{ id: "a", type: "user", text: "x" }, { id: "b", type: "assistant", agent: "build", model, finish: "stop", ...assistant }, { id: "c", type: "idle", outcome: "succeeded" }] });

test("OpenCode 2.x export: provider/model read from the assistant turn and the session", () => {
  const ok = checkOpenCodeExport("flatt/deepseek-v4.1-flash", SID, real());
  assert.equal(ok.verified, true);
  assert.deepEqual(ok.observed, ["flatt/deepseek-v4.1-flash"]);
  assert.equal(checkOpenCodeExport("flatt/other", SID, real()).code, "MODEL_LOCK_MISMATCH");
  assert.equal(checkOpenCodeExport("opencode/deepseek-v4.1-flash", SID, real()).code, "MODEL_LOCK_MISMATCH", "same model id on another provider is not the requested model");
});
test("OpenCode 2.x export: anything incomplete or inconsistent is unverified, never assumed", () => {
  const expected = "flatt/deepseek-v4.1-flash";
  assert.equal(checkOpenCodeExport(expected, SID, real({ outcome: "failed" })), null);
  assert.equal(checkOpenCodeExport(expected, "ses_other", real()), null);
  assert.equal(checkOpenCodeExport(expected, SID, real({}, { model: undefined })), null);
  assert.equal(checkOpenCodeExport(expected, SID, real({}, { model: { id: "deepseek-v4.1-flash" } })), null);
  assert.equal(checkOpenCodeExport(expected, SID, real({ model: { id: "x", providerID: "flatt" } })).code, "MODEL_LOCK_MISMATCH", "session model must agree with the turns");
  assert.equal(checkOpenCodeExport(expected, SID, { info: { id: SID, outcome: "succeeded" }, messages: [{ type: "user" }] }), null);
});
test("OpenCode 1.x export format still works", () => {
  const v1 = { info: { id: SID }, messages: [{ info: { role: "assistant", sessionID: SID, providerID: "opencode", modelID: "deepseek-v4.1-flash" } }] };
  assert.equal(checkOpenCodeExport("opencode/deepseek-v4.1-flash", SID, v1).verified, true);
});

async function build(t, scenario) {
  const f = fixture(scenario); t.after(f.cleanup);
  const saved = { ...process.env };
  Object.assign(process.env, f.env);
  t.after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); });
  const app = await createRuntimeApplication(f.root);
  const file = path.join(f.tmp, "p.json");
  fs.writeFileSync(file, JSON.stringify({ version: 2, id: "oc", planner: { provider: "claude", model: "claude-haiku-5-5" },
    executor: { provider: "opencode", model: "flatt/deepseek-v4.1-flash" } }));
  return { f, run: () => runMode({ app, projectPath: f.root, profile: loadTaskProfile(file), task: "Corrija o label: Validar nome do cadastro em @form.js", mode: "maestro", approvedPlannerUse: true, approvePlan: async () => true }) };
}
test("OpenCode 2.x executor (Flatt) through the full session: model proven by the standalone export", { skip: process.platform === "win32", timeout: 90000 }, async t => {
  const result = await (await build(t, "v2-export-model")).run();
  assert.equal(result.state.implement.modelLock.verified, true);
  assert.equal(result.state.implement.modelLock.source, "sanitized-session-metadata");
  assert.deepEqual(result.state.implement.modelLock.observed, ["flatt/deepseek-v4.1-flash"]);
  assert.equal(result.state.implement.verification.status, "passed");
});
test("OpenCode 2.x executor reporting another model is blocked", { skip: process.platform === "win32", timeout: 90000 }, async t => {
  await assert.rejects((await build(t, "v2-export-mismatch")).run(), { code: "MODEL_LOCK_MISMATCH" });
});
