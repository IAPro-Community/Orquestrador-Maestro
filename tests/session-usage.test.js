"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { sessionUsage, total, addUsage } = require("../runtime/telemetry/session-usage");

test("incomplete Codex token accounting stays unknown even when another turn reports usage", () => {
  const lines = [{ type:"turn.completed", usage:{input_tokens:5, output_tokens:1}}, {type:"turn.completed", usage:{input_tokens:7}}];
  const value = sessionUsage("codex",lines.map(line=>JSON.stringify(line)).join("\n"));
  assert.equal(value.inputTokens,12);
  assert.equal(value.cachedInputTokens,null);
  assert.equal(value.outputTokens,null);
  assert.equal(total(value),null);
  assert.equal(addUsage(undefined,value),value);
  assert.equal(addUsage(null,value),null);
  assert.equal(addUsage(value,null),null);
});

test("OpenCode step usage is additive and absent fields remain unknown", () => {
  const line = JSON.stringify({ type:"step_finish", part:{ cost:0, tokens:{ input:10, output:2, cache:{read:4,write:7} } } });
  const usage = sessionUsage("opencode",line+"\n"+line);
  assert.deepEqual(usage,{source:"opencode-step_finish.tokens",inputTokens:20,outputTokens:4,cachedInputTokens:8,
    cacheWriteTokens:14,turns:2,costUSD:0});
  assert.equal(addUsage(usage,usage).inputTokens,40);
  assert.equal(sessionUsage("opencode",line+"\n"+JSON.stringify({ type:"step_finish",part:{} })).inputTokens,null);
});

test("addUsage never invents a cost when one side is unknown", () => {
  const first = { source: "opencode-step_finish.tokens", turns: 1, costUSD: 0.25, inputTokens: 10, outputTokens: 5, cachedInputTokens: null, cacheWriteTokens: null };
  const second = { source: "opencode-step_finish.tokens", turns: 1, costUSD: null, inputTokens: 4, outputTokens: 2, cachedInputTokens: null, cacheWriteTokens: null };
  const third = { ...second, costUSD: 0.75 };
  assert.equal(addUsage(first, second).costUSD, null);
  assert.equal(addUsage(first, third).costUSD, 1);
  assert.equal(addUsage(first, second).turns, 2);
  assert.equal(addUsage(first, { ...second, source: "other" }), null);
});
