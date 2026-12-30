"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  classifyComplexity,
  collectEvidence,
  summarizeEvidence,
  routingDecision,
  explainRoutingDecision,
  loadRoutingEvidence,
  providerSummary,
  routeOutcomeRecord,
  taskKind
} = require("../routing-strategy");

test("routing strategy classifies bounded and risky work and identifies task kind", () => {
  assert.equal(classifyComplexity("fix typo"), "simple");
  assert.equal(classifyComplexity("security audit the authentication migration"), "expert");
  assert.equal(classifyComplexity("planejar a arquitetura do módulo"), "complex");
  assert.equal(taskKind("investigate why the login test fails"), "investigation");
  assert.equal(taskKind("review the authentication patch"), "review");
});

test("routing evidence separates observed model performance from catalog availability", () => {
  const evidence = collectEvidence({
    runs: [{
      providerId: "claude",
      status: "completed",
      metadata: {
        cognitiveTelemetry: {
          model: "claude-haiku-5-5",
          tokenInput: 40,
          tokenOutput: 60,
          durationMs: 250,
          resolution: { hardValidated: true },
          budgetTier: "STANDARD"
        },
        modelLock: { observed: ["claude-haiku-5-5"], verified: true }
      }
    }],
    modelCatalog: [{ provider: "claude", id: "claude-haiku-5-5", source: "configured", homologation: "real" }]
  });
  const summary = summarizeEvidence(evidence);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].samples, 1);
  assert.equal(summary[0].validatedSamples, 1);
  assert.equal(summary[0].avgTokens, 100);
  assert.deepEqual(summary[0].sources, ["catalog", "run-store"]);
});

test("routing decision prefers observed validated model over catalog-only alternative", () => {
  const catalog = [
    { provider: "claude", id: "claude-haiku-5-5", source: "configured", homologation: "real" },
    { provider: "codex", id: "gpt-6-luna", source: "discovered", homologation: "real" }
  ];
  const observed = summarizeEvidence(collectEvidence({
    runs: [{
      providerId: "claude",
      status: "completed",
      metadata: {
        cognitiveTelemetry: {
          model: "claude-haiku-5-5",
          tokenInput: 100,
          tokenOutput: 200,
          durationMs: 1000,
          resolution: { hardValidated: true }
        },
        modelLock: { observed: ["claude-haiku-5-5"], verified: true }
      }
    }],
    modelCatalog: catalog
  }));
  const decision = routingDecision({
    description: "fix typo",
    complexity: "simple",
    kind: "implementation",
    risk: false,
    observed,
    modelCatalog: catalog
  });
  assert.equal(decision.selected.provider, "claude");
  assert.equal(decision.selected.model, "claude-haiku-5-5");
  assert.ok(decision.rationale.some((line) => line.includes("observed outcome sample=1")));
  assert.ok(decision.alternatives.some((entry) => entry.model === "gpt-6-luna" && entry.rationale.capability > 0));
  assert.match(explainRoutingDecision(decision), /Selected: claude\/claude-haiku-5-5/u);
});

test("capability signals break ties without overriding observed validated outcomes", () => {
  const catalog = [
    { provider: "aaa-plain", id: "model-a", capabilities: [] },
    { provider: "zzz-capable", id: "model-b", capabilities: ["tools", "long-context", "engineering"] }
  ];
  const decision = routingDecision({
    description: "fix typo",
    complexity: "simple",
    kind: "implementation",
    risk: false,
    modelCatalog: catalog,
    needsTools: true,
    contextExtent: 12000,
    domain: "engineering"
  });
  assert.equal(decision.selected.provider, "zzz-capable");
  assert.deepEqual(decision.selected.missingCapabilities, []);
  assert.deepEqual(decision.signals.needsTools, true);
  assert.deepEqual(decision.signals.contextExtent, 12000);
  assert.deepEqual(decision.signals.domain, "engineering");
});

test("routing decision preserves explicit model and fails closed when no candidate exists", () => {
  const explicit = routingDecision({ description: "custom", complexity: "medium", kind: "implementation", risk: false, explicitProvider: "codex", explicitModel: "gpt-6-luna", modelCatalog: [{ provider: "codex", id: "gpt-6-luna" }] });
  assert.equal(explicit.strategy, "explicit");
  assert.equal(explicit.selected.model, "gpt-6-luna");
  const none = routingDecision({ description: "custom", complexity: "medium", kind: "implementation", risk: false, availableProviders: ["missing"] });
  assert.equal(none.selected, null);
  assert.ok(none.rationale.some((line) => line.includes("no eligible")));
});

