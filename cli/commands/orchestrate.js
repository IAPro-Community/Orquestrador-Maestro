"use strict";

const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { parseRuntimeArgs, createRuntimeApplication } = require("../shared-context");
const { hint } = require("../extensions/omp/hints.cjs");
const { loadTaskProfile, loadProfileV2 } = require("../../runtime/interaction/task-session");
const { getProfile } = require("../../runtime/interaction/profiles");
const { discoverOrchestration, assertOrchestrationRoles } = require("../../runtime/interaction/orchestrator-discovery");
const { inspectProject, describeProject } = require("../../runtime/interaction/project-brief");
const { runMode } = require("../../runtime/interaction/session-modes");
const { projectIdForPath } = require("../../runtime/application/maestro-application");
const { git } = require("../../runtime/interaction/session-scope");
const { sameRealPath } = require("../../runtime/path-identity");
const { lockProject, dropRun, recordPending, settleResult } = require("../../runtime/interaction/result-lifecycle");
const { forConversation } = require("../../runtime/interaction/conversation");
const { conversationKey, readSettings, saveSettings } = require("../../runtime/interaction/orchestration-settings");

const usage = `Uso: orquestrador-maestro orchestrate [--project-path PATH] [--profile ID | --profile-file JSON | --preference economy|balanced|deep] [--benchmark-evidence PATH] [tarefa]
  --conversation NOME   Isola escolhas, contexto e pendência neste projeto. Sem nome, usa a conversa padrão do terminal.
  --configure           Abre a seleção de modelos desta conversa sem iniciar uma tarefa.
  --discover [--json]   Lista ferramentas e recomenda papéis sem chamar modelos ou salvar um perfil.
  --benchmark-evidence  Usa relatórios sanitizados do Benchmark Harness como evidência de roteamento.
  --skill production-readiness-loop [--mission ID] [--status [--json]]
                        Conduz o projeto até a prontidão para produção, com gates e limites de .orquestrador/production-readiness.json.
  --review              Reabre o resultado pendente desta conversa sem chamar modelos.
Sem perfil, a sugestão é recalculada para a tarefa. Aprove cada plano antes da edição e confira o diff antes de aplicar.`;
const clean = value => String(value ?? "").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");
const roles = [["planner", "Planejador"], ["executor", "Executor"], ["reviewer", "Revisor"]];
const stages = { plan: "Planejar", implement: "Executar", review: "Revisar" };

function explainBlock(code, log, provider) {
  const safeCode = /^[A-Z][A-Z0-9_]{0,90}$/.test(code || "") ? code : "SESSION_ERROR";
  const { what, action } = hint(safeCode, { provider });
  log("Bloqueado • " + safeCode + " • " + what + " " + action);
  return 1;
}

function showPlan(plan, commands, log) {
  log("Plano • " + plan.objective);
  if (plan.failureEvidence) log("Diagnóstico que seguirá com o plano de correção (" + plan.failureEvidence.kind + ")\n" + plan.failureEvidence.excerpt);
  for (const [label, values] of [["Arquivos", plan.files], ["Criar", plan.create], ["Testes editáveis", plan.tests],
    ["Restrições", plan.constraints], ["Aceite", plan.acceptanceCriteria]]) {
    if (values?.length) log(label + ": " + values.join(" | "));
  }
  if (plan.steps?.length > 1) for (const step of plan.steps) log("  - " + step.objective + " → " + step.files.join(", "));
  if (commands.length && !require("../../runtime/verification/session-command").isolationTool())
    log("Sem isolamento de scripts. Só autorize testes se confiar no projeto.");
  log("Verificações: " + (commands.map(c => c.command).join(", ") || "sem testes configurados"));
}

