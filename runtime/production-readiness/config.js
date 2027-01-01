"use strict";
// .orquestrador/production-readiness.json: what this project needs to be ready, and what the mission may spend.
// Read from the user's checkout only, before any model runs. An unknown field is an error: a misspelt gate that is
// silently ignored would look like an approved one.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { CANONICAL_DIR_NAME } = require("../config/maestro-paths");
const { isDeniedCommand } = require("../governance/policy-enforcer");
const { GATES, ROLES, PROFILES, detectProfile } = require("./profiles");

const SKILL_ID = "production-readiness-loop";
const CONFIG_FILE = "production-readiness.json";
const SEVERITIES = Object.freeze(["critical", "high", "medium", "low"]);
const AUTONOMY = Object.freeze(["audit", "supervised", "autonomous"]);
const REVIEW_STRATEGIES = Object.freeze(["different-model", "different-provider"]);

const DEFAULTS = Object.freeze({
  budget: { maxProviderCalls: 40, maxDurationMinutes: 240, maxRounds: 5, maxCostUSD: null, maxTokens: null },
  limits: { maxRoundsWithoutProgress: 2, maxAttemptsPerItem: 2, maxCallsPerItem: 8 },
  severities: { blocking: ["critical", "high"], fix: ["critical", "high", "medium"] },
  // Paths whose change is hard to undo outside the repository: a person decides.
  security: { allowUnsandboxedChecks: false, protectedPaths: [],
    humanApprovalPaths: ["migrations/", "db/migrate/", ".github/workflows/", "deploy/", "infra/", "terraform/"] }
});

