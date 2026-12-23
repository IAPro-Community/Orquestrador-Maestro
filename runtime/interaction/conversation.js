"use strict";
// What the next task may know about the previous ones: the request, the files and the outcome of the last three.
// Kept in <project>/.orquestrador (never versioned) and sent only to the planner. Never a transcript, plan or diff.
const fs = require("node:fs");
const path = require("node:path");
const { sanitizeDiagnostic } = require("../telemetry/diagnostic-sanitizer");

const MAX_TURNS = 3, MAX_CHARS = 1500, MAX_AGE_MS = 24 * 3600 * 1000;
const fileOf = (projectPath, name) => path.join(projectPath, ".orquestrador", "runtime", name + ".json");
const read = (projectPath, name) => { try { return JSON.parse(fs.readFileSync(fileOf(projectPath, name), "utf8")); } catch { return null; } };
function write(projectPath, name, value) {
  const file = fileOf(projectPath, name);
  if (value === null) return fs.rmSync(file, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
}

const OUTCOMES = { applied: "aplicado no projeto", discarded: "descartado pelo usuário", pending: "pronto, ainda não aplicado", answered: "pergunta respondida", failed: "não concluído", undone: "desfeito pelo usuário" };

function remember(projectPath, { task, files = [], outcome }, now = Date.now()) {
  const turns = (read(projectPath, "conversation")?.turns || []).slice(-(MAX_TURNS - 1));
  turns.push({ at: now, task: sanitizeDiagnostic(String(task)).slice(0, 400), files: files.slice(0, 12), outcome });
  write(projectPath, "conversation", { turns });
}
function setLastOutcome(projectPath, outcome) {
  const turns = read(projectPath, "conversation")?.turns || [];
  if (turns.length) { turns.at(-1).outcome = outcome; write(projectPath, "conversation", { turns }); }
}
function recall(projectPath, now = Date.now()) {
  const turns = (read(projectPath, "conversation")?.turns || []).filter(turn => now - turn.at < MAX_AGE_MS);
  const lines = turns.map(turn => "- Pedido: " + turn.task + (turn.files.length ? " | Arquivos: " + turn.files.join(", ") : "") + " | Resultado: " + (OUTCOMES[turn.outcome] || OUTCOMES.failed));
  while (lines.join("\n").length > MAX_CHARS) lines.shift();
  return lines.join("\n");
}

// A result waiting for a decision ("pedir ajuste", "decidir depois", failed tests that can be corrected).
const getPending = projectPath => { const p = read(projectPath, "pending"); return p && fs.existsSync(String(p.workspace)) ? p : null; };
const setPending = (projectPath, value) => write(projectPath, "pending", value);

module.exports = { remember, setLastOutcome, recall, getPending, setPending, MAX_CHARS };
