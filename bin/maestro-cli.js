#!/usr/bin/env node
"use strict";
// `maestro-cli`: opens the Maestro environment (OMP as host UI when a compatible OMP exists, classic session otherwise).
// `orquestrador-maestro` keeps every existing command untouched.
const { spawn } = require("node:child_process");
const launcher = require("../cli/launcher");
const { doctor, format } = require("../cli/launcher/doctor");

const HELP = `maestro-cli — ambiente de desenvolvimento do Orquestrador Maestro

Uso:
  maestro-cli [opções do OMP]       Abre a TUI (OMP + extensão Maestro); sem OMP compatível, abre a sessão clássica
  maestro-cli chat [cliente]        Abre Codex, Claude ou OpenCode em cópia revisável (piloto Linux)
  maestro-cli orchestrate [tarefa]  Descobre os modelos e conduz um plano supervisionado sem exigir OMP
  maestro-cli orchestrate --configure [--conversation NOME]  Escolhe os modelos por conversa
  maestro-cli orchestrate --discover [tarefa]  Explica a escolha sem chamar modelos
  maestro-cli --version             Mostra a versão do pacote sem iniciar a interface
  maestro-cli doctor [--json]       Diagnostica OMP, Bun, harnesses, Nexus e perfis
  maestro-cli install [--dry-run]   Instala OMP e Bun fixados em diretório isolado (não altera instalação global)
  maestro-cli update                Reinstala as versões homologadas
  maestro-cli uninstall [--dry-run] Remove somente a instalação isolada criada por este launcher
  maestro-cli --classic [args]      Força a sessão interativa clássica (sem OMP)
  maestro-cli help                  Esta ajuda

Dentro da tela, escreva o que você quer e tecle Enter. Esc cancela. /orquestrar configura a conversa. /maestro abre o menu
(modelos, conta, modo, desfazer, detalhes).
Todos os comandos de \`orquestrador-maestro\` continuam disponíveis como antes.`;

function askYes(question) {
  const rl = require("node:readline").createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => rl.question(question, answer => { rl.close(); resolve(!/^\s*n/i.test(answer)); }));
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (command === "help" || command === "--help" || command === "-h") { console.log(HELP); return 0; }
  if (command === "--version") { console.log(require("../package.json").version); return 0; }
  // Help must be side-effect free, especially for install, update and uninstall.
  if (["install", "update", "uninstall"].includes(command) && rest.some(arg => arg === "--help" || arg === "-h")) {
    console.log(HELP);
    return 0;
  }
  if (command === "chat") return require("../cli/commands/chat").handleChatCommand(rest);
  if (command === "orchestrate") return require("../cli/commands/orchestrate").handleOrchestrateCommand(rest);
  if (command === "doctor") {
    const report = doctor();
    console.log(rest.includes("--json") ? JSON.stringify(report, null, 2) : format(report));
    return report.ok ? 0 : 1;
  }
  if (command === "install" || command === "update") {
    const result = launcher.install({ dryRun: rest.includes("--dry-run") });
    console.log(result.ok ? (result.dryRun ? "Plano (nada foi executado): " + JSON.stringify(result) : "Instalado em " + result.dir + " (OMP " + result.omp + ", Bun " + result.bun + ")") : "Falha (" + result.code + "): " + result.message);
    return result.ok ? 0 : 1;
  }
  if (command === "uninstall") {
    const result = launcher.uninstall({ dryRun: rest.includes("--dry-run") });
    if (result.nothingToRemove) {
      console.log("Nada a remover. Configurações e dados locais já estavam preservados em " + result.dir);
      return 0;
    }
    if (result.dryRun) {
      console.log("Plano (nada foi executado): " + (result.retained ? "remover OMP e Bun e preservar configurações e dados locais em " : "remover ") + result.dir);
      return 0;
    }
    if (result.ok && result.retained) {
      console.log("OMP e Bun removidos. Configurações e dados locais preservados para reinstalação em " + result.dir);
      return 0;
    }
    console.log(result.ok ? (result.removed ? "Removido: " + result.dir : "Nada a remover: " + result.dir) : "Falha (" + result.code + "): " + result.message);
    return result.ok ? 0 : 1;
  }
  if (command === "--classic") return launcher.fallback(rest);

  let omp = launcher.detectOmp();
  // First launch on a fresh machine: offer the pinned, isolated install instead of silently degrading.
  if (!omp.compatible && process.stdin.isTTY && process.stdout.isTTY && await askYes("A interface completa do Maestro ainda não está instalada (OMP " +
      launcher.compat.omp.tested + ", isolado, sem tocar no que você já tem). Instalar agora? [S/n] ")) {
    console.log("Instalando… (pode levar alguns minutos)");
    const result = launcher.install();
    if (result.ok) omp = launcher.detectOmp();
    else console.error("Falha na instalação (" + result.code + "): " + result.message);
  }
  if (!omp.compatible) {
    const seen = omp.tried.filter(entry => entry.found).map(entry => entry.kind + " " + entry.version).join(", ");
    console.error("OMP compatível não encontrado" + (seen ? " (" + seen + ")" : "") + ". Abrindo a sessão clássica; para a TUI completa: maestro-cli install");
    return launcher.fallback(argv);
  }
  if (omp.agentDir) launcher.seedHost(omp.agentDir);
  const native = launcher.resolveCommand(omp.command);
  const child = spawn(native.command, [...native.prefix, ...launcher.launchArgs(omp, argv)], {
    stdio: "inherit", shell: false, env: { ...process.env, ...(omp.agentDir ? { PI_CODING_AGENT_DIR: omp.agentDir } : {}) }
  });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
  return new Promise(resolve => { child.once("close", code => resolve(code ?? 1)); child.once("error", () => resolve(1)); });
}

main(process.argv.slice(2)).then(code => process.exit(code), error => { console.error(error.message); process.exit(1); });
