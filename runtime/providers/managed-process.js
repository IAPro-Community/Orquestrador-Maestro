"use strict";
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const ownProcessGroup = process.platform !== "win32";
const hasProcfs = process.platform === "linux" && fs.existsSync("/proc/self/stat");

// /proc/<pid>/stat → { ppid, pgid, start }; comm may contain spaces/parens, so parse after the last ")".
function readStat(pid) {
  try {
    const raw = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = raw.slice(raw.lastIndexOf(")") + 2).split(" ");
    return { ppid: Number(fields[1]), pgid: Number(fields[2]), start: fields[19] };
  } catch { return null; }
}

// Descendants that left the child's process group (e.g. OpenCode 2.x starts its
// private server with setsid). A group signal never reaches them, so they are
// remembered while the parent is still alive and signalled individually.
const escapedByChild = new WeakMap();
function collectEscaped(child) {
  if (!hasProcfs) return [];
  const known = escapedByChild.get(child) || new Map();
  let entries;
  try { entries = fs.readdirSync("/proc").filter(name => /^\d+$/.test(name)); } catch { entries = []; }
  const childrenOf = new Map();
  const stats = new Map();
  for (const name of entries) {
    const stat = readStat(name);
    if (!stat) continue;
    const pid = Number(name);
    stats.set(pid, stat);
    if (!childrenOf.has(stat.ppid)) childrenOf.set(stat.ppid, []);
    childrenOf.get(stat.ppid).push(pid);
  }
  const queue = [child.pid];
  while (queue.length) {
    for (const pid of childrenOf.get(queue.shift()) || []) {
      const stat = stats.get(pid);
      if (stat.pgid !== child.pid) known.set(pid, stat.start);
      queue.push(pid);
    }
  }
  escapedByChild.set(child, known);
  return known;
}

function signalEscaped(child, signal) {
  for (const [pid, start] of collectEscaped(child)) {
    // Same start time ⇒ same process; a reused PID is never signalled.
    if (readStat(pid)?.start !== start) continue;
    try { process.kill(pid, signal); } catch {}
  }
}

// Unix groups cover ordinary descendants; on Linux, descendants that escaped
// the group are tracked through /proc. Windows taskkill is best effort, not a Job Object.
function signalManagedProcess(child, signal) {
  if (!child?.pid) return;
  if (ownProcessGroup) {
    signalEscaped(child, signal);
    try { process.kill(-child.pid, signal); return; }
    catch (error) { if (error.code === "ESRCH") return; }
  } else if (signal === "SIGKILL" && child.exitCode === null && child.signalCode === null) {
    try {
      const executable = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe");
      const killer = spawn(executable, ["/PID", String(child.pid), "/T", "/F"], {shell:false,stdio:"ignore",windowsHide:true});
      killer.once("error", () => { try { child.kill("SIGKILL"); } catch {} });
      killer.once("close", code => { if(code!==0)try{child.kill("SIGKILL");}catch{} });
      killer.unref();
      return;
    } catch {}
  }
  try { child.kill(signal); } catch {}
}
module.exports = { ownProcessGroup, signalManagedProcess, collectEscaped, signalEscaped };
