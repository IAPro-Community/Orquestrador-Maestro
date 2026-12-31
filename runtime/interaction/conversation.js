"use strict";
// What the next task may know about the previous ones: the request, the files and the outcome of the last three.
// Kept in <project>/.orquestrador (never versioned) and sent only to the planner. Never a transcript, plan or diff.
const fs = require("node:fs");
const { sessionFile, stageRecord } = require("./session-files");
const { ownsSession, headOf } = require("./session-base");
const { sanitizeDiagnostic } = require("../telemetry/diagnostic-sanitizer");

const MAX_TURNS = 3, MAX_CHARS = 1500, MAX_AGE_MS = 24 * 3600 * 1000;
const MAX_STATE_BYTES = 2 * 1024 * 1024;
const O_NOFOLLOW = fs.constants.O_NOFOLLOW || 0;
const fileOf = (projectPath, name) => sessionFile(projectPath, name + ".json");
const read = (projectPath, name) => {
  let fd;
  try {
    const file = fileOf(projectPath, name);
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > MAX_STATE_BYTES) return null;
    fd = fs.openSync(file, fs.constants.O_RDONLY | O_NOFOLLOW);
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_STATE_BYTES) return null;
    return JSON.parse(fs.readFileSync(fd, "utf8"));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
};
function write(projectPath, name, value) {
  const file = fileOf(projectPath, name);
  if (value === null) return fs.rmSync(file, { force: true });
  fs.renameSync(stageRecord(file, value), file);
}

const OUTCOMES = { applied: "aplicado no projeto", discarded: "descartado pelo usuário", pending: "pronto, ainda não aplicado", answered: "pergunta respondida", failed: "não concluído", undone: "desfeito pelo usuário" };

function validTurns(value) {
  if (!Array.isArray(value?.turns)) return [];
  return value.turns.filter((turn) => turn && typeof turn === "object" &&
    typeof turn.task === "string" && Number.isFinite(turn.at) &&
    Array.isArray(turn.files) && turn.files.every((file) => typeof file === "string")).slice(-MAX_TURNS);
}

// Classic mode keeps its original project files. Orchestrated conversations
// never consume another chat's pending worktree or send its recent prompts.
function forConversation(key) {
  if (key != null && !/^[0-9a-f]{64}$/.test(key)) throw new Error("Conversa inválida.");
  const history = key ? "conversation-" + key : "conversation";
  const pending = key ? "pending-" + key : "pending";

  function remember(projectPath, { task, files = [], outcome }, now = Date.now()) {
    const turns = validTurns(read(projectPath, history)).slice(-(MAX_TURNS - 1));
    const safeFiles = Array.isArray(files) ? files.filter((file) => typeof file === "string").slice(0, 12) : [];
    turns.push({ at: now, task: sanitizeDiagnostic(String(task)).slice(0, 400), files: safeFiles, outcome });
    write(projectPath, history, { turns });
  }
  function setLastOutcome(projectPath, outcome) {
    const turns = validTurns(read(projectPath, history));
    if (turns.length) { turns.at(-1).outcome = outcome; write(projectPath, history, { turns }); }
  }
  function recall(projectPath, now = Date.now()) {
    const turns = validTurns(read(projectPath, history)).filter(turn => now - turn.at < MAX_AGE_MS);
    const lines = turns.map(turn => "- Pedido: " + turn.task + (turn.files.length ? " | Arquivos: " + turn.files.join(", ") : "") + " | Resultado: " + (OUTCOMES[turn.outcome] || OUTCOMES.failed));
    while (lines.join("\n").length > MAX_CHARS) lines.shift();
    return lines.join("\n");
  }

  // A result waiting for a decision ("pedir ajuste", "decidir depois", failed tests that can be corrected).
  function getPending(projectPath) {
    const file = fileOf(projectPath, pending);
    if (!fs.existsSync(file)) return null;
    const p = read(projectPath, pending);
    if (!p || !Array.isArray(p.paths) || !p.paths.every(file => typeof file === "string") ||
        !Array.isArray(p.sessions) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(p.origin) || !ownsSession(projectPath, p) ||
        (p.resultHead !== undefined && p.resultHead !== headOf(p.workspace))) {
      throw Object.assign(new Error("Não foi possível validar a sessão pendente. Os arquivos foram preservados."), { code: "SESSION_INVALID_PENDING" });
    }
    return p;
  }
  // A record that can no longer be validated (its worktree was removed or changed). null when there is none.
  function brokenPending(projectPath) {
    try { getPending(projectPath); return null; }
    catch (error) {
      if (error.code !== "SESSION_INVALID_PENDING") throw error;
      const workspace = read(projectPath, pending)?.workspace;
      return { workspace: typeof workspace === "string" ? workspace : null };
    }
  }
  // Frees the project by renaming the record. No worktree, branch or file of the result is touched.
  function setAsidePending(projectPath) {
    if (!brokenPending(projectPath)) throw Object.assign(new Error("O resultado pendente é válido. Aplique ou descarte."), { code: "PENDING_VALID" });
    fs.renameSync(fileOf(projectPath, pending), fileOf(projectPath, pending + ".invalid-" + Date.now()));
  }
  const setPending = (projectPath, value) => write(projectPath, pending, value);

  return { key, remember, setLastOutcome, recall, getPending, brokenPending, setAsidePending, setPending };
}
module.exports = { ...forConversation(), forConversation, MAX_CHARS };
