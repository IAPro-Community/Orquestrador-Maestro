"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { handleOrchestrateCommand } = require("../cli/commands/orchestrate");

test("orchestrate --discover forwards sanitized benchmark evidence to routing", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-orchestrate-bench-"));
  const previousHome = process.env.HOME;
  const previousProfile = process.env.USERPROFILE;
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true });
    if (previousHome === undefined) delete process.env.HOME; else process.env.HOME = previousHome;
    if (previousProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = previousProfile;
  });
  process.env.HOME = root;
  process.env.USERPROFILE = root;
  const project = path.join(root, "project");
  const evidence = path.join(root, "evidence");
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(evidence, { recursive: true });
  fs.writeFileSync(path.join(evidence, "run-report.json"), JSON.stringify({
    runId: "r-1", provider: "claude", model: "claude-haiku-5-5",
    results: { accepted: true }, validation: { passed: true },
    evidence: { publicClaimEligible: true, agentOutput: "secret" },
    tokens: { total: 100, source: "provider-reported" },
    driver: { name: "opencode", version: "1" }
  }));
  let captured = null;
  const output = { write: () => {} };
  const discover = async options => {
    captured = options;
    return {
      profile: null,
      providers: [],
      routing: { level: "SIMPLE", tier: "economy", assessment: "x", planner: "x", executor: "x", reviewer: "x" },
      summary: "summary",
      reason: "test"
    };
  };
  const code = await handleOrchestrateCommand(
    ["--discover", "--json", "--project-path", project, "--benchmark-evidence", evidence, "fix typo"],
    { input: process.stdin, output, discover }
  );
  assert.equal(code, 0);
  assert.ok(captured);
  assert.equal(captured.settings.benchmarkRuns.length, 1);
  assert.equal(captured.settings.benchmarkRuns[0].provider, "claude");
  assert.doesNotMatch(JSON.stringify(captured), /secret/u);
});
