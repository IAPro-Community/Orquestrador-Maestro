"use strict";
// What happens to a session's worktrees and its result: recorded as pending, applied, discarded or dropped.
// Also the per-project lock, so two sessions never work on the same pending result.
const fs = require("node:fs");
const path = require("node:path");
const conversation = require("./conversation");
const { blocked } = require("./task-session");
const { commitResult, removeSessions } = require("./session-base");
const { excludeMaestroState } = require("./session-scope");
const { summarizeChange, readPatch, applyChange } = require("./apply-result");

const MAX_PATCH = 400000;

// Only the worktrees this run created.
const ownSessions = state => state.sessions?.length ? state.sessions : state.workspace ? [{ workspace: state.workspace, branch: state.branch }] : [];
// This run's worktrees plus the ones the pending result already held: all of them end with the same decision.
const sessionsOf = (pending, state) => [...(pending?.sessions || []), ...ownSessions(state)];
// A run with nothing to apply (answer, plan, failure) removes only its own work; a pending result stays.
const dropRun = (projectPath, state) => removeSessions(projectPath, ownSessions(state));

function recordPending(projectPath, { last, pending, state, task, extra }) {
  commitResult(last.workspace, last.paths);
  const value = { workspace: last.workspace, branch: last.branch, origin: last.origin, paths: last.paths, sessions: sessionsOf(pending, state),
    task: task.slice(0, 2000), testsChanged: Boolean(last.planArtifact?.tests?.length), ...extra };
  conversation.setPending(projectPath, value);
  return value;
}

function finish(projectPath, result, outcome) {
  removeSessions(projectPath, result.sessions);
  conversation.setPending(projectPath, null);
  if (outcome) conversation.setLastOutcome(projectPath, outcome);
}

// Offers a finished result through `ask`. Until the user decides, it stays recorded as pending and the next request continues it.
async function settleResult(projectPath, result, ask) {
  const files = summarizeChange(result.workspace, { origin: result.origin });
  if (!files.length) { finish(projectPath, result); return { ok: false, code: "APPLY_NOTHING" }; }
  const patch = readPatch(result.workspace, { origin: result.origin }).toString("utf8");
  const action = await ask({ files, verified: result.verified, failed: Boolean(result.repair), testsChanged: result.testsChanged === true,
    workspace: result.workspace, patch: patch.slice(0, MAX_PATCH), patchTruncated: patch.length > MAX_PATCH });
  if (action === "apply") {
    try { applyChange({ workspacePath: result.workspace, projectPath, origin: result.origin }); }
    catch (error) { return { ok: false, code: /^[A-Z][A-Z0-9_]{0,90}$/.test(error.code || "") ? error.code : "APPLY_FAILED" }; }
    finish(projectPath, result, "applied");
    return { ok: true };
  }
  if (action === "discard") {
    finish(projectPath, result, "discarded");
    return { ok: false, code: "APPLY_DECLINED" };
  }
  return { ok: false, code: "APPLY_PENDING", action, task: result.task };
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };

// Returns the release function. A lock left by a process that no longer exists is taken over.
function lockProject(projectPath) {
  excludeMaestroState(projectPath);
  const file = path.join(projectPath, ".orquestrador", "runtime", "session.lock");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: "wx", mode: 0o600 });
      return () => fs.rmSync(file, { force: true });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let owner = 0;
      try { owner = Number(fs.readFileSync(file, "utf8")); } catch { /* released meanwhile */ }
      if (attempt > 0 || (owner > 0 && alive(owner))) throw blocked("SESSION_BUSY", "Há outra sessão do Maestro trabalhando neste projeto.");
      fs.rmSync(file, { force: true });
    }
  }
}

module.exports = { ownSessions, sessionsOf, dropRun, recordPending, settleResult, lockProject };