test("loadRoutingEvidence reads only existing RunStore records", async () => {
  const store = {
    async listRuns() {
      return [{ providerId: "claude", status: "failed", metadata: { cognitiveTelemetry: { model: "claude-opus-5-5" } } }];
    }
  };
  const loaded = await loadRoutingEvidence({ store, projectId: "project-1" });
  assert.equal(loaded.runs.length, 1);
  assert.equal(loaded.summary[0].model, "claude-opus-5-5");
  assert.equal(loaded.summary[0].failures, 1);
});

test("feedback ledger refuses to persist a match from an unverified model lock", () => {
  const fs = require("node:fs"); const os = require("node:os"); const path = require("node:path");
  const { recordRoutingObservation, readRoutingObservations, summarizeRoutingFeedback } = require("../routing-feedback");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-feedback-unverified-"));
  try {
    recordRoutingObservation({
      projectRoot: root, projectId: "project-1",
      outcome: {
        runId: "run-unverified", taskId: "task-1",
        decision: { policy: { id: "p", fingerprint: "f".repeat(64) }, selected: { provider: "fake", model: "model-a" } },
        observed: { observedProvider: "fake", observedModel: "model-a", match: true, modelVerified: false },
        outcome: "completed", resolutionValidated: true
      }
    });
    const rows = readRoutingObservations({ projectRoot: root, projectId: "project-1" });
    assert.equal(rows[0].matched, false);
    assert.equal(rows[0].modelVerified, false);
    assert.equal(summarizeRoutingFeedback({ projectRoot: root, projectId: "project-1" }).summary[0].validatedSamples, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("routing observation with an unverified model lock is not counted as verified evidence", () => {
  const evidence = collectEvidence({
    runs: [{
      providerId: "fake",
      status: "completed",
      metadata: {
        cognitiveTelemetry: { model: "model-a", resolution: { hardValidated: true } },
        routeOutcome: { matched: true, resolutionValidated: true },
        routingObservation: { match: true, modelVerified: false }
      }
    }]
  });
  assert.equal(evidence[0].verified, false);
  assert.equal(summarizeEvidence(evidence)[0].validatedSamples, 0);
});

test("unverified requested-model labels are not counted as validated evidence", () => {
  const evidence = collectEvidence({
    runs: [{
      providerId: "claude",
      status: "completed",
      metadata: {
        cognitiveTelemetry: {
          model: "claude-haiku-5-5",
          resolution: { hardValidated: true }
        },
        routeOutcome: { matched: false, resolutionValidated: true }
      }
    }]
  });
  assert.equal(evidence.length, 1);
  assert.equal(evidence[0].verified, false);
  const summary = summarizeEvidence(evidence);
  assert.equal(summary[0].validatedSamples, 0);
  assert.equal(summary[0].failures, 1);
});


test("model-verified runs without validated resolution are not validated samples", () => {
  const evidence = collectEvidence({
    runs: [{
      providerId: "claude", status: "completed",
      metadata: {
        cognitiveTelemetry: { model: "claude-haiku-5-5", resolution: { hardValidated: false } },
        modelLock: { observed: ["claude-haiku-5-5"], verified: true }
      }
    }]
  });
  const summary = summarizeEvidence(evidence);
  assert.equal(summary[0].validatedSamples, 0);
  assert.equal(summary[0].failures, 1);
});

test("failed observed runs reduce evidence quality and cannot be selected over validated runs", () => {
  const evidence = summarizeEvidence(collectEvidence({
    runs: [
      {
        providerId: "claude",
        status: "failed",
        metadata: { cognitiveTelemetry: { model: "claude-haiku-5-5" }, routeOutcome: { matched: true } }
      },
      {
        providerId: "codex",
        status: "completed",
        metadata: {
          cognitiveTelemetry: { model: "gpt-6-luna", resolution: { hardValidated: true } },
          modelLock: { observed: ["gpt-6-luna"], verified: true }
        }
      }
    ],
    modelCatalog: [
      { provider: "claude", id: "claude-haiku-5-5", source: "configured", homologation: "real" },
      { provider: "codex", id: "gpt-6-luna", source: "configured", homologation: "real" }
    ]
  }));
  const decision = routingDecision({
    description: "investigate failing login test",
    complexity: "complex",
    kind: "investigation",
    risk: false,
    observed: evidence,
    modelCatalog: [
      { provider: "claude", id: "claude-haiku-5-5", source: "configured", homologation: "real" },
      { provider: "codex", id: "gpt-6-luna", source: "configured", homologation: "real" }
    ]
  });
  const failed = evidence.find((entry) => entry.model === "claude-haiku-5-5");
  assert.equal(failed.failures, 1);
  assert.equal(failed.validatedSamples, 0);
  assert.equal(decision.selected.model, "gpt-6-luna");
});


test("merges duplicate observed summaries instead of letting the last source win", () => {
  const decision = routingDecision({
    description: "fix typo",
    complexity: "simple",
    kind: "implementation",
    risk: false,
    observed: [
      { provider: "claude", model: "haiku", samples: 2, validatedSamples: 2, failures: 0, successRate: 1, avgTokens: 100, homologation: "real" },
      { provider: "claude", model: "haiku", samples: 3, validatedSamples: 1, failures: 2, successRate: 0.3333, avgTokens: 200, homologation: "real" }
    ],
    modelCatalog: [{ provider: "claude", id: "haiku", homologation: "real" }, { provider: "codex", id: "gpt", homologation: "real" }]
  });
  assert.equal(decision.selected.stats.samples, 5);
  assert.equal(decision.selected.stats.validatedSamples, 3);
  assert.equal(decision.selected.stats.failures, 2);
  assert.equal(decision.selected.stats.avgTokens, 160);
});


test("benchmark evidence requires accepted, validated and public-claim-eligible results", () => {
  const evidence = summarizeEvidence(collectEvidence({
    benchmarkRuns: [
      { provider: "claude", model: "haiku", results: { accepted: true } },
      { provider: "claude", model: "haiku", results: { accepted: true }, validation: { passed: true } },
      { provider: "claude", model: "haiku", results: { accepted: true }, validation: { passed: true }, evidence: { publicClaimEligible: true } }
    ]
  }));
  assert.equal(evidence[0].samples, 3);
  assert.equal(evidence[0].validatedSamples, 1);
  assert.equal(evidence[0].successRate, 1 / 3);
});

test("unattributed benchmark evidence is never assigned a fabricated provider", () => {
  const evidence = collectEvidence({ benchmarkRuns: [{ model: "deepseek/v4", results: { accepted: true }, validation: { passed: true } }] });
  assert.equal(evidence.length, 0);
});

test("routing reports missing capability requirements explicitly", () => {
  const decision = routingDecision({ description: "fix typo", complexity: "simple", kind: "implementation", risk: false, modelCatalog: [{ provider: "plain", id: "m", capabilities: [] }], needsTools: true, domain: "engineering" });
  assert.equal(decision.selected.missingCapabilities.length, 2);
  assert.match(explainRoutingDecision(decision), /Missing capabilities: engineering, tools/u);
});


test("explicit model without provider fails closed when providers are ambiguous", () => {
  const catalog = [{ provider: "claude", id: "same" }, { provider: "codex", id: "same" }, { provider: "codex", id: "other" }];
  const ambiguous = routingDecision({ description: "custom", complexity: "medium", kind: "implementation", risk: false, explicitModel: "same", modelCatalog: catalog });
  assert.equal(ambiguous.selected, null);
  assert.match(ambiguous.rationale[0], /multiple providers/u);
  const precise = routingDecision({ description: "custom", complexity: "medium", kind: "implementation", risk: false, explicitProvider: "codex", explicitModel: "same", modelCatalog: catalog });
  assert.equal(precise.selected.provider, "codex");
  const unique = routingDecision({ description: "custom", complexity: "medium", kind: "implementation", risk: false, explicitModel: "unique", modelCatalog: [{ provider: "claude", id: "unique" }] });
  assert.equal(unique.selected.provider, "claude");
  assert.equal(unique.selected.model, "unique");
});


test("routing evidence de-duplicates anonymous feedback lines", async () => {
  const fs = require("node:fs"); const os = require("node:os"); const path = require("node:path");
  const { loadRoutingEvidence } = require("../../interaction/routing-evidence");
  const { recordRoutingObservation } = require("../routing-feedback");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-anon-"));
  try {
    const outcome = { decision: { policy: { id: "p", fingerprint: "f".repeat(64) }, selected: { provider: "fake", model: "m" } }, observed: { observedProvider: "fake", observedModel: "m", match: true, modelVerified: true }, outcome: "completed", resolutionValidated: true };
    recordRoutingObservation({ projectRoot: root, projectId: "project-anon", outcome });
    const ledger = path.join(root, ".orquestrador", "routing", "project-anon", "outcomes.jsonl");
    fs.appendFileSync(ledger, fs.readFileSync(ledger, "utf8"));
    const loaded = await loadRoutingEvidence({ root, projectId: "project-anon" });
    assert.equal(loaded.observations, 1);
    assert.equal(loaded.runs.length, 1);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("routing evidence de-duplicates stored and observed runs by id", async () => {
  const fs = require("node:fs"); const os = require("node:os"); const path = require("node:path");
  const { resolveEvidenceFile, loadRoutingEvidence } = require("../../interaction/routing-evidence");
  const { recordRoutingObservation } = require("../routing-feedback");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-dedup-"));
  try {
    const projectId = "project-dedup";
    fs.mkdirSync(path.join(root, ".orquestrador", "routing", projectId), { recursive: true });
    fs.writeFileSync(path.join(root, ".orquestrador", "routing", projectId, "routing-evidence.json"), JSON.stringify({ runs: [{ id: "run-1", providerId: "claude", status: "completed", metadata: { cognitiveTelemetry: { model: "claude-haiku-5-5", resolution: { hardValidated: true } }, modelLock: { observed: ["claude-haiku-5-5"], verified: true } } }] }));
    recordRoutingObservation({ projectRoot: root, projectId, outcome: { runId: "run-1", decision: { policy: { id: "p", fingerprint: "f".repeat(64) }, selected: { provider: "claude", model: "claude-haiku-5-5" } }, observed: { observedProvider: "claude", observedModel: "claude-haiku-5-5", match: true, modelVerified: true }, outcome: "completed", resolutionValidated: true } });
    const loaded = await loadRoutingEvidence({ root, projectId });
    assert.equal(loaded.runs.length, 1);
    assert.equal(loaded.observations, 0);
    assert.ok(resolveEvidenceFile(root, projectId));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});


test("routing evidence rejects dot-segment project IDs", async () => {
  const fs = require("node:fs"); const os = require("node:os"); const path = require("node:path");
  const { resolveEvidenceFile, loadRoutingEvidence } = require("../../interaction/routing-evidence");
  const { recordRoutingObservation, readRoutingObservations } = require("../routing-feedback");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-dot-"));
  try {
    fs.writeFileSync(path.join(root, "routing-evidence.json"), JSON.stringify({ runs: [] }));
    assert.equal(resolveEvidenceFile(root, ".."), null);
    assert.equal(recordRoutingObservation({ projectRoot: root, projectId: "..", outcome: { decision: { selected: { provider: "p", model: "m" } }, observed: { modelVerified: true } } }), null);
    assert.deepEqual(readRoutingObservations({ projectRoot: root, projectId: ".." }), []);
    const loaded = await loadRoutingEvidence({ root, projectId: ".." });
    assert.equal(loaded.runs.length, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});


test("explicit routing target fails closed when no provider can satisfy it", () => {
  const missing = routingDecision({ description: "custom", complexity: "medium", kind: "implementation", risk: false, explicitModel: "missing", modelCatalog: [{ provider: "claude", id: "other" }] });
  assert.equal(missing.selected, null);
  assert.match(missing.rationale[0], /not available/u);
  const unavailable = routingDecision({ description: "custom", complexity: "medium", kind: "implementation", risk: false, explicitProvider: "missing", explicitModel: "model-a", availableProviders: ["claude"], modelCatalog: [{ provider: "claude", id: "model-a" }] });
  assert.equal(unavailable.selected, null);
  const explicitAvailable = routingDecision({ description: "custom", complexity: "medium", kind: "implementation", risk: false, explicitProvider: "claude", explicitModel: "model-new", availableProviders: ["claude"] });
  assert.equal(explicitAvailable.selected.provider, "claude");
  assert.equal(explicitAvailable.selected.model, "model-new");
});


test("unknown model labels are not recorded as routing evidence", () => {
  const evidence = collectEvidence({
    runs: [{ providerId: "fake", status: "completed", metadata: { cognitiveTelemetry: { model: "unknown", resolution: { hardValidated: true } } } }],
    benchmarkRuns: [{ provider: "fake", model: "unknown", results: { accepted: true }, validation: { passed: true } }]
  });
  assert.deepEqual(evidence, []);
});


test("readRoutingObservations respects the tail limit despite a trailing newline", () => {
  const fs = require("node:fs"); const os = require("node:os"); const path = require("node:path");
  const { readRoutingObservations } = require("../routing-feedback");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-tail-"));
  try {
    const dir = path.join(root, ".orquestrador", "routing", "p");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "outcomes.jsonl"), [1, 2, 3].map((n) => JSON.stringify({ runId: "r" + n })).join("\n") + "\n");
    assert.equal(readRoutingObservations({ projectRoot: root, projectId: "p", max: 2 }).length, 2);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("explicit provider constrains evidence-based selection and fails closed when unavailable", () => {
  const catalog = [
    { provider: "opencode", id: "cheap", homologation: "real" },
    { provider: "claude", id: "capable", homologation: "real" }
  ];
  const selected = routingDecision({
    description: "fix typo", complexity: "simple", kind: "implementation",
    availableProviders: ["opencode", "claude"], modelCatalog: catalog,
    configured: [{ provider: "claude", model: "capable", homologation: "real" }],
    explicitProvider: "claude"
  });
  assert.equal(selected.selected.provider, "claude");
  const unavailable = routingDecision({
    description: "fix typo", complexity: "simple", kind: "implementation",
    availableProviders: ["opencode"], modelCatalog: catalog,
    explicitProvider: "claude"
  });
  assert.equal(unavailable.selected, null);
  assert.ok(unavailable.rationale.some((line) => line.includes("explicit provider=claude")));
});

test("readRoutingObservations bounds oversized ledgers to the recent tail", () => {
  const fs = require("node:fs"); const os = require("node:os"); const path = require("node:path");
  const { readRoutingObservations } = require("../routing-feedback");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-bounded-read-"));
  try {
    const dir = path.join(root, ".orquestrador", "routing", "p");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "outcomes.jsonl");
    const padding = JSON.stringify({ runId: "old", padding: "x".repeat(4000) }) + "\n";
    fs.writeFileSync(file, padding.repeat(700));
    fs.appendFileSync(file, JSON.stringify({ runId: "recent" }) + "\n");
    const rows = readRoutingObservations({ projectRoot: root, projectId: "p", max: 10 });
    assert.ok(rows.length > 0);
    assert.equal(rows.at(-1).runId, "recent");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("routing feedback rejects symlinked ledger files and directories", () => {
  const fs = require("node:fs"); const os = require("node:os"); const path = require("node:path");
  const { recordRoutingObservation, readRoutingObservations } = require("../routing-feedback");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-symlink-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-outside-"));
  try {
    const outcome = {
      decision: { policy: { id: "p", fingerprint: "f".repeat(64) }, selected: { provider: "fake", model: "m" } },
      observed: { observedProvider: "fake", observedModel: "m", match: true, modelVerified: true },
      outcome: "completed", resolutionValidated: true, tokens: 100, durationMs: 10
    };
    const dir = path.join(root, ".orquestrador", "routing", "p");
    fs.mkdirSync(dir, { recursive: true });
    const outsideFile = path.join(outside, "outcomes.jsonl");
    fs.writeFileSync(outsideFile, "");
    fs.symlinkSync(outsideFile, path.join(dir, "outcomes.jsonl"));
    assert.equal(recordRoutingObservation({ projectRoot: root, projectId: "p", outcome }), null);
    assert.deepEqual(readRoutingObservations({ projectRoot: root, projectId: "p" }), []);
    assert.equal(fs.readFileSync(outsideFile, "utf8"), "");

    const secondRoot = path.join(outside, "project");
    const outsideRouting = path.join(outside, "routing");
    fs.mkdirSync(path.join(outsideRouting, "p"), { recursive: true });
    fs.mkdirSync(secondRoot, { recursive: true });
    fs.symlinkSync(outsideRouting, path.join(secondRoot, ".orquestrador"));
    assert.equal(recordRoutingObservation({ projectRoot: secondRoot, projectId: "p", outcome }), null);
    assert.deepEqual(readRoutingObservations({ projectRoot: secondRoot, projectId: "p" }), []);
    assert.equal(fs.existsSync(path.join(outsideRouting, "p", "outcomes.jsonl")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("routing ledger replay preserves aggregate tokens without inventing completion", () => {
  const { recordAsRun } = require("../routing-feedback");
  const replay = recordAsRun({ entry: {
    observedProvider: "claude", observedModel: "m", outcome: "completed",
    resolutionValidated: true, tokens: 150, durationMs: 20
  } });
  assert.equal(replay.metadata.cognitiveTelemetry.tokenInput, 150);
  assert.equal(replay.metadata.cognitiveTelemetry.tokenOutput, null);
  assert.equal(replay.metadata.cognitiveTelemetry.tokenSource, "derived");
  assert.equal(replay.metadata.cognitiveTelemetry.usageComplete, false);
  const summary = summarizeEvidence(collectEvidence({ runs: [replay] }))[0];
  assert.equal(summary.avgTokens, 150);
});

test("routing evidence rejects symlinked evidence files and directory components", async () => {
  const fs = require("node:fs"); const os = require("node:os"); const path = require("node:path");
  const { resolveEvidenceFile, loadRoutingEvidence } = require("../../interaction/routing-evidence");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-evidence-symlink-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-evidence-outside-"));
  try {
    const run = { id: "run-outside", providerId: "claude", status: "completed", metadata: {
      cognitiveTelemetry: { model: "claude-haiku-5-5", resolution: { hardValidated: true } },
      modelLock: { observed: ["claude-haiku-5-5"], verified: true }
    } };
    const outsideEvidence = path.join(outside, "routing-evidence.json");
    fs.writeFileSync(outsideEvidence, JSON.stringify({ runs: [run] }));
    fs.symlinkSync(outsideEvidence, path.join(root, "routing-evidence.json"));
    assert.equal(resolveEvidenceFile(root), null);
    assert.equal((await loadRoutingEvidence({ root })).runs.length, 0);

    const secondRoot = path.join(outside, "project");
    fs.mkdirSync(secondRoot);
    const outsideDir = path.join(outside, "linked-dir");
    fs.mkdirSync(path.join(outsideDir, "routing"), { recursive: true });
    fs.writeFileSync(path.join(outsideDir, "routing", "routing-evidence.json"), JSON.stringify({ runs: [run] }));
    fs.symlinkSync(outsideDir, path.join(secondRoot, ".orquestrador"));
    assert.equal(resolveEvidenceFile(secondRoot), null);
    assert.equal((await loadRoutingEvidence({ root: secondRoot })).runs.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("verified model locks require exactly one observed model", () => {
  const { collectEvidence } = require("../routing-strategy");
  const evidence = collectEvidence({
    runs: [
      { id: "bad", providerId: "claude", status: "completed", metadata: { modelLock: { verified: true, observed: [] }, cognitiveTelemetry: { model: "claude-haiku-5-5", resolution: { hardValidated: true } } } },
      { id: "good", providerId: "claude", status: "completed", metadata: { modelLock: { verified: true, observed: ["claude-haiku-5-5"] }, cognitiveTelemetry: { model: "claude-haiku-5-5", resolution: { hardValidated: true } } } }
    ]
  });
  const entries = evidence.filter((entry) => entry.source === "run-store");
  assert.equal(entries.length, 2);
  assert.equal(entries.find((entry) => entry.verified === true)?.model, "claude-haiku-5-5");
  const badOnly = collectEvidence({ runs: [{ id: "bad", providerId: "claude", status: "completed", metadata: { modelLock: { verified: true, observed: [] }, cognitiveTelemetry: { model: "claude-haiku-5-5", resolution: { hardValidated: true } } } }] });
  const bad = badOnly.find((entry) => entry.source === "run-store");
  assert.equal(bad.verified, false);
  assert.equal(bad.resolutionValidated, true);
});

test("routing rationale does not claim unverified performance for models with observed outcomes", () => {
  const decision = routingDecision({
    description: "fix typo", complexity: "simple", kind: "implementation",
    observed: [{ provider: "claude", model: "haiku", samples: 2, validatedSamples: 2, failures: 0, successRate: 1 }],
    modelCatalog: [{ provider: "claude", id: "haiku", homologation: null }]
  });
  assert.ok(decision.rationale.some((line) => line.includes("observed outcomes")));
  assert.ok(!decision.rationale.some((line) => line.includes("performance unverified")));
});

test("routing evidence and decisions tolerate malformed collections without throwing", () => {
  assert.deepEqual(collectEvidence({ runs: null, benchmarkRuns: {}, modelCatalog: "bad", configured: 42 }), []);
  assert.deepEqual(summarizeEvidence(null), []);
  const decision = routingDecision({
    description: "fix typo", complexity: "simple", kind: "implementation", risk: false,
    availableProviders: null, observed: [null, 5], modelCatalog: [{ provider: "claude", id: "m" }, null], configured: undefined
  });
  assert.equal(decision.selected.provider, "claude");
  assert.equal(decision.selected.model, "m");
});

test("routing decision normalizes malformed observed statistics before scoring", () => {
  const decision = routingDecision({
    description: "fix typo", complexity: "simple", kind: "implementation", risk: false,
    observed: [
      { provider: "claude", model: "haiku", samples: "many", validatedSamples: -1, successRate: "high", avgTokens: "cheap", avgDurationMs: Infinity, avgCostUSD: -3, secret: "observed-secret" },
      { provider: "codex", model: "gpt", samples: 4, validatedSamples: 0, successRate: 1, avgTokens: 100, failures: 4 }
    ],
    modelCatalog: [{ provider: "claude", id: "haiku" }, { provider: "codex", id: "gpt" }]
  });
  const haiku = decision.selected;
  assert.ok(haiku);
  assert.equal(haiku.stats.samples, 0);
  assert.equal(haiku.stats.validatedSamples, 0);
  assert.equal(haiku.stats.successRate, null);
  assert.equal(haiku.stats.avgTokens, null);
  assert.equal(haiku.stats.avgDurationMs, null);
  assert.equal(haiku.stats.avgCostUSD, null);
  assert.doesNotMatch(JSON.stringify(decision), /observed-secret/u);
  assert.equal(decision.evidence.observed[0].provider, "claude");
  const codex = decision.alternatives.find((entry) => entry.model === "gpt");
  assert.ok(codex);
  assert.ok(Number.isFinite(codex.score));
  const failedCodex = routingDecision({
    description: "fix typo", complexity: "simple", kind: "implementation", risk: false,
    observed: [{ provider: "codex", model: "gpt", samples: 4, validatedSamples: 0, successRate: 1, failures: 4 }],
    modelCatalog: [{ provider: "codex", id: "gpt", homologation: "real" }, { provider: "claude", id: "haiku", homologation: "real" }]
  });
  assert.equal(failedCodex.selected.provider, "claude");
  const onlyCodex = routingDecision({
    description: "fix typo", complexity: "simple", kind: "implementation", risk: false,
    observed: [{ provider: "codex", model: "gpt", samples: 4, validatedSamples: 0, successRate: 1, failures: 4 }],
    modelCatalog: [{ provider: "codex", id: "gpt", homologation: "real" }]
  });
  assert.equal(onlyCodex.selected.stats.successRate, 0);
});

test("provider summary counts only validated evidence as validated", () => {
  const summary = providerSummary([
    { source: "benchmark", provider: "claude", model: "haiku", status: "completed", accepted: true, verified: false },
    { source: "benchmark", provider: "claude", model: "haiku", status: "completed", accepted: true, verified: true },
    { source: "run-store", provider: "claude", model: "haiku", status: "completed", verified: true, resolutionValidated: false },
    { source: "run-store", provider: "claude", model: "haiku", status: "completed", verified: true, resolutionValidated: true },
    { source: "catalog", provider: "claude", model: "haiku", status: "available" },
    { source: "benchmark", provider: null, model: "bad" }
  ]);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].samples, 4);
  assert.equal(summary[0].validated, 2);
  assert.deepEqual(summary[0].models, ["haiku"]);
});

test("verified model locks reject non-string model observations", () => {
  const evidence = collectEvidence({
    runs: [{
      providerId: "claude",
      status: "completed",
      metadata: {
        modelLock: { verified: true, observed: [{}] },
        cognitiveTelemetry: { model: "claude-haiku-5-5", resolution: { hardValidated: true } }
      }
    }]
  });
  const entry = evidence.find((item) => item.source === "run-store");
  assert.equal(entry.verified, false);
  assert.equal(entry.model, "claude-haiku-5-5");
  const outcome = routeOutcomeRecord({
    run: { providerId: "claude", status: "completed", metadata: { modelLock: { verified: true, observed: [{}] } } },
    decision: { selected: { provider: "claude", model: "claude-haiku-5-5" } }
  });
  assert.equal(outcome.matched, false);
  assert.equal(outcome.observedModel, "unknown");
});
