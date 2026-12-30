"use strict";

// Read-only MCP stdio state/handoff server for Maestro harness integrations.
//
// Unlike the desktop integration (runtime/integrations/openai/mcp-server.js),
// this server exposes no host capabilities: every tool is a bounded, read-only
// projection of local workflow state, plans, checkpoints and audit entries.
// Results never include host paths, commands, prompts, raw prompts or store
// contents, and no tool writes to disk.

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { resolveStatus } = require("../../status");
const { PlanArtifactStore } = require("../../planner/plan-artifact-store");
const { JsonFileRunStore } = require("../../store/json-file-run-store");
const { resolveProjectMaestroRoot } = require("../../config/maestro-paths");
const { projectIdForPath } = require("../../application/maestro-application");
const { checkpointResumePlan } = require("../../resolution/checkpoint/resume-state");
const { captureGitState } = require("../../resolution/checkpoint/git-state");
const { readAuditEntries } = require("../../governance/audit-ledger");
const { sanitizeDiagnostic } = require("../../telemetry/diagnostic-sanitizer");

const SERVER_NAME = "orquestrador-maestro-state";
const SERVER_VERSION = require(path.resolve(__dirname, "..", "..", "..", "package.json")).version;
const PROTOCOL_VERSION = "2025-06-18";

const PLAN_MAX_CHARS_DEFAULT = 20000;
const PLAN_MAX_CHARS_LIMIT = 100000;
const AUDIT_LIMIT_DEFAULT = 50;
const AUDIT_LIMIT_MAX = 200;
const CHECKPOINT_RUN_SCAN = 20;
const CHECKPOINT_ARTIFACT_SCAN = 32;
const MISSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

function resolveWorkspaceCwd(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("cwd is required and must identify an existing project directory");
  }
  let cwd;
  try {
    cwd = path.resolve(value);
  } catch {
    throw new Error("cwd is required and must identify an existing project directory");
  }
  let info;
  try {
    info = fs.statSync(cwd);
  } catch {
    throw new Error("cwd must identify an existing directory");
  }
  if (!info.isDirectory()) {
    throw new Error("cwd must identify an existing directory");
  }
  return cwd;
}

function boundInt(value, { min, max, fallback }) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.floor(parsed), min), max);
}

// Every field that crosses the MCP boundary is capped and run through the
// shared diagnostic sanitizer, which strips credentials and absolute host
// paths while keeping bounded, useful labels.
function capText(value, maxChars) {
  if (value === undefined || value === null) return null;
  return sanitizeDiagnostic(value, { maxChars });
}

function sanitizePlanContent(content, { workspace, maxChars }) {
  let text = typeof content === "string" ? content : "";
  for (const prefix of [workspace]) {
    if (prefix) text = text.split(prefix).join("[workspace]");
  }
  return sanitizeDiagnostic(text, { maxChars, preserveWhitespace: true });
}

function textResult(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: "text", text }] };
}

function errorResult(message) {
  return { isError: true, content: [{ type: "text", text: String(message) }] };
}

// Error results must never echo host paths or stack traces: the shared
// sanitizer runs first and the resolved workspace prefix is redacted
// afterwards (store errors embed the runs.json path under the workspace).
function sanitizeErrorMessage(error, { workspace } = {}) {
  let text = sanitizeDiagnostic(error && error.message ? error.message : String(error ?? "internal error"), { maxChars: 300 });
  if (workspace) {
    for (const prefix of [workspace, path.join(workspace, ".orquestrador")]) {
      if (prefix && text.includes(prefix)) text = text.split(prefix).join("[workspace]");
    }
  }
  return text || "internal error";
}

