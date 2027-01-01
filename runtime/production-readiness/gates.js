"use strict";
// Runs the gates of one commit. A result is what a command answered or a file shows; no model takes part.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { VerificationEngine } = require("../verification/engine");
const { git } = require("../interaction/session-scope");
const { headOf } = require("../interaction/session-base");
const { failureTail } = require("../interaction/session-modes");
const { isSensitivePath } = require("../git/monitor");
const { parseShellCommand } = require("../verification/command-line");
const { checkInputNames } = require("../verification/input-integrity");

// High-precision formats only: a guess here would block a healthy project. It does not replace a dedicated scanner.
const SECRET = /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----|\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{60,}|glpat-[A-Za-z0-9_-]{20}|sk-ant-[A-Za-z0-9_-]{40,}|xox[baprs]-[A-Za-z0-9-]{20,}|AKIA[A-Z0-9]{16}|AIza[A-Za-z0-9_-]{35}|sk_live_[A-Za-z0-9]{20,})\b/;
const RUNBOOK = /(?:^|\/)(?:readme|runbook|operations?|deploy(?:ment)?|operacao|implantacao)[^/]*\.(?:md|rst|txt|adoc)$/i;

function tracked(workspace) { return git(workspace, "ls-files", "-z").split("\0").filter(Boolean); }
function readText(workspace, file) {
  const full = path.join(workspace, file), info = fs.lstatSync(full, { throwIfNoEntry: false });
  if (!info?.isFile() || info.size > 2 * 1024 * 1024) return "";
  const data = fs.readFileSync(full);
  return data.includes(0) ? "" : data.toString("utf8");
}

const BUILTINS = {
  secrets(workspace, projectPath) {
    const files = tracked(workspace).filter(file => SECRET.test(readText(workspace, file)));
    // Credential files never reach the copy, so they are read where the user keeps them. No agent can see or fix them.
    const hidden = projectPath ? tracked(projectPath).filter(file => isSensitivePath(file) && SECRET.test(readText(projectPath, file))) : [];
    if (hidden.length && !files.length) return { status: "failed", person: true, files: [], detail: "Segredo versionado em: " + hidden.slice(0, 10).join(", ") + ". Tire o arquivo do Git e troque a credencial." };
    return files.length ? { status: "failed", detail: "Possível segredo em: " + files.slice(0, 10).join(", "), files: files.slice(0, 10) }
      : { status: "passed", detail: "Nenhum formato conhecido de segredo nos arquivos versionados." };
  },
  runbook(workspace) {
    const files = tracked(workspace).filter(file => RUNBOOK.test(file));
    const text = files.map(file => readText(workspace, file)).join("\n");
    const missing = [[/(?:instal|executar|iniciar|rodar|\brun\b|\bstart\b|usage|\buso\b)/i, "como executar"],
      [/(?:rollback|revert|voltar|reverter|recupera|recover|restaur|restore|downgrade)/i, "como voltar atrás ou recuperar"]].filter(([pattern]) => !pattern.test(text)).map(([, name]) => name);
    return missing.length ? { status: "failed", detail: "A documentação não explica " + missing.join(" nem ") + ".", files: files.slice(0, 3) }
      : { status: "passed", detail: "Documentado em " + files.slice(0, 3).join(", ") + "." };
  }
};

