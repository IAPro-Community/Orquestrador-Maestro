"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { buildContextCapsule } = require("../context-capsule");

test("context capsule is bounded and lossy by design", () => {
  const capsule = buildContextCapsule({
    intent: "fix authentication flow",
    items: Array.from({ length: 30 }, (_, index) => ({ key: `fact.${index}`, value: `important context ${index} `.repeat(20) }))
  }, 80);
  assert.ok(capsule.approximateTokens <= 80);
  assert.ok(capsule.itemCount < 30);
  assert.match(capsule.limitation, /lossy projection/u);
});


const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { ContextEngine } = require("../context-engine");

test("context ledger deduplication counts only duplicate content, not budget eviction", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-context-engine-"));
  try {
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "demo", dependencies: { react: "1" } }));
    fs.writeFileSync(path.join(root, "AGENTS.md"), "contract");
    const engine = new ContextEngine({ workspacePath: root });
    await engine.buildContext("fix typo", 8000);
    const metrics = engine.getLastBuildMetrics();
    assert.equal(metrics.contextLedgerDeduplicated, 0);
    assert.equal(metrics.contextLedgerEntries, metrics.selectedItems);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test("context capsule never exceeds a tiny token budget", () => {
  for (const maxTokens of [0, 1, 5, 10, 20]) {
    const capsule = buildContextCapsule({
      intent: "x".repeat(120),
      items: [{ key: "fact", value: "v".repeat(1000) }]
    }, maxTokens);
    assert.ok(capsule.approximateTokens <= maxTokens, "budget " + maxTokens + " got " + capsule.approximateTokens);
  }
  assert.throws(() => buildContextCapsule({}, -1), /maxTokens/u);
  assert.throws(() => buildContextCapsule({}, 1.5), /maxTokens/u);
  assert.throws(() => buildContextCapsule({}, NaN), /maxTokens/u);
});

test("context capsule sanitizes control characters and very long keys without exceeding budget", () => {
  const capsule = buildContextCapsule({
    intent: "bad\u0000intent\nline",
    items: [{ key: "k".repeat(500), value: "v\u0007value" }]
  }, 120);
  assert.doesNotMatch(capsule.text, /[\u0000-\u0008\u000b-\u001f\u007f]/u);
  assert.doesNotMatch(capsule.text, /k{200}/u);
  assert.ok(capsule.approximateTokens <= 120);
});
