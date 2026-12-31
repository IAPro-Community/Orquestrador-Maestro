"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CANONICAL_DIR_NAME = ".orquestrador";
const LEGACY_DIR_NAME = ".orquestrador-maestro";
const LEGACY_CONFIG_FILE_NAME = "maestro-config.json";

function existingDirectory(candidates) {
  return candidates.find((candidate) => {
    try { return fs.statSync(candidate).isDirectory(); } catch { return false; }
  });
}

// Home that owns Maestro state. Under a Nexus account profile HOME points at the profile,
// so state stays in the real home and runs from every account share one registry.
function maestroHome(env = process.env) {
  for (const value of [env.MAESTRO_HOME, env.NEXUS_REAL_HOME]) {
    if (typeof value === "string" && value.trim() && path.isAbsolute(value.trim())) return path.resolve(value.trim());
  }
  return os.homedir();
}

function resolveMaestroRoot({ home = maestroHome(), prefer = "existing" } = {}) {
  const canonical = path.resolve(home, CANONICAL_DIR_NAME);
  const legacy = path.resolve(home, LEGACY_DIR_NAME);
  if (prefer === "canonical") return canonical;
  return existingDirectory([canonical, legacy]) || canonical;
}

function resolveProjectMaestroRoot(projectRoot, { prefer = "existing" } = {}) {
  const root = path.resolve(projectRoot);
  const canonical = path.join(root, CANONICAL_DIR_NAME);
  const legacy = path.join(root, LEGACY_DIR_NAME);
  if (prefer === "canonical") return canonical;
  const runtime = existingDirectory([path.join(canonical, "runtime"), path.join(legacy, "runtime")]);
  return runtime ? path.dirname(runtime) : existingDirectory([canonical, legacy]) || canonical;
}

module.exports = {
  CANONICAL_DIR_NAME,
  LEGACY_DIR_NAME,
  LEGACY_CONFIG_FILE_NAME,
  maestroHome,
  resolveMaestroRoot,
  resolveProjectMaestroRoot
};
