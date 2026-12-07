"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { publishWorkspaceReadiness } = require("../runtime/integrations/harness/workspace-readiness");

test("ordinary harness setup does not require a Nexus challenge", () => {
  assert.equal(publishWorkspaceReadiness({ routeNative: true, env: {} }), false);
});

test("workspace setup publishes an exact one-use receipt only with routing enabled", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-ready-"));
  try {
    const env = { NEXUS_MAESTRO_READY_DIR: directory, NEXUS_MAESTRO_READY_NONCE: "a".repeat(64) };
    assert.throws(() => publishWorkspaceReadiness({ routeNative: false, env }), /INVALID/);
    assert.equal(fs.existsSync(path.join(directory, "ready.json")), false);
    assert.equal(publishWorkspaceReadiness({ routeNative: true, env, pid: 123 }), true);
    const receipt = JSON.parse(fs.readFileSync(path.join(directory, "ready.json"), "utf8"));
    assert.deepEqual(receipt, {
      schemaVersion: 1, plugin: "maestro.harness-coexistence", provider: "opencode",
      nonce: env.NEXUS_MAESTRO_READY_NONCE, pid: 123,
      hooks: ["prompt", "context", "experimental.idle"], routingEnabled: true
    });
    assert.throws(() => publishWorkspaceReadiness({ routeNative: true, env, pid: 456 }), /EEXIST/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(directory, "ready.json"), "utf8")).pid, 123);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("rejects incomplete or malformed challenges", () => {
  for (const env of [
    { NEXUS_MAESTRO_READY_DIR: "." },
    { NEXUS_MAESTRO_READY_NONCE: "a".repeat(64) },
    { NEXUS_MAESTRO_READY_DIR: os.tmpdir(), NEXUS_MAESTRO_READY_NONCE: "bad" }
  ]) assert.throws(() => publishWorkspaceReadiness({ routeNative: true, env }), /INVALID/);
});
