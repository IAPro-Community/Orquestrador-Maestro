"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const test = require("node:test");

const {
  PROTOCOL_VERSION,
  SERVER_NAME,
  callTool,
  handleRequest,
  resolveWorkspaceCwd,
  startMcpServer,
  toolDefinitions
} = require("../runtime/integrations/harness/mcp-state-server");
const { projectIdForPath } = require("../runtime/application/maestro-application");
const { JsonFileRunStore } = require("../runtime/store/json-file-run-store");
const { captureGitState } = require("../runtime/resolution/checkpoint/git-state");
const { appendAuditEntry } = require("../runtime/governance/audit-ledger");

function tempDir(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `maestro-mcp-state-${label}-`));
}

function textOf(result) {
  return result?.content?.[0]?.text || "";
}

async function callJson(name, args) {
  const result = await callTool(name, args);
  return JSON.parse(textOf(result));
}

function initGitRepo(root) {
  const run = (args) => execFileSync("git", args, { cwd: root });
  run(["init", "-q"]);
  run(["config", "user.email", "maestro-test@example.invalid"]);
  run(["config", "user.name", "maestro-test"]);
  // The RunStore must never enter the worktree digest: store writes happen
  // after the binding capture, and .gitignore keeps them out of both
  // captures so "verified" stays deterministic.
  fs.writeFileSync(path.join(root, ".gitignore"), ".orquestrador/\n");
  fs.writeFileSync(path.join(root, "seed.txt"), "seed\n");
  run(["add", "."]);
  run(["commit", "-q", "-m", "seed"]);
}

async function seedCheckpointStore(root, { git, projectId } = {}) {
  const store = new JsonFileRunStore({ filePath: path.join(root, ".orquestrador", "runtime", "runs.json") });
  await store.initialize();
  await store.createProject({ id: projectId, path: root, name: "proj", createdAt: "2026-01-01T00:00:00.000Z" });
  await store.saveTask({ id: "task-1", projectId, createdAt: "2026-01-01T00:00:01.000Z" });
  await store.saveRun({ id: "run-1", taskId: "task-1", status: "failed", providerId: "claude", startedAt: "2026-01-01T00:00:02.000Z", createdAt: "2026-01-01T00:00:02.000Z" });
  await store.saveArtifact({
    id: "artifact-cp",
    runId: "run-1",
    type: "CHECKPOINT",
    name: "provider-handoff-pre-run",
    createdAt: "2026-01-01T00:00:03.000Z",
    metadata: {
      kind: "provider-checkpoint",
      checkpointId: "cp-1",
      taskId: "task-1",
      sourceRunId: "run-1",
      providerId: "claude",
      failure: { reason: "timeout" },
      verification: { status: "failed", checkCount: 1 },
      review: { status: "skipped", verdict: "unknown" },
      git: { complete: true, head: git.head, branch: git.branch, worktreeHash: git.worktreeHash },
      filesChanged: ["src/a.js"],
      evidence: [{ ref: "evidence-1" }]
    }
  });
  await store.close?.();
}

test("state MCP exposes exactly the four read-only tools with bounded schemas", () => {
  const names = toolDefinitions().map((tool) => tool.name).sort();
  assert.deepEqual(names, ["maestro_audit", "maestro_checkpoint", "maestro_plan", "maestro_status"]);
  for (const tool of toolDefinitions()) {
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(tool.inputSchema.required.includes("cwd"));
    assert.equal(tool.inputSchema.properties.cwd.type, "string");
  }
  const plan = toolDefinitions().find((tool) => tool.name === "maestro_plan");
  assert.equal(plan.inputSchema.properties.maxChars.maximum, 100000);
  assert.equal(plan.inputSchema.properties.maxChars.default, 20000);
  const audit = toolDefinitions().find((tool) => tool.name === "maestro_audit");
  assert.equal(audit.inputSchema.properties.limit.maximum, 200);
  assert.equal(audit.inputSchema.properties.limit.default, 50);
});

