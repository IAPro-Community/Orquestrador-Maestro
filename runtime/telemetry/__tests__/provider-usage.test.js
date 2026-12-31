"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseProviderUsage } = require("../provider-usage");
const { extractChildAgents } = require("../agent-topology");
const { buildCognitiveTelemetry } = require("../cognitive-telemetry");

test("codex NDJSON usage is provider-reported with session and model", () => {
  const stdout = [
    JSON.stringify({ type: "thread.started", thread_id: "thread-1" }),
    JSON.stringify({ type: "turn.completed", usage: { input_tokens: 1200, cached_input_tokens: 300, output_tokens: 400 } }),
    JSON.stringify({ type: "thread.completed", usage: { input_tokens: 1200, cached_input_tokens: 300, output_tokens: 400 } })
  ].join("\n");
  const usage = parseProviderUsage({ providerId: "codex", stdout, model: "gpt-test" });
  assert.equal(usage.tool, "codex");
  assert.equal(usage.provider, "unknown");
  assert.equal(usage.model, "gpt-test");
  assert.equal(usage.sessionId, "thread-1");
  assert.equal(usage.tokenInput, 1200);
  assert.equal(usage.tokenOutput, 400);
  assert.equal(usage.cachedInputTokens, 300);
  assert.equal(usage.tokenSource, "provider-reported");
});

test("provider without usage reports unavailable, never zero", () => {
  const usage = parseProviderUsage({ providerId: "codex", stdout: "plain text output", model: "default" });
  assert.equal(usage.tokenInput, null);
  assert.equal(usage.tokenOutput, null);
  assert.equal(usage.tokenSource, "unavailable");
  assert.equal(usage.model, "unknown");
  assert.notEqual(usage.tokenInput, 0);
});

test("malformed and unknown events never throw and are ignored", () => {
  const stdout = "not json\n" + JSON.stringify({ type: "mysterious-future-event", foo: "bar" }) + "\n{broken";
  const usage = parseProviderUsage({ providerId: "claude", stdout });
  assert.equal(usage.tool, "claude");
  assert.equal(usage.tokenSource, "unavailable");
  const agents = extractChildAgents({ providerId: "claude", stdout });
  assert.deepEqual([...agents], []);
});

test("claude stream-json extracts cache split and session", () => {
  const stdout = [
    JSON.stringify({ type: "system", subtype: "init", session_id: "sess-1", model: "claude-test" }),
    JSON.stringify({ type: "assistant", message: { model: "claude-test", content: [{ type: "text", text: "hi" }], usage: { input_tokens: 100, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 50 } } }),
    JSON.stringify({ type: "result", subtype: "success", session_id: "sess-1", usage: { input_tokens: 100, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 50 } })
  ].join("\n");
  const usage = parseProviderUsage({ providerId: "claude", stdout });
  assert.equal(usage.sessionId, "sess-1");
  assert.equal(usage.model, "claude-test");
  assert.equal(usage.tokenInput, 100);
  assert.equal(usage.tokenOutput, 50);
  assert.equal(usage.cachedInputTokens, 50);
  assert.equal(usage.tokenSource, "provider-reported");
});

