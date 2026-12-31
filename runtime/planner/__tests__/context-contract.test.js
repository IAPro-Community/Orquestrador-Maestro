"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeContextContract, measuredUsage, contextPerformanceContract } = require("../context-contract");

test("context contract keeps selected facts and provenance shape", () => {
  const contract = normalizeContextContract({
    estimatedTokens: 500,
    contextDigest: "abc",
    maxTokens: 8000,
    contextLedgerEntries: 3,
    contextLedgerBytes: 120,
    contextLedgerDeduplicated: 1,
    briefUsedChars: 80,
    budgetOverrun: false,
    items: [{ key: "project.framework", value: "nextjs", kind: "FACT", sources: [{ type: "package.json", path: "package.json" }] }]
  });
  assert.equal(contract.itemCount, 1);
  assert.equal(contract.selected[0].key, "project.framework");
  assert.equal(contract.estimatedTokens, 500);
  assert.equal(contract.selectedItems, 1);
  assert.equal(contract.contextLedgerEntries, 3);
  assert.equal(contract.contextLedgerBytes, 120);
  assert.equal(contract.contextLedgerDeduplicated, 1);
  assert.equal(contract.briefUsedChars, 80);
  assert.equal(contract.budgetOverrun, false);
});

test("context performance uses provider-reported complete totals only", () => {
  const observed = measuredUsage({ tokenInput: 300, tokenOutput: 200, usageComplete: true, tokenSource: "provider-reported", model: "m" });
  assert.equal(observed.complete, true);
  assert.equal(observed.totalTokens, 500);
  const perf = contextPerformanceContract({ metrics: { estimatedTokens: 300, selectedItems: 2, discoveredItems: 4, deduplicatedItems: 1, contextDigest: "d" }, telemetry: { tokenInput: 300, tokenOutput: 200, usageComplete: true, tokenSource: "provider-reported" } });
  assert.equal(perf.tokenEfficiency, 0.6);
  assert.equal(perf.contextLedgerEntries, null);
  assert.equal(perf.budgetOverrun, null);
  const incomplete = contextPerformanceContract({ metrics: { estimatedTokens: 300 }, telemetry: { tokenInput: 300, tokenOutput: null, usageComplete: false } });
  assert.equal(incomplete.providerTokens.totalTokens, null);
  assert.equal(incomplete.tokenEfficiency, null);
});


test("context performance treats zero provider tokens as unknown efficiency", () => {
  const perf = contextPerformanceContract({
    metrics: { estimatedTokens: 300 },
    telemetry: { tokenInput: 0, tokenOutput: 0, usageComplete: true, tokenSource: "provider-reported" }
  });
  assert.equal(perf.providerTokens.totalTokens, 0);
  assert.equal(perf.tokenEfficiency, null);
});
