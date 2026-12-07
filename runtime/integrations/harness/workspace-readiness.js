"use strict";

const fs = require("node:fs");
const path = require("node:path");

// A private, one-use host challenge proves that this plugin setup ran inside
// the launched OpenCode process. It is not a token, permission grant, proof of
// a model call, or evidence that a particular turn applied its context.
// Ordinary TUI/CLI sessions without a challenge are unchanged.
function publishWorkspaceReadiness({ routeNative, env = process.env, pid = process.pid } = {}) {
  const directory = env.NEXUS_MAESTRO_READY_DIR;
  const nonce = env.NEXUS_MAESTRO_READY_NONCE;
  if (!directory && !nonce) return false;
  if (!routeNative || typeof directory !== "string" || !path.isAbsolute(directory) ||
      typeof nonce !== "string" || !/^[a-f0-9]{64}$/.test(nonce) ||
      !Number.isSafeInteger(pid) || pid <= 0) {
    throw new Error("MAESTRO_WORKSPACE_READINESS_INVALID");
  }
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error("MAESTRO_WORKSPACE_READINESS_DIRECTORY");
  }
  const receipt = {
    schemaVersion: 1,
    plugin: "maestro.harness-coexistence",
    provider: "opencode",
    nonce,
    pid,
    hooks: ["prompt", "context", "experimental.idle"],
    routingEnabled: true
  };
  const temp = path.join(directory, "ready.tmp");
  const target = path.join(directory, "ready.json");
  // The host creates a unique private directory. Never overwrite an existing
  // receipt or follow a symlink. Publish atomically after a complete write.
  fs.writeFileSync(temp, JSON.stringify(receipt), { flag: "wx", mode: 0o600 });
  try {
    fs.linkSync(temp, target);
  } finally {
    fs.unlinkSync(temp);
  }
  return true;
}

module.exports = { publishWorkspaceReadiness };