test("agy stream-json extracts usage from its own event envelope", () => {
  // agy does not use the Claude event shape: the payload lives under `result`
  // and the conversation id is `conversation_id`.
  const stdout = [
    JSON.stringify({ event: "init", conversation_id: "conv-1", init: { cwd: "/tmp" } }),
    JSON.stringify({ event: "step_update", step_update: { conversation_id: "conv-1", step_index: 1, state: "DONE", step_type: "agent_response", text_delta: "OK", usage: { input_tokens: 13540, output_tokens: 28, thinking_tokens: 27, cache_read_tokens: 0, total_tokens: 13568 } } }),
    JSON.stringify({ event: "result", result: { conversation_id: "conv-1", status: "SUCCESS", response: "OK", num_turns: 1, usage: { input_tokens: 13540, output_tokens: 28, thinking_tokens: 27, cache_read_tokens: 0, total_tokens: 13568 } } })
  ].join("\n");
  const usage = parseProviderUsage({ providerId: "agy", stdout });
  assert.equal(usage.tool, "agy");
  assert.equal(usage.sessionId, "conv-1");
  assert.equal(usage.tokenInput, 13540);
  assert.equal(usage.tokenOutput, 28);
  assert.equal(usage.reasoningTokens, 27);
  assert.equal(usage.cachedInputTokens, 0);
  assert.equal(usage.modelCalls, 1);
  assert.equal(usage.usageComplete, true);
  assert.equal(usage.tokenSource, "provider-reported");
  // agy reports no billed cost: it stays unknown instead of being derived.
  assert.equal(usage.costUSD, null);
  assert.equal(usage.costSource, "unavailable");
});

test("agy stream without usage reports unavailable, never zero", () => {
  const stdout = JSON.stringify({ event: "result", result: { conversation_id: "conv-2", status: "SUCCESS" } });
  const usage = parseProviderUsage({ providerId: "agy", stdout });
  assert.equal(usage.tokenInput, null);
  assert.equal(usage.tokenOutput, null);
  assert.equal(usage.tokenSource, "unavailable");
  assert.notEqual(usage.tokenInput, 0);
});

test("opencode json honors explicit provider and model ids", () => {
  const stdout = [
    JSON.stringify({ type: "step_start", sessionID: "op-1", modelID: "anthropic/claude-test", providerID: "anthropic" }),
    JSON.stringify({ type: "step_finish", sessionID: "op-1", tokens: { input: 200, output: 80, cache: 40 } })
  ].join("\n");
  const usage = parseProviderUsage({ providerId: "opencode", stdout });
  assert.equal(usage.tool, "opencode");
  assert.equal(usage.provider, "anthropic");
  assert.equal(usage.model, "anthropic/claude-test");
  assert.equal(usage.sessionId, "op-1");
  assert.equal(usage.tokenInput, 200);
  assert.equal(usage.cachedInputTokens, 40);
});

test("child agent events are observed without inventing agents", () => {
  const stdout = [
    JSON.stringify({ type: "agent.started", agent_id: "child-1", role: "explore" }),
    JSON.stringify({ type: "message", text: "unrelated" })
  ].join("\n");
  const agents = extractChildAgents({ providerId: "codex", stdout });
  assert.equal(agents.length, 1);
  assert.equal(agents[0].agentId, "child-1");
  assert.equal(agents[0].providerNative, true);
  assert.equal(agents[0].depth, 1);
  const empty = extractChildAgents({ providerId: "codex", stdout: "plain output" });
  assert.equal(empty.length, 0);
});

test("cognitive telemetry separates tool/provider/model and marks unavailable", () => {
  const telemetry = buildCognitiveTelemetry({
    budget: { id: "STANDARD", maxSkills: 3 },
    primaryUsage: { tool: "codex", provider: "unknown", model: "unknown", sessionId: null, tokenInput: null, tokenOutput: null, cachedInputTokens: null, tokenSource: "unavailable", modelCalls: 0 },
    outcome: "completed",
    runId: "run-1",
    taskId: "task-1",
    projectId: "project-1"
  });
  assert.equal(telemetry.tool, "codex");
  assert.equal(telemetry.provider, "unknown");
  assert.equal(telemetry.model, "unknown");
  assert.equal(telemetry.tokenInput, null);
  assert.equal(telemetry.tokenSource, "unavailable");
  assert.ok(telemetry.traceId);
  assert.ok(telemetry.spanId);
  assert.equal(telemetry.childAgentsObserved, 0);
});