// `node verify` runs verify or verify.js: a script needs no extension to be the proof.
const RUNNER = /^(?:node|tsx|bun|deno|(?:ba|z|da)?sh|python[\d.]*|ruby|perl|php)(?:\.exe)?$/i;
function runnerScript(command) {
  const [tool, ...rest] = parseShellCommand(command);
  if (!RUNNER.test(path.posix.basename(String(tool || "").replaceAll("\\", "/")))) return [];
  for (const [index, token] of rest.entries()) {
    if (/^(?:-e|-p|-pe|-c|--eval|--print)(?:=|$)/.test(token)) return []; // the program is in the command itself
    if (token.startsWith("-") || /^(?:-r|--require|--import|--loader|-m)$/.test(rest[index - 1] || "") || (index === 0 && ["run", "test"].includes(token))) continue;
    return /\.[a-z]+$/i.test(token) ? [token] : [token, token + ".js"];
  }
  return [];
}
// The scripts a package manager is asked for, whatever options come with them: every word that is the name of a script
// counts, because protecting one too many costs nothing.
function packageScripts(command, scripts = {}) {
  const [tool, ...rest] = parseShellCommand(command);
  if (!/^(?:npm|pnpm|yarn|bun)(?:\.cmd|\.exe)?$/i.test(path.posix.basename(String(tool || "").replaceAll("\\", "/")))) return [];
  return rest.map(word => word === "t" || word === "tst" ? "test" : word).filter(word => typeof scripts?.[word] === "string");
}
// Files a gate command names, and those its npm script names: the proof must not be edited by the work it judges.
function gateInputs(config, packageJson = {}) {
  const names = new Set();
  const read = (command, depth = 0) => {
    for (const part of String(command).split(/&&|\|\||;/)) {
      let inputs = [];
      try { inputs = [...checkInputNames(part.trim()), ...runnerScript(part.trim())]; } catch { /* an unreadable command names nothing */ }
      for (const file of inputs) names.add(path.posix.normalize(file.replaceAll("\\", "/")));
      // npm runs pre and post by itself, and a failure there fails the gate.
      if (depth < 4) for (const script of packageScripts(part.trim(), packageJson.scripts)) for (const name of ["pre" + script, script, "post" + script]) if (typeof packageJson.scripts?.[name] === "string") read(packageJson.scripts[name], depth + 1);
    }
  };
  for (const gate of config.gates) if (gate.command) read(gate.command);
  return [...names];
}

// attestations: { gateId: { head, by, note } } given by a person. Valid only for the commit they looked at.
async function runGates({ config, workspace, dependencyRoot, head, round, attestations = {}, signal, only, verifier = new VerificationEngine(), onGate = () => {}, deadline = Infinity }) {
  const selected = config.gates.filter(gate => (gate.required || gate.command || gate.builtin) && (!only || only.includes(gate.id)));
  const results = {}, start = headOf(workspace);
  const evaluate = async gate => {
    if (signal?.aborted) return;
    onGate(gate);
    const base = { id: gate.id, required: gate.required, head, round, at: new Date().toISOString() };
    if (gate.builtin) { results[gate.id] = { ...base, evidence: "builtin", ...BUILTINS[gate.builtin](workspace, dependencyRoot) }; return; }
    if (!gate.command) {
      const attested = attestations[gate.id];
      results[gate.id] = attested?.head === head && attested.requirement === requirementOf(gate)
        ? { ...base, evidence: "human", status: "attested", detail: "Confirmado por uma pessoa: " + attested.note }
        : { ...base, evidence: "none", status: "unproven", detail: "Sem verificação automática" + (gate.environment ? " em " + gate.environment : "") + "." };
      return;
    }
    const verification = await verifier.verify({ id: "gate-" + crypto.randomUUID(), runId: "readiness-" + round, cwd: workspace, dependencyRoot, interactive: true, signal, deadline,
      commands: [{ name: gate.id, command: gate.command, timeoutMs: gate.timeoutMs }], timeoutMs: gate.timeoutMs });
    const check = verification.checks[0];
    results[gate.id] = { ...base, evidence: "command", command: gate.command, exitCode: check?.exitCode ?? 1, durationMs: check?.durationMs ?? null,
      status: verification.status === "passed" ? "passed" : "failed", failureCode: check?.failureCode ?? null,
      detail: verification.status === "passed" ? "Comando terminou com código 0." : failureTail({ implement: { verification } }, 1500) };
  };
  // Files are read before any command runs, and no command finds what another one left: every result has to be about
  // this commit. That is also why they run one at a time.
  for (const gate of selected.filter(entry => entry.builtin)) await evaluate(gate);
  for (const gate of selected.filter(entry => !entry.builtin)) {
    await evaluate(gate);
    // Coverage, caches and build output serve neither the next gate nor the work of the next item.
    // Also what it staged or committed.
    if (gate.command) { git(workspace, "reset", "-q", "--hard", start); git(workspace, "clean", "-fdxq"); }
  }
  if (signal?.aborted) throw Object.assign(new Error("SESSION_CANCELLED"), { code: "SESSION_CANCELLED" });
  return results;
}

// What a person confirmed: this gate, in this environment. Another requirement needs another confirmation.
const requirementOf = gate => JSON.stringify([gate.id, gate.title, gate.environment ?? null]);
const approved = result => result?.status === "passed" || result?.status === "attested";
// A gate that had a proof and lost it. Losing an attestation because the code changed is not a regression.
const regressions = (before, after) => Object.keys(after).filter(id => before[id]?.status === "passed" && after[id].status === "failed");

module.exports = { runGates, gateInputs, requirementOf, approved, regressions };
