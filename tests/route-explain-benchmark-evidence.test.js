"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const repoRoot = path.resolve(__dirname, "..");
const cli = path.join(repoRoot, "bin", "orquestrador-maestro.js");

test("route explain consumes sanitized benchmark evidence for routing recommendations", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-route-benchmark-cli-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, "project");
  const evidence = path.join(root, "evidence", "run-1");
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(evidence, { recursive: true });
  fs.writeFileSync(path.join(evidence, "run-report.json"), JSON.stringify({
    runId: "bench-cli-1",
    scenarioId: "bug-fix-auth",
    provider: "claude",
    model: "claude-haiku-5-5",
    results: { accepted: true },
    validation: { passed: true },
    evidence: { publicClaimEligible: true, agentOutput: "not-for-routing" },
    tokens: { total: 900, source: "provider-reported" },
    timing: { durationMs: 1234 },
    driver: { name: "opencode", version: "0.1.0", config: { token: "secret-token" } }
  }));
  const result = spawnSync(process.execPath, [cli, "route", "explain", "--json", "--project-path", project, "--benchmark-evidence", path.join(root, "evidence"), "fix typo"], {
    cwd: project,
    encoding: "utf8",
    env: { ...process.env, HOME: path.join(root, "home"), USERPROFILE: path.join(root, "home") }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /not-for-routing|secret-token/u);
  const parsed = JSON.parse(result.stdout);
  const observed = parsed.modelRouting.evidence.observed.find((entry) => entry.provider === "claude" && entry.model === "claude-haiku-5-5");
  assert.ok(observed);
  assert.equal(parsed.modelRouting.selected.provider, "claude");
  assert.equal(parsed.modelRouting.selected.model, "claude-haiku-5-5");
});