test("amplification is null without provider numbers and honest when present", () => {
  const missing = buildCognitiveTelemetry({
    budget: { id: "LEAN", maxSkills: 1 },
    primaryUsage: null,
    outcome: "completed"
  });
  assert.equal(missing.observedInputAmplification, null);
  assert.match(missing.limitation, /Unique useful context/u);
  const present = buildCognitiveTelemetry({
    budget: { id: "STANDARD", maxSkills: 3 },
    primaryUsage: { tool: "codex", provider: "unknown", model: "m", tokenInput: 100, tokenOutput: 10, tokenSource: "provider-reported", usageScope: "unknown", modelCalls: 1 },
    childAgents: [{ agentId: "c1", tokenInput: 100, tokenOutput: 10 }],
    outcome: "completed"
  });
  assert.equal(present.observedInputAmplification, 1);
});

test("aggregate parent totals are never summed with children (no double count)", () => {
  const codexAggregate = parseProviderUsage({
    providerId: "codex",
    stdout: [
      JSON.stringify({ type: "turn.completed", usage: { input_tokens: 400, output_tokens: 100 } }),
      JSON.stringify({ type: "thread.completed", usage: { input_tokens: 1000, output_tokens: 300 } })
    ].join("\n")
  });
  assert.equal(codexAggregate.usageScope, "aggregate");
  const telemetry = buildCognitiveTelemetry({
    budget: { id: "STANDARD", maxSkills: 3 },
    primaryUsage: codexAggregate,
    childAgents: [{ agentId: "c1", tokenInput: 400, tokenOutput: 100 }],
    outcome: "completed"
  });
  assert.equal(telemetry.usageScope, "aggregate");
  assert.equal(telemetry.totalInputTokens, null);
  assert.equal(telemetry.observedInputAmplification, null);
  assert.equal(telemetry.tokenInput, 1000);
});

test("unknown scope sums conservatively but stays marked unknown", () => {
  const telemetry = buildCognitiveTelemetry({
    budget: { id: "STANDARD", maxSkills: 3 },
    primaryUsage: { tool: "opencode", provider: "anthropic", model: "m", tokenInput: 200, tokenOutput: 50, tokenSource: "provider-reported", usageScope: "unknown", modelCalls: 1 },
    childAgents: [{ agentId: "c1", tokenInput: 100, tokenOutput: 10 }],
    outcome: "completed"
  });
  assert.equal(telemetry.usageScope, "unknown");
  assert.equal(telemetry.tokenInput, 200);
  assert.equal(telemetry.totalInputTokens, 300);
});

test("session resume does not re-count history as new spend without evidence", () => {
  // Resumed sessions report cumulative totals; without per-execution deltas
  // the conservative scope stays aggregate/unknown, never a fresh sum.
  const resumed = parseProviderUsage({
    providerId: "claude",
    stdout: [
      JSON.stringify({ type: "system", subtype: "init", session_id: "sess-resume" }),
      JSON.stringify({ type: "result", session_id: "sess-resume", usage: { input_tokens: 5000, output_tokens: 200 } })
    ].join("\n")
  });
  assert.equal(resumed.usageScope, "aggregate");
  assert.equal(resumed.sessionId, "sess-resume");
});

test("cache tokens preserve provider semantics without financial claims", () => {
  const claude = parseProviderUsage({
    providerId: "claude",
    stdout: [
      JSON.stringify({ type: "assistant", message: { usage: { input_tokens: 100, cache_creation_input_tokens: 20, cache_read_input_tokens: 30, output_tokens: 50 } } })
    ].join("\n")
  });
  assert.equal(claude.cachedInputTokens, 50);
  assert.equal(claude.tokenInput, 100);
  // Cached is a subset signal, not additive spend: total stays input-based.
  assert.ok(claude.cachedInputTokens <= claude.tokenInput + 50);
});

