"use strict";

const { ContextBudget } = require("./context-budget");

function buildContextCapsule(context = {}, maxTokens = 320) {
  if (!Number.isInteger(maxTokens) || maxTokens < 0) {
    throw new TypeError("maxTokens must be a non-negative integer");
  }
  const items = Array.isArray(context?.items) ? context.items : [];
  const safeIntent = String(context?.intent || "").replace(/[\u0000-\u001f\u007f]/gu, " ").slice(0, 120) || "unknown";
  const lines = [
    "Maestro context capsule:",
    `- items=${items.length}; intent=${safeIntent}.`
  ];
  for (const item of items.slice(0, 12)) {
    const value = typeof item?.value === "string"
      ? item.value
      : (() => { try { return JSON.stringify(item?.value ?? ""); } catch { return String(item?.value ?? ""); } })();
    const safeKey = String(item?.key || "unknown").replace(/[\u0000-\u001f\u007f]/gu, " ").slice(0, 120);
    const safeValue = String(value || "").replace(/[\u0000-\u001f\u007f]/gu, " ").replace(/\s+/g, " ").slice(0, 180);
    lines.push(`- ${safeKey}: ${safeValue}`);
  }
  let retained = [...lines];
  let text = retained.join("\n");
  const tokensFor = (value) => ContextBudget.estimateSerializedTokens(value);
  while (tokensFor(text) > maxTokens && retained.length > 2) {
    retained.pop();
    text = retained.join("\n");
  }
  // The header itself can exceed a very small budget. Never exceed the
  // requested bound: trim the last retained line when possible, otherwise
  // return an empty projection rather than an oversized capsule.
  while (tokensFor(text) > maxTokens && retained.length > 0) {
    if (retained.length >= 2) {
      const last = retained[retained.length - 1];
      let low = 0;
      let high = last.length;
      let best = -1;
      while (low <= high) {
        const middle = Math.floor((low + high) / 2);
        const candidate = [...retained.slice(0, -1), last.slice(0, middle)].join("\n");
        if (tokensFor(candidate) <= maxTokens) { best = middle; low = middle + 1; }
        else high = middle - 1;
      }
      if (best >= 0) {
        retained[retained.length - 1] = last.slice(0, best);
        text = retained.join("\n");
        break;
      }
    }
    retained.pop();
    text = retained.join("\n");
  }
  return Object.freeze({
    schemaVersion: 1,
    text,
    approximateTokens: tokensFor(text),
    itemCount: Math.max(0, retained.length - 2),
    limitation: "Capsule is a deterministic lossy projection; omitted items remain available through the original ContextEngine result."
  });
}

module.exports = { buildContextCapsule };
