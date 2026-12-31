"use strict";

const { sanitizeDiagnostic } = require("../../telemetry/diagnostic-sanitizer");

function hasBudget(value) {
  return typeof value === "number" && Number.isFinite(value) || Boolean(value && typeof value === "object");
}

function safeFile(value) {
  return typeof value === "string" && value.trim() ? sanitizeDiagnostic(value.trim(), { maxChars: 512 }) : null;
}

// Bounded, path-free git summary: only hex hashes and a conservative branch
// token are echoed back; anything else becomes null.
function safeGitSummary(git) {
  if (!git || typeof git !== "object" || Array.isArray(git)) return null;
  const hex = (value) => typeof value === "string" && value.length >= 4 && value.length <= 64 && /^[0-9a-f]+$/.test(value) ? value : null;
  const branch = typeof git.branch === "string" && git.branch.length > 0 && git.branch.length <= 200 && /^[A-Za-z0-9._\-/]+$/.test(git.branch) ? git.branch : null;
  return Object.freeze({
    head: hex(git.head),
    branch,
    worktreeHash: hex(git.worktreeHash)
  });
}

function checkpointResumePlan(checkpoint, { allowedProviders = [], remainingBudget = null, currentGit = null } = {}) {
  if (!checkpoint || checkpoint.kind !== "provider-checkpoint") {
    return Object.freeze({ schemaVersion: 1, resumable: false, reason: "CHECKPOINT_MISSING", gitBinding: "unbound", git: null, filesChanged: [], nextActions: [] });
  }
  const providers = Array.isArray(allowedProviders) ? allowedProviders.filter((id) => typeof id === "string" && id.trim()) : [];
  const providerAvailable = providers.length === 0 || !checkpoint.providerId || providers.includes(checkpoint.providerId);
  const failure = checkpoint.failure?.reason ? sanitizeDiagnostic(checkpoint.failure.reason, { maxChars: 512 }) : "unknown";

  // Git binding evaluation is fail-closed, but only when the caller supplies
  // a current capture; without one, stale detection is simply unverifiable.
  const binding = checkpoint.git && typeof checkpoint.git === "object" && !Array.isArray(checkpoint.git) ? checkpoint.git : null;
  let gitBinding = "unbound";
  let gitStateResumable = true;
  let gitStateReason = null;
  const isHeadHash = (value) => typeof value === "string" && /^[0-9a-f]{40,64}$/.test(value);
  const isWorktreeHash = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
  if (!binding) {
    gitBinding = "unbound";
  } else if (!currentGit) {
    gitBinding = "unverified";
  } else if (binding.complete !== true || !isHeadHash(binding.head) || !isWorktreeHash(binding.worktreeHash) ||
    currentGit.available !== true || currentGit.complete !== true ||
    !isHeadHash(currentGit.head) || !isWorktreeHash(currentGit.worktreeHash)) {
    gitBinding = "unverified";
    gitStateResumable = false;
    gitStateReason = "CHECKPOINT_GIT_STATE_UNVERIFIED";
  } else if (binding.head !== currentGit.head) {
    gitBinding = "stale";
    gitStateResumable = false;
    gitStateReason = "CHECKPOINT_STALE_GIT_HEAD";
  } else if (binding.worktreeHash !== currentGit.worktreeHash) {
    gitBinding = "stale";
    gitStateResumable = false;
    gitStateReason = "CHECKPOINT_STALE_WORKTREE";
  } else {
    gitBinding = "verified";
  }
  const gitResumable = !binding ? true : gitStateResumable;
  const reason = !binding
    ? (providerAvailable ? "CHECKPOINT_AVAILABLE" : "CHECKPOINT_PROVIDER_UNAVAILABLE")
    : (gitStateReason || (providerAvailable ? "CHECKPOINT_AVAILABLE" : "CHECKPOINT_PROVIDER_UNAVAILABLE"));
  const resumable = providerAvailable && gitResumable;
  const nextActions = [
    "Inspect existing changes before editing again",
    "Re-run the failing verification and compare with checkpoint evidence",
    ...(hasBudget(remainingBudget) ? ["Re-check remaining budget before another provider call"] : []),
    ...(gitBinding === "unverified" ? ["Capture the current workspace git state and re-check this checkpoint before resuming"] : [])
  ];
  return Object.freeze({
    schemaVersion: 1,
    resumable,
    reason,
    checkpointId: checkpoint.checkpointId || null,
    taskId: checkpoint.taskId || null,
    sourceRunId: checkpoint.sourceRunId || null,
    providerId: checkpoint.providerId || null,
    gitBinding,
    git: safeGitSummary(binding),
    filesChanged: Object.freeze([...(Array.isArray(checkpoint.filesChanged) ? checkpoint.filesChanged : [])].map(safeFile).filter(Boolean)),
    evidenceCount: Array.isArray(checkpoint.evidence) ? checkpoint.evidence.length : 0,
    verificationStatus: checkpoint.verification?.status || "unavailable",
    reviewStatus: checkpoint.review?.status || "unavailable",
    failureReason: failure,
    nextActions: Object.freeze(nextActions),
    limitation: "A checkpoint preserves continuity state only; it does not prove completion or authorize automatic dispatch."
  });
}

module.exports = { checkpointResumePlan };
