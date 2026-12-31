"use strict";

const { canonicalJson, fingerprintValue } = require("./policy-identity");

const ROUTING_POLICY_V1_DESCRIPTOR = Object.freeze({
  schemaVersion: 1,
  id: "evidence-based-model-routing-v1",
  family: "model-routing",
  selection: Object.freeze({
    strategy: "evidence-based",
    weights: Object.freeze({
      observedEvidence: 0.55,
      capabilityFit: 0.25,
      observedCost: 0.15,
      observedLatency: 0.05
    }),
    fallback: "configured-catalog-order",
    explicitTargetWins: true,
    unknownPerformance: "not-claimed"
  }),
  signals: Object.freeze([
    "complexity",
    "task-kind",
    "risk",
    "provider-availability",
    "observed-validated-outcome",
    "observed-tokens",
    "observed-duration",
    "observed-cost",
    "tool-observations",
    "tool-requirements",
    "context-extent",
    "language-domain",
    "catalog-homologation"
  ]),
  learning: Object.freeze({
    scope: "project+observed-run-history",
    promotion: "versioned-and-reversible",
    automaticPolicyChange: false
  })
});

const ROUTING_POLICY_V1 = Object.freeze({
  id: ROUTING_POLICY_V1_DESCRIPTOR.id,
  fingerprint: fingerprintValue(ROUTING_POLICY_V1_DESCRIPTOR),
  descriptor: ROUTING_POLICY_V1_DESCRIPTOR
});

function buildRoutingPolicyIdentity() {
  return Object.freeze({
    id: ROUTING_POLICY_V1.id,
    fingerprint: ROUTING_POLICY_V1.fingerprint,
    canonical: canonicalJson(ROUTING_POLICY_V1_DESCRIPTOR)
  });
}

module.exports = {
  ROUTING_POLICY_V1_DESCRIPTOR,
  ROUTING_POLICY_V1,
  buildRoutingPolicyIdentity
};