test("state MCP initialize, ping and notification handling", async () => {
  const initialized = await handleRequest({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: PROTOCOL_VERSION } });
  assert.equal(initialized.result.serverInfo.name, SERVER_NAME);
  assert.equal(initialized.result.capabilities.tools.listChanged, false);
  const pong = await handleRequest({ jsonrpc: "2.0", id: 2, method: "ping" });
  assert.deepEqual(pong.result, {});
  assert.equal(await handleRequest({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
  const unknown = await handleRequest({ jsonrpc: "2.0", id: 3, method: "resources/list" });
  assert.equal(unknown.error.code, -32601);
});

test("state MCP rejects missing, non-existent and non-directory cwd without leaking paths", async (t) => {
  const fileDir = tempDir("cwd");
  t.after(() => fs.rmSync(fileDir, { recursive: true, force: true }));
  const filePath = path.join(fileDir, "file.txt");
  for (const args of [{}, { cwd: "" }, { cwd: "   " }, { cwd: path.join(fileDir, "missing-dir") }, { cwd: filePath }]) {
    const response = await handleRequest({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "maestro_status", arguments: args } });
    const result = response.result;
    assert.equal(result.isError, true, JSON.stringify(args));
    assert.ok(!textOf(result).includes(fileDir));
    assert.ok(!textOf(result).includes("missing-dir"));
  }
  assert.throws(() => resolveWorkspaceCwd(""), /cwd is required/);
});

test("maestro_status returns an idle projection and stays read-only", async (t) => {
  const root = tempDir("idle");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const status = await callJson("maestro_status", { cwd: root });
  assert.equal(status.status, "idle");
  assert.equal(status.taskId, null);
  assert.equal(status.inferred, false);
  assert.deepEqual(status.blockers, []);
  assert.ok(status.interaction && typeof status.interaction.id === "string");
  assert.deepEqual(fs.readdirSync(root), []);
  assert.ok(!textOf(await callTool("maestro_status", { cwd: root })).includes(root));
});

test("maestro_plan reads, truncates, reports missing and rejects invalid mission ids", async (t) => {
  const root = tempDir("plan");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const missionDir = path.join(root, "DEV", "MISSIONS", "mission-1");
  fs.mkdirSync(missionDir, { recursive: true });
  fs.writeFileSync(path.join(missionDir, "PLAN.md"), "abcdefghijKLMOVED");

  const full = await callJson("maestro_plan", { cwd: root, missionId: "mission-1" });
  assert.equal(full.exists, true);
  assert.equal(full.truncated, false);
  assert.equal(full.content, "abcdefghijKLMOVED");
  assert.ok(!textOf(await callTool("maestro_plan", { cwd: root, missionId: "mission-1" })).includes(missionDir));

  const truncated = await callJson("maestro_plan", { cwd: root, missionId: "mission-1", maxChars: 10 });
  assert.equal(truncated.truncated, true);
  assert.equal(truncated.content, "abcdefghij");

  const missing = await callJson("maestro_plan", { cwd: root, missionId: "mission-9" });
  assert.equal(missing.exists, false);
  assert.equal(missing.content, "");
  assert.equal(missing.truncated, false);

  const invalid = await callTool("maestro_plan", { cwd: root, missionId: "../escape" });
  assert.equal(invalid.isError, true);
  assert.match(textOf(invalid), /missionId/);

  const fresh = tempDir("plan-fresh");
  t.after(() => fs.rmSync(fresh, { recursive: true, force: true }));
  await callJson("maestro_plan", { cwd: fresh, missionId: "mission-1" });
  assert.equal(fs.existsSync(path.join(fresh, "DEV")), false);
});

test("maestro_plan sanitizes credentials and workspace paths while preserving layout", async (t) => {
  const root = tempDir("plan-safe");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const missionDir = path.join(root, "DEV", "MISSIONS", "mission-safe");
  fs.mkdirSync(missionDir, { recursive: true });
  fs.writeFileSync(path.join(missionDir, "PLAN.md"),
    "# Plan\n\n- file: " + path.join(root, "src", "a.js") + "\n- token: ghp_" + "A".repeat(40) + "\n- email: user@example.com\n");
  const result = await callJson("maestro_plan", { cwd: root, missionId: "mission-safe" });
  assert.match(result.content, /^# Plan\n\n/);
  assert.ok(result.content.includes("[workspace]"));
  assert.equal(result.content.includes(root), false);
  assert.equal(result.content.includes("ghp_"), false);
  assert.equal(result.content.includes("user@example.com"), false);
});

test("maestro_checkpoint returns a verified resume plan from a temp git repo and store", async (t) => {
  const root = tempDir("cp");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  initGitRepo(root);
  const git = captureGitState(root);
  const projectId = projectIdForPath(root);
  await seedCheckpointStore(root, { git, projectId });

  const result = JSON.parse(textOf(await callTool("maestro_checkpoint", { cwd: root })));
  assert.equal(result.available, true);
  assert.equal(result.runId, "run-1");
  assert.equal(result.checkpoint.checkpointId, "cp-1");
  assert.equal(result.checkpoint.taskId, "task-1");
  assert.equal(result.checkpoint.providerId, "claude");
  assert.equal(result.checkpoint.failureReason, "timeout");
  assert.equal(result.checkpoint.verificationStatus, "failed");
  assert.equal(result.checkpoint.reviewStatus, "skipped");
  assert.equal(result.resumePlan.gitBinding, "verified");
  assert.equal(result.resumePlan.resumable, true);
  const text = textOf(await callTool("maestro_checkpoint", { cwd: root }));
  assert.ok(!text.includes(root));
  assert.ok(!text.includes(os.tmpdir()));
});

test("maestro_checkpoint reads without creating locks or modifying the store", async (t) => {
  const root = tempDir("cp-readonly");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  initGitRepo(root);
  await seedCheckpointStore(root, { git: captureGitState(root), projectId: projectIdForPath(root) });
  const runsPath = path.join(root, ".orquestrador", "runtime", "runs.json");
  const before = fs.readFileSync(runsPath, "utf8");
  const beforeStat = fs.statSync(runsPath);
  const result = await callJson("maestro_checkpoint", { cwd: root });
  assert.equal(result.available, true);
  assert.equal(fs.readFileSync(runsPath, "utf8"), before);
  assert.equal(fs.statSync(runsPath).mtimeMs, beforeStat.mtimeMs);
  assert.equal(fs.existsSync(runsPath + ".lock"), false);
  assert.deepEqual(fs.readdirSync(path.dirname(runsPath)).filter((name) => name.includes(".tmp")), []);
});

test("maestro_checkpoint detects stale worktree after workspace changes", async (t) => {
  const root = tempDir("cp-stale");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  initGitRepo(root);
  const git = captureGitState(root);
  await seedCheckpointStore(root, { git, projectId: projectIdForPath(root) });

  fs.writeFileSync(path.join(root, "dirty.txt"), "dirty\n");
  const result = JSON.parse(textOf(await callTool("maestro_checkpoint", { cwd: root })));
  assert.equal(result.available, true);
  assert.equal(result.resumePlan.gitBinding, "stale");
  assert.equal(result.resumePlan.resumable, false);
  assert.equal(result.resumePlan.reason, "CHECKPOINT_STALE_WORKTREE");
});

test("maestro_checkpoint filters by project ownership when runId is provided", async (t) => {
  const root = tempDir("cp-owner");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  initGitRepo(root);
  await seedCheckpointStore(root, { git: captureGitState(root), projectId: projectIdForPath(root) });
  const store = new JsonFileRunStore({ filePath: path.join(root, ".orquestrador", "runtime", "runs.json") });
  await store.initialize();
  await store.saveTask({ id: "task-other", projectId: "project-somewhere-else", createdAt: "2026-01-01T00:00:04.000Z" });
  await store.saveRun({ id: "run-other", taskId: "task-other", status: "failed", createdAt: "2026-01-01T00:00:05.000Z" });
  await store.close?.();

  const foreign = JSON.parse(textOf(await callTool("maestro_checkpoint", { cwd: root, runId: "run-other" })));
  assert.equal(foreign.available, false);
  assert.equal(foreign.reason, "NO_CHECKPOINT");

  const missingRun = JSON.parse(textOf(await callTool("maestro_checkpoint", { cwd: root, runId: "run-404" })));
  assert.equal(missingRun.available, false);
  assert.equal(missingRun.reason, "NO_CHECKPOINT");

  const own = JSON.parse(textOf(await callTool("maestro_checkpoint", { cwd: root, runId: "run-1" })));
  assert.equal(own.available, true);
  assert.equal(own.runId, "run-1");
});

test("maestro_checkpoint returns NO_RUN_STORE without creating the store file", async (t) => {
  const root = tempDir("cp-nostore");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const result = JSON.parse(textOf(await callTool("maestro_checkpoint", { cwd: root })));
  assert.deepEqual(result, { available: false, reason: "NO_RUN_STORE" });
  assert.equal(fs.existsSync(path.join(root, ".orquestrador", "runtime", "runs.json")), false);
});

test("maestro_checkpoint errors are sanitized and never echo host paths", async (t) => {
  const root = tempDir("cp-broken");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".orquestrador", "runtime"), { recursive: true });
  fs.writeFileSync(path.join(root, ".orquestrador", "runtime", "runs.json"), "{not-json");
  const response = await handleRequest({
    jsonrpc: "2.0",
    id: 7,
    method: "tools/call",
    params: { name: "maestro_checkpoint", arguments: { cwd: root } }
  });
  assert.equal(response.result.isError, true);
  const text = textOf(response.result);
  assert.ok(!text.includes(root));
  assert.ok(!text.includes(os.tmpdir()));
});

