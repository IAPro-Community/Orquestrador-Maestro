"use strict";

const readline = require("node:readline");
const path = require("node:path");
const { parseRuntimeArgs, createRuntimeApplication } = require("../shared-context");
const { loadTaskProfile, executeTaskSession } = require("../../runtime/interaction/task-session");

const { sanitizeDiagnostic } = require("../../runtime/telemetry/diagnostic-sanitizer");

function safeText(value) {
  // Strip terminal escape/control sequences; keep normal tabs and newlines.
  return String(value || "").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
}
function printPlan(plan, log) {
  if (!plan) return log("Plano indisponível.");
  log("Objetivo: " + safeText(plan.objective));
  for (const [label, values] of [["Arquivos", plan.files], ["Restrições", plan.constraints], ["Aceite", plan.acceptanceCriteria]]) {
    log(label + ":");
    values.forEach(value => log("  - " + safeText(value)));
  }
}
function printDiff(result, log) {
  if (!result?.changes?.available) return log("Diff indisponível.");
  log(safeText(result.changes.patch || "(sem alterações)"));
  if (!result.changes.patchComplete) log("Atenção: diff parcial ou omitido por segurança.");
}
function printTests(result, log) {
  if (!result?.verification) return log("Validação não executada.");
  log("Testes: " + result.verification.status);
  for (const check of result.verification.checks || []) {
    log(safeText(check.name + " | exit " + check.exitCode + " | " + check.command));
    if (check.stdout) log(safeText(check.stdout));
    if (check.stderr) log(safeText(check.stderr));
  }
}
function printResult({ stage, result }, log) {
  const lock = result.modelLock;
  log(stage + " → " + result.run.status + " | Run: " + result.run.id);
  log("Modelo observado: " + (lock?.observed?.join(", ") || "não comprovado") +
    (lock?.verified ? " [confirmado]" : " [bloqueado]"));
  if (lock?.code) log(lock.code);
  if (typeof result.execution?.exitCode === "number") log("Saída do agente: " + result.execution.exitCode);
}
async function handleSessionCommand(args, { input = process.stdin, output = process.stdout, createApp = createRuntimeApplication } = {}) {
  if (args.includes("--help") || args.includes("-h")) {
    output.write("Uso: orquestrador-maestro session [--project-path PATH] [--profile-file JSON]\n");
    return 0;
  }
  const options = parseRuntimeArgs(args, ["--project-path", "--profile-file"]);
  if (options.values.length) throw new Error("Use session e descreva a tarefa dentro do terminal.");
  const profile = loadTaskProfile(options.profileFile);
  const log = message => output.write(String(message) + "\n");
  const rl = readline.createInterface({ input, output, terminal: Boolean(input.isTTY && output.isTTY) });
  const iterator = rl[Symbol.asyncIterator]();
  const ask = async text => {
    output.write(text);
    const line = await iterator.next();
    return line.done ? null : line.value.trim();
  };
  const controller = new AbortController();
  rl.on("SIGINT", () => { controller.abort(); rl.close(); });
  let exit = 1;
  const state = {};
  try {
    log("Maestro | Sessão local interativa");
    log("1. " + profile.id + " • " + profile.planner.model + " → " + profile.executor.model);
    const choice = await ask("Perfil [1, Enter confirma / sair]: ");
    if (choice === null || choice === "sair" || choice === "/exit") return 0;
    if (choice && choice !== "1") throw new Error("Perfil inválido.");
    const task = await ask("Tarefa: ");
    if (!task) return 0;
    log("A sessão usa HEAD em worktree própria; alterações locais não entram. Ferramentas/contas oficiais, sem fallback.");
    if ((await ask("Autoriza uma execução do Neon (pode usar cota contratada)? [sim/N]: ")) !== "sim") {
      log("BLOQUEADO: MODEL_USE_NOT_APPROVED"); return 1;
    }
    const app = await createApp(path.resolve(options.projectPath));
    let lastProgress = 0;
    const unsubscribe = app.subscribe(event => {
      if (event.type === "provider.started") { lastProgress = Date.now(); log("Agente iniciado; aguardando resposta..."); }
      if (event.type === "provider.output" && Date.now() - lastProgress >= 5000) {
        lastProgress = Date.now(); log("Agente em execução...");
      }
      if (event.type === "verification.started") log("Validar → Maestro executando verificações predefinidas...");
    });
    try {
      await executeTaskSession({ app, projectPath: path.resolve(options.projectPath), profile, task, state, approvedPlannerUse: true,
        signal: controller.signal, approvePlan: async (plan, commands) => {
          printPlan(plan, log);
          log("Verificações: " + commands.map(command => command.command).join(", "));
          return (await ask("Aprova plano e autoriza uma execução do DeepSeek (pode usar cota)? [sim/N]: ")) === "sim";
        },
        onStage: (stage, data) => {
          if (stage === "workspace") log("Worktree: " + data.workspace + " | " + data.branch);
          if (stage === "plan" || stage === "implement") log((stage === "plan" ? "Planejar" : "Implementar") +
            " → " + data.provider + " / " + data.model);
          if (stage === "result") printResult(data, log);
        }
      });
      exit = 0;
      log("CONCLUÍDO: plano aprovado, modelo comprovado e verificações passaram.");
    } catch (error) {
      log("BLOQUEADO: " + (error.code || "SESSION_ERROR") + " — " + safeText(sanitizeDiagnostic(error.message)));
    } finally { unsubscribe(); }
    if (state.implement) { printDiff(state.implement, log); printTests(state.implement, log); }
    if (state.workspace) log("Worktree preservada para revisão: " + state.workspace);
    for (;;) {
      const command = await ask("maestro> [/plan /diff /tests /exit] ");
      if (command === null || command === "/exit") break;
      if (command === "/plan") printPlan(state.planArtifact, log);
      else if (command === "/diff") printDiff(state.implement || state.plan, log);
      else if (command === "/tests") printTests(state.implement, log);
      else log("Comandos: /plan /diff /tests /exit");
    }
    return exit;
  } finally { rl.close(); }
}

module.exports = { handleSessionCommand };
