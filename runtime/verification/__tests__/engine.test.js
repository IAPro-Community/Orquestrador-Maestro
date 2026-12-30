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

test("non-Node stack markers infer bounded verification commands", (t) => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const roots = [];
  t.after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
  const cases = [
    ["pom.xml", "mvn test"],
    ["build.gradle.kts", "gradle test"],
    ["pyproject.toml", "python -m pytest"],
    ["go.mod", "go test ./..."],
    ["Cargo.toml", "cargo test"]
  ];
  for (const [marker, command] of cases) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-stack-command-"));
    roots.push(root);
    fs.writeFileSync(path.join(root, marker), "fixture\n");
    assert.deepEqual(inferProjectCommands(root), [{ name: "test", command }]);
  }
});