test("agent lifecycle merges started/usage/completed without inventing ids", () => {
  const { extractChildAgents } = require("../agent-topology");
  const stdout = [
    JSON.stringify({ type: "agent.started", agent_id: "a1", role: "explore" }),
    JSON.stringify({ type: "agent.usage", agent_id: "a1", usage: { input_tokens: 300, output_tokens: 60 } }),
    JSON.stringify({ type: "agent.completed", agent_id: "a1", status: "completed" }),
    JSON.stringify({ type: "agent.started", role: "explore" })
  ].join("\n");
  const agents = extractChildAgents({ providerId: "codex", stdout, runId: "r1", executionId: "e1" });
  const real = agents.filter((a) => !a.anonymous);
  const anon = agents.filter((a) => a.anonymous);
  assert.equal(real.length, 1);
  assert.equal(real[0].agentId, "a1");
  assert.equal(real[0].tokenInput, 300);
  assert.equal(real[0].tokenOutput, 60);
  assert.equal(real[0].outcome, "completed");
  assert.equal(real[0].runId, "r1");
  assert.equal(anon.length, 1);
  assert.equal(anon[0].agentId, null);
  assert.ok(!agents.some((a) => typeof a.agentId === "string" && a.agentId.startsWith("observed-")));
});

test("repeated and out-of-order agent events merge deterministically", () => {
  const { extractChildAgents } = require("../agent-topology");
  const stdout = [
    JSON.stringify({ type: "agent.completed", agent_id: "b1", status: "failed" }),
    JSON.stringify({ type: "agent.started", agent_id: "b1", role: "executor" }),
    JSON.stringify({ type: "agent.completed", agent_id: "b1", status: "failed" }),
    JSON.stringify({ type: "agent.started", agent_id: "c1" }),
    JSON.stringify({ type: "agent.started", agent_id: "d1" })
  ].join("\n");
  const agents = extractChildAgents({ providerId: "codex", stdout });
  assert.equal(agents.length, 3);
  const b1 = agents.find((a) => a.agentId === "b1");
  assert.equal(b1.outcome, "failed");
  assert.equal(b1.role, "executor");
});

test("reviewCalls counts invocations even when usage is unavailable", () => {
  const { buildCognitiveTelemetry } = require("../cognitive-telemetry");
  const withCall = buildCognitiveTelemetry({
    budget: { id: "ASSURANCE", maxSkills: 3 },
    primaryUsage: { tool: "codex", provider: "unknown", model: "m", tokenInput: 100, tokenOutput: 10, tokenSource: "provider-reported", usageScope: "unknown", modelCalls: 1 },
    reviewUsage: { tool: "codex", provider: "unknown", model: "m", tokenInput: null, tokenOutput: null, tokenSource: "unavailable", usageScope: "unknown", modelCalls: 0 },
    reviewCalls: 1,
    outcome: "completed"
  });
  assert.equal(withCall.reviewCalls, 1);
  const withoutCall = buildCognitiveTelemetry({
    budget: { id: "ASSURANCE", maxSkills: 3 },
    primaryUsage: { tool: "codex", provider: "unknown", model: "m", tokenInput: 100, tokenOutput: 10, tokenSource: "provider-reported", usageScope: "unknown", modelCalls: 1 },
    reviewUsage: null,
    reviewCalls: 0,
    outcome: "completed"
  });
  assert.equal(withoutCall.reviewCalls, 0);
});

test("codex turn plus thread summary counts one model call", () => {
  const usage = parseProviderUsage({
    providerId: "codex",
    stdout: [
      JSON.stringify({ type: "turn.completed", usage: { input_tokens: 400, output_tokens: 100 } }),
      JSON.stringify({ type: "thread.completed", thread_id: "t1", usage: { input_tokens: 400, output_tokens: 100 } })
    ].join("\n")
  });
  assert.equal(usage.modelCalls, 1);
  assert.equal(usage.usageScope, "aggregate");
  assert.equal(usage.tokenInput, 400);
});

