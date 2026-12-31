"use strict";

const crypto = require("node:crypto");
const { sanitizeDiagnostic } = require("../../telemetry/diagnostic-sanitizer");

function sha256(value) {
  return crypto.createHash("sha256").update(String(value ?? ""), "utf8").digest("hex");
}

function safeText(value, maxChars = 1000) {
  return sanitizeDiagnostic(typeof value === "string" ? value : String(value ?? ""), { maxChars });
}

const MAX_ITEMS = 32;

function strings(value) {
  return Array.isArray(value)
    ? value.filter((item) => typeof item === "string" && item.trim()).slice(0, MAX_ITEMS).map((item) => safeText(item.trim(), 1000))
    : [];
}

function fileChanges(changes = {}) {
  const files = Array.isArray(changes?.changedFiles) ? changes.changedFiles : [];
  return Object.freeze(files
    .filter((value) => typeof value === "string")
    .map((value) => safeText(value, 512))
    .sort()
    .slice(0, MAX_ITEMS));
}

function evidenceRefs(evidence = []) {
  return Object.freeze((Array.isArray(evidence) ? evidence : [])
    .filter((item) => item && typeof item === "object")
    .slice(0, MAX_ITEMS)
    .map((item) => Object.freeze({
      id: typeof item.id === "string" ? item.id : null,
      type: typeof item.type === "string" ? safeText(item.type, 128) : "unknown",
      acceptanceCriterion: typeof item.acceptanceCriterion === "string" ? safeText(item.acceptanceCriterion, 512) : null,
      verificationId: typeof item.verificationId === "string" ? item.verificationId : null
    })));
}

function safeBudget(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value).slice(0, 16);
  return Object.freeze(Object.fromEntries(entries.map(([key, item]) => [
    safeText(key, 64),
    typeof item === "number" && Number.isFinite(item)
      ? item
      : typeof item === "string" ? safeText(item, 256)
      : typeof item === "boolean" || item === null ? item : null
  ])));
}

const MAX_GIT_HEX = 64;

// A checkpoint stores only bounded, path-free git facts: hex hashes, a
// conservative branch token, and booleans. Unavailable captures become null
// so a non-git workspace stays indistinguishable from "no binding".
function sanitizeGitBinding(gitState) {
  if (!gitState || typeof gitState !== "object" || Array.isArray(gitState)) return null;
  if (gitState.available !== true) return null;
  const hex = (value) => typeof value === "string" && value.length >= 4 && value.length <= MAX_GIT_HEX && /^[0-9a-f]+$/.test(value) ? value : null;
  const branch = typeof gitState.branch === "string" && gitState.branch.length > 0 && gitState.branch.length <= 200 && /^[A-Za-z0-9._\-/]+$/.test(gitState.branch) ? gitState.branch : null;
  return Object.freeze({
    schemaVersion: Number.isInteger(gitState.schemaVersion) ? gitState.schemaVersion : 1,
    head: hex(gitState.head),
    branch,
    worktreeHash: hex(gitState.worktreeHash),
    clean: typeof gitState.clean === "boolean" ? gitState.clean : null,
    complete: gitState.complete === true
  });
}

function buildProviderCheckpoint({
  task = {},
  request = {},
  run,
  attempt,
  providerId,
  reason,
  changes,
  evidence,
  verification,
  review,
  remainingBudget,
  gitState
} = {}) {
  const semantic = request.semanticTask || task.metadata?.semanticTask || task.metadata?.semantic || {};
  const decisions = strings(request.decisions || request.missionBrief?.userDecisions);
  const requirements = strings(semantic.requirements || request.missionBrief?.requirements);
  const safeReason = sanitizeDiagnostic(typeof reason === "string" ? reason : "provider-failure", { maxChars: 512 });
  return Object.freeze({
    schemaVersion: 1,
    kind: "provider-checkpoint",
    checkpointId: `checkpoint-${crypto.randomUUID()}`,
    taskId: task.id || semantic.id || request.semanticTaskId || null,
    sourceRunId: run?.id || null,
    attempt: Number.isInteger(attempt) ? attempt : 1,
    providerId: providerId || run?.providerId || "unknown",
    objective: safeText(semantic.objective || request.description || task.description || "", 2000),
    requirements: Object.freeze(requirements),
    decisions: Object.freeze(decisions),
    filesChanged: fileChanges(changes),
    evidence: evidenceRefs(evidence),
    verification: verification ? Object.freeze({
      id: verification.id || null,
      status: verification.status || "unknown",
      checkCount: Array.isArray(verification.checks) ? verification.checks.length : 0
    }) : null,
    review: review ? Object.freeze({
      status: review.status || "unknown",
      verdict: review.verdict || "unknown"
    }) : null,
    remainingBudget: safeBudget(remainingBudget),
    git: sanitizeGitBinding(gitState),
    failure: Object.freeze({
      reason: safeReason,
      reasonHash: sha256(safeReason)
    }),
    createdAt: new Date().toISOString()
  });
}

function checkpointPrompt(checkpoint) {
  if (!checkpoint || checkpoint.kind !== "provider-checkpoint") return "";
  const requirements = Array.isArray(checkpoint.requirements) ? checkpoint.requirements : [];
  const decisions = Array.isArray(checkpoint.decisions) ? checkpoint.decisions : [];
  const filesChanged = Array.isArray(checkpoint.filesChanged) ? checkpoint.filesChanged : [];
  const evidence = Array.isArray(checkpoint.evidence) ? checkpoint.evidence : [];
  const lines = [
    "Provider-neutral continuation checkpoint:",
    `Task: ${safeText(checkpoint.taskId || "unknown", 128)}`,
    `Objective: ${safeText(checkpoint.objective || "", 2000)}`,
    requirements.length ? `Requirements: ${requirements.slice(0, MAX_ITEMS).map((item) => safeText(item, 1000)).join(" | ")}` : "",
    decisions.length ? `Decisions: ${decisions.slice(0, MAX_ITEMS).map((item) => safeText(item, 1000)).join(" | ")}` : "",
    filesChanged.length ? `Files changed in previous attempts: ${filesChanged.slice(0, MAX_ITEMS).map((item) => safeText(item, 512)).join(", ")}` : "",
    evidence.length ? `Evidence refs: ${evidence.slice(0, MAX_ITEMS).map((item) => safeText(item?.id || item?.type || "unknown", 128)).join(", ")}` : "",
    checkpoint.verification ? `Previous verification: ${safeText(checkpoint.verification.status, 64)}` : "",
    checkpoint.review ? `Previous review: ${safeText(checkpoint.review.status, 64)}` : "",
    `Previous attempt ended because: ${safeText(checkpoint.failure?.reason || "unknown", 512)}`,
    "Continue from this state. Do not repeat completed work unless verification requires it."
  ].filter(Boolean);
  return lines.join("\n");
}

module.exports = { buildProviderCheckpoint, checkpointPrompt, sanitizeGitBinding };
