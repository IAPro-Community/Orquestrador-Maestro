"use strict";
// Real model IDs per harness. "discovered" = the harness's own listing was executed now; "configured" = the harness has
// no listing command, so the IDs come from this file or <maestro root>/models.json and are only as good as the user's
// own entries. Nothing here asserts that an account may use a model: the model lock is what proves a run.
const fs = require("node:fs");
const path = require("node:path");
const { runProbe } = require("../providers/process-execution");
const { stripVTControlCharacters } = require("node:util");
const { resolveMaestroRoot } = require("../config/maestro-paths");

const CONFIGURED = Object.freeze({
  claude: ["claude-haiku-5-5", "claude-sonnet-5-6", "claude-opus-5-6", "claude-sonnet-5-5", "claude-opus-5-5"], // 5.5: kept for saved choices
  agy: ["gemini-4-neon-low", "gemini-4-neon-medium", "gemini-4-neon-high", "gemini-4-neon-xhigh"]
});
const HOMOLOGATED = Object.freeze({ "claude-haiku-5-5": "real", "gpt-6-luna": "real", "gemini-4-neon-medium": "simulated", "opencode/deepseek-v4.1-flash": "simulated" });

// Preference order inside each tier. Strong models plan, light ones edit: a weak plan wastes every call after it.
const TIERS = Object.freeze({
  strong: Object.freeze(["claude-opus-5-6", "gpt-6.3-astra", "gemini-4-neon-xhigh", "gemini-4-neon-high"]),
  medium: Object.freeze(["claude-sonnet-5-6", "gpt-6.2-sol", "gemini-4-neon-medium"]),
  light: Object.freeze(["claude-haiku-5-5", "gpt-6-luna", "opencode/deepseek-v4.1-flash", "gemini-4-neon-low"])
});
// Other versions of the same families keep their tier; anything else is unknown (null), never assumed strong or light.
function modelTier(id) {
  const name = String(id).split("/").at(-1);
  if (/^claude-opus-|^gpt-[\d.]+-astra$|^gemini-.+-x?high$/.test(name)) return "strong";
  if (/^claude-sonnet-|^gpt-[\d.]+-(?:sol|terra)$|^gemini-.+-medium$/.test(name)) return "medium";
  if (/^claude-haiku-|^gpt-[\d.]+-luna$|^gemini-.+-low$|-flash(?:-free)?$/.test(name)) return "light";
  return null;
}
// Tiers a role may receive automatically, best first. A model pinned by the user is not limited by this.
function roleTiers(role, simple = false) {
  if (role === "executor") return ["light", "medium"];
  return role === "reviewer" || simple ? ["medium", "strong"] : ["strong", "medium"];
}

const defaultRun = (bin, args) => runProbe(bin, args, {timeoutMs:30000, maxBytes:8*1024*1024});

const MAX_MODELS_JSON_BYTES = 256 * 1024;
const MAX_MODELS_PER_PROVIDER = 128;

function userConfigured(root) {
  try {
    const filePath = path.join(root, "models.json");
    const info = fs.lstatSync(filePath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_MODELS_JSON_BYTES) return {};
    const file = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return file && typeof file === "object" && !Array.isArray(file) ? file : {};
  } catch { return {}; }
}

async function discoverModels(provider, { run = defaultRun, root = resolveMaestroRoot(), prefix = [], major } = {}) {
  const entry = (id, source) => Object.freeze({ provider, id, source, homologation: HOMOLOGATED[id] || "none" });
  const rawExtra = userConfigured(root)[provider];
  const extra = Array.isArray(rawExtra) ? rawExtra.filter(id => typeof id === "string") : [];
  const configured = () => [...new Set([...(CONFIGURED[provider] || []), ...extra])].slice(0, MAX_MODELS_PER_PROVIDER).map(id => entry(id, "configured"));
  if (provider === "codex") {
    const result = await run(prefix[0] || "codex", [...prefix.slice(1), "debug", "models"]);
    try {
      const parsed = JSON.parse(result.stdout);
      if (!parsed || !Array.isArray(parsed.models)) throw new Error("models array required");
      const list = parsed.models
        .filter(model => model && model.visibility === "list" && typeof model.slug === "string")
        .map(model => model.slug);
      if (result.ok && list.length) return [...new Set(list.filter(id => typeof id === "string" && id.trim()))].slice(0, MAX_MODELS_PER_PROVIDER).map(id => entry(id, "discovered"));
    } catch { /* listing unavailable */ }
    return configured();
  }
  if (provider === "agy") {
    const result = await run(prefix[0] || "agy", [...prefix.slice(1), "models"]);
    // The CLI prints a progress message followed by tab-separated ID and label.
    const ids = stripVTControlCharacters(result.stdout || "").split("\n")
      .map(line => /^(gemini-[a-zA-Z0-9._-]+)\t\S/.exec(line.trim())?.[1]).filter(Boolean);
    return result.ok && ids.length ? [...new Set(ids)].slice(0, MAX_MODELS_PER_PROVIDER).map(id => entry(id, "discovered")) : configured();
  }
  if (provider === "opencode") {
    const result = await run(prefix[0] || "opencode", [...prefix.slice(1), "models", ...(major === 2 ? ["--standalone"] : [])]);
    const ids = String(result.stdout || "").split("\n").map(line => line.trim()).filter(line => /^[A-Za-z0-9._-]+\/[A-Za-z0-9._:+-]+$/.test(line));
    return result.ok && ids.length ? [...new Set(ids)].slice(0, MAX_MODELS_PER_PROVIDER).map(id => entry(id, "discovered")) : configured();
  }
  return configured();
}

module.exports = { discoverModels, CONFIGURED, TIERS, modelTier, roleTiers };