test("explicit zero cache stays zero instead of unknown", () => {
  const usage = parseProviderUsage({
    providerId: "claude",
    stdout: [
      JSON.stringify({ type: "assistant", message: { usage: { input_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 50 } } })
    ].join("\n")
  });
  assert.equal(usage.cachedInputTokens, 0);
  assert.equal(usage.tokenSource, "provider-reported");
  const missing = parseProviderUsage({ providerId: "codex", stdout: "plain text" });
  assert.equal(missing.cachedInputTokens, null);
  assert.equal(missing.tokenSource, "unavailable");
});

test("topologyVisibility separates zero observed from unavailable", () => {
  const { buildCognitiveTelemetry } = require("../cognitive-telemetry");
  const none = buildCognitiveTelemetry({ budget: { id: "STANDARD", maxSkills: 3 }, primaryUsage: null, outcome: "completed" });
  assert.equal(none.childAgentsObserved, 0);
  assert.equal(none.topologyVisibility, "unavailable");
  const some = buildCognitiveTelemetry({
    budget: { id: "STANDARD", maxSkills: 3 },
    primaryUsage: { tool: "codex", provider: "unknown", model: "m", tokenInput: 100, tokenOutput: 10, tokenSource: "provider-reported", usageScope: "unknown", modelCalls: 1 },
    childAgents: [{ agentId: "c1", tokenInput: 50, tokenOutput: 5 }],
    outcome: "completed"
  });
  assert.equal(some.childAgentsObserved, 1);
  assert.equal(some.topologyVisibility, "partially-observed");
});


test("opencode sums per-step usage and marks a closed lifecycle complete", () => {
  const stdout = [
    JSON.stringify({ type: "step_start", sessionID: "ses-1", part: { type: "step-start" } }),
    JSON.stringify({ type: "step_finish", sessionID: "ses-1", part: { type: "step-finish", tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 40, write: 3 } } } }),
    JSON.stringify({ type: "step_start", sessionID: "ses-1", part: { type: "step-start" } }),
    JSON.stringify({ type: "step_finish", sessionID: "ses-1", part: { type: "step-finish", tokens: { input: 150, output: 30, reasoning: 7, cache: { read: 60, write: 4 } } } })
  ].join("\n");
  const usage = parseProviderUsage({ providerId: "opencode", stdout, model: "provider/model" });
  assert.equal(usage.tokenInput, 250);
  assert.equal(usage.tokenOutput, 50);
  assert.equal(usage.reasoningTokens, 12);
  assert.equal(usage.cachedInputTokens, 100);
  assert.equal(usage.cachedOutputTokens, 7);
  assert.equal(usage.modelCalls, 2);
  assert.equal(usage.usageComplete, true);
});

test("opencode keeps counts but marks usage incomplete when payload activity follows the last step finish", () => {
  const stdout = [
    JSON.stringify({ type: "step_finish", sessionID: "ses-2", part: { type: "step-finish", tokens: { input: 100, output: 20, reasoning: 0, cache: { read: 0, write: 0 } } } }),
    JSON.stringify({ type: "text", sessionID: "ses-2", part: { type: "text", text: "late output" } })
  ].join("\n");
  const usage = parseProviderUsage({ providerId: "opencode", stdout });
  assert.equal(usage.tokenInput, 100);
  assert.equal(usage.tokenOutput, 20);
  assert.equal(usage.usageComplete, false);
});


test("opencode marks root usage incomplete when a task subagent is not represented by child step usage", () => {
  const stdout = [
    JSON.stringify({
      type: "tool_use",
      sessionID: "root",
      part: {
        type: "tool",
        tool: "task",
        state: { status: "completed", metadata: { sessionId: "child-1" } }
      }
    }),
    JSON.stringify({
      type: "step_finish",
      sessionID: "root",
      part: { type: "step-finish", tokens: { input: 100, output: 20, reasoning: 0, cache: { read: 0, write: 0 } } }
    })
  ].join("\n");
  const parsed = parseProviderUsage({ providerId: "opencode", stdout });
  assert.equal(parsed.tokenInput, 100);
  assert.equal(parsed.toolCalls, 1);
  assert.equal(parsed.usageComplete, false);
  assert.equal(parsed.usageScope, "self");
});

