"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { prepareWorkspaceTurn } = require("../runtime/integrations/harness/workspace-turn");
const { classifyComplexity } = require("../runtime/planner/complexity-gate");

function request(overrides = {}) {
  return { schemaVersion: 1, turnId: "turn-1", sessionId: "chat-1", provider: "codex", cwd: process.cwd(), prompt: "git status", ...overrides };
}
function route(intent) {
  const complexity = classifyComplexity(intent);
  return { routingVersion: 3, complexity, profile: complexity.profile, allSkills: [],
    estimatedContextTokens: 0, estimatedContextOverBudget: false };
}
test("prepares a compact correlated turn without dispatch authority", () => {
  const input = request();
  const prepared = prepareWorkspaceTurn(input, { route });
  assert.equal(prepared.turnId, input.turnId);
  assert.equal(prepared.sessionId, input.sessionId);
  assert.equal(prepared.provider, "codex");
  assert.equal(prepared.promptDigest, crypto.createHash("sha256").update(input.prompt).digest("hex"));
  assert.equal(prepared.complexity, "MICRO");
  assert.equal(prepared.contextBudget, 1500);
  assert.equal(prepared.dispatchAllowed, false);
  assert.equal(prepared.continuationOwner, "native-provider");
  assert.equal(prepared.subagentsEligible, false);
  assert.equal("prompt" in prepared, false);
  assert.equal("cwd" in prepared, false);
});
test("rejects invalid host, untrusted authority, oversized input and invalid cwd", () => {
  for (const change of [{ provider: "unknown" }, { dispatchAllowed: true }, { prompt: "x".repeat(65537) }, { cwd: "." }, { turnId: "" }, { schemaVersion: 2 }]) {
    assert.throws(() => prepareWorkspaceTurn(request(change), { route }), /INVALID_WORKSPACE_TURN/);
  }
});
test("fails closed on routing errors and malformed output", () => {
  assert.throws(() => prepareWorkspaceTurn(request(), { route: () => { throw new Error("private"); } }), /WORKSPACE_TURN_ROUTE_FAILED/);
  assert.throws(() => prepareWorkspaceTurn(request(), { route: () => ({...route("git status"), routingVersion: 0}) }), /INVALID_WORKSPACE_ROUTE/);
});
test("preserves budget overflow and selected IDs, omits source paths", () => {
  const result = prepareWorkspaceTurn(request(), { route: () => ({ ...route("git status"), allSkills: [{ id: "skill-test", path: "/secret" }, { id: "skill-test", path: "/secret" }], estimatedContextTokens: 2000, estimatedContextOverBudget: true }) });
  assert.deepEqual(result.skills, ["skill-test"]);
  assert.equal(result.estimatedContextOverBudget, true);
  assert.equal(JSON.stringify(result).includes("/secret"), false);
});
