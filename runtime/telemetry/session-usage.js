"use strict";
// Token usage exactly as the harness reports it; null when it does not. Never estimated, never summed
// across harnesses that count differently (Claude reports input excluding cache, Codex includes cached input).
const { jsonEvents } = require("../providers/model-lock");

const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;

function sessionUsage(providerId, stdout) {
  const events = jsonEvents(stdout);
  if (providerId === "claude") {
    const result = events.filter(event => event.type === "result").at(-1);
    const usage = result?.usage;
    if (!usage) return null;
    return Object.freeze({ source: "claude-result.usage", inputTokens: count(usage.input_tokens), outputTokens: count(usage.output_tokens),
      cachedInputTokens: count(usage.cache_read_input_tokens), cacheWriteTokens: count(usage.cache_creation_input_tokens),
      turns: count(result.num_turns), costUSD: typeof result.total_cost_usd === "number" ? result.total_cost_usd : null });
  }
  if (providerId === "codex") {
    const usages = events.filter(event => event.type === "turn.completed" && event.usage).map(event => event.usage);
    if (!usages.length) return null;
    const sum = key => usages.reduce((total, usage) => total + (count(usage[key]) ?? 0), 0);
    return Object.freeze({ source: "codex-turn.completed.usage", inputTokens: sum("input_tokens"), outputTokens: sum("output_tokens"),
      cachedInputTokens: sum("cached_input_tokens"), cacheWriteTokens: null, turns: usages.length, costUSD: null });
  }
  return null;
}

const total = usage => usage ? (usage.inputTokens ?? 0) + (usage.outputTokens ?? 0) : null;

module.exports = { sessionUsage, total };
