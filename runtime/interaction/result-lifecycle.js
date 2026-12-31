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
const { commitResult, contentId, editedSince, ownsSession, removeSessions, projectRef, headOf, assertLocalGit } = require("./session-base");
const { loadGovernanceConfig } = require("../governance/compatibility");
const { reviewRequiredForRisk } = require("../governance/independent-review");
const { classifyChange } = require("../governance/change-governance");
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
    workspace: last.workspace, branch: last.branch, origin: last.origin, paths: last.paths,
    // What each worktree held when the result was ready: later edits by the user are recognised and never deleted.
    sessions: sessionsOf(pending, state).map(session => session.content ? session : { ...session, content: contentId(session.workspace) }),
    task: sanitizeDiagnostic(task, { maxChars: 2000 }), testsChanged: Boolean(pending?.testsChanged || last.planArtifact?.tests?.length || last.paths?.some(isTestPath)),
    // The review covers the whole difference from `origin`, which `resultHead` pins.
    ...(last.risk ? { risk: last.risk } : {}), reviewed: last.review?.verdict === "approve", ...extra };
  history.setPending(projectPath, value);
  return value;
}

// Returns the worktrees left in place because they were edited after the result was recorded.
function finish(projectPath, result, history, outcome) {
  const sessions = result.sessions || [];
  const kept = sessions.filter(session => ownsSession(projectPath, session) && editedSince(session));
  removeSessions(projectPath, sessions.filter(session => !kept.includes(session)));
  history.setPending(projectPath, null);
  if (outcome) history.setLastOutcome(projectPath, outcome);
  return kept.length ? { kept: kept.map(session => session.workspace) } : {};
}

// The project may have started to require an independent review after this result was recorded.
function reviewMissing(projectPath, result) {
  if (result.reviewed === true) return false;
  const risk = result.risk || classifyChange({ text: String(result.task || ""), paths: result.paths });
  return reviewRequiredForRisk(loadGovernanceConfig({ cwd: projectPath }).config, risk);
}

// Offers a finished result through `ask`. Until the user decides, it stays recorded as pending and the next request continues it.
async function settleResult(projectPath, result, ask, history = conversation) {
  const files = summarizeChange(result.workspace, { origin: result.origin });
  if (!files.length) return { ok: false, code: "APPLY_NOTHING", ...finish(projectPath, result, history) };
  const expectedPatch = readPatch(result.workspace, { origin: result.origin });
  const patch = expectedPatch.toString("utf8");
  const patchTruncated = expectedPatch.length > MAX_PATCH || files.some(file => file.added === null) ||
    !Buffer.from(patch, "utf8").equals(expectedPatch);
  const action = await ask({ files, reviewMissing: reviewMissing(projectPath, result), verified: result.verified, failed: Boolean(result.repair), testsChanged: result.testsChanged === true,
    workspace: result.workspace, patch: patch.slice(0, MAX_PATCH), patchTruncated });
  if (action === "apply") {
    if (patchTruncated) return { ok: false, code: "APPLY_INCOMPLETE_DIFF" };
    if (result.repair) return { ok: false, code: "APPLY_VERIFICATION_FAILED" };
    // Read again: the rule may have changed while the question was open.
    if (reviewMissing(projectPath, result)) return { ok: false, code: "APPLY_REVIEW_REQUIRED" };
    let applied;
    try {
      if (result.resultHead && result.resultHead !== headOf(result.workspace)) return { ok: false, code: "APPLY_STALE" };
      applied = applyChange({ workspacePath: result.workspace, projectPath, origin: result.origin, conversationKey: history.key,
        expectedPatch, expectedRef: result.projectRef });
    }
    catch (error) { return { ok: false, code: /^[A-Z][A-Z0-9_]{0,90}$/.test(error.code || "") ? error.code : "APPLY_FAILED" }; }
    // The project already has the change: a failed cleanup must not be reported as a failed apply.
    let cleanup = {};
    try { cleanup = finish(projectPath, result, history, "applied"); } catch { try { history.setPending(projectPath, null); } catch { /* reported as applied */ } }
    return { ok: true, undoAvailable: applied.undoAvailable, ...cleanup };
  }
  if (action === "discard") {
    return { ok: false, code: "APPLY_DECLINED", ...finish(projectPath, result, history, "discarded") };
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

const busy = () => blocked("SESSION_BUSY", "Há outra sessão do Maestro trabalhando neste projeto.");

// "free", "held" or "stale". A lock is created and then filled, so an empty one may belong to a session starting now.
function lockState(file) {
  try {
    const owner = Number(fs.readFileSync(file, "utf8"));
    if (owner > 0) return alive(owner) ? "held" : "stale";
    return Date.now() - fs.statSync(file).mtimeMs < 5000 ? "held" : "stale";
  } catch (error) { if (error.code === "ENOENT") return "free"; throw error; }
}

function lockFile(file) {
  const own = String(process.pid);
  const ours = () => { try { return fs.readFileSync(file, "utf8") === own; } catch { return false; } };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.writeFileSync(file, own, { flag: "wx", mode: 0o600 });
      if (!ours()) throw busy();
      let released = false;
      return () => { if (!released && ours()) fs.rmSync(file, { force: true }); released = true; };
    } catch (error) { if (error.code !== "EEXIST") throw error; }
    const state = lockState(file);
    if (state === "held") throw busy();
    if (state === "free") continue;
    // Only the holder of this second lock may remove an abandoned one, after checking it again. Otherwise two sessions
    // could read the same dead owner and the slower one would delete the lock the faster one has just created.
    const done = lockFile(file + ".takeover");
    try { if (lockState(file) === "stale") fs.rmSync(file, { force: true }); } finally { done(); }
  }
  throw busy();
}

module.exports = { ownSessions, sessionsOf, dropRun, recordPending, settleResult, lockProject, lockFile };
