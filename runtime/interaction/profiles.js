"use strict";
// Where session profiles live and which one (and which mode) is active. User profiles are plain JSON files in
// <maestro root>/profiles; shipped examples sit next to this module. Every profile passes loadTaskProfile.
const fs = require("node:fs");
const path = require("node:path");
const { resolveMaestroRoot } = require("../config/maestro-paths");
const { loadTaskProfile, blocked } = require("./task-session");
const { USER_MODES } = require("./session-modes");
const { parseAccountRef } = require("../accounts/nexus");

const EXAMPLES = path.join(__dirname, "profiles");
const ID = /^[a-z0-9-]{1,64}$/;
const BUILTIN = "neon-deepseek";

function dirs(root) { return { examples: EXAMPLES, user: path.join(root, "profiles") }; }
function files(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && !entry.isSymbolicLink() && /^[a-z0-9-]{1,64}\.json$/.test(entry.name))
      .map((entry) => entry.name)
      .sort();
  } catch { return []; }
}

function describe(profile) {
  const role = spec => spec ? spec.provider + "/" + spec.model + (spec.account ? " @" + spec.account : "") : null;
  return { id: profile.id, version: profile.version ?? 1, planner: role(profile.planner), executor: role(profile.executor),
    reviewer: role(profile.reviewer), review: profile.reviewer ? profile.review ?? "auto" : null };
}

function listProfiles({ root = resolveMaestroRoot() } = {}) {
  const found = new Map();
  const add = (source, dir, file) => {
    const id = file.slice(0, -5);
    if (id === BUILTIN) return; // Match getProfile even if an old user file shadows the reserved name.
    try { found.set(id, { id, source, ...describe(loadTaskProfile(path.join(dir, file))) }); }
    catch (error) { found.set(id, { id, source, invalid: error.code || "PROFILE_INVALID", message: String(error.message).slice(0, 160) }); }
  };
  found.set(BUILTIN, { id: BUILTIN, source: "builtin", ...describe(loadTaskProfile()) });
  for (const file of files(EXAMPLES)) add("example", EXAMPLES, file);
  for (const file of files(dirs(root).user)) add("user", dirs(root).user, file); // a user file overrides an example of the same id
  return [...found.values()];
}

function getProfile(id, { root = resolveMaestroRoot() } = {}) {
  if (!ID.test(String(id))) throw blocked("PROFILE_NOT_FOUND", "Perfil inválido: " + id);
  if (id === BUILTIN) return loadTaskProfile();
  for (const dir of [dirs(root).user, EXAMPLES]) {
    const file = path.join(dir, id + ".json");
    if (fs.existsSync(file)) return loadTaskProfile(file);
  }
  throw blocked("PROFILE_NOT_FOUND", "Perfil não encontrado: " + id);
}

// Validation happens before anything touches disk; an existing user file is never overwritten silently.
function saveProfile(raw, { root = resolveMaestroRoot(), overwrite = false } = {}) {
  const dir = dirs(root).user;
  fs.mkdirSync(dir, { recursive: true });
  const probe = path.join(dir, ".validate-" + process.pid + ".json");
  fs.writeFileSync(probe, JSON.stringify(raw));
  let profile;
  try { profile = loadTaskProfile(probe); } finally { fs.rmSync(probe, { force: true }); }
  if (profile.id === BUILTIN) throw blocked("PROFILE_RESERVED", "Nome reservado ao perfil integrado " + BUILTIN + ". Escolha outro nome.");
  const target = path.join(dir, profile.id + ".json");
  if (fs.existsSync(target)) {
    const existing = fs.lstatSync(target);
    if (!existing.isFile() || existing.isSymbolicLink()) throw blocked("PROFILE_PATH_UNSAFE", "Perfil existente não é um arquivo regular.");
    if (!overwrite) throw blocked("PROFILE_EXISTS", "Já existe um perfil " + profile.id + ".");
  }
  fs.writeFileSync(target, JSON.stringify(raw, null, 2) + "\n");
  return profile;
}

function statePath(root) { return path.join(root, "interaction-state.json"); }
function readState(root) {
  try {
    const file = statePath(root);
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 64 * 1024) return {};
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; } // first run
}
function getActive({ root = resolveMaestroRoot() } = {}) {
  const saved = readState(root);
  const profile = typeof saved.profile === "string" && ID.test(saved.profile) ? saved.profile : BUILTIN;
  const mode = USER_MODES.includes(saved.mode) ? saved.mode : "maestro";
  // Preferred account per harness, used by roles that do not name one themselves.
  const accounts = {};
  const savedAccounts = saved.accounts && typeof saved.accounts === "object" && !Array.isArray(saved.accounts) ? saved.accounts : {};
  for (const [provider, ref] of Object.entries(savedAccounts)) { try { if (typeof ref === "string" && parseAccountRef(ref).provider === provider) accounts[provider] = ref; } catch { /* ignored */ } }
  return { profile, mode, ...(Object.keys(accounts).length ? { accounts } : {}) };
}
function setActive(change, { root = resolveMaestroRoot() } = {}) {
  // Only what was chosen is stored: a default profile must never be saved as if the user had picked it.
  const next = { ...readState(root), ...change };
  if (change.mode !== undefined && !USER_MODES.includes(change.mode)) throw blocked("MODE_UNSUPPORTED", "Modo desconhecido: " + change.mode);
  if (change.profile !== undefined) getProfile(change.profile, { root }); // must exist and validate
  const changedAccounts = change.accounts && typeof change.accounts === "object" && !Array.isArray(change.accounts) ? change.accounts : {};
  for (const [provider, ref] of Object.entries(changedAccounts)) {
    if (typeof ref !== "string" || parseAccountRef(ref).provider !== provider) throw blocked("ACCOUNT_PROVIDER_MISMATCH", "Conta de outro programa: " + ref);
  }
  if (change.accounts) next.accounts = { ...getActive({ root }).accounts, ...changedAccounts };
  fs.mkdirSync(root, { recursive: true });
  const target = statePath(root);
  try {
    const existing = fs.lstatSync(target);
    if (!existing.isFile() || existing.isSymbolicLink()) throw blocked("STATE_PATH_UNSAFE", "Estado de interação existente não é um arquivo regular.");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  fs.writeFileSync(target, JSON.stringify(next, null, 2) + "\n");
  return getActive({ root });
}

module.exports = { BUILTIN, describe, listProfiles, getProfile, saveProfile, getActive, setActive };