const invalid = reason => Object.assign(new Error(CONFIG_FILE + ": " + reason), { code: "READINESS_CONFIG_INVALID" });
const plain = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
function keys(value, allowed, where) {
  if (!plain(value)) throw invalid(where + " precisa ser um objeto.");
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw invalid("campo desconhecido em " + where + ": " + key.slice(0, 80));
  return value;
}
function integer(value, min, max, where) {
  if (!Number.isInteger(value) || value < min || value > max) throw invalid(where + " precisa ser um inteiro entre " + min + " e " + max + ".");
  return value;
}
function texts(value, where, { max = 30, chars = 400 } = {}) {
  if (!Array.isArray(value) || value.length > max || !value.every(item => typeof item === "string" && item.trim() && item.length <= chars))
    throw invalid(where + " precisa ser uma lista de até " + max + " textos.");
  return [...new Set(value.map(item => item.trim()))];
}
function paths(value, where) {
  const list = texts(value, where, { chars: 240 });
  if (list.some(item => path.isAbsolute(item) || item.split(/[\\/]/).includes(".."))) throw invalid(where + " aceita só caminhos relativos ao projeto.");
  return list.map(item => path.posix.normalize(item.replaceAll("\\", "/"))).map(item => item === "./" ? "." : item);
}
// Commands run without a shell, so an operator would become an argument: "a && b" would run only "a" and pass.
const shellOperator = command => /[;&|<>`\r\n]|\$\(/.test(command.replace(/"(?:\\"|[^"])*"|'[^']*'/g, ""));
// The scripts of another folder would run without being protected.
const otherPackage = command => /^(?:npm|pnpm|yarn|bun)\b/i.test(command) && /\s(?:--prefix|-C|--dir|--cwd|-w|--workspaces?|-ws|--filter|-F|-r|--recursive|workspaces?)(?:[=\s]|$)/.test(command.split(/\s--\s/)[0]);
function choice(value, allowed, where) {
  if (!allowed.includes(value)) throw invalid(where + " aceita: " + allowed.join(", ") + ".");
  return value;
}

function normalizeConfig(raw = {}, { project = {} } = {}) {
  keys(raw, ["version", "profile", "objective", "journeys", "businessRules", "references", "environments", "gates", "budget", "limits", "severities",
    "models", "review", "security", "git", "publish", "autonomy"], "configuração");
  if (raw.version !== undefined && raw.version !== 1) throw invalid("version precisa ser 1.");
  const profileId = choice(raw.profile ?? detectProfile(project), Object.keys(PROFILES), "profile");
  const profile = PROFILES[profileId];
  const scripts = plain(project.packageJson?.scripts) ? project.packageJson.scripts : {};
  const environments = texts(raw.environments ?? [], "environments", { chars: 60 });
  const custom = raw.gates === undefined ? {} : keys(raw.gates, Object.keys(plain(raw.gates) ? raw.gates : {}), "gates");
  const gates = [];
  for (const id of new Set([...Object.keys(GATES), ...Object.keys(custom)])) {
    if (!/^[a-z][a-z0-9-]{1,30}\.[a-z][a-z0-9-]{1,40}$/.test(id)) throw invalid("gate precisa de um id como produto.regra: " + id.slice(0, 80));
    const known = GATES[id], own = custom[id] === undefined ? {} : keys(custom[id], ["title", "required", "command", "timeoutMinutes", "external", "environment", "role"], "gates." + id);
    if (own.required !== undefined && typeof own.required !== "boolean") throw invalid("gates." + id + ".required precisa ser true ou false.");
    if (own.external !== undefined && typeof own.external !== "boolean") throw invalid("gates." + id + ".external precisa ser true ou false.");
    if (own.external && own.command) throw invalid("gates." + id + ": use command ou external, não os dois.");
    if (own.environment !== undefined && !environments.includes(own.environment)) throw invalid("gates." + id + ".environment não está em environments.");
    if (!known && !own.command && !own.external) throw invalid("gates." + id + " precisa de command ou external.");
    let command = null;
    if (own.command !== undefined) {
      [command] = texts([own.command], "gates." + id + ".command", { chars: 500 });
      if (isDeniedCommand(command)) throw invalid("gates." + id + ".command é proibido pela política do Maestro.");
      if (shellOperator(command)) throw invalid("gates." + id + ".command roda sem shell: junte comandos, redirecionamentos e pipes em um script do projeto.");
      if (otherPackage(command)) throw invalid("gates." + id + ".command: para verificar outro pacote, crie um script no package.json da raiz.");
    } else if (known && !own.external) {
      const script = known.scripts.find(name => typeof scripts[name] === "string");
      if (script) command = "npm run " + script;
    }
    gates.push(Object.freeze({ id, title: texts([own.title ?? known?.title ?? id], "gates." + id + ".title", { chars: 120 })[0],
      category: known?.category ?? id.split(".")[0], role: own.role === undefined ? known?.role ?? "qa" : choice(own.role, Object.keys(ROLES), "gates." + id + ".role"),
      required: own.required ?? (known ? profile.required.includes(id) : true), command, builtin: command || own.external ? null : known?.builtin ?? null,
      environment: own.environment ?? null, timeoutMs: integer(own.timeoutMinutes ?? 10, 1, 60, "gates." + id + ".timeoutMinutes") * 60000 }));
  }
  const budget = { ...DEFAULTS.budget, ...keys(raw.budget ?? {}, Object.keys(DEFAULTS.budget), "budget") };
  integer(budget.maxProviderCalls, 1, 500, "budget.maxProviderCalls");
  integer(budget.maxDurationMinutes, 1, 2880, "budget.maxDurationMinutes");
  integer(budget.maxRounds, 1, 20, "budget.maxRounds");
  if (budget.maxTokens !== null) integer(budget.maxTokens, 1000, 1e9, "budget.maxTokens");
  if (budget.maxCostUSD !== null && (!Number.isFinite(budget.maxCostUSD) || budget.maxCostUSD <= 0)) throw invalid("budget.maxCostUSD precisa ser maior que zero.");
  const limits = { ...DEFAULTS.limits, ...keys(raw.limits ?? {}, Object.keys(DEFAULTS.limits), "limits") };
  integer(limits.maxRoundsWithoutProgress, 1, 5, "limits.maxRoundsWithoutProgress");
  integer(limits.maxAttemptsPerItem, 1, 5, "limits.maxAttemptsPerItem");
  integer(limits.maxCallsPerItem, 3, 20, "limits.maxCallsPerItem");
  const severities = { ...DEFAULTS.severities, ...keys(raw.severities ?? {}, ["blocking", "fix"], "severities") };
  for (const key of ["blocking", "fix"]) severities[key] = texts(severities[key], "severities." + key).map(item => choice(item, SEVERITIES, "severities." + key));
  // Without this a project could declare itself ready while ignoring its own critical findings.
  if (!severities.blocking.includes("critical")) throw invalid("severities.blocking precisa incluir critical.");
  const models = keys(raw.models ?? {}, ["allowed", "denied", "fallbackProfiles"], "models");
  const model = list => { for (const item of list) if (!/^[a-z]+\/[A-Za-z0-9._:/-]{1,120}$/.test(item)) throw invalid("modelos usam o formato harness/modelo: " + item.slice(0, 80)); return list; };
  const security = { ...DEFAULTS.security, ...keys(raw.security ?? {}, Object.keys(DEFAULTS.security), "security") };
  if (typeof security.allowUnsandboxedChecks !== "boolean") throw invalid("security.allowUnsandboxedChecks precisa ser true ou false.");
  const git = keys(raw.git ?? {}, ["delivery"], "git");
  choice(git.delivery ?? "pending-review", ["pending-review"], "git.delivery");
  // Publishing needs its own approval; the field exists so that asking for it fails loudly.
  if (raw.publish !== undefined && raw.publish !== false) throw invalid("publish só aceita false: esta skill nunca publica.");
  const config = { version: 1, profile: profileId, profileTitle: profile.title, roles: [...profile.roles],
    objective: raw.objective === undefined ? null : texts([raw.objective], "objective", { chars: 800 })[0],
    journeys: texts(raw.journeys ?? [], "journeys"), businessRules: texts(raw.businessRules ?? [], "businessRules"),
    references: texts(raw.references ?? [], "references", { max: 20 }), environments, gates, budget, limits, severities,
    models: { allowed: model(texts(models.allowed ?? [], "models.allowed")), denied: model(texts(models.denied ?? [], "models.denied")),
      fallbackProfiles: texts(models.fallbackProfiles ?? [], "models.fallbackProfiles", { max: 5, chars: 64 }) },
    review: { strategy: choice(keys(raw.review ?? {}, ["strategy"], "review").strategy ?? "different-model", REVIEW_STRATEGIES, "review.strategy") },
    security: { ...security, protectedPaths: paths(security.protectedPaths, "security.protectedPaths"), humanApprovalPaths: paths(security.humanApprovalPaths, "security.humanApprovalPaths") },
    git: { delivery: "pending-review" }, publish: false, autonomy: choice(raw.autonomy ?? "autonomous", AUTONOMY, "autonomy") };
  return Object.freeze({ ...config, digest: crypto.createHash("sha256").update(JSON.stringify(config)).digest("hex") });
}

function readSmallJson(file) {
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info) return null;
  if (!info.isFile() || info.size > 1024 * 1024) throw invalid("arquivo ilegível: " + path.basename(file));
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { throw invalid("JSON inválido: " + path.basename(file)); }
}

function loadConfig(projectPath, project = {}) {
  const file = path.join(projectPath, CANONICAL_DIR_NAME, CONFIG_FILE);
  const packageJson = readSmallJson(path.join(projectPath, "package.json")) ?? {};
  const raw = readSmallJson(file);
  return { config: normalizeConfig(raw ?? {}, { project: { ...project, packageJson } }), source: raw ? CANONICAL_DIR_NAME + "/" + CONFIG_FILE : "padrão do perfil" };
}

// The roles that will run, checked against the project's policy before a single call is paid for.
function assertModels(config, profile) {
  const fail = (code, reason) => { throw Object.assign(new Error(reason), { code }); };
  const name = spec => spec.provider + "/" + spec.model;
  for (const spec of [profile.planner, profile.executor, profile.reviewer].filter(Boolean)) {
    if (config.models.denied.includes(name(spec)) || (config.models.allowed.length && !config.models.allowed.includes(name(spec))))
      fail("READINESS_MODEL_NOT_ALLOWED", name(spec) + " não é permitido pela configuração do projeto.");
  }
  if (!profile.reviewer) fail("INDEPENDENT_REVIEW_UNAVAILABLE", "A missão precisa de um revisor diferente do executor.");
  if (name(profile.reviewer) === name(profile.executor) ||
      (config.review.strategy === "different-provider" && profile.reviewer.provider === profile.executor.provider))
    fail("INDEPENDENT_REVIEW_UNAVAILABLE", "O revisor não é independente do executor (" + config.review.strategy + ").");
}

module.exports = { SKILL_ID, CONFIG_FILE, SEVERITIES, normalizeConfig, loadConfig, assertModels };
