"use strict";
// `codex exec --json` never reports the model that ran, but Codex records it in the session record of the very
// thread it just executed (turn_context.model). This reader opens exactly one file: that thread's rollout, inside
// the Codex home of the account used. It never lists or opens auth/config files and never returns message content.
const fs = require("node:fs");
const path = require("node:path");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BYTES = 16 * 1024 * 1024;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function insideOf(root, target) {
  const rel = path.relative(root, target);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

function findRollout(home, threadId, { nexusHome } = {}) {
  if (!path.isAbsolute(home) || home.includes("\0") || !UUID.test(threadId)) return null;
  let realHome, sessions;
  try { realHome = fs.realpathSync(home); sessions = fs.realpathSync(path.join(home, "sessions")); } catch { return null; }
  if (!insideOf(realHome, sessions)) {
    // Nexus may link the profile's sessions to the real user's shared Codex history.
    // Compare the resolved target to the literal expected path so redirected roots fail closed.
    if (!nexusHome || !path.isAbsolute(nexusHome)) return null;
    try {
      if (sessions !== path.join(fs.realpathSync(nexusHome), ".codex", "sessions")) return null;
    } catch { return null; }
  }
  const names = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  const wanted = new RegExp("^rollout-\\d{4}-\\d{2}-\\d{2}T[\\d-]+-" + threadId + "\\.jsonl$");
  for (const year of names(sessions).filter(e => e.isDirectory() && /^\d{4}$/.test(e.name))) {
    for (const month of names(path.join(sessions, year.name)).filter(e => e.isDirectory() && /^\d{2}$/.test(e.name))) {
      for (const day of names(path.join(sessions, year.name, month.name)).filter(e => e.isDirectory() && /^\d{2}$/.test(e.name))) {
        const dir = path.join(sessions, year.name, month.name, day.name);
        const hit = names(dir).find(e => e.isFile() && wanted.test(e.name));
        if (hit) {
          const file = path.join(dir, hit.name);
          // A symlink could point at an unrelated file: only a regular file inside sessions counts.
          const real = fs.realpathSync(file);
          return insideOf(sessions, real) && fs.lstatSync(file).isFile() ? real : null;
        }
      }
    }
  }
  return null;
}

// Returns { threadId, models: string[], turns } or null. Message text and tool output are never kept.
function readSessionModels(file, threadId) {
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > MAX_BYTES) return null;
  const models = new Set();
  let turns = 0, metaId = null;
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (entry.type === "session_meta") metaId = entry.payload?.id ?? null;
    else if (entry.type === "turn_context") {
      turns++;
      const model = entry.payload?.model;
      if (typeof model === "string" && MODEL_ID.test(model)) models.add(model); else models.add("<unreadable>");
    }
  }
  if (metaId !== threadId) return null;
  return { threadId, models: [...models].sort(), turns };
}

async function observeFromSessionRecord(home, threadId, { attempts = 10, delayMs = 200, nexusHome } = {}) {
  for (let i = 0; i < attempts; i++) {
    const file = findRollout(home, threadId, { nexusHome });
    if (file) { const record = readSessionModels(file, threadId); if (record && record.turns > 0) return record; }
    await sleep(delayMs);
  }
  return null;
}

module.exports = { observeFromSessionRecord, findRollout, readSessionModels, UUID };
