"use strict";
// First launch without a saved choice: build a working profile from what is installed, so a newcomer never has to
// know about harnesses, models or accounts. A strong model plans and a light one edits; an
// account is pinned explicitly (never :balance, which stays an opt-in); without Nexus the harness's own login is used.
const fs = require("node:fs");
const path = require("node:path");
const { resolveMaestroRoot } = require("../config/maestro-paths");
const { detectExecutable } = require("../providers/process-execution");
const { createNexusAccounts } = require("../accounts/nexus");
const profiles = require("./profiles");

const AUTO_ID = "auto";
// Strong planner + light executor per harness, in order of preference.
const CANDIDATES = Object.freeze([
  Object.freeze({ provider: "claude", planner: "claude-opus-5-6", executor: "claude-haiku-5-5", label: "Claude Opus planeja, Haiku edita" }),
  Object.freeze({ provider: "codex", planner: "gpt-6.3-astra", executor: "gpt-6-luna", label: "Codex Astra planeja, Luna edita" })
]);

async function nexusAccounts(nexus) {
  try { return (await nexus.detect()).installed ? await nexus.list() : null; } catch { return null; }
}

// Pure choice, for tests: installed harness names + sanitized Nexus accounts (or null) → profile or null.
function chooseProfile(installed, accounts) {
  for (const candidate of CANDIDATES) {
    if (!installed.includes(candidate.provider)) continue;
    const own = accounts ? accounts.filter(a => a.provider === candidate.provider) : [];
    const usable = own.find(a => a.authenticated && a.eligible) || own.find(a => a.authenticated && a.reason === "UNKNOWN_QUOTA");
    // Nexus knows this harness but none of its accounts can run now: try the next harness instead.
    if (own.length && !usable) continue;
    const account = usable ? candidate.provider + ":" + usable.profile : null;
    const role = model => ({ provider: candidate.provider, model, ...(account ? { account } : {}) });
    return { raw: { version: 2, id: AUTO_ID, planner: role(candidate.planner), executor: role(candidate.executor),
      limits: { planMaxTurns: 6, implementMaxTurns: 16, timeoutMs: 600000 } },
      summary: candidate.label + (account ? " · conta " + account : " · login do próprio " + candidate.provider) };
  }
  return null;
}

async function ensureFirstRun({ root = resolveMaestroRoot(), detect = detectExecutable, nexus = createNexusAccounts() } = {}) {
  // A profile was chosen before. A saved mode or account alone does not count.
  try { if (JSON.parse(fs.readFileSync(path.join(root, "interaction-state.json"), "utf8")).profile) return { created: false }; } catch { /* first run */ }
  const installed = [];
  for (const { provider } of CANDIDATES) {
    if ((await detect({ executable: provider, providerId: provider })).installed) installed.push(provider);
  }
  const choice = chooseProfile(installed, await nexusAccounts(nexus));
  if (!choice) return { created: false, reason: "nenhum harness utilizável encontrado. Instale o Claude Code (`npm i -g @anthropic-ai/claude-code`) e faça login com `claude`." };
  profiles.saveProfile(choice.raw, { root, overwrite: true });
  const { provider, account } = choice.raw.planner;
  profiles.setActive({ profile: AUTO_ID, mode: "maestro", ...(account ? { accounts: { [provider]: account } } : {}) }, { root });
  return { created: true, profile: AUTO_ID, summary: choice.summary };
}

module.exports = { AUTO_ID, CANDIDATES, chooseProfile, ensureFirstRun };
