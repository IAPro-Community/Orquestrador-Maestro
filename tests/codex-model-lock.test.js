"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { CodexAdapter, codexModelLock, codexSessionArgs } = require("../runtime/providers/codex-adapter");
const { findRollout, readSessionModels } = require("../runtime/providers/codex-session-record");
const { supportsModelLock } = require("../runtime/providers/model-lock");

const THREAD = "01a28a91-6659-7ed0-b3e0-0123456789ab";
function codexHome(t, { models = ["gpt-6-luna"], meta = THREAD, name = "rollout-2026-12-18T15-11-54-" + THREAD + ".jsonl" } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const dir = path.join(home, "sessions/2026/12/18");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(home, "auth.json"), '{"tokens":"SECRET"}');
  fs.writeFileSync(path.join(home, "config.toml"), "model = 'x'");
  fs.writeFileSync(path.join(dir, name), [{ type: "session_meta", payload: { id: meta } },
    ...models.map(model => ({ type: "turn_context", payload: { model } })),
    { type: "response_item", payload: { text: "PRIVATE" } }].map(e => JSON.stringify(e)).join("\n") + "\n");
  return home;
}
// Real `codex exec --json` stdout shape (Codex 0.179): no model anywhere.
const stdout = (thread = THREAD, extra = []) => [{ type: "thread.started", thread_id: thread }, { type: "turn.started" },
  { type: "item.completed", item: { type: "agent_message", text: "ok" } },
  { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }, ...extra].map(e => JSON.stringify(e)).join("\n");
const lock = (model, home, out = stdout()) => codexModelLock(model, { stdout: out }, { resolveHome: async () => home, account: { via: "nexus" } });

