"use strict";

// Findings of the last review of the 1.5.0 candidate.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const test = require("node:test");

const repo = path.join(__dirname, "..");
const { preToolResponse } = require("../runtime/integrations/harness/pre-tool-guard");
const { appendAuditEntry, readAuditEntries, auditLedgerPath, MAX_LEDGER_BYTES } = require("../runtime/governance/audit-ledger");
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
  // The second one is left when the process dies while removing the first.
  for (const left of [".rotating", ".rotating.claim"]) {
    fs.writeFileSync(file + left, "");
    fs.utimesSync(file + left, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  }
  assert.equal(appendAuditEntry(root, entry).ok, true);
  assert.equal(fs.statSync(file + ".1").size, MAX_LEDGER_BYTES);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ["tool-call.jsonl", "tool-call.jsonl.1"]);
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

test("a notebook path is judged even when the call also names a valid file", (t) => {
  const root = folder(t);
  fs.mkdirSync(path.join(root, ".git"));
  fs.mkdirSync(path.join(root, "sub"));
  const denied = (cwd, input) => preToolResponse({ hook_event_name: "PreToolUse", tool_name: "NotebookEdit", tool_input: input, cwd },
    { projectDir: null }).hookSpecificOutput?.permissionDecision === "deny";
  for (const cwd of [root, path.join(root, "sub")]) {
    assert.equal(denied(cwd, { notebook_path: "ok.ipynb" }), false);
    assert.equal(denied(cwd, { notebook_path: "ok.ipynb", file_path: "ok.js" }), false);
    for (const other of [{}, { file_path: "ok.js" }, { paths: ["ok.js"] }, { paths: "ok.js" }]) {
      assert.equal(denied(cwd, { ...other, notebook_path: "/etc/x.ipynb" }), true, JSON.stringify(other));
    }
    assert.equal(denied(cwd, { notebook_path: "ok.ipynb", file_path: "/etc/x" }), true);
  }
});

test("an audit file that went past its limit is still read", (t) => {
  const root = folder(t);
  const entry = { allow: true, rule: null, reason: null, audit: { tool: "write", inputDigest: "a".repeat(64), workspaceDigest: "b".repeat(64) } };
  appendAuditEntry(root, entry);
  const file = auditLedgerPath(root);
  const line = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, line.repeat(Math.ceil(MAX_LEDGER_BYTES / line.length) + 3));
  assert.ok(fs.statSync(file).size > MAX_LEDGER_BYTES);
  assert.equal(readAuditEntries(root, { limit: 200 }).length, 200);
  assert.equal(appendAuditEntry(root, { ...entry, allow: false }).ok, true);
  const rows = readAuditEntries(root, { limit: 200 });
  assert.equal(rows.length, 200);
  assert.equal(rows.at(-1).allow, false);
});

test("a record is not lost when others fill the audit file before it is written", (t) => {
  const root = folder(t);
  const entry = { allow: true, rule: null, reason: null, audit: { tool: "write", inputDigest: "a".repeat(64), workspaceDigest: "b".repeat(64) } };
  appendAuditEntry(root, entry);
  const file = auditLedgerPath(root);
  const line = fs.readFileSync(file, "utf8");
  const open = fs.openSync;
  t.after(() => { fs.openSync = open; });
  fs.openSync = (target, ...rest) => {
    if (target === file) { fs.openSync = open; fs.writeFileSync(file, line.repeat(Math.floor(MAX_LEDGER_BYTES / line.length))); }
    return open(target, ...rest);
  };
  assert.deepEqual(appendAuditEntry(root, { ...entry, allow: false }), { ok: true, written: true, reason: null });
  assert.equal(readAuditEntries(root).at(-1).allow, false);
});

// Two real processes: `late` decides that the lock was abandoned, `owner` replaces it and is about to move the file,
// and only then does `late` act on what it saw.
test("an abandoned lock is never taken from the process that already replaced it", async (t) => {
  const root = folder(t);
  const file = path.join(root, "log");
  fs.writeFileSync(file, "H".repeat(100));
  fs.writeFileSync(file + ".rotating", "");
  fs.utimesSync(file + ".rotating", 1, 1);
  const script = `
    const fs = require("node:fs");
    const [modulePath, file, role] = process.argv.slice(1);
    const mark = (name) => fs.writeFileSync(file + "-" + name, "");
    const wait = (name, ms) => { const end = Date.now() + ms; while (!fs.existsSync(file + "-" + name) && Date.now() < end) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); };
    const { lstatSync, renameSync } = fs;
    if (role === "late") fs.lstatSync = (target, options) => {
      const info = lstatSync(target, options);
      if (target === file + ".rotating") { fs.lstatSync = lstatSync; mark("seen"); wait("replaced", 20000); }
      return info;
    };
    else fs.renameSync = (from, to) => {
      if (from === file) { mark("replaced"); wait("late", 500); }
      return renameSync(from, to);
    };
    if (role === "owner") wait("seen", 20000);
    const ok = require(modulePath).rotateFull(file, 10, 100);
    if (ok) fs.appendFileSync(file, role + "\\n");
    mark(role);
    process.exitCode = ok ? 0 : 1;
  `;
  const run = (role) => new Promise((resolve) => {
    spawn(process.execPath, ["-e", script, path.join(repo, "runtime", "governance", "rotate-file"), file, role], { stdio: "inherit" }).on("close", resolve);
  });
  assert.deepEqual(await Promise.all([run("late"), run("owner")]), [0, 0]);
  assert.equal(fs.readFileSync(file + ".1", "utf8"), "H".repeat(100));
  assert.deepEqual(fs.readFileSync(file, "utf8").trim().split("\n").sort(), ["late", "owner"]);
});

test("abbreviated Git options that run another program keep the full policy", () => {
  const { isDeniedArgv } = require("../runtime/governance/policy-enforcer");
  for (const option of ["--op=echo git push", "--open=echo git push", "--open-files-in-pager=echo git push", "-Oecho git push", "-lOecho git push", "-inOecho git push"]) {
    assert.ok(isDeniedArgv("git", ["grep", option, "x"]), option);
  }
  assert.ok(isDeniedArgv("git", ["log", "--textc", "--grep=echo git push"]));
  for (const args of [["log", "--oneline", "--grep=echo git push"], ["grep", "--only-matching", "git push"], ["grep", "-n", "git push"], ["log", "-SO git push"]]) {
    assert.equal(isDeniedArgv("git", args), null, args.join(" "));
  }
});

test("a configuration folder without permission is reported, not fatal", (t) => {
  const { readRouterConfig } = require("../runtime/planner/router-config");
  const root = folder(t);
  const { lstatSync } = fs;
  const { write } = process.stderr;
  let warning = "";
  t.after(() => { fs.lstatSync = lstatSync; process.stderr.write = write; });
  fs.lstatSync = () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); };
  process.stderr.write = (text) => { warning += text; return true; };
  const result = readRouterConfig(root, "SKILLS_ROUTER.json");
  fs.lstatSync = lstatSync;
  process.stderr.write = write;
  assert.equal(result, null);
  assert.match(warning, /SKILLS_ROUTER\.json/);
});