test("opencode can close subagent usage only when child step usage is explicitly present", () => {
  const stdout = [
    JSON.stringify({
      type: "tool_use",
      sessionID: "root",
      part: {
        type: "tool",
        tool: "task",
        state: { status: "completed", metadata: { sessionId: "child-1" } }
      }
    }),
    JSON.stringify({
      type: "step_finish",
      sessionID: "child-1",
      part: { type: "step-finish", tokens: { input: 40, output: 10, reasoning: 0, cache: { read: 0, write: 0 } } }
    }),
    JSON.stringify({
      type: "step_finish",
      sessionID: "root",
      part: { type: "step-finish", tokens: { input: 100, output: 20, reasoning: 0, cache: { read: 0, write: 0 } } }
    })
  ].join("\n");
  const parsed = parseProviderUsage({ providerId: "opencode", stdout });
  assert.equal(parsed.tokenInput, 140);
  assert.equal(parsed.tokenOutput, 30);
  assert.equal(parsed.modelCalls, 2);
  assert.equal(parsed.usageComplete, true);
  assert.equal(parsed.usageScope, "aggregate");
});

test("provider-reported cost is captured verbatim and never token-derived", () => {
  const opencode = parseProviderUsage({
    providerId: "opencode",
    stdout: [
      JSON.stringify({ type: "step_start", sessionID: "op-cost", providerID: "anthropic", modelID: "claude-test" }),
      JSON.stringify({ type: "step_finish", sessionID: "op-cost", part: { tokens: { input: 10, output: 5 }, cost: 0.0021 } }),
      JSON.stringify({ type: "step_finish", sessionID: "op-cost", part: { tokens: { input: 7, output: 3 }, cost: 0.0009 } })
    ].join("\n")
  });
  assert.equal(opencode.costUSD, 0.003);
  assert.equal(opencode.costSource, "provider-reported");

  const claude = parseProviderUsage({
    providerId: "claude",
    stdout: [
      JSON.stringify({ type: "assistant", message: { model: "claude-test", usage: { input_tokens: 10, output_tokens: 5 } } }),
      JSON.stringify({ type: "result", subtype: "success", total_cost_usd: 0.0412, usage: { input_tokens: 10, output_tokens: 5 } })
    ].join("\n")
  });
  assert.equal(claude.costUSD, 0.0412);

  // Codex currently reports no price: unknown, never zero.
  const codex = parseProviderUsage({
    providerId: "codex",
    stdout: JSON.stringify({ type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5 } })
  });
  assert.equal(codex.costUSD, null);
  assert.equal(codex.costSource, "unavailable");

  // A partially priced run is not reported as a cheaper total.
  const partial = parseProviderUsage({
    providerId: "opencode",
    stdout: [
      JSON.stringify({ type: "step_start", sessionID: "op-partial" }),
      JSON.stringify({ type: "step_finish", sessionID: "op-partial", part: { tokens: { input: 10, output: 5 }, cost: 0.002 } }),
      JSON.stringify({ type: "step_finish", sessionID: "op-partial", part: { tokens: { input: 10, output: 5 } } })
    ].join("\n")
  });
  assert.equal(partial.costUSD, null);
  assert.equal(partial.tokenInput, 20);
});

test("codex event model is preserved instead of being replaced by request fallback", () => {
  const stdout = JSON.stringify({
    type: "thread.completed",
    model: "observed-codex-model",
    usage: { input_tokens: 10, output_tokens: 5 }
  }) + "\n";
  assert.equal(parseProviderUsage({ providerId: "codex", stdout }).model, "observed-codex-model");
  assert.equal(parseProviderUsage({ providerId: "codex", stdout, model: "default" }).model, "observed-codex-model");
  const withoutEventModel = JSON.stringify({ type: "thread.completed", usage: { input_tokens: 1, output_tokens: 1 } }) + "\n";
  assert.equal(parseProviderUsage({ providerId: "codex", stdout: withoutEventModel, model: "default" }).model, "unknown");
});