test("maestro_audit returns bounded sanitized entries", async (t) => {
  const root = tempDir("audit");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (let index = 0; index < 3; index += 1) {
    appendAuditEntry(root, {
      tool: "Bash",
      allow: index % 2 === 0,
      rule: "block:rm-rf",
      reason: "destructive command blocked",
      inputDigest: "a".repeat(64),
      workspaceDigest: "b".repeat(64)
    });
  }
  const result = JSON.parse(textOf(await callTool("maestro_audit", { cwd: root, limit: 2 })));
  assert.equal(result.count, 2);
  assert.equal(result.entries.length, 2);
  for (const entry of result.entries) {
    assert.equal(entry.tool, "Bash");
    assert.equal(entry.rule, "block:rm-rf");
    assert.equal(entry.reason, "destructive command blocked");
    assert.ok(typeof entry.allow === "boolean");
    assert.ok(!JSON.stringify(result).includes(root));
    assert.ok(!JSON.stringify(result).includes("tool-call.jsonl"));
  }
  const auditEmpty = tempDir("audit-empty");
  t.after(() => fs.rmSync(auditEmpty, { recursive: true, force: true }));
  const empty = JSON.parse(textOf(await callTool("maestro_audit", { cwd: auditEmpty })));
  assert.deepEqual(empty.entries, []);
});

