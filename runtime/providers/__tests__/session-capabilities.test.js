"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { ClaudeAdapter, CodexAdapter, OpenCodeAdapter, AgyAdapter } = require("../index");
const { ProviderAdapter } = require("../provider-adapter");

test("adapters declare verified session capability surfaces without claiming model lock", async () => {
  for (const adapter of [new ClaudeAdapter(), new CodexAdapter({ verifyModelFromSession: true }), new OpenCodeAdapter(), new AgyAdapter()]) {
    const capabilities = await adapter.sessionCapabilities();
    assert.equal(capabilities.nonInteractiveExecution, true, adapter.id);
    assert.equal(capabilities.streamingEvents, true, adapter.id);
    assert.equal(capabilities.contextInjection, true, adapter.id);
    assert.equal(typeof capabilities.explicitModelSelection, "boolean", adapter.id);
    assert.equal(typeof capabilities.interruption, "boolean", adapter.id);
    assert.equal(capabilities.sessionManagement, false, adapter.id + " rejects session resume");
  }
  const codex = new CodexAdapter();
  const capabilities = await codex.sessionCapabilities();
  assert.equal(capabilities.explicitModelSelection, false);
});

test("explicit model selection requires both certification methods", async () => {
  class IncompleteAdapter extends ProviderAdapter {
    constructor() { super("incomplete"); }
    async capabilities() { return { modelSelection: true }; }
    supportsExplicitModelLock() { return true; }
    async execute() { throw new Error("not used"); }
  }
  const capabilities = await new IncompleteAdapter().sessionCapabilities();
  assert.equal(capabilities.explicitModelSelection, false);
});