function toolDefinitions() {
  return [
    {
      name: "maestro_status",
      description: "Read-only bounded projection of the current Maestro workflow state for the project at cwd. Use for handoff context; performs no writes.",
      inputSchema: {
        type: "object",
        properties: {
          cwd: { type: "string", minLength: 1 }
        },
        required: ["cwd"],
        additionalProperties: false
      }
    },
    {
      name: "maestro_plan",
      description: "Read-only bounded read of one mission plan artifact (PLAN.md) for the project at cwd. Missing plans return exists:false; no writes.",
      inputSchema: {
        type: "object",
        properties: {
          cwd: { type: "string", minLength: 1 },
          missionId: { type: "string", minLength: 1, maxLength: 128, pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$" },
          maxChars: { type: "integer", minimum: 1, maximum: 100000, default: 20000 }
        },
        required: ["cwd", "missionId"],
        additionalProperties: false
      }
    },
    {
      name: "maestro_checkpoint",
      description: "Read-only lookup of the latest provider checkpoint for the project at cwd, including a git-binding-aware resume plan. Never resumes or writes anything.",
      inputSchema: {
        type: "object",
        properties: {
          cwd: { type: "string", minLength: 1 },
          runId: { type: "string", minLength: 1, maxLength: 128 }
        },
        required: ["cwd"],
        additionalProperties: false
      }
    },
    {
      name: "maestro_audit",
      description: "Read-only bounded tail of the project tool-call audit ledger. Returns sanitized decision labels only.",
      inputSchema: {
        type: "object",
        properties: {
          cwd: { type: "string", minLength: 1 },
          limit: { type: "integer", minimum: 1, maximum: 200, default: 50 }
        },
        required: ["cwd"],
        additionalProperties: false
      }
    }
  ];
}

async function statusTool(args = {}) {
  const cwd = resolveWorkspaceCwd(args.cwd);
  const status = await resolveStatus({ projectRoot: cwd });
  if (!status || status.status === "idle") {
    const interaction = status?.interaction || {};
    return textResult({
      status: "idle",
      taskId: null,
      workflow: null,
      phase: null,
      completed: 0,
      total: 0,
      current: null,
      lastCompleted: null,
      next: null,
      blockers: [],
      inferred: false,
      warning: null,
      interaction: { id: capText(interaction.id, 64) || "default", source: capText(interaction.source, 64) || "default" }
    });
  }
  const interaction = status.interaction || {};
  const current = status.current && typeof status.current === "object" ? status.current : null;
  return textResult({
    status: capText(status.status, 32),
    taskId: capText(status.taskId, 128),
    workflow: capText(status.workflow, 128),
    phase: status.phase ? {
      id: capText(status.phase.id, 128),
      index: Number(status.phase.index) || 1,
      total: Number(status.phase.total) || 1
    } : null,
    completed: Number(status.completed) || 0,
    total: Number(status.total) || 0,
    current: current ? {
      title: capText(current.title, 200),
      status: capText(current.status, 32),
      agent: capText(current.agent, 64)
    } : null,
    lastCompleted: status.lastCompleted ? { title: capText(status.lastCompleted.title, 200) } : null,
    next: status.next ? { title: capText(status.next.title, 200) } : null,
    blockers: (Array.isArray(status.blockers) ? status.blockers : []).slice(0, 10).map((blocker) => capText(blocker, 200)).filter(Boolean),
    inferred: Boolean(status.inferred),
    warning: status.warning ? capText(status.warning, 200) : null,
    interaction: { id: capText(interaction.id, 64) || "default", source: capText(interaction.source, 64) || "default" }
  });
}

async function planTool(args = {}) {
  const cwd = resolveWorkspaceCwd(args.cwd);
  const missionId = args.missionId;
  if (typeof missionId !== "string" || !MISSION_ID_PATTERN.test(missionId) || missionId.includes("..")) {
    return errorResult("missionId must be an opaque identifier");
  }
  const maxChars = boundInt(args.maxChars, { min: 1, max: PLAN_MAX_CHARS_LIMIT, fallback: PLAN_MAX_CHARS_DEFAULT });
  const store = new PlanArtifactStore({ workspacePath: cwd });
  const plan = await store.readPlanArtifact(missionId);
  const rawContent = plan.exists === true ? String(plan.content || "") : "";
  const sanitized = sanitizePlanContent(rawContent, { workspace: cwd, maxChars: PLAN_MAX_CHARS_LIMIT });
  const truncated = sanitized.length > maxChars;
  return textResult({
    exists: plan.exists === true,
    missionId,
    content: truncated ? sanitized.slice(0, maxChars) : sanitized,
    truncated
  });
}

// Bounded, path-free git binding summary for the checkpoint projection.
function safeBindingSummary(git) {
  if (!git || typeof git !== "object" || Array.isArray(git)) return null;
  const hex = (value) => typeof value === "string" && value.length >= 4 && value.length <= 64 && /^[0-9a-f]+$/.test(value) ? value : null;
  return {
    head: hex(git.head),
    branch: typeof git.branch === "string" && git.branch.length > 0 && git.branch.length <= 200 && /^[A-Za-z0-9._\-/]+$/.test(git.branch) ? git.branch : null,
    worktreeHash: hex(git.worktreeHash),
    complete: git.complete === true
  };
}

function checkpointSummary(checkpoint) {
  return {
    checkpointId: capText(checkpoint.checkpointId, 128),
    taskId: capText(checkpoint.taskId, 128),
    providerId: capText(checkpoint.providerId, 64),
    failureReason: checkpoint.failure?.reason ? capText(checkpoint.failure.reason, 200) : null,
    verificationStatus: capText(checkpoint.verification?.status, 32),
    reviewStatus: capText(checkpoint.review?.status, 32),
    git: safeBindingSummary(checkpoint.git)
  };
}

async function checkpointTool(args = {}) {
  const cwd = resolveWorkspaceCwd(args.cwd);
  const runsPath = path.join(resolveProjectMaestroRoot(cwd), "runtime", "runs.json");
  let runsInfo;
  try {
    runsInfo = fs.statSync(runsPath);
  } catch {
    return textResult({ available: false, reason: "NO_RUN_STORE" });
  }
  if (!runsInfo.isFile()) {
    return textResult({ available: false, reason: "NO_RUN_STORE" });
  }
  // Read-only mode never creates directories, takes a lock, or writes the
  // store; the explicit stat check above also avoids creating an empty store.
  const store = new JsonFileRunStore({ filePath: runsPath, readOnly: true });
  await store.initialize();
  const projectId = projectIdForPath(cwd);

  let runs;
  const runId = typeof args.runId === "string" ? args.runId.trim() : "";
  if (runId) {
    const run = await store.getRun(runId);
    if (!run) return textResult({ available: false, reason: "NO_CHECKPOINT" });
    const task = run.taskId ? await store.getTask(run.taskId) : null;
    if (!task || task.projectId !== projectId) {
      return textResult({ available: false, reason: "NO_CHECKPOINT" });
    }
    runs = [run];
  } else {
    const projectRuns = await store.listRuns({ projectId });
    projectRuns.sort((a, b) =>
      String(b.startedAt || b.createdAt || b.id).localeCompare(String(a.startedAt || a.createdAt || a.id)) ||
      String(b.id).localeCompare(String(a.id)));
    runs = projectRuns.slice(0, CHECKPOINT_RUN_SCAN);
  }

  for (const run of runs) {
    const artifacts = await store.listArtifacts({ runId: run.id, type: "CHECKPOINT", limit: CHECKPOINT_ARTIFACT_SCAN });
    const matches = artifacts.filter((artifact) => artifact && artifact.metadata && artifact.metadata.kind === "provider-checkpoint");
    if (matches.length === 0) continue;
    matches.sort((a, b) =>
      String(a.createdAt || "").localeCompare(String(b.createdAt || "")) ||
      String(a.id).localeCompare(String(b.id)));
    const artifact = matches[matches.length - 1];
    const checkpoint = artifact.metadata;
    return textResult({
      available: true,
      runId: artifact.runId || run.id,
      checkpoint: checkpointSummary(checkpoint),
      resumePlan: checkpointResumePlan(checkpoint, { currentGit: captureGitState(cwd) })
    });
  }
  return textResult({ available: false, reason: "NO_CHECKPOINT" });
}

async function auditTool(args = {}) {
  const cwd = resolveWorkspaceCwd(args.cwd);
  const limit = boundInt(args.limit, { min: 1, max: AUDIT_LIMIT_MAX, fallback: AUDIT_LIMIT_DEFAULT });
  const entries = readAuditEntries(cwd, { limit }).slice(-limit).map((entry) => ({
    at: capText(entry.at, 40),
    tool: capText(entry.tool, 64) || "unknown",
    allow: entry.allow === true,
    rule: capText(entry.rule, 64),
    reason: entry.reason ? capText(entry.reason, 240) : null,
    inputDigest: capText(entry.inputDigest, 64),
    workspaceDigest: capText(entry.workspaceDigest, 64)
  }));
  return textResult({ count: entries.length, entries });
}

async function callTool(name, args = {}) {
  if (name === "maestro_status") return statusTool(args);
  if (name === "maestro_plan") return planTool(args);
  if (name === "maestro_checkpoint") return checkpointTool(args);
  if (name === "maestro_audit") return auditTool(args);
  return errorResult(`unknown tool: ${name}`);
}

async function handleRequest(message) {
  if (!message || message.jsonrpc !== "2.0" || message.id === undefined) return null;
  if (message.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion: message.params?.protocolVersion || PROTOCOL_VERSION,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION }
      }
    };
  }
  if (message.method === "ping") {
    return { jsonrpc: "2.0", id: message.id, result: {} };
  }
  if (message.method === "tools/list") {
    return { jsonrpc: "2.0", id: message.id, result: { tools: toolDefinitions() } };
  }
  if (message.method === "tools/call") {
    try {
      const result = await callTool(message.params?.name, message.params?.arguments || {});
      return { jsonrpc: "2.0", id: message.id, result };
    } catch (error) {
      const workspace = typeof message.params?.arguments?.cwd === "string" ? path.resolve(message.params.arguments.cwd) : null;
      return { jsonrpc: "2.0", id: message.id, result: errorResult(sanitizeErrorMessage(error, { workspace })) };
    }
  }
  return {
    jsonrpc: "2.0",
    id: message.id,
    error: { code: -32601, message: `Method not found: ${message.method}` }
  };
}

function startMcpServer({ input = process.stdin, output = process.stdout } = {}) {
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      output.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }) + "\n");
      return;
    }
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      output.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } }) + "\n");
      return;
    }
    // Notifications (no id) are acknowledged by silence.
    if (message.id === undefined) return;
    try {
      const response = await handleRequest(message);
      if (response) output.write(JSON.stringify(response) + "\n");
    } catch (error) {
      output.write(JSON.stringify({
        jsonrpc: "2.0",
        id: message.id ?? null,
        error: { code: -32603, message: sanitizeErrorMessage(error) }
      }) + "\n");
    }
  });
  return rl;
}

if (require.main === module) {
  startMcpServer();
}

module.exports = {
  PROTOCOL_VERSION,
  SERVER_NAME,
  SERVER_VERSION,
  callTool,
  handleRequest,
  resolveWorkspaceCwd,
  startMcpServer,
  toolDefinitions
};