test("unknown tool returns an MCP error result", async () => {
  const result = await callTool("maestro_unknown", { cwd: os.tmpdir() });
  assert.equal(result.isError, true);
  assert.match(textOf(result), /unknown tool/);
});

test("stdio server answers initialize and ping over line-delimited JSON", async (t) => {
  const input = new PassThrough();
  const output = new PassThrough();
  startMcpServer({ input, output });
  const received = [];
  output.on("data", (chunk) => {
    for (const line of chunk.toString().split("\n")) {
      if (line.trim()) received.push(JSON.parse(line));
    }
  });
  input.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  input.write("not json at all\n");
  input.write("null\n");
  input.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n");
  input.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }) + "\n");
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("stdio server did not answer")), 2000);
    const check = setInterval(() => {
      if (received.length >= 4) {
        clearInterval(check);
        clearTimeout(timer);
        resolve();
      }
    }, 20);
    t.after(() => {
      clearInterval(check);
      clearTimeout(timer);
    });
  });
  assert.equal(received[0].error.code, -32700);
  assert.deepEqual([received[1].id, received[1].error.code], [null, -32600]);
  assert.equal(received[2].result.serverInfo.name, SERVER_NAME);
  assert.deepEqual(received[3].result, {});
  input.end();
  output.end();
});
