"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { startProcess } = require("../../providers/process-execution");
const { withWorkerLifetime } = require("../provider-lifetime");

const start = (source, options = {}) => startProcess({
  executable: process.execPath, args: ["-e", source], providerId: "fixture",
  request: { prompt: "synthetic argument", workspacePath: __dirname, timeoutMs: 10000, ...options }
});

test("the worker's async scope preserves output and does not wrap concurrent interactive calls", async () => {
  const source = `
    process.stdout.write(JSON.stringify({ pid: process.pid, parent: process.ppid, arg: process.argv[1], ipc: !!process.send }));
    process.stderr.write("synthetic diagnostic");
    process.exitCode = 7;
  `;
  const events = [];
  const pending = withWorkerLifetime(async () => {
    await Promise.resolve();
    return start(source, { onEvent: e => events.push(e) });
  });
  const direct = start(source);
  const wrapped = await pending;
  const plainResult = await direct.result;
  assert.equal(JSON.parse(plainResult.stdout).pid, direct.pid);
  const result = await wrapped.result;
  assert.equal(result.exitCode, 7);
  assert.equal(result.stderr, "synthetic diagnostic");
  const child = JSON.parse(result.stdout);
  assert.equal(child.arg, "synthetic argument");
  assert.equal(child.ipc, false, "the provider did not inherit the worker channel");
  if (process.platform === "win32") assert.equal(child.pid, wrapped.pid);
  else assert.equal(child.parent, wrapped.pid);
  assert.equal(events.filter(e => e.type === "provider.started").length, 1);
  assert.equal(events.filter(e => e.type === "provider.completed").length, 1);
  assert.deepEqual(events.filter(e => e.type === "provider.output").map(e => e.stream).sort(), ["stderr", "stdout"]);
});

test("the POSIX worker preserves a provider signal", { skip: process.platform === "win32" && "POSIX signal semantics" }, async () => {
  const handle = withWorkerLifetime(() => start('process.kill(process.pid, "SIGTERM")'));
  const result = await handle.result;
  assert.equal(result.signal, "SIGTERM");
  assert.equal(result.exitCode, null);
  assert.equal(result.cancelled, false);
});

test("durable cancellation and timeout still terminate live providers", { timeout: 20000 }, async () => {
  const source = 'process.stdout.write("ready"); setInterval(() => {}, 5000);';
  const handle = withWorkerLifetime(() => start(source, {
    onEvent(event) { if (event.type === "provider.output") handle.cancel(); }
  }));
  const cancelled = await handle.result;
  assert.equal(cancelled.stdout, "ready");
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.timedOut, false);
  const timed = await withWorkerLifetime(() => start(source, { timeoutMs: 350 }).result);
  assert.equal(timed.timedOut, true);
  assert.equal(timed.cancelled, false);
});