async function review(projectPath, pending, ask, log, history, resume) {
  const result = await settleResult(projectPath, pending, async view => {
    log(view.failed ? "Testes falharam. Aplicação bloqueada." : view.verified ? "Verificações passaram." : "SEM VERIFICAÇÃO. Revise antes de aplicar.");
    if (view.testsChanged) log("O resultado também altera testes.");
    log(view.patch);
    if (view.patchTruncated) log("Diff grande, binário ou fora de UTF-8. Aplicação bloqueada. Peça uma alteração menor.");
    if (view.reviewMissing) log("Este projeto passou a exigir revisão independente nesta mudança. Aplicação bloqueada. Descarte e refaça com um revisor, ou mude a regra do projeto.");
    const stopped = view.failed || view.patchTruncated || view.reviewMissing;
    const action = await ask(stopped ? "Descartar? [descartar/Enter adia] " : "Decisão [aplicar/descartar/Enter adia] ");
    if (action === "descartar") return "discard";
    return !stopped && action === "aplicar" ? "apply" : "later";
  }, history);
  if (result.kept) log("Cópia editada depois do resultado. As edições extras não foram aplicadas e continuam em " + result.kept.join(", "));
  if (result.ok) log("Aplicado ao projeto.");
  else if (result.code === "APPLY_DECLINED") log("Resultado descartado.");
  else if (result.code === "APPLY_NOTHING") log("Sem alterações para aplicar.");
  else {
    log(result.code + " • Resultado preservado. Retome com " + resume + ".");
    if (result.code !== "APPLY_PENDING") return 1;
  }
  return 0;
}

async function configure(key, initial, discover, ask, log) {
  const { editSettings, settingLines } = await import("../orchestration-menu.mjs");
  const select = async ({ title, lines = [], options }) => {
    log([title, ...lines, ...options.map((o, i) => "  " + (i + 1) + ". " + o.label)].join("\n"));
    for (;;) {
      const answer = await ask("Número da opção · Enter cancela: ");
      if (!answer) return;
      const option = options[Number(answer) - 1];
      if (option) return option.key;
      log("Escolha um número da lista.");
    }
  };
  const account = async () => {
    const nexus = require("../../runtime/accounts/nexus").createNexusAccounts();
    const accounts = (await nexus.detect()).installed ? await nexus.list() : [];
    const options = accounts.filter(a => a.authenticated && (a.eligible || a.reason === "UNKNOWN_QUOTA"))
      .map(a => ({ key: a.provider + ":" + a.profile, label: a.provider + ":" + a.profile }));
    if (!options.length) { log("Nenhuma conta disponível no Nexus."); return; }
    return select({ title: "Conta para esta conversa", options });
  };
  const draft = await editSettings({ initial, select, account, terminal: true,
    sample: () => ask("Pedido de exemplo, sem segredos: "), discover: (settings, task) => discover({ settings, task }) });
  if (draft === undefined) { log("Configuração mantida."); return; }
  saveSettings(key, draft);
  log(draft ? ["Configuração salva nesta conversa.", ...settingLines(draft)].join("\n") : "Preferências removidas. Os pedidos existentes foram mantidos.");
}

