"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { fixture } = require("./fixtures/interactive-session/setup");
const worker = path.resolve(__dirname, "../cli/extensions/omp/worker.cjs");

async function setup(t, scenario = "success", approvals = [true, true]) {
  const f = fixture(scenario);
  t.after(f.cleanup);
  const trace = path.join(f.tmp, "calls.jsonl");
  for (const name of ["agy", "opencode"]) {
    const file = path.join(f.tmp, "bin", name);
    const original = fs.readFileSync(file, "utf8");
    const spy = "if (!process.argv.includes('--version') && process.argv[2] !== 'session') require('node:fs').appendFileSync(" +
      JSON.stringify(trace) + ", " + JSON.stringify(name + "\n") + ");\n";
    fs.writeFileSync(file, original.replace("\n", "\n" + spy));
  }
  const { createExtension } = await import("../cli/extensions/omp/maestro.mjs");
  const commands = new Map(), hooks = new Map(), messages = [], widgets = [], dialogs = [], notifications = [];
  let launches = 0;
  const pi = {
    registerCommand: (name, command) => commands.set(name, command.handler),
    on: (name, hook) => hooks.set(name, hook),
    sendMessage: (message, options) => messages.push({ message, options })
    // No prompt, model provider, registerTool, startAgent, or other inference method.
  };
  createExtension(cwd => {
    launches++;
    return spawn(process.execPath, [worker], { cwd, env: f.env, stdio: ["pipe", "pipe", "ignore"] });
  })(pi);
  const modes = Object.fromEntries(["plan", "vibe", "precise", "goal", "loop"].map(key => [key, {status: "inactive"}]));
  const ctx = { cwd: f.root, hasUI: true, mode: "tui", agent: { kind: "main" },
    isIdle: () => true, hasPendingMessages: () => false, sessionModes: {getState: () => modes},
    ui: {
      confirm: async (title, body) => { dialogs.push({ title, body }); return approvals.shift() ?? false; },
      notify: (...args) => notifications.push(args), setStatus() {},
      setWidget: (_, rows) => widgets.push(rows)
    } };
  const run = () => commands.get("maestro")("ORIGINAL_TASK_MARKER: corrigir cadastro", ctx);
  const store = () => {
    const file = path.join(f.root, ".orquestrador/runtime/runs.json");
    return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { runs: [] };
  };
  return { f, commands, hooks, messages, widgets, dialogs, notifications, ctx, modes, run, store, launches: () => launches,
    calls: () => fs.existsSync(trace) ? fs.readFileSync(trace, "utf8").trim().split("\n") : [] };
}
test("extension → real Node bridge → existing runtime → two simulated providers, no extra inference", {skip: process.platform === "win32"}, async t => {
  const s = await setup(t);
  await s.run();
  assert.equal(s.launches(), 1);
  assert.equal(s.dialogs.length, 2);
  assert.deepEqual(s.calls(), ["agy", "opencode"]);
  assert.match(s.dialogs[1].body, /form\.js/);
  assert.match(s.dialogs[1].body, /npm|node/);
  assert.equal(s.messages.length, 1);
  assert.equal(s.messages[0].message.excludeFromContext, true);
  assert.equal(s.messages[0].options.triggerTurn, false);
  assert.match(s.messages[0].message.content, /concluído/);
  assert.doesNotMatch(s.messages[0].message.content, /ORIGINAL_TASK_MARKER|form\.js/);
  const store = s.store();
  assert.deepEqual(store.runs.map(r => r.providerId), ["agy", "opencode"]);
  assert.ok(store.runs.every(r => r.metadata.modelLock.verified));
  assert.equal(store.verifications.find(v => v.status === "passed").checks.length, 1);
  assert.match(fs.readFileSync(path.join(s.f.root, "form.js"), "utf8"), /return true/);
  assert.match(fs.readFileSync(path.join(s.f.root, "view.html"), "utf8"), /local uncommitted/);
});
test("planner denied: no worker or run", {skip: process.platform === "win32"}, async t => {
  const s = await setup(t, "success", [false]);
  await s.run();
  assert.equal(s.launches(), 0);
  assert.equal(s.store().runs.length, 0);
});
test("executor denied: plan only", {skip: process.platform === "win32"}, async t => {
  const s = await setup(t, "success", [true, false]);
  await s.run();
  assert.equal(s.store().runs.length, 1);
  assert.match(s.messages[0].message.content, /PLAN_NOT_APPROVED/);
});
test("failed tests never appear successful", {skip: process.platform === "win32"}, async t => {
  const s = await setup(t, "test-fail");
  await s.run();
  assert.match(s.messages[0].message.content, /VERIFICATION_FAILED/);
  assert.doesNotMatch(s.messages[0].message.content, /concluído/);
});
test("wrong model blocks before executor", {skip: process.platform === "win32"}, async t => {
  const s = await setup(t, "mismatch-planner");
  await s.run();
  assert.equal(s.store().runs.length, 1);
  assert.match(s.messages[0].message.content, /MODEL_LOCK_MISMATCH/);
});
test("native Vibe and subagent contexts cannot launch Maestro", {skip: process.platform === "win32"}, async t => {
  const s = await setup(t);
  s.modes.vibe.status = "active";
  await s.run();
  s.modes.vibe.status = "inactive";
  s.ctx.agent.kind = "sub";
  await s.run();
  assert.equal(s.launches(), 0);
});
test("duplicate and cancellation during approval cannot launch twice", {skip: process.platform === "win32"}, async t => {
  const s = await setup(t);
  let resume;
  s.ctx.ui.confirm = () => new Promise(resolve => { resume = resolve; });
  const pending = s.run();
  await s.run();
  assert.deepEqual(s.hooks.get("cache_warming_decision")(), {action: "stop"});
  assert.equal(s.hooks.get("input")({ text: "/maestro-cancel" }).handled, true);
  resume(true);
  await pending;
  assert.equal(s.launches(), 0);
});

test("native background work prevents concurrent orchestration", {skip: process.platform === "win32"}, async t => {
  const s = await setup(t);
  s.ctx.getAsyncJobSnapshot = () => ({running:[{id:"native"}], delivery:{queued:0, delivering:false}});
  await s.run();
  assert.equal(s.launches(), 0);
});
test("cancel while planner approval is displayed stops before implementation", {skip: process.platform === "win32"}, async t => {
  const s = await setup(t);
  let n = 0;
  s.ctx.ui.confirm = async () => {
    if (++n === 2) s.hooks.get("input")({ text: "/maestro-cancel" });
    return true;
  };
  await s.run();
  assert.equal(s.store().runs.length, 1);
  assert.match(s.messages[0].message.content, /bloqueado\/cancelado/);
});
