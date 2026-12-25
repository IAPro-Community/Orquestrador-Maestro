"use strict";
// Static + behavioural guards for the OMP/CLI work: what the Maestro code is not allowed to do, enforced as tests.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const root = path.resolve(__dirname, "..");

const SURFACE = [
  "runtime/interaction/orchestration-settings.js", "cli/orchestration-menu.mjs",
  "runtime/interaction/orchestrator-discovery.js", "cli/commands/orchestrate.js", "cli/extensions/omp/profile-roles.cjs",
  "runtime/accounts/nexus.js", "runtime/interaction/task-session.js", "runtime/interaction/session-modes.js", "runtime/interaction/profiles.js",
  "runtime/interaction/model-catalog.js", "runtime/interaction/session-scope.js", "runtime/telemetry/session-usage.js",
  "runtime/providers/claude-adapter.js", "runtime/providers/codex-adapter.js", "runtime/providers/codex-session-record.js",
  "cli/launcher/index.js", "cli/launcher/doctor.js", "bin/maestro-cli.js",
  "cli/extensions/omp/maestro.mjs", "cli/extensions/omp/run-view.mjs", "cli/extensions/omp/menu.mjs", "cli/extensions/omp/screen.mjs", "cli/extensions/omp/host-model.mjs",
  "cli/extensions/omp/worker.cjs", "cli/extensions/omp/catalog.cjs", "runtime/interaction/session-base.js", "runtime/interaction/apply-result.js",
  "runtime/interaction/conversation.js", "runtime/interaction/activity.js", "runtime/interaction/first-run.js"
];
// Comments may name forbidden things ("never opens auth.json"); only executable text is checked.
const code = file => fs.readFileSync(path.join(root, file), "utf8").split("\n").filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line)).join("\n").replace(/\s\/\/ .*$/gm, "");

test("no code on the new surface reads credential stores or OAuth material", () => {
  const forbidden = /auth\.json|\.credentials|credentials\.json|refresh_token|access_token|oauth_token|secret-tool|security find-generic-password|keyring|Login Data|\.netrc|id_rsa/i;
  for (const file of SURFACE) assert.doesNotMatch(code(file), forbidden, file);
});
test("Codex session reader names exactly one file shape and no credential path", () => {
  const source = code("runtime/providers/codex-session-record.js");
  assert.match(source, /rollout-/);
  assert.doesNotMatch(source, /readdirSync\([^)]*home\)/, "must not list the Codex home itself");
});
test("no permission bypass, no silent account/provider switching, no interactive logins from Maestro", () => {
  // Invocations only (argument arrays); user-facing hints such as "use `nexus accounts login`" are text, not calls.
  const forbidden = /dangerously-skip-permissions|dangerously-bypass|--yolo|bypassPermissions|\[\s*"accounts"\s*,\s*"(?:login|use|add|remove)"|\[\s*"config"\s*,\s*"fallback"|"fallback"\s*,\s*"enable"/;
  for (const file of SURFACE) assert.doesNotMatch(code(file), forbidden, file);
});
test("child processes never use a shell on the new surface", () => {
  for (const file of SURFACE) {
    const source = code(file);
    assert.doesNotMatch(source, /shell:\s*true|execSync\(|child_process.*\bexec\(/, file);
    assert.doesNotMatch(source, /\beval\(|new Function\(/, file);
  }
});
test("OMP extension never starts host inference: no user messages, no triggered turns, display-only transcript", () => {
  const source = ["maestro", "run-view", "menu", "screen"].map(name => code("cli/extensions/omp/" + name + ".mjs")).join("\n");
  assert.doesNotMatch(source, /sendUserMessage|\.prompt\(|registerTool|setModel|ctx\.model\b/);
  for (const call of source.match(/pi\.sendMessage\([\s\S]*?\);/g) || []) {
    assert.match(call, /excludeFromContext:\s*true/);
    assert.match(call, /triggerTurn:\s*false/);
  }
  assert.match(source, /agent\.signal\.addEventListener/);
});
test("profiles cannot enable automatic fallback or unknown knobs", () => {
  const { loadTaskProfile } = require("../runtime/interaction/task-session");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-sec-"));
  try {
    const base = { version: 2, id: "x", planner: { provider: "claude", model: "claude-haiku-5-5" }, executor: { provider: "claude", model: "claude-haiku-5-5" } };
    for (const patch of [{ fallback: "next-account" }, { fallback: "paid" }, { allowPaidFallback: true }, { yolo: true }]) {
      fs.writeFileSync(path.join(dir, "p.json"), JSON.stringify({ ...base, ...patch }));
      assert.throws(() => loadTaskProfile(path.join(dir, "p.json")), { code: "PROFILE_INVALID" }, JSON.stringify(patch));
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test("provider processes do not inherit token-like variables, even when launched through Nexus", async () => {
  const { safeEnvironment } = require("../runtime/providers/process-execution");
  process.env.MAESTRO_SEC_PROBE_TOKEN = "t"; process.env.MAESTRO_SEC_PROBE_SECRET = "s"; process.env.ANTHROPIC_API_KEY = "k"; process.env.OPENAI_API_KEY = "k";
  try {
    const env = safeEnvironment({ NEXUS_REAL_HOME: "/x" });
    for (const key of ["MAESTRO_SEC_PROBE_TOKEN", "MAESTRO_SEC_PROBE_SECRET", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) assert.equal(key in env, false, key);
    assert.equal(env.NEXUS_REAL_HOME, "/x");
  } finally { for (const key of ["MAESTRO_SEC_PROBE_TOKEN", "MAESTRO_SEC_PROBE_SECRET", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]) delete process.env[key]; }
});
test("capabilities degrade safely: OMP without startAgent/jobs still runs the extension contract", async () => {
  const { createExtension } = await import("../cli/extensions/omp/maestro.mjs");
  const commands = new Map();
  assert.doesNotThrow(() => createExtension(() => { throw new Error("no launch"); }, async () => { throw new Error("catalog down"); })({
    registerCommand: (name, command) => commands.set(name, command), on() {}, sendMessage() {} }));
  const notes = [];
  const ctx = { cwd: "/tmp", ui: { notify: (...a) => notes.push(a), setWidget() {}, setStatus() {} } };
  Object.assign(ctx, { hasUI: true, mode: "tui", agent: { kind: "main" }, isIdle: () => true, hasPendingMessages: () => false,
    sessionModes: { getState: () => Object.fromEntries(["plan", "vibe", "precise", "goal", "loop"].map(key => [key, { status: "inactive" }])) } });
  await commands.get("maestro").handler("", ctx);
  assert.equal(notes.at(-1)[1], "error", "catalog failure is reported, not thrown");
});
