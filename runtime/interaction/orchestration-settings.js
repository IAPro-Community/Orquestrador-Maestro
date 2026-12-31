"use strict";
// Store choices only. No tasks, role approvals, transcripts or API keys.
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { resolveMaestroRoot } = require("../config/maestro-paths");

function conversationKey(projectPath, kind, id) {
  return createHash("sha256").update(JSON.stringify([path.resolve(projectPath), kind, id])).digest("hex");
}

function settingsFile(key, root) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error("Identificador de conversa inválido.");
  return path.join(root, "orchestration", key + ".json");
}

function normalizeSettings(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !["economy", "balanced", "deep"].includes(raw.preference)) throw new Error("Preferência inválida.");
  const settings = { preference: raw.preference };
  for (const role of ["planner", "executor", "reviewer"]) {
    if (raw[role] === undefined) continue;
    if (!raw[role] || typeof raw[role] !== "object" || Array.isArray(raw[role])) throw new Error("Perfil de papel inválido.");
    const { provider, model } = raw[role];
    require("./orchestrator-discovery").assertRole(role, { provider, model });
    settings[role] = { provider, model };
  }
  if (settings.reviewer) {
    if (!["auto", "always"].includes(raw.review)) throw new Error("Frequência de revisão inválida.");
    settings.review = raw.review;
  }
  if (raw.accounts) {
    if (typeof raw.accounts !== "object" || Array.isArray(raw.accounts)) throw new Error("Contas inválidas para a conversa.");
    settings.accounts = {};
    for (const [provider, ref] of Object.entries(raw.accounts)) {
      if (typeof ref !== "string") throw new Error("Conta inválida para a conversa.");
      const parsed = require("../accounts/nexus").parseAccountRef(ref);
      if (parsed.provider !== provider || parsed.balanced || ref !== ref.trim()) throw new Error("Conta inválida para a conversa.");
      settings.accounts[provider] = ref;
    }
  }
  return settings;
}

const MAX_SETTINGS_BYTES = 64 * 1024;
function readSettings(key, root = resolveMaestroRoot()) {
  try {
    const file = settingsFile(key, root);
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_SETTINGS_BYTES) throw new Error("unsafe settings file");
    return normalizeSettings(JSON.parse(fs.readFileSync(file, "utf8")));
  }
  catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error("Configuração da conversa inválida. Abra /orquestrar e refaça a escolha.");
  }
}

function saveSettings(key, raw, root = resolveMaestroRoot()) {
  const file = settingsFile(key, root);
  if (raw === null) { fs.rmSync(file, { force: true }); return null; }
  const settings = normalizeSettings(raw);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + "." + randomUUID();
  try {
    fs.writeFileSync(tmp, JSON.stringify(settings), { mode: 0o600, flag: "wx" });
    try {
      const existing = fs.lstatSync(file);
      if (!existing.isFile() || existing.isSymbolicLink()) throw new Error("unsafe settings target");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    fs.renameSync(tmp, file);
  } finally { fs.rmSync(tmp, { force: true }); }
  return settings;
}

module.exports = { conversationKey, readSettings, saveSettings };
