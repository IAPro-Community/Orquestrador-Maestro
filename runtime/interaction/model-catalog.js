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
  claude: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"],
  agy: ["gemini-4-neon-low", "gemini-4-neon-medium", "gemini-4-neon-high", "gemini-4-neon-xhigh"]
});
const HOMOLOGATED = Object.freeze({ "claude-haiku-5-5": "real", "gpt-6-luna": "real", "gemini-4-neon-medium": "simulated", "opencode/deepseek-v4.1-flash": "simulated" });

const defaultRun = (bin, args) => runProbe(bin, args, {timeoutMs:30000, maxBytes:8*1024*1024});

function userConfigured(root) {
  try { const file = JSON.parse(fs.readFileSync(path.join(root, "models.json"), "utf8")); return file && typeof file === "object" ? file : {}; } catch { return {}; }
}

async function discoverModels(provider, { run = defaultRun, root = resolveMaestroRoot(), prefix = [], major } = {}) {
  const entry = (id, source) => Object.freeze({ provider, id, source, homologation: HOMOLOGATED[id] || "none" });
  const extra = userConfigured(root)[provider];
  const configured = () => [...new Set([...(CONFIGURED[provider] || []), ...(Array.isArray(extra) ? extra.filter(id => typeof id === "string") : [])])].map(id => entry(id, "configured"));
  if (provider === "codex") {
    const result = await run(prefix[0] || "codex", [...prefix.slice(1), "debug", "models"]);
    try {
      const list = JSON.parse(result.stdout).models.filter(model => model.visibility === "list").map(model => model.slug);
      if (result.ok && list.length) return list.map(id => entry(id, "discovered"));
    } catch { /* listing unavailable */ }
    return configured();
  }
  if (provider === "agy") {
    const result = await run(prefix[0] || "agy", [...prefix.slice(1), "models"]);
    // The CLI prints a progress message followed by tab-separated ID and label.
    const ids = stripVTControlCharacters(result.stdout || "").split("\n")
      .map(line => /^(gemini-[a-zA-Z0-9._-]+)\t\S/.exec(line.trim())?.[1]).filter(Boolean);
    return result.ok && ids.length ? [...new Set(ids)].map(id => entry(id, "discovered")) : configured();
  }
  if (provider === "opencode") {
    const result = await run(prefix[0] || "opencode", [...prefix.slice(1), "models", ...(major === 2 ? ["--standalone"] : [])]);
    const ids = result.stdout.split("\n").map(line => line.trim()).filter(line => /^[A-Za-z0-9._-]+\/[A-Za-z0-9._:+-]+$/.test(line));
    return result.ok && ids.length ? ids.map(id => entry(id, "discovered")) : configured();
  }
  return configured();
}

module.exports = { discoverModels, CONFIGURED };
