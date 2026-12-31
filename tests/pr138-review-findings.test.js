"use strict";

// Findings of the last review of the 1.5.0 candidate.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const repo = path.join(__dirname, "..");
const { preToolResponse } = require("../runtime/integrations/harness/pre-tool-guard");
const { appendAuditEntry, auditLedgerPath, MAX_LEDGER_BYTES } = require("../runtime/governance/audit-ledger");
const { recordRoutingObservation, readRoutingObservations } = require("../runtime/planner/routing-feedback");

function folder(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-findings-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test("the PreToolUse guard gives the same answer at the project root and in a subfolder", (t) => {
  const root = folder(t);
  const sub = path.join(root, "sub");
  fs.mkdirSync(sub);
  fs.mkdirSync(path.join(root, ".git"));
  const denied = (cwd, file) => preToolResponse({ hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: file }, cwd },
    { projectDir: null }).hookSpecificOutput?.permissionDecision === "deny";
  for (const file of ["@/etc/x", ":/etc/x", "@~/x", "file:///etc/x", "ssh:x", "@ssh:x", "../../x"]) {
    assert.equal(denied(root, file), true, file + " at the root");
    assert.equal(denied(sub, file), true, file + " in a subfolder");
  }
  for (const file of ["ok.js", "./ok.js", "@scope/ok.js", "dir/ok.js"]) {
    assert.equal(denied(root, file), false, file + " at the root");
    assert.equal(denied(sub, file), false, file + " in a subfolder");
  }
});

test("two processes that find the audit ledger full keep its history", (t) => {
  const root = folder(t);
  const entry = { allow: true, rule: null, reason: null, audit: { tool: "write", inputDigest: "a".repeat(64), workspaceDigest: "b".repeat(64) } };
  assert.equal(appendAuditEntry(root, entry).ok, true);
  const file = auditLedgerPath(root);
  const line = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, line.repeat(Math.floor(MAX_LEDGER_BYTES / line.length)));
  const full = fs.statSync(file).size;
  // The second process arrives exactly when the first is about to move the file.
  const rename = fs.renameSync;
  let arrived = false;
  t.after(() => { fs.renameSync = rename; });
  fs.renameSync = (from, to) => {
    if (!arrived) { arrived = true; appendAuditEntry(root, entry); }
    return rename(from, to);
  };
  assert.equal(appendAuditEntry(root, entry).ok, true);
  assert.equal(arrived, true);
  assert.equal(fs.statSync(file + ".1").size, full);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ["tool-call.jsonl", "tool-call.jsonl.1"]);
});

test("a rotation interrupted by a crash does not stop the audit ledger", (t) => {
  const root = folder(t);
  const entry = { allow: true, rule: null, reason: null, audit: { tool: "write", inputDigest: "a".repeat(64), workspaceDigest: "b".repeat(64) } };
  appendAuditEntry(root, entry);
  const file = auditLedgerPath(root);
  fs.writeFileSync(file, "x".repeat(MAX_LEDGER_BYTES));
  fs.writeFileSync(file + ".rotating", "");
  fs.utimesSync(file + ".rotating", new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  assert.equal(appendAuditEntry(root, entry).ok, true);
  assert.equal(fs.statSync(file + ".1").size, MAX_LEDGER_BYTES);
});

test("routing observations are bounded and stay readable after the file is replaced", (t) => {
  const root = folder(t);
  const record = (runId) => recordRoutingObservation({ projectRoot: root, projectId: "p", outcome: {
    runId, decision: { selected: { provider: "claude", model: "claude-haiku-5-5" } }, observed: {}, outcome: "completed" } });
  const { file } = record("first");
  const line = fs.readFileSync(file, "utf8");
  const limit = 2 * 1024 * 1024;
  fs.writeFileSync(file, line.repeat(Math.floor(limit / line.length)));
  assert.ok(record("last"));
  assert.ok(fs.statSync(file).size < 4096);
  assert.ok(fs.statSync(file + ".1").size <= limit);
  const rows = readRoutingObservations({ projectRoot: root, projectId: "p", max: 10 });
  assert.equal(rows.length, 10);
  assert.equal(rows.at(-1).runId, "last");
  assert.equal(rows[0].runId, "first");
});

test("both routers say which configuration file was ignored, once and only when invalid", (t) => {
  const root = folder(t);
  fs.writeFileSync(path.join(root, "SKILLS_ROUTER.json"), "{broken");
  fs.writeFileSync(path.join(root, "SKILL_ALIASES.json"), "{\"aliases\":{}}");
  const run = (maestroRoot) => spawnSync(process.execPath, ["-e", `
    const { IntentRouter, SkillRouterV3 } = require(process.argv[1]);
    const options = { maestroRoot: process.argv[2], userHome: process.argv[2] };
    new IntentRouter(options).resolve("teste");
    new SkillRouterV3({ ...options, registry: { list: () => [] } }).resolve("teste");
  `, path.join(repo, "runtime", "planner"), maestroRoot], { encoding: "utf8" });
  const broken = run(root);
  assert.equal(broken.status, 0, broken.stderr);
  assert.equal(broken.stdout, "");
  assert.equal(broken.stderr.match(/SKILLS_ROUTER\.json/g)?.length, 1, broken.stderr);
  assert.doesNotMatch(broken.stderr, /SKILL_ALIASES/);
  const valid = folder(t);
  assert.equal(run(valid).stderr, "");
});

test("homologation evidence never says that a finished run is still pending", () => {
  for (const name of ["homologate-macos-claude.sh", "homologate-windows-claude.ps1"]) {
    const body = fs.readFileSync(path.join(repo, "scripts", name), "utf8");
    assert.doesNotMatch(body, /(?:HOMOLOGATION_STATUS|executionStatus)\s*=\s*"pendente/, name);
    for (const status of ["executado fora do host alvo", "executado no host alvo, sem Claude Code real", "executado no host alvo com Claude Code"]) {
      assert.ok(body.includes(status), name + ": " + status);
    }
  }
});

test("the package ships the tests that its own bench:test script runs", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8"));
  assert.match(manifest.scripts["bench:test"], /benchmark-harness\/tests\//);
  assert.ok(manifest.files.includes("benchmark-harness/tests/"));
  assert.ok(!manifest.files.some((entry) => entry.startsWith("!benchmark-harness/tests")));
});
