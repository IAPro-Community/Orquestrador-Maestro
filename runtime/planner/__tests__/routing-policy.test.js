"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { ROUTING_POLICY_V1, buildRoutingPolicyIdentity } = require("../../resolution/routing-policy");
const { routingDecision, routeOutcomeRecord } = require("../routing-strategy");

test("routing decision carries an immutable versioned policy identity", () => {
  const identity = buildRoutingPolicyIdentity();
  assert.equal(identity.id, "evidence-based-model-routing-v1");
  assert.match(identity.fingerprint, /^[a-f0-9]{64}$/u);
  const decision = routingDecision({ description: "fix typo", complexity: "simple", kind: "implementation", risk: false, modelCatalog: [{ provider: "claude", id: "claude-haiku-5-5" }] });
  assert.equal(decision.policy.id, ROUTING_POLICY_V1.id);
  assert.equal(decision.policy.fingerprint, ROUTING_POLICY_V1.fingerprint);
});

test("routing outcome records only observed usage and policy binding", () => {
  const decision = routingDecision({ description: "fix typo", complexity: "simple", kind: "implementation", risk: false, modelCatalog: [{ provider: "claude", id: "claude-haiku-5-5" }] });
  const record = routeOutcomeRecord({
    decision,
    observed: { observedProvider: "claude", observedModel: "claude-haiku-5-5", match: true, outcome: "completed" },
    run: {
      providerId: "claude",
      status: "completed",
      completedAt: "2026-01-01T00:00:00.000Z",
      metadata: {
        modelLock: { requested: "claude-haiku-5-5", observed: ["claude-haiku-5-5"], verified: true },
        resolution: { outcome: { state: "validated" } },
        cognitiveTelemetry: { usageComplete: true, tokenSource: "provider-reported", tokenInput: 20, tokenOutput: 30, durationMs: 100, childAgentsObserved: 0 }
      }
    }
  });
  assert.equal(record.policyFingerprint, ROUTING_POLICY_V1.fingerprint);
  assert.equal(record.tokens, 50);
  assert.equal(record.matched, true);
  assert.equal(record.resolutionValidated, true);
});

test("routing outcome never invents an observed model from an unverified lock", () => {
  const decision = routingDecision({ description: "fix typo", complexity: "simple", kind: "implementation", risk: false, modelCatalog: [{ provider: "claude", id: "claude-haiku-5-5" }] });
  const record = routeOutcomeRecord({
    decision,
    observed: { observedProvider: "claude", observedModel: "unknown", match: false, outcome: "completed" },
    run: {
      providerId: "claude",
      status: "completed",
      completedAt: "2026-01-01T00:00:00.000Z",
      metadata: { modelLock: { observed: ["claude-haiku-5-5"], verified: false }, cognitiveTelemetry: { model: "requested-model" } }
    }
  });
  assert.equal(record.observedModel, "unknown");
  assert.equal(record.matched, false);
});
