"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { MODEL_MATRIX, selectModel } = require("../model-router");

test("selectModel preserves the legacy matrix when no evidence or explicit target is requested", () => {
  const selected = selectModel("simple", ["opencode"]);
  assert.equal(selected.provider, "opencode");
  assert.equal(selected.model, MODEL_MATRIX.simple.preferred[0].model);
});

test("selectModel honours an explicit target even without observed history", () => {
  // Not a matrix entry, so only the explicit request can have selected it.
  const selected = selectModel("medium", ["claude"], {
    explicitProvider: "claude",
    explicitModel: "claude-opus-5-5"
  });
  assert.equal(selected.provider, "claude");
  assert.equal(selected.model, "claude-opus-5-5");
  assert.equal(selected.source, "explicit");
});

test("selectModel fails closed instead of falling back when an explicit target is unavailable", () => {
  const selected = selectModel("simple", ["opencode"], {
    explicitProvider: "claude",
    explicitModel: "claude-haiku-5-5"
  });
  assert.equal(selected, null);
});

test("selectModel fails closed when evidence-based routing has no eligible provider", () => {
  const selected = selectModel("simple", ["unavailable-provider"], { evidenceBased: true });
  assert.equal(selected, null);
});

test("selectModel refuses fallback when no matrix provider is available and tolerates malformed options", () => {
  assert.equal(selectModel("simple", ["missing-provider"]), null);
  const selected = selectModel("medium", null, null);
  assert.equal(selected.provider, MODEL_MATRIX.medium.preferred[0].provider);
  assert.doesNotThrow(() => require("../model-router").selectModel("bogus", [], { observed: [null, "bad"], modelCatalog: [null, { provider: "claude", id: "m" }] }));
});
