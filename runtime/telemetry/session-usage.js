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
  const aggregate = (rows, get) => {
    const values = rows.map(get);
    return values.every(value => count(value) !== null) ? values.reduce((a, b) => a + b, 0) : null;
  };
  if (providerId === "opencode") {
    const steps = events.filter(event => event.type === "step_finish").map(event => event.part);
    if (!steps.some(step => step?.tokens)) return null;
    const costUSD = steps.every(step => Number.isFinite(step?.cost) && step.cost >= 0)
      ? steps.reduce((value, step) => value + step.cost, 0) : null;
    return Object.freeze({ source: "opencode-step_finish.tokens", turns: steps.length, costUSD,
      inputTokens: aggregate(steps, step => step?.tokens?.input), outputTokens: aggregate(steps, step => step?.tokens?.output),
      cachedInputTokens: aggregate(steps, step => step?.tokens?.cache?.read), cacheWriteTokens: aggregate(steps, step => step?.tokens?.cache?.write) });
  }
  if (providerId === "codex") {
    const usages = events.filter(event => event.type === "turn.completed").map(event => event.usage);
    if (!usages.some(Boolean)) return null;
    const sum = key => aggregate(usages, usage => usage?.[key]);
    return Object.freeze({ source: "codex-turn.completed.usage", inputTokens: sum("input_tokens"), outputTokens: sum("output_tokens"),
      cachedInputTokens: sum("cached_input_tokens"), cacheWriteTokens: null, turns: usages.length, costUSD: null });
  }
  return null;
}

// Undefined means there were no calls yet. Null means a call was unmeasured.
function addUsage(before, now) {
  if (before === undefined) return now;
  if (!before || !now || before.source !== now.source) return null;
  // costUSD is additive only when both sides have a known non-negative cost.
  // Optional cache fields stay additive when both are present and otherwise
  // remain unknown rather than becoming zero.
  const additive = (key, nullable) => {
    if (before[key] == null || now[key] == null) return nullable ? null : null;
    return before[key] + now[key];
  };
  return Object.freeze({ ...now, ...Object.fromEntries(["inputTokens", "outputTokens", "cachedInputTokens", "cacheWriteTokens", "turns", "costUSD"].map(key => [key, additive(key, true)])) });
}

const total = usage => usage?.inputTokens != null && usage?.outputTokens != null ? usage.inputTokens + usage.outputTokens : null;

module.exports = { sessionUsage, total, addUsage };