async function handleOrchestrateCommand(args, { input = process.stdin, output = process.stdout,
  createApp = createRuntimeApplication, discover = discoverOrchestration } = {}) {
  const log = text => output.write(clean(text) + "\n");
  if (args.includes("--help") || args.includes("-h")) { log(usage); return 0; }
  const opt = parseRuntimeArgs(args, ["--project-path", "--profile", "--profile-file", "--preference", "--conversation", "--benchmark-evidence", "--skill", "--mission"], ["--status", "--discover", "--json", "--review", "--configure"]);
  const explicit = opt.profile || opt.profileFile;
  if ([opt.profile, opt.profileFile, opt.preference].filter(Boolean).length > 1 ||
      (opt.preference && !["economy", "balanced", "deep"].includes(opt.preference)) ||
      (opt.conversation !== undefined && !/^[a-zA-Z0-9_-]{1,64}$/.test(opt.conversation)) ||
      (opt.configure && (opt.discover || opt.review || explicit || opt.preference || opt.values.length)) ||
      (opt.skill ? opt.skill.replace(/^skill-/, "") !== "production-readiness-loop" || opt.discover || opt.review || opt.configure || opt.conversation !== undefined || (opt.status && explicit)
        : opt.mission || opt.status) ||
      (opt.json && !opt.discover && !(opt.skill && opt.status)) || (opt.discover && explicit) ||
      (opt.review && (opt.discover || explicit || opt.preference || opt.values.length))) {
    log("Opções incompatíveis.\n" + usage);
    return 1;
  }
  const projectPath = path.resolve(opt.projectPath);
  const taskArg = opt.values.join(" ").trim();
  if (opt.skill && opt.status) return require("./readiness").showStatus({ app: await createApp(projectPath), projectPath, missionId: opt.mission, json: opt.json, log });
  const key = conversationKey(projectPath, "terminal", opt.conversation || "");
  const history = forConversation(key);
  const resume = "orchestrate --review" + (opt.conversation ? " --conversation " + opt.conversation : "");
  let settings;
  try { settings = readSettings(key); }
  catch { if (!opt.configure && !opt.review) { log("Escolhas inválidas. Use " + resume.replace("--review", "--configure") + " para redefinir."); return 1; } }
  // A one-shot planner preference never changes the stored executor or reviewer.
  if (opt.preference) settings = { ...settings, planner: undefined, preference: opt.preference };
  const { loadBenchmarkEvidence } = require("../../runtime/interaction/routing-evidence");
  const benchmarkRuns = opt.benchmarkEvidence
    ? loadBenchmarkEvidence({ root: opt.benchmarkEvidence })
    : [];
  const discoverWithContext = (settings, task) => discover({
    task: task || "",
    routingRoot: projectPath,
    projectId: projectIdForPath(projectPath),
    settings: {
      ...(settings || {}),
      ...(benchmarkRuns.length ? {
        benchmarkRuns: [...(Array.isArray(settings?.benchmarkRuns) ? settings.benchmarkRuns : []), ...benchmarkRuns]
      } : {})
    }
  });
  const route = task => discoverWithContext(settings || {}, task);
  // Discovery deliberately doesn't open a terminal, instantiate the app, lock Git or save a choice.
  if (opt.discover) {
    const project = inspectProject(projectPath, taskArg);
    const info = await route(taskArg);
    if (opt.json) {
      const profile = info.profile && Object.fromEntries(roles.filter(([role]) => info.profile[role])
        .map(([role]) => [role, { provider: info.profile[role].provider, model: info.profile[role].model }]));
      log(JSON.stringify({ project, profile, providers: info.providers, routing: info.routing, summary: info.summary, reason: info.reason }));
    } else {
      log(describeProject(project));
      for (const p of info.providers) log(p.provider + " • " + (p.reason || p.roles.join("/") + " • " + p.models.map(m => m.id).join(", ")));
      log(info.summary);
    }
    return 0;
  }

  const rl = readline.createInterface({ input, output, terminal: Boolean(input.isTTY && output.isTTY) });
  const lines = rl[Symbol.asyncIterator]();
  const controller = new AbortController();
  const stop = () => { controller.abort(); rl.close(); };
  rl.on("SIGINT", stop);
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const ask = async prompt => {
    if (controller.signal.aborted) return null;
    output.write(clean(prompt));
    const line = await lines.next();
    return line.done || controller.signal.aborted ? null : line.value.trim();
  };
  const approve = async prompt => {
    const answer = await ask(prompt + " [sim/N] ");
    if (answer === null && controller.signal.aborted) {
      const error = new Error("SESSION_CANCELLED");
      error.code = "SESSION_CANCELLED";
      throw error;
    }
    return answer === "sim";
  };
  let release, provider;
  const state = {};
  let recorded = false;
  try {
    try {
      if (!sameRealPath(git(projectPath, "rev-parse", "--show-toplevel").trim(), projectPath)) throw new Error();
    } catch { log("Abra a raiz Git do projeto ou use --project-path."); return 1; }
    if (opt.skill) {
      const { withAccounts } = require("../extensions/omp/profile-roles.cjs");
      const ready = raw => { const value = withAccounts(raw, {}, settings?.accounts || {}); assertOrchestrationRoles(value); return value; };
      return await require("./readiness").runReadiness({ app: await createApp(projectPath), projectPath, opt, ask, approve, controller, log, explain: code => explainBlock(code, log),
        loadFallback: id => ready(getProfile(id)),
        route: async text => {
          if (explicit) return ready(opt.profileFile ? loadTaskProfile(opt.profileFile) : getProfile(opt.profile));
          // An independent reviewer is part of the skill, so one is always looked for.
          const info = await discoverWithContext({ ...(settings || {}), review: "always", requireReviewer: true }, text);
          log(info.summary);
          return info.profile ? ready(loadProfileV2(info.profile)) : null;
        } });
    }
    if (opt.conversation) log("Conversa · " + opt.conversation);
    if (opt.configure) { await configure(key, settings, ({ settings: current, task }) => discoverWithContext(current, task), ask, log); return 0; }
    if (!opt.review && history.getPending(projectPath)) { log("Resultado pendente. Use " + resume + " antes de outra tarefa."); return 1; }
    let task, profile;
    if (!opt.review) {
      task = taskArg || await ask("Tarefa ou pergunta: ");
      if (!task) return controller.signal.aborted ? 1 : 0;
      if (explicit) profile = opt.profileFile ? loadTaskProfile(opt.profileFile) : getProfile(opt.profile);
      else {
        const info = await route(task);
        log(info.summary);
        if (!info.profile) return 1;
        profile = loadProfileV2(info.profile);
      }
      const { withAccounts } = require("../extensions/omp/profile-roles.cjs");
      profile = withAccounts(profile, {}, settings?.accounts || {});
      assertOrchestrationRoles(profile);
      for (const [role, label] of roles) {
        const spec = profile[role];
        if (spec && !(role === "reviewer" && profile.review === "never")) {
          log(label + " → " + spec.provider + "/" + spec.model + (spec.account ? " @" + spec.account : " (login local)"));
        }
      }
      const calls = Math.min(profile.budget?.maxCalls ?? 8, 8);
      log("Usa uma cópia do projeto atual e contexto recente. Até 3 tentativas e " + calls + " chamada(s), com consumo de cota.");
      if (!await approve("Autoriza o planejamento em leitura e até 2 esclarecimentos?")) {
        return explainBlock("MODEL_USE_NOT_APPROVED", log);
      }
    }
    release = lockProject(projectPath);
    const broken = opt.review && history.brokenPending(projectPath);
    if (broken) {
      log("O registro pendente não é mais válido: a cópia da tarefa foi removida ou alterada." + (broken.workspace ? "\nCópia registrada: " + broken.workspace : ""));
      if (!await approve("Retirar só o registro? Nenhum arquivo ou branch é apagado.")) return 1;
      history.setAsidePending(projectPath);
      log("Registro retirado.");
      return 0;
    }
    const pending = history.getPending(projectPath);
    if (opt.review && pending) return await review(projectPath, pending, ask, log, history, resume);
    if (opt.review) { log("Nenhum resultado pendente."); return 0; }
    if (pending) { log("Resultado pendente. Use " + resume + "."); return 1; }
    const app = await createApp(projectPath);
    const result = await runMode({ mode: "orchestrate", app, projectPath, profile, task, state, signal: controller.signal,
      approvedPlannerUse: true, flexible: true, base: "project", context: history.recall(projectPath),
      askClarification: question => ask("Esclarecimento • " + question + " [sem segredos, Enter cancela] "),
      approvePlan: async (plan, commands) => {
        showPlan(plan, commands, log);
        return approve("Aprova o plano, a execução e eventual revisão com uso de cota?");
      },
      approveContinue: info => {
        log("Diagnóstico:\n" + info.diagnostic);
        return approve("Falha na tentativa " + info.iteration + " (" + info.failure + "). Autoriza replanejar com uso de cota?");
      },
      onStage: (stage, data) => {
        if (stages[stage]) {
          provider = data.provider;
          log(stages[stage] + " → " + provider + "/" + data.model);
        }
        if (stage === "step") log("Passo " + data.index + "/" + data.total + " • " + data.objective);
        if (stage === "result") {
          log(data.result.modelLock?.verified ? "Modelo confirmado." : "Modelo sem confirmação.");
          if (data.stage === "implement") log("Verificação: " + data.result.verification?.status);
        }
        if (stage === "review-ready") for (const finding of data.findings) log("Revisão • " + finding);
      }
    });
    log(result.decision + " • " + result.calls + " chamada(s)");
    if (result.decision !== "PASS" && result.decision !== "UNVERIFIED") return explainBlock(result.reason, log, provider);
    const last = state.last;
    if (last.answer) {
      log(last.answer);
      history.remember(projectPath, { task, outcome: "answered" });
      return 0;
    }
    const ready = recordPending(projectPath, { history, last, state, task, extra: { verified: result.decision === "PASS" } });
    recorded = true;
    history.remember(projectPath, { task, files: last.paths, outcome: "pending" });
    return await review(projectPath, ready, ask, log, history, resume);
  } catch (error) {
    if (opt.skill && /^READINESS_|^INDEPENDENT_/.test(error.code || "")) { log("Bloqueado • " + error.code + " • " + error.message); return 1; }
    return explainBlock(error.code, log, provider);
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    if (!recorded && state.sessions?.length) dropRun(projectPath, state);
    release?.();
    rl.close();
  }
}

module.exports = { handleOrchestrateCommand };
