"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { MaestroApplication, ProviderRegistry } = require("../maestro-application");
const { JsonFileRunStore } = require("../../store");
const { ProviderAdapter } = require("../../providers/provider-adapter");

class FakeProvider extends ProviderAdapter {
  constructor() { super("fake"); }
  async detect() { return { installed: true, version: "1.0.0" }; }
  async capabilities() { return { headless: true, structuredEvents: true, streaming: true, sessionResume: true, toolApproval: false, sandboxControl: false, modelSelection: true, mcp: false }; }
  async execute() {
    return { result: Promise.resolve({ exitCode: 0, stdout: JSON.stringify({ model: "observed-model", usage: { input_tokens: 10, output_tokens: 20 } }), stderr: "" }), cancel: () => {} };
  }
}

function feedbackFiles(root) {
  const routing = path.join(root, ".orquestrador", "routing");
  return fs.readdirSync(routing).map((project) => path.join(routing, project, "outcomes.jsonl")).filter((file) => fs.existsSync(file));
}

test("routing recommendation records observed model outcome without inventing a match", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-observe-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([new FakeProvider()])
  });
  const outcome = await app.executeRun({
    providerId: "fake",
    description: "Ajustar texto",
    model: "requested-model",
    routingDecision: { selected: { provider: "fake", model: "recommended-model" } }
  });
  assert.equal(outcome.run.status, "completed");
  const observation = outcome.run.metadata.routingObservation;
  assert.equal(observation.expectedProvider, "fake");
  assert.equal(observation.expectedModel, "recommended-model");
  assert.equal(observation.observedProvider, "fake");
  assert.equal(observation.match, false);
});

test("terminal route outcome is written to project feedback ledger", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-feedback-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([new FakeProvider()])
  });
  const outcome = await app.executeRun({
    providerId: "fake",
    description: "Ajustar texto",
    model: "requested-model",
    routingDecision: {
      policy: { id: "evidence-based-model-routing-v1", fingerprint: "f".repeat(64) },
      selected: { provider: "fake", model: "recommended-model" }
    }
  });
  const file = path.join(root, ".orquestrador", "routing", outcome.run.metadata?.projectId || "", "outcomes.jsonl");
  const actualFile = fs.existsSync(file) ? file : feedbackFiles(root)[0];
  assert.equal(Boolean(actualFile), true);
  const rows = fs.readFileSync(actualFile, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].policyId, "evidence-based-model-routing-v1");
  assert.equal(rows[0].selectedModel, "recommended-model");
  assert.equal(outcome.run.metadata.routeOutcome.policyFingerprint, "f".repeat(64));
  // The run's own telemetry reaches the ledger: without it cost and latency never count in the ranking.
  const telemetry = outcome.run.metadata.cognitiveTelemetry;
  assert.equal(Number.isFinite(telemetry.durationMs), true);
  assert.equal(outcome.run.metadata.routeOutcome.durationMs, telemetry.durationMs);
  assert.equal(rows[0].durationMs, telemetry.durationMs);
});

test("context performance preserves normalized contract metrics with provider-reported usage", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-context-performance-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([new FakeProvider()])
  });
  const outcome = await app.executeRun({
    providerId: "fake",
    description: "Ajustar texto",
    contextContract: {
      estimatedTokens: 300,
      selectedItems: 2,
      discoveredItems: 4,
      deduplicatedItems: 1,
      contextDigest: "digest",
      items: [{ key: "project.framework", value: "node", kind: "FACT" }]
    }
  });
  const performance = outcome.run.metadata.cognitiveTelemetry.contextPerformance;
  assert.equal(performance.contextEstimatedTokens, 300);
  assert.equal(performance.selectedItems, 2);
  assert.equal(performance.discoveredItems, 4);
  assert.equal(performance.deduplicatedItems, 1);
  assert.equal(performance.contextDigest, "digest");
});


test("routing feedback is written under canonical project root for worktree runs", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-root-"));
  const workspace = path.join(root, "worktree");
  fs.mkdirSync(workspace);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const app = new MaestroApplication({ projectRoot: root, store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }), providers: new ProviderRegistry([new FakeProvider()]) });
  await app.executeRun({ providerId: "fake", workspacePath: workspace, description: "Ajustar", model: "requested-model", routingDecision: { policy: { id: "p", fingerprint: "f".repeat(64) }, selected: { provider: "fake", model: "recommended" } } });
  const files = fs.readdirSync(path.join(root, ".orquestrador", "routing"));
  assert.ok(files.length > 0);
  assert.equal(fs.existsSync(path.join(workspace, ".orquestrador", "routing")), false);
});


test("unverified model lock cannot make a routing recommendation look matched", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-unverified-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const provider = new FakeProvider();
  provider.supportsExplicitModelLock = (model) => model === "recommended-model";
  provider.observeModelLock = () => ({ requested: "recommended-model", observed: [], source: "unavailable", verified: false, code: "MODEL_LOCK_UNVERIFIED" });
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([provider])
  });
  const outcome = await app.executeRun({
    providerId: "fake",
    description: "Ajustar texto",
    model: "recommended-model",
    durableSubmissionId: "submission-routing-1",
    routingDecision: { selected: { provider: "fake", model: "recommended-model" } }
  });
  assert.equal(outcome.run.metadata.routingObservation.modelVerified, false);
  assert.equal(outcome.run.metadata.routingObservation.match, false);
  assert.equal(outcome.run.metadata.routeOutcome.matched, false);
});


test("provider crash records a failed routing observation in the feedback ledger", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-routing-crash-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const provider = new FakeProvider();
  provider.execute = async () => { throw new Error("provider crashed"); };
  const app = new MaestroApplication({
    projectRoot: root,
    store: new JsonFileRunStore({ filePath: path.join(root, "runs.json") }),
    providers: new ProviderRegistry([provider])
  });
  const outcome = await app.executeRun({
    providerId: "fake",
    description: "Ajustar texto",
    model: "requested-model",
    routingDecision: { policy: { id: "p", fingerprint: "f".repeat(64) }, selected: { provider: "fake", model: "requested-model" } }
  });
  assert.equal(outcome.run.status, "failed");
  assert.equal(outcome.run.metadata.routingObservation.match, false);
  assert.equal(outcome.run.metadata.routingObservation.modelVerified, false);
  assert.equal(outcome.run.metadata.routeOutcome.matched, false);
  assert.equal(outcome.run.metadata.routeOutcome.outcome, "failed");
  const files = feedbackFiles(root);
  assert.equal(files.length, 1);
  const rows = fs.readFileSync(files[0], "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].outcome, "failed");
  assert.equal(rows[0].matched, false);
});
