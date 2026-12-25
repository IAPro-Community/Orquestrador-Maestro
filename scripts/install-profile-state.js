"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Symbolic IDs keep installation metadata portable and free of home paths.
const PROFILE_ROOTS = Object.freeze({
  codex: ".codex",
  opencode: ".opencode",
  "opencode-global": ".config/opencode",
  claude: ".claude",
  cursor: ".cursor",
  gemini: ".gemini",
  windsurf: ".windsurf",
  "windsurf-global": ".codeium/windsurf/memories",
  antigravity: ".antigravity",
  "ai-standards": ".ai-standards",
  mimo: ".mimo",
  kimi: ".kimi-code",
  grok: ".grok",
  "antigravity-home": "antigravity-rules.json"
});
const STATE_FILE = "INSTALL_PROFILES.json";

function validateState(state) {
  if (state?.version !== 1 || !Array.isArray(state.profiles) ||
      state.profiles.some(id => typeof id !== "string" || !Object.hasOwn(PROFILE_ROOTS, id)) ||
      new Set(state.profiles).size !== state.profiles.length) {
    throw new Error("Invalid install profile metadata");
  }
  return state;
}

function writeState(root, profiles) {
  const state = validateState({ version: 1, profiles });
  fs.writeFileSync(path.join(root, STATE_FILE), `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

function readRoots(root) {
  const state = validateState(JSON.parse(fs.readFileSync(path.join(root, STATE_FILE), "utf8")));
  return state.profiles.map(id => PROFILE_ROOTS[id]);
}

// Leave an index in place unless this uninstall backed up every tree it
// describes, byte for byte. Unknown formats and user metadata are preserved.
function retireMirror(root, backup, prefix) {
  const sync = require("../orquestrador/bin/sync-managed-skill");
  const file = path.join(root, sync.STATE_FILE);
  if (!/^\.[a-z-]+__skills$/.test(prefix) || !fs.existsSync(file)) return false;
  let raw;
  try {
    if (fs.realpathSync(root) !== path.resolve(root) || fs.realpathSync(backup) !== path.resolve(backup)) return false;
    const state = sync.readState(root);
    const entries = Object.entries(state.skills);
    raw = fs.readFileSync(file, "utf8");
    if (Object.keys(state).length !== 2 || !entries.length || raw !== JSON.stringify(state, null, 2) + "\n") return false;
    for (const [name, entry] of entries) {
      if (entry.customized || Object.keys(entry).length !== 4 || !Number.isFinite(Date.parse(entry.updatedAt)) ||
          fs.lstatSync(path.join(root, name), { throwIfNoEntry: false })) return false;
      if (sync.treeHash(path.join(backup, prefix + "__" + name)) !== entry.installedTreeSha256) return false;
    }
  } catch { return false; }
  fs.writeFileSync(path.join(backup, prefix + "__state.json"), raw, { flag: "wx", mode: 0o600 });
  if (!fs.lstatSync(file).isFile() || fs.readFileSync(file, "utf8") !== raw) return false;
  fs.unlinkSync(file);
  return true;
}

if (require.main === module) {
  try {
    const [command, root, ...profiles] = process.argv.slice(2);
    if (command === "write") writeState(root, profiles);
    else if (command === "roots") process.stdout.write(readRoots(root).join("\n"));
    else if (command === "retire-mirror" && profiles.length === 2) retireMirror(root, ...profiles);
    else throw new Error("Expected write or roots command");
  } catch (error) {
    console.error(`Install profiles: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { PROFILE_ROOTS, STATE_FILE, validateState, writeState, readRoots };
