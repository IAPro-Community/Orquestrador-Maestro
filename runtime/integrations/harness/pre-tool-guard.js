"use strict";

// Opt-in Claude Code PreToolUse policy guard.
//
// This module is a thin adapter over the shared deterministic policy in
// runtime/governance/tool-call-guard.js: it translates a Claude Code
// PreToolUse hook event into an evaluateToolCall() call and maps the resulting
// decision onto Claude Code's hook permission protocol. No policy rule is
// duplicated here and nothing in this file claims a host capability: the guard
// only runs when the user opts in via --include-pre-tool-use (see
// scripts/harness-hook.js), and the host keeps its native permission prompts
// for every allowed call.
//
// Failure semantics (documented choice):
// - Denied decisions are the only fail-closed outcome, and only where a
//   deterministic deny rule already exists (shell deny-list, path traversal,
//   out-of-workspace paths, symlink escapes). For path tools without a usable
//   workspace, evaluateToolCall fails closed with deny:path-unverified.
// - Everything else fails open with `{}`: malformed events, unknown events,
//   read-only tools and tools without a deterministic rule return `{}` so the
//   host's own permission system stays in charge exactly as if the hook were
//   not installed.
// - This function never throws; any unexpected error degrades to `{}`.

const { evaluateToolCall } = require("../../governance/tool-call-guard");
const { appendAuditEntry } = require("../../governance/audit-ledger");

const PRE_TOOL_USE_EVENT = "PreToolUse";
const FALLBACK_REASON = "Política do Maestro: chamada de ferramenta negada.";

// Claude Code tool names map naturally onto the guard's lowercase canonical
// names (Bash->bash, Write->write, Edit->edit, MultiEdit->multiedit,
// NotebookEdit->notebookedit). Read-only tools (Read, Glob, Grep, ...) are not
// in the guard's file-mutating set and stay allowed.
function mapClaudeToolName(toolName) {
  return typeof toolName === "string" ? toolName.trim().toLowerCase() : "";
}

function boundedWorkspace(event, options) {
  const candidates = [event && event.cwd, options && options.cwd];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  return null;
}

function normalizeToolInput(toolName, toolInput) {
  // Claude Code NotebookEdit targets `notebook_path`; the shared guard only
  // reads its canonical path fields, so forward it as `file_path`.
  if ((toolName === "notebookedit" || toolName === "notebook_edit") &&
      Object.hasOwn(toolInput, "notebook_path") && !Object.hasOwn(toolInput, "file_path")) {
    return { ...toolInput, file_path: toolInput.notebook_path };
  }
  return toolInput;
}

function denyResponse(reason) {
  return {
    hookSpecificOutput: {
      hookEventName: PRE_TOOL_USE_EVENT,
      permissionDecision: "deny",
      permissionDecisionReason: typeof reason === "string" && reason.trim() ? reason : FALLBACK_REASON
    }
  };
}

function decidePreToolUse(event, options) {
  if (!event || typeof event !== "object" || Array.isArray(event)) return {};
  if (event.hook_event_name !== PRE_TOOL_USE_EVENT) return {};
  const toolName = mapClaudeToolName(event.tool_name);
  if (!toolName) return {}; // malformed tool name: no deterministic rule applies
  const toolInput = event.tool_input && typeof event.tool_input === "object" && !Array.isArray(event.tool_input)
    ? event.tool_input
    : {};
  const workspacePath = boundedWorkspace(event, options);
  const decision = evaluateToolCall({
    toolName,
    input: normalizeToolInput(toolName, toolInput),
    workspacePath: workspacePath === null ? undefined : workspacePath,
    active: true
  });
  // Bounded, sanitized audit (tool label + digests only). A broken ledger
  // never breaks the hook and never changes the decision.
  if (workspacePath !== null) {
    try { appendAuditEntry(workspacePath, decision); } catch { /* best effort */ }
  }
  if (decision.allow) return {}; // no "allow" verdict: preserve native host permissions
  return denyResponse(decision.reason);
}

function preToolResponse(event, options = {}) {
  try {
    return decidePreToolUse(event, options && typeof options === "object" ? options : {});
  } catch {
    return {}; // fail-open: the host keeps its own permission system
  }
}

module.exports = { preToolResponse, mapClaudeToolName, PRE_TOOL_USE_EVENT };