test("model verified from the run's own session record", async t => {
  const verdict = await lock("gpt-6-luna", codexHome(t));
  assert.equal(verdict.verified, true);
  assert.deepEqual(verdict.observed, ["gpt-6-luna"]);
  assert.equal(verdict.source, "codex-session-record");
});
test("a different recorded model, or any extra model, is a mismatch", async t => {
  assert.equal((await lock("gpt-6-luna", codexHome(t, { models: ["gpt-6-sol"] }))).code, "MODEL_LOCK_MISMATCH");
  assert.equal((await lock("gpt-6-luna", codexHome(t, { models: ["gpt-6-luna", "gpt-6-sol"] }))).code, "MODEL_LOCK_MISMATCH");
});
test("missing/foreign/mis-bound records and bad stdout are unverified, errors are reported", async t => {
  assert.equal((await lock("gpt-6-luna", codexHome(t, { meta: "other-thread" }))).code, "MODEL_LOCK_UNVERIFIED");
  assert.equal((await lock("gpt-6-luna", codexHome(t), stdout("11111111-1111-1111-1111-111111111111"))).code, "MODEL_LOCK_UNVERIFIED");
  assert.equal((await lock("gpt-6-luna", codexHome(t), "no json here")).code, "MODEL_LOCK_UNVERIFIED");
  assert.equal((await lock("gpt-6-luna", codexHome(t), stdout(THREAD, [{ type: "turn.failed", error: {} }]))).code, "PROVIDER_REPORTED_ERROR");
  assert.equal((await lock("gpt-6-luna", codexHome(t, { models: [] }))).code, "MODEL_LOCK_UNVERIFIED");
});
test("a retry notice before the completed turn is not a failure; an error after it or a failed turn is", async t => {
  const { planningOutput } = require("../runtime/planner/intent-refiner");
  const notice = JSON.stringify({ type: "error", message: "Reconnecting... 1/5" }) + "\n";
  const plans = out => { try { return planningOutput({ stdout: out, exitCode: 0 }); } catch (error) { return error.code; } };
  assert.equal((await lock("gpt-6-luna", codexHome(t), notice + stdout())).verified, true);
  assert.equal(plans(notice + stdout()), "ok");
  for (const out of [stdout() + "\n" + notice, notice, notice + stdout(THREAD, [{ type: "turn.failed", error: {} }])]) {
    assert.equal((await lock("gpt-6-luna", codexHome(t), out)).code, "PROVIDER_REPORTED_ERROR");
    assert.equal(plans(out), "PROVIDER_REPORTED_ERROR");
  }
});
test("reader opens only the run's rollout: never auth.json, config or siblings", async t => {
  const home = fs.realpathSync(codexHome(t));
  const opened = [];
  for (const name of ["readFileSync", "openSync", "createReadStream"]) {
    const original = fs[name];
    fs[name] = (file, ...rest) => { opened.push(String(file)); return original.call(fs, file, ...rest); };
    t.after(() => { fs[name] = original; });
  }
  assert.equal((await lock("gpt-6-luna", home)).verified, true);
  assert.deepEqual(opened.filter(file => file.startsWith(home)).map(file => path.basename(file)),
    ["rollout-2026-12-18T15-11-54-" + THREAD + ".jsonl"]);
});
test("path tricks are refused: symlinked sessions, symlinked rollout, relative home, bad thread id", async t => {
  const home = codexHome(t);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "outside-"));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outside, "rollout-2026-12-18T15-11-54-" + THREAD + ".jsonl"), '{"type":"session_meta","payload":{"id":"' + THREAD + '"}}\n{"type":"turn_context","payload":{"model":"gpt-6-luna"}}\n');
  const linked = fs.mkdtempSync(path.join(os.tmpdir(), "codex-link-"));
  t.after(() => fs.rmSync(linked, { recursive: true, force: true }));
  fs.symlinkSync(outside, path.join(linked, "sessions"));
  assert.equal(findRollout(linked, THREAD), null, "sessions pointing outside the home");
  const sessionDay = path.join(home, "sessions/2026/12/18");
  const target = path.join(sessionDay, "rollout-2026-12-18T15-11-54-" + THREAD + ".jsonl");
  fs.rmSync(target);
  fs.symlinkSync(path.join(outside, "rollout-2026-12-18T15-11-54-" + THREAD + ".jsonl"), target);
  assert.equal(findRollout(home, THREAD), null, "rollout symlinked outside sessions");
  assert.equal(findRollout("relative/home", THREAD), null);
  assert.equal(findRollout(home, "../../etc/passwd"), null);
});
test("Nexus accepts only its canonical shared sessions link, still bound to the exact thread", { skip: process.platform === "win32" }, async t => {
  const real = fs.mkdtempSync(path.join(os.tmpdir(), "codex-shared-"));
  t.after(() => fs.rmSync(real, { recursive: true, force: true }));
  const home = path.join(real, "profile");
  const shared = path.join(real, ".codex");
  fs.mkdirSync(home);
  fs.renameSync(codexHome(t), shared);
  fs.symlinkSync(path.join(shared, "sessions"), path.join(home, "sessions"));
  const context = { account: { via: "nexus", provider: "codex" }, resolveHome: async () => home, env: { NEXUS_REAL_HOME: real } };
  const check = (overrides = {}, out = stdout()) => codexModelLock("gpt-6-luna", { stdout: out }, { ...context, ...overrides });
  assert.equal((await check()).verified, true);
  assert.equal(findRollout(home, THREAD), null);
  assert.equal((await check({ account: undefined, env: { CODEX_HOME: home, NEXUS_REAL_HOME: real } })).verified, false);
  assert.equal((await check({ env: { NEXUS_REAL_HOME: home } })).verified, false);
  assert.equal((await check({}, stdout("11111111-1111-1111-1111-111111111111"))).verified, false);
  fs.renameSync(shared, path.join(real, "other"));
  fs.symlinkSync(path.join(real, "other"), shared);
  assert.equal((await check()).verified, false);
});

test("adapter: lock is opt-in; session sandbox maps plan→read-only, implement→workspace-write, never ephemeral", () => {
  assert.equal(new CodexAdapter().supportsExplicitModelLock, undefined);
  const adapter = new CodexAdapter({ verifyModelFromSession: true });
  assert.equal(supportsModelLock(adapter, "gpt-6-luna"), true);
  for (const bad of ["luna", "default", "claude-haiku-5-5", "gpt-6 luna"]) assert.equal(supportsModelLock(adapter, bad), false, bad);
  assert.deepEqual(codexSessionArgs("plan").slice(0, 2), ["--sandbox", "read-only"]);
  assert.deepEqual(codexSessionArgs("implement").slice(0, 2), ["--sandbox", "workspace-write"]);
  for (const stage of ["plan", "implement"]) assert.ok(!codexSessionArgs(stage).includes("--ephemeral"));
});
