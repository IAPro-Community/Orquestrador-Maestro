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
// Returns "retired", "preserved" (index intentionally kept), or "error" (unsafe state).
function retireMirror(root, backup, prefix) {
  const sync = require("../orquestrador/bin/sync-managed-skill");
  const file = path.join(root, sync.STATE_FILE);
  if (!/^\.[a-z-]+__skills$/.test(prefix) || !fs.existsSync(file)) return "preserved";
  let raw;
  try {
    if (fs.realpathSync(root) !== path.resolve(root) || fs.realpathSync(backup) !== path.resolve(backup)) return "preserved";
    const state = sync.readState(root);
    const entries = Object.entries(state.skills);
    raw = fs.readFileSync(file, "utf8");
    if (Object.keys(state).length !== 2 || !entries.length || raw !== JSON.stringify(state, null, 2) + "\n") return "preserved";
    // A missing backup tree is expected for a preserved/custom skill: it means uninstall did not back up that
    // skill, so it cannot safely retire the index. That is a deliberate preservation, not an I/O failure.
    for (const [name, entry] of entries) {
      if (entry.customized || Object.keys(entry).length !== 4 || !Number.isFinite(Date.parse(entry.updatedAt))) return "preserved";
      // A skill still in place keeps its index, even when an identical copy was backed up.
      if (fs.lstatSync(path.join(root, name), { throwIfNoEntry: false })) return "preserved";
      const backed = path.join(backup, prefix + "__" + name);
      if (!fs.existsSync(backed)) return "preserved";
      let backedHash;
      try { backedHash = sync.treeHash(backed); } catch { return "preserved"; }
      if (backedHash !== entry.installedTreeSha256) return "preserved";
    }
  } catch { return "preserved"; }
  try {
    fs.writeFileSync(path.join(backup, prefix + "__state.json"), raw, { flag: "wx", mode: 0o600 });
    if (!fs.lstatSync(file).isFile() || fs.readFileSync(file, "utf8") !== raw) return "error";
    fs.unlinkSync(file);
    return "retired";
  } catch { return "error"; }
}

// Which of these skills must stay in place on uninstall: the ones the user customized or edited, and the ones Maestro
// has no record of installing, unless Maestro is installed here and they are identical to a copy this package ships.
function mirrorsToKeep(root, packageRoot, names) {
  const sync = require("../orquestrador/bin/sync-managed-skill");
  let skills = {};
  try { skills = sync.readState(root).skills; } catch { /* unreadable index: only identical copies are removable */ }
  const hashOf = directory => { try { return sync.treeHash(directory); } catch { return null; } };
  const shipped = ["orquestrador/skills", "codex/skills", "skill-library/community-skills", "skill-library/codex-skills"];
  return names.filter(name => {
    const current = hashOf(path.join(root, name));
    if (!current) return true;
    const entry = skills[name];
    if (entry) return entry.customized || entry.installedTreeSha256 !== current;
    if (process.env.MAESTRO_CORE_PRESENT === "0") return true;
    return !shipped.some(dir => hashOf(path.join(packageRoot, dir, name)) === current);
  });
}

if (require.main === module) {
  try {
    const [command, root, ...profiles] = process.argv.slice(2);
    if (command === "write") writeState(root, profiles);
    else if (command === "roots") process.stdout.write(readRoots(root).join("\n"));
    else if (command === "retire-mirror" && profiles.length === 2) {
      const status = retireMirror(root, ...profiles);
      if (status === "error" || status === false) throw new Error("Mirror could not be retired without risking user data");
    }
    else if (command === "keep-mirrors" && profiles.length > 1) {
      process.stdout.write(mirrorsToKeep(root, profiles[0], profiles.slice(1)).map(name => name + "\n").join(""));
    }
    else throw new Error("Expected write or roots command");
  } catch (error) {
    console.error(`Install profiles: ${error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { PROFILE_ROOTS, STATE_FILE, validateState, writeState, readRoots, retireMirror, mirrorsToKeep };