test("all provider parsers keep event model over default request model", () => {
  const claude = parseProviderUsage({
    providerId: "claude", model: "default",
    stdout: [
      JSON.stringify({ type: "system", subtype: "init", session_id: "s", model: "claude-event" }),
      JSON.stringify({ type: "result", subtype: "success", session_id: "s", usage: { input_tokens: 1, output_tokens: 1 } })
    ].join("\n")
  });
  assert.equal(claude.model, "claude-event");
  const opencode = parseProviderUsage({
    providerId: "opencode", model: "default",
    stdout: [
      JSON.stringify({ type: "step_start", sessionID: "op", modelID: "opencode-event", providerID: "p" }),
      JSON.stringify({ type: "step_finish", sessionID: "op", tokens: { input: 1, output: 1 } })
    ].join("\n")
  });
  assert.equal(opencode.model, "opencode-event");
  const agy = parseProviderUsage({
    providerId: "agy", model: "default",
    stdout: JSON.stringify({ event: "result", model: "agy-event", result: { conversation_id: "c", status: "SUCCESS", usage: { input_tokens: 1, output_tokens: 1 } } })
  });
  assert.equal(agy.model, "agy-event");
});

test("cognitive telemetry preserves provider-reported cost and keeps unknown review cost null", () => {
  const primaryUsage = {
    tool: "claude", provider: "unknown", model: "claude-test", sessionId: "s",
    tokenInput: 10, tokenOutput: 5, tokenSource: "provider-reported",
    usageScope: "self", usageComplete: true, modelCalls: 1,
    costUSD: 0.4, costSource: "provider-reported"
  };
  const single = buildCognitiveTelemetry({ primaryUsage, outcome: "completed" });
  assert.equal(single.costUSD, 0.4);
  assert.equal(single.costSource, "provider-reported");
  const withReview = buildCognitiveTelemetry({
    primaryUsage, outcome: "completed", reviewCalls: 1,
    reviewUsage: { ...primaryUsage, model: "claude-review", costUSD: 0.1 }
  });
  assert.equal(withReview.costUSD, 0.5);
  assert.equal(withReview.costSource, "provider-reported");
  const missingReviewCost = buildCognitiveTelemetry({
    primaryUsage, outcome: "completed", reviewCalls: 1,
    reviewUsage: { ...primaryUsage, model: "claude-review", costUSD: null, costSource: "unavailable" }
  });
  assert.equal(missingReviewCost.costUSD, null);
  assert.equal(missingReviewCost.costSource, "unavailable");
  const noCost = buildCognitiveTelemetry({
    primaryUsage: { ...primaryUsage, costUSD: null, costSource: "unavailable" },
    outcome: "completed"
  });
  assert.equal(noCost.costUSD, null);
});

test("agent topology preserves terminal outcomes after late update events and treats started as non-terminal", () => {
  const { extractChildAgents } = require("../agent-topology");
  const stdout = [
    JSON.stringify({ type: "agent.started", agent_id: "x1", status: "started" }),
    JSON.stringify({ type: "agent.completed", agent_id: "x1", status: "completed" }),
    JSON.stringify({ type: "agent.update", agent_id: "x1", status: "running" })
  ].join("\n");
  const agents = extractChildAgents({ providerId: "codex", stdout });
  assert.equal(agents.length, 1);
  assert.equal(agents[0].outcome, "completed");
  const failed = extractChildAgents({ providerId: "codex", stdout: [
    JSON.stringify({ type: "agent.started", agent_id: "x2", status: "failed" }),
    JSON.stringify({ type: "agent.completed", agent_id: "x2", status: "completed" })
  ].join("\n") });
  assert.equal(failed[0].outcome, "completed");
});
