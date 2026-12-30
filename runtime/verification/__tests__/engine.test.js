"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { VerificationEngine, inferCommands, inferProjectCommands } = require("../engine");

test("verification runs commands and captures real result evidence", async () => {
  const verification = await new VerificationEngine().verify({
    id: "verification-1", runId: "run-1", commands: [{ name: "pass", command: `${process.execPath} -e \"process.exit(0)\"` }]
  });
  assert.equal(verification.status, "passed");
  assert.equal(verification.checks[0].exitCode, 0);
});

test("verification command inference is conservative", () => {
  assert.deepEqual(inferCommands({ scripts: { lint: "eslint .", deploy: "ship", test: "node --test" } }), [
    { name: "lint", command: "npm run lint" }, { name: "test", command: "npm run test" }
  ]);
});

test("verification without an executable check is explicitly skipped", async () => {
  const verification = await new VerificationEngine().verify({ id: "verification-2", runId: "run-2", commands: [] });
  assert.equal(verification.status, "skipped");
});


test("verification redacts secrets and local paths before persistence", async () => {
  const token = "ghp_" + "D".repeat(40);
  const verification = await new VerificationEngine().verify({
    id: "verification-redacted",
    runId: "run-redacted",
    commands: [{
      name: "redaction",
      command: `${process.execPath} -e "console.log('Bearer ${token} /home/alice/private')"`
    }]
  });
  const serialized = JSON.stringify(verification.checks[0]);
  assert.doesNotMatch(serialized, new RegExp(token, "u"));
  assert.doesNotMatch(serialized, /\/home\/alice\/private/u);
  assert.match(serialized, /redacted/u);
});


test("empty verification is skipped but only explicitly marked not-applicable on request", async () => {
  const engine = new VerificationEngine();
  const unspecified = await engine.verify({
    id: "verification-empty",
    runId: "run-empty",
    commands: [],
    cwd: process.cwd()
  });
  assert.equal(unspecified.status, "skipped");
  assert.equal(unspecified.metadata.applicability, "unspecified");

  const notApplicable = await engine.verify({
    id: "verification-na",
    runId: "run-na",
    commands: [],
    cwd: process.cwd(),
    notApplicable: true,
    notApplicableReason: "read-only analysis"
  });
  assert.equal(notApplicable.status, "skipped");
  assert.equal(notApplicable.metadata.applicability, "not_applicable");
  assert.equal(notApplicable.metadata.reason, "read-only analysis");
});

test("pre-aborted verification never spawns the first command", async (t) => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-verification-preabort-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const marker = path.join(root, "spawned.txt");
  const controller = new AbortController();
  controller.abort();
  const verification = await new VerificationEngine().verify({
    id: "verification-preaborted",
    runId: "run-preaborted",
    cwd: root,
    signal: controller.signal,
    commands: [{
      name: "must-not-spawn",
      command: `${process.execPath} -e "require('fs').writeFileSync('${marker}', 'ran')"`
    }]
  });
  assert.equal(verification.status, "failed");
  assert.equal(verification.checks.length, 1);
  assert.equal(verification.checks[0].exitCode, 1);
  assert.equal(verification.checks[0].failureCode, "VERIFICATION_CANCELLED");
  assert.equal(fs.existsSync(marker), false);
});

test("cancellation wins over a later timeout before a stubborn process exits", async () => {
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), 100);
  const verification = await new VerificationEngine().verify({
    id: "verification-cancel-timeout",
    runId: "run-cancel-timeout",
    signal: controller.signal,
    timeoutMs: 250,
    commands: [{
      name: "stubborn",
      command: `${process.execPath} -e "process.on('SIGTERM',()=>{}); setInterval(()=>{}, 1000)"`
    }]
  });
  clearTimeout(abortTimer);
  assert.equal(verification.status, "failed");
  assert.equal(verification.checks.length, 1);
  assert.equal(verification.checks[0].exitCode, 1);
  assert.equal(verification.checks[0].failureCode, "VERIFICATION_CANCELLED");
  assert.notEqual(verification.checks[0].timedOut, true);
});

// A PATH holding only the given fake tools. Python answers the "import pytest" probe with the given exit code.
function fakeTools(t, names, { pytest = 0 } = {}) {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "maestro-stack-command-"));
  const bin = path.join(root, "bin");
  const project = path.join(root, "project");
  fs.mkdirSync(bin);
  fs.mkdirSync(project);
  for (const name of names) fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nexit ${pytest}\n`, { mode: 0o755 });
  const previous = process.env.PATH;
  process.env.PATH = bin;
  t.after(() => { process.env.PATH = previous; fs.rmSync(root, { recursive: true, force: true }); });
  const write = (file, content = "fixture\n") => {
    fs.mkdirSync(path.dirname(path.join(project, file)), { recursive: true });
    fs.writeFileSync(path.join(project, file), content);
  };
  return { project, write };
}

const POSIX = { skip: process.platform === "win32" ? "fake tools are shell scripts" : false };

for (const [marker, tool, command] of [
  ["pom.xml", "mvn", "mvn test"],
  ["build.gradle.kts", "gradle", "gradle test"],
  ["go.mod", "go", "go test ./..."],
  ["Cargo.toml", "cargo", "cargo test"]
]) {
  test(`${marker} infers "${command}" only when ${tool} is installed`, POSIX, (t) => {
    const f = fakeTools(t, [tool]);
    f.write(marker);
    assert.deepEqual(inferProjectCommands(f.project), [{ name: "test", command }]);
    process.env.PATH = f.project;
    assert.deepEqual(inferProjectCommands(f.project), []);
  });
}

test("Python infers pytest only with tests and an interpreter that has pytest", POSIX, (t) => {
  const f = fakeTools(t, ["python3"]);
  f.write("requirements.txt");
  assert.deepEqual(inferProjectCommands(f.project), [], "no tests in the project");
  f.write("node_modules/pkg/test_vendor.py");
  assert.deepEqual(inferProjectCommands(f.project), [], "dependencies do not count as project tests");
  f.write("tests/unit/test_app.py");
  assert.deepEqual(inferProjectCommands(f.project), [{ name: "test", command: "python3 -m pytest" }]);
});

test("Python without pytest leaves the project without an inferred check", POSIX, (t) => {
  const f = fakeTools(t, ["python3", "python"], { pytest: 1 });
  f.write("pyproject.toml");
  f.write("app_test.py");
  assert.deepEqual(inferProjectCommands(f.project), []);
});
