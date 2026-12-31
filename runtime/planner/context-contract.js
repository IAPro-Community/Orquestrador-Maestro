"use strict";

const { createHash } = require("node:crypto");

function normalizeContextContract(context = {}) {
  const items = Array.isArray(context?.items) ? context.items : [];
  const selected = items.map((item) => ({
    key: String(item?.key || "unknown"),
    kind: String(item?.kind || "FACT"),
    value: item?.value,
    sources: Array.isArray(item?.sources) ? item.sources : []
  }));
  return Object.freeze({
    schemaVersion: 1,
    itemCount: selected.length,
    estimatedTokens: Number.isFinite(context?.estimatedTokens) ? context.estimatedTokens : null,
    selectedItems: Number.isInteger(context?.selectedItems) ? context.selectedItems : selected.length,
    discoveredItems: Number.isInteger(context?.discoveredItems) ? context.discoveredItems : null,
    deduplicatedItems: Number.isInteger(context?.deduplicatedItems) ? context.deduplicatedItems : null,
    authorityCoverage: context?.authorityCoverage && typeof context.authorityCoverage === "object"
      ? context.authorityCoverage : null,
    contextLedgerEntries: Number.isInteger(context?.contextLedgerEntries) ? context.contextLedgerEntries : null,
    contextLedgerBytes: Number.isInteger(context?.contextLedgerBytes) ? context.contextLedgerBytes : null,
    contextLedgerDeduplicated: Number.isInteger(context?.contextLedgerDeduplicated) ? context.contextLedgerDeduplicated : null,
    briefSelected: typeof context?.briefSelected === "boolean" ? context.briefSelected : null,
    briefMaxChars: Number.isInteger(context?.briefMaxChars) ? context.briefMaxChars : null,
    briefUsedChars: Number.isInteger(context?.briefUsedChars) ? context.briefUsedChars : null,
    budgetOverrun: typeof context?.budgetOverrun === "boolean" ? context.budgetOverrun : null,
    contextDigest: typeof context?.contextDigest === "string" ? context.contextDigest : null,
    maxTokens: Number.isInteger(context?.maxTokens) ? context.maxTokens : null,
    selected: Object.freeze(selected),
    limitation: "Context engine items are deterministic discovery facts; missing sources remain unknown."
  });
}

// What is written to disk: which items were used and a digest of each one, never the project content itself.
function persistedContextContract(context = {}) {
  const contract = normalizeContextContract(context);
  return Object.freeze({ ...contract, selected: Object.freeze(contract.selected.map(({ value, ...item }) => ({
    ...item, valueSha256: createHash("sha256").update(JSON.stringify(value) ?? "").digest("hex")
  }))) });
}

module.exports = { normalizeContextContract, persistedContextContract };

function measuredUsage(telemetry = {}) {
  const tokenInput = Number.isFinite(telemetry.tokenInput) ? telemetry.tokenInput : null;
  const tokenOutput = Number.isFinite(telemetry.tokenOutput) ? telemetry.tokenOutput : null;
  const tokenSource = String(telemetry.tokenSource || "unavailable");
  const measuredSource = ["provider-reported", "derived"].includes(tokenSource);
  const complete = telemetry.usageComplete === true && measuredSource && tokenInput !== null && tokenOutput !== null;
  return Object.freeze({
    tokenInput,
    tokenOutput,
    complete,
    totalTokens: complete ? tokenInput + tokenOutput : null,
    tokenSource,
    model: telemetry.model || "unknown",
    provider: telemetry.provider || telemetry.tool || "unknown"
  });
}

function contextPerformanceContract({ metrics = {}, telemetry = {} } = {}) {
  const observed = measuredUsage(telemetry);
  return Object.freeze({
    schemaVersion: 1,
    contextEstimatedTokens: Number.isFinite(metrics.estimatedTokens) ? metrics.estimatedTokens : null,
    selectedItems: Number.isInteger(metrics.selectedItems) ? metrics.selectedItems : null,
    discoveredItems: Number.isInteger(metrics.discoveredItems) ? metrics.discoveredItems : null,
    deduplicatedItems: Number.isInteger(metrics.deduplicatedItems) ? metrics.deduplicatedItems : null,
    contextDigest: metrics.contextDigest || null,
    authorityCoverage: metrics.authorityCoverage || null,
    contextLedgerEntries: Number.isInteger(metrics.contextLedgerEntries) ? metrics.contextLedgerEntries : null,
    contextLedgerBytes: Number.isInteger(metrics.contextLedgerBytes) ? metrics.contextLedgerBytes : null,
    contextLedgerDeduplicated: Number.isInteger(metrics.contextLedgerDeduplicated) ? metrics.contextLedgerDeduplicated : null,
    briefSelected: typeof metrics.briefSelected === "boolean" ? metrics.briefSelected : null,
    briefMaxChars: Number.isInteger(metrics.briefMaxChars) ? metrics.briefMaxChars : null,
    briefUsedChars: Number.isInteger(metrics.briefUsedChars) ? metrics.briefUsedChars : null,
    budgetOverrun: typeof metrics.budgetOverrun === "boolean" ? metrics.budgetOverrun : null,
    providerTokens: observed,
    tokenEfficiency: observed.complete && Number.isFinite(metrics.estimatedTokens) && Number.isFinite(observed.totalTokens) && observed.totalTokens > 0
      ? Number((metrics.estimatedTokens / observed.totalTokens).toFixed(4))
      : null,
    limitation: "Context estimates are deterministic serialization estimates, not provider tokenizer counts."
  });
}

module.exports = { ...module.exports, measuredUsage, contextPerformanceContract };
