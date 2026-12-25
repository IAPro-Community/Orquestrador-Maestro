"use strict";
// What happens to a session's worktrees and its result: recorded as pending, applied, discarded or dropped.
// Also the per-project lock, so two sessions never work on the same pending result.
const fs = require("node:fs");
const path = require("node:path");
const { sessionFile } = require("./session-files");
const conversation = require("./conversation");
const { isTestPath } = require("../verification/input-integrity");
const { blocked } = require("./task-session");
const { sanitizeDiagnostic } = require("../telemetry/diagnostic-sanitizer");
const { commitResult, removeSessions, projectRef, headOf, assertLocalGit } = require("./session-base");
const { excludeMaestroState } = require("./session-scope");
const { summarizeChange, readPatch, applyChange } = require("./apply-result");

const MAX_PATCH = 400000;

// Only the worktrees this run created.
const ownSessions = state => state.sessions?.length ? state.sessions : state.workspace ? [{ workspace: state.workspace, branch: state.branch }] : [];
// This run's worktrees plus the ones the pending result already held: all of them end with the same decision.
const sessionsOf = (pending, state) => [...(pending?.sessions || []), ...ownSessions(state)];
// A run with nothing to apply (answer, plan, failure) removes only its own work; a pending result stays.
const dropRun = (projectPath, state) => removeSessions(projectPath, ownSessions(state));

function recordPending(projectPath, { last, pending, state, task, extra, history = conversation }) {
  const resultHead = commitResult(last.workspace, last.paths);
  const value = { resultHead, projectRef: pending?.projectRef || last.projectRef || projectRef(projectPath),
    workspace: last.workspace, branch: last.branch, origin: last.origin, paths: last.paths, sessions: sessionsOf(pending, state),
    task: sanitizeDiagnostic(task, { maxChars: 2000 }), testsChanged: Boolean(pending?.testsChanged || last.planArtifact?.tests?.length || last.paths?.some(isTestPath)), ...extra };
  history.setPending(projectPath, value);
  return value;
}

function finish(projectPath, result, history, outcome) {
  removeSessions(projectPath, result.sessions);
  history.setPending(projectPath, null);
  if (outcome) history.setLastOutcome(projectPath, outcome);
}

// Offers a finished result through `ask`. Until the user decides, it stays recorded as pending and the next request continues it.
async function settleResult(projectPath, result, ask, history = conversation) {
  const files = summarizeChange(result.workspace, { origin: result.origin });
  if (!files.length) { finish(projectPath, result, history); return { ok: false, code: "APPLY_NOTHING" }; }
  const expectedPatch = readPatch(result.workspace, { origin: result.origin });
  const patch = expectedPatch.toString("utf8");
  const patchTruncated = expectedPatch.length > MAX_PATCH || files.some(file => file.added === null) ||
    !Buffer.from(patch, "utf8").equals(expectedPatch);
  const action = await ask({ files, verified: result.verified, failed: Boolean(result.repair), testsChanged: result.testsChanged === true,
    workspace: result.workspace, patch: patch.slice(0, MAX_PATCH), patchTruncated });
  if (action === "apply") {
    if (patchTruncated) return { ok: false, code: "APPLY_INCOMPLETE_DIFF" };
    if (result.repair) return { ok: false, code: "APPLY_VERIFICATION_FAILED" };
    try {
      if (result.resultHead && result.resultHead !== headOf(result.workspace)) return { ok: false, code: "APPLY_STALE" };
      applyChange({ workspacePath: result.workspace, projectPath, origin: result.origin, conversationKey: history.key,
        expectedPatch, expectedRef: result.projectRef });
    }
    catch (error) { return { ok: false, code: /^[A-Z][A-Z0-9_]{0,90}$/.test(error.code || "") ? error.code : "APPLY_FAILED" }; }
    finish(projectPath, result, history, "applied");
    return { ok: true };
  }
  if (action === "discard") {
    finish(projectPath, result, history, "discarded");
    return { ok: false, code: "APPLY_DECLINED" };
  }
  return { ok: false, code: "APPLY_PENDING", action, task: result.task };
}

const alive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === "EPERM"; } };

// Returns the release function. A lock left by a process that no longer exists is taken over.
function lockProject(projectPath) {
  assertLocalGit();
  const file = sessionFile(projectPath, "session.lock");
  excludeMaestroState(projectPath);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return lockFile(file);
}

function lockFile(file) {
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

module.exports = { ownSessions, sessionsOf, dropRun, recordPending, settleResult, lockProject, lockFile };
