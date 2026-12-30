"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loadBenchmarkEvidence, sanitizeBenchmarkEvidence } = require("../../interaction/routing-evidence");
const { routingDecision } = require("../routing-strategy");

test("benchmark evidence loader strips raw output and keeps only routing-safe fields", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-bench-evidence-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const report = {
    runId: "run-bench-1",
    scenarioId: "bug-fix-auth",
    provider: "claude",
    model: "claude-haiku-5-5",
    results: { accepted: true, criteria: [{ output: "secret-output" }] },
    validation: { passed: true },
    evidence: { publicClaimEligible: true, agentOutput: "raw-secret-output" },
    tokens: { total: 1200, source: "provider-reported" },
    timing: { durationMs: 800 },
    driver: { name: "opencode", version: "0.1.0", config: { token: "secret-token" } }
  };
  fs.writeFileSync(path.join(root, "history.json"), JSON.stringify([report, report]));
  const loaded = loadBenchmarkEvidence({ root });
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].provider, "claude");
  assert.equal(loaded[0].model, "claude-haiku-5-5");
  assert.equal(loaded[0].tokens.total, 1200);
  assert.doesNotMatch(JSON.stringify(loaded), /secret/u);
  assert.equal(sanitizeBenchmarkEvidence({ provider: "x", model: "unknown", results: { accepted: true } }), null);
  const bounded = sanitizeBenchmarkEvidence({
    runId: "r".repeat(500), provider: "p".repeat(500), model: "m".repeat(500),
    scenarioId: "s".repeat(500), driver: { name: "d".repeat(500), version: "v".repeat(500) },
    tokens: { total: -10, source: "s".repeat(500) }, timing: { durationMs: -1 }
  });
  assert.equal(bounded.runId.length, 160);
  assert.equal(bounded.provider.length, 96);
  assert.equal(bounded.model.length, 160);
  assert.equal(bounded.scenarioId.length, 256);
  assert.equal(bounded.driver.name.length, 96);
  assert.equal(bounded.driver.version.length, 64);
  assert.equal(bounded.tokens.total, null);
  assert.equal(bounded.tokens.source.length, 64);
  assert.equal(bounded.timing.durationMs, null);

  const decision = routingDecision({
    description: "fix auth bug",
    complexity: "simple",
    kind: "implementation",
    observed: [{ provider: "claude", model: "claude-haiku-5-5", samples: 1, validatedSamples: 1, successRate: 1, failures: 0 }],
    modelCatalog: [{ provider: "claude", id: "claude-haiku-5-5" }, { provider: "other", id: "other-model" }]
  });
  assert.equal(decision.selected.provider, "claude");
  assert.equal(decision.selected.model, "claude-haiku-5-5");
});

test("benchmark evidence loader is bounded by file size and report count", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-bench-bounds-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (let index = 0; index < 3; index++) {
    fs.writeFileSync(path.join(root, `report-${index}.json`), JSON.stringify({
      runId: `r${index}`, provider: "p", model: "m", results: { accepted: true }
    }));
  }
  fs.writeFileSync(path.join(root, "oversized.json"), "x".repeat(2 * 1024 * 1024 + 10));
  const loaded = loadBenchmarkEvidence({ root, maxReports: 2 });
  assert.equal(loaded.length, 2);
  assert.deepEqual(loaded.map((entry) => entry.runId), ["r0", "r1"]);
});

test("benchmark evidence loader handles missing roots and skips symlinked reports", t => {
  const missing = loadBenchmarkEvidence({ root: path.join(os.tmpdir(), "maestro-no-such-dir-" + process.pid + "-" + Date.now()) });
  assert.deepEqual(missing, []);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-bench-symlink-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-bench-out-"));
  t.after(() => { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); });
  const report = { runId: "r-out", provider: "p", model: "m", results: { accepted: true } };
  fs.writeFileSync(path.join(outside, "report.json"), JSON.stringify(report));
  fs.symlinkSync(path.join(outside, "report.json"), path.join(root, "linked.json"));
  assert.deepEqual(loadBenchmarkEvidence({ root }), []);
  fs.symlinkSync(outside, path.join(root, "linked-dir"));
  assert.deepEqual(loadBenchmarkEvidence({ root }), []);
  assert.deepEqual(loadBenchmarkEvidence({ root: path.join(root, "linked-dir") }), []);
});
