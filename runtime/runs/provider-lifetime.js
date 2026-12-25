"use strict";

const { AsyncLocalStorage } = require("node:async_hooks");
const { spawn } = require("node:child_process");

// A worker and an interactive client can share one Node process. Mark only
// the durable dispatch chain, never all launches in the process or project.
const durable = new AsyncLocalStorage();
function withWorkerLifetime(run) {
  return durable.run(true, run);
}

function spawnProvider(executable, args, options) {
  if (!durable.getStore() || !options.detached || process.platform === "win32") {
    return spawn(executable, args, options);
  }
  // Keep a live leader of the isolated process group. IPC is private to the
  // leader, so even an uncatchable worker SIGKILL closes its only parent link.
  const leader = spawn(process.execPath, [__filename], {
    ...options, stdio: ["ignore", "pipe", "pipe", "ipc"]
  });
  leader.send({ parent: process.pid, executable, args }, error => {
    if (error && leader.connected) leader.disconnect();
  });
  return leader;
}

if (require.main === module && process.connected && process.platform !== "win32") {
  process.once("disconnect", () => {
    // No stored PIDs, process enumeration, directory matching or other groups.
    // Our own PID cannot be reused while this leader is running.
    process.kill(-process.pid, "SIGKILL");
  });
  process.once("message", ({ parent, executable, args }) => {
    if (!process.connected || parent !== process.ppid) process.exit(1);
    const child = spawn(executable, args, { stdio: ["ignore", "inherit", "inherit"], shell: false });
    child.once("error", () => process.exit(127));
    child.once("exit", (code, signal) => {
      if (signal) process.kill(process.pid, signal);
      process.exit(code ?? 1);
    });
  });
}

module.exports = { withWorkerLifetime, spawnProvider };
