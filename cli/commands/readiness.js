"use strict";
// `orchestrate --skill production-readiness-loop`: one authorisation, then the loop runs until a proven result, a
// limit or a decision only a person can make. The result waits in `orchestrate --review`; nothing is applied here.
const fs = require("node:fs");
const path = require("node:path");
const { inspectProject } = require("../../runtime/interaction/project-brief");
const { git } = require("../../runtime/interaction/session-scope");
const { commitResult, editedSince, ownsSession } = require("../../runtime/interaction/session-base");
const { lockProject, recordPending } = require("../../runtime/interaction/result-lifecycle");
const { forConversation } = require("../../runtime/interaction/conversation");
const { conversationKey } = require("../../runtime/interaction/orchestration-settings");
const { sessionFile } = require("../../runtime/interaction/session-files");
const { requirementOf } = require("../../runtime/production-readiness/gates");
const { loadConfig, assertModels, readinessOf, conversationName, createReadinessMission, MissionRecord, ReadinessLoop, renderReport, VERDICT, STATUS } = require("../../runtime/production-readiness");

const LABEL = { passed: "aprovado", failed: "reprovado", unproven: "sem prova", attested: "confirmado" };

async function readinessMissions(app, projectPath) {
  const project = await app.inspectProject({ projectPath });
  return (await app.listMissions({ projectId: project.id })).filter(readinessOf);
}

function projectFacts(projectPath) {
  return { ...(inspectProject(projectPath) || {}), files: git(projectPath, "ls-files", "-z").split("\0").filter(Boolean) };
}

// A person answers everything that waited, together.
async function answerPending(app, mission, config, ask, log) {
  const { attestations, work, items } = readinessOf(mission);
  const pending = [];
  for (const entry of await app.store.listAttention({ projectId: mission.projectId, status: "pending" })) {
    if (entry.missionId !== mission.id) continue;
    const [id, asked] = Object.entries(attestations).find(([, value]) => value.attentionId === entry.id) || [], gate = config.gates.find(value => value.id === id);
    // The code or the requirement moved on since this proof was asked for; the loop asks again for what matters now.
    if (entry.type === "BLOCKER" && (asked?.forHead !== work?.head || !gate || asked.requirement !== requirementOf(gate))) await app.attention.resolve(entry.id, { decision: "reject", resolvedBy: "maestro", note: "O código ou a exigência mudou depois do pedido." });
    else pending.push(entry);
  }
  if (!pending.length) return;
  log("Pendências desta missão: " + pending.length);
  for (const entry of pending) {
    log("• " + (entry.title || entry.id) + "\n  " + entry.message + (entry.context ? "\n  " + entry.context : ""));
    if (entry.type === "DECISION") {
      const reply = await ask("  Sua resposta [sem segredos; `aceitar: motivo` mantém como está; Enter deixa pendente]: ");
      const accept = /^aceitar\b[\s:,-]*(.*)$/is.exec(reply || "");
      if (accept) {
        const item = items.find(value => value.attentionId === entry.id);
        if (!accept[1] || item?.source === "gate") { log(accept[1] ? "  Um gate não pode ser aceito assim. A pendência continua." : "  Sem o motivo a pendência continua."); continue; }
        await app.attention.resolve(entry.id, { decision: "reject", resolvedBy: "terminal", note: accept[1].slice(0, 500) });
      } else if (reply) await app.attention.resolve(entry.id, { decision: "approve", resolvedBy: "terminal", note: reply.slice(0, 500) });
      continue;
    }
    const answer = await ask("  [aprovar/recusar/Enter deixa pendente] ");
    if (!["aprovar", "recusar"].includes(answer)) continue;
    const note = await ask(answer === "aprovar" ? "  Como foi conferido, ou qual é a decisão? [sem segredos] " : "  Motivo? ");
    if (answer === "aprovar" && !note) { log("  Sem essa informação a pendência continua."); continue; }
    await app.attention.resolve(entry.id, { decision: answer === "aprovar" ? "approve" : "reject", resolvedBy: "terminal", note: String(note || "").slice(0, 500) });
  }
}

function describe(config, source, profiles, log) {
  log("Prontidão para produção · " + config.profileTitle + " · configuração: " + source);
  for (const gate of config.gates.filter(entry => entry.required)) log("  " + gate.id + " → " + (gate.command || (gate.builtin ? "conferência do Maestro" : "sem prova automática" + (gate.environment ? " (" + gate.environment + ")" : ""))));
  const [profile, ...fallbacks] = profiles;
  for (const [role, label] of [["planner", "Planeja"], ["executor", "Executa"], ["reviewer", "Audita e revisa"]]) log(label + " → " + profile[role].provider + "/" + profile[role].model + (profile[role].account ? " @" + profile[role].account : " (login local)"));
  if (fallbacks.length) log("Se faltar cota: " + fallbacks.map(entry => entry.id).join(", "));
  log("Limites: " + config.budget.maxProviderCalls + " chamadas, " + config.budget.maxDurationMinutes + " min, " + config.budget.maxRounds + " rodadas" + (config.budget.maxCostUSD ? ", US$ " + config.budget.maxCostUSD + " informados" : "") +
    ". Autonomia: " + { audit: "só auditar", supervised: "aprova cada plano", autonomous: "planos aprovados dentro destes limites" }[config.autonomy] + ".");
  log("Nada é aplicado, enviado ou publicado. Os gates e testes rodam código do projeto em uma cópia.");
}

async function showStatus({ app, projectPath, missionId, json, log }) {
  const missions = await readinessMissions(app, projectPath);
  const mission = missionId ? missions.find(entry => entry.id === missionId) : missions.at(-1);
  if (!mission) { log(missionId ? "Missão não encontrada neste projeto." : "Nenhuma missão de prontidão neste projeto."); return 1; }
  const state = readinessOf(mission);
  log(json ? JSON.stringify({ missionId: mission.id, status: mission.status, readiness: state }) : renderReport(mission.id, state));
  return 0;
}

// route: resolves the models for this project. ask/approve: the terminal of the orchestrate command.
async function runReadiness({ app, projectPath, opt, route, loadFallback, ask, approve, controller, log, explain, loopOptions = {} }) {
  const missions = await readinessMissions(app, projectPath);
  let mission = null;
  if (opt.mission) {
    mission = missions.find(entry => entry.id === opt.mission);
    if (!mission) { log("Missão não encontrada neste projeto."); return 1; }
  } else {
    const active = missions.filter(entry => STATUS[readinessOf(entry).phase] !== "completed").at(-1);
    if (active && !opt.values.length && await approve("Há uma missão em " + readinessOf(active).phase + " (" + active.id + "). Retomar?")) mission = active;
  }
  const { config: loaded, source } = loadConfig(projectPath, projectFacts(projectPath));
  const config = opt.values.length && !loaded.objective ? Object.freeze({ ...loaded, objective: opt.values.join(" ").slice(0, 800) }) : loaded;
  const profile = await route("Revisar a arquitetura, a segurança e as regras de negócio do projeto " + (config.objective || ""));
  if (!profile) return 1;
  const profiles = [profile, ...config.models.fallbackProfiles.map(loadFallback)];
  for (const entry of profiles) assertModels(config, entry);
  describe(config, source, profiles, log);
  if (mission && readinessOf(mission).config.digest !== config.digest) log("A configuração mudou desde o início da missão. A nova passa a valer e tudo será conferido de novo.");
  if (!await approve("Autoriza a missão inteira dentro destes limites, com uso de cota?")) return explain("MODEL_USE_NOT_APPROVED");

  const release = lockProject(projectPath);
  let restore = () => {};
  try {
    if (mission) {
      // Another terminal may have moved it on while this one waited for the answers above.
      mission = await app.getMission(mission.id);
      if (!readinessOf(mission)) { log("Missão não encontrada neste projeto."); return 1; }
      await answerPending(app, mission, config, ask, log);
    }
    else mission = await createReadinessMission({ app, projectPath, config, profile });
    const record = new MissionRecord(app, mission), { state } = record;
    // An objective typed when the mission started is not in the file; a new file without one keeps it.
    if (state.config.digest !== config.digest) Object.assign(state, { config: config.objective ? config : Object.freeze({ ...config, objective: state.config.objective }), roles: config.roles, gates: {}, review: null, best: null });
    state.profile = profile;
    log("Missão " + mission.id);
    const name = conversationName(mission.id), history = forConversation(conversationKey(projectPath, "terminal", name));
    // While the mission runs its copy is not a finished result. It is offered again at the end, whatever the end is.
    const before = history.getPending(projectPath);
    const edited = Boolean(before) && before.workspace === state.work?.workspace && (before.sessions || []).some(session => ownsSession(projectPath, session) && editedSince(session));
    if (before) {
      history.setPending(projectPath, null);
      // Ended without a new result: the earlier one, if its copy is still there, goes on being offered.
      restore = () => { if (!history.getPending(projectPath) && ownsSession(projectPath, before)) history.setPending(projectPath, before); };
    }
    const loop = new ReadinessLoop({ app, projectPath, record, profiles, signal: controller.signal, edited, offered: before?.workspace === state.work?.workspace, ...loopOptions,
      askPlan: async plan => { log("Plano • " + plan.objective + "\nArquivos: " + plan.files.join(", ") + "\nAceite: " + plan.acceptanceCriteria.join(" | ")); return approve("Aprova este plano?"); },
      onEvent: event => {
        if (event.type === "stage" && ["plan", "implement", "review"].includes(event.name)) log("  " + { plan: "Lendo", implement: "Editando", review: "Revisando a edição" }[event.name] + " → " + event.data.provider + "/" + event.data.model);
        if (event.type === "gates") log("Gates: " + Object.values(event.results).map(entry => entry.id + " " + LABEL[entry.status]).join(" · "));
        if (event.type === "item") log(event.item.id + " [" + event.item.severity + "] " + event.item.title + " → " + event.item.status + (event.item.status === "open" ? " (" + event.item.attempts.at(-1)?.failure + ")" : ""));
        if (event.type === "set-aside") log("A execução anterior foi cortada e deixou arquivos em " + event.workspace + ". Essa cópia ficou como estava; a missão segue em outra.");
        if (event.type === "fallback") log("Modelo indisponível: " + event.model + " (" + event.failure + ").");
        if (event.type === "round") log("Rodada " + event.round + ": " + event.verdict.verdict + (event.verdict.reasons.length ? " — " + event.verdict.reasons.join(", ") : ""));
      } });
    const result = await loop.run();
    const report = sessionFile(projectPath, mission.id + "-report.md");
    fs.mkdirSync(path.dirname(report), { recursive: true });
    fs.writeFileSync(report, renderReport(mission.id, state), { mode: 0o600 });
    log((result.completed ? "" : "Esta execução parou antes de terminar. Veredito registrado: ") + VERDICT[result.verdict] + "\n" + state.phase + (result.reason ? " • " + result.reason : "") + "\nPróxima ação: " + state.nextAction + "\nRelatório: " + path.relative(projectPath, report));
    const { work } = state;
    // A project that moved on keeps the offer: the review says it is stale and lets the person discard it.
    if (work?.paths.length && !edited && result.reason !== "READINESS_WORKSPACE_CHANGED") {
      commitResult(work.workspace, []);
      recordPending(projectPath, { history, last: { ...work, implement: true, planArtifact: { tests: work.tests || [] }, review: { verdict: work.reviewed && state.review?.valid && state.review.head === work.head ? "approve" : "changes" } },
        state: { sessions: [{ workspace: work.workspace, branch: work.branch }] }, task: mission.objective, extra: { verified: work.verified === true } });
      log("Correções prontas para conferir: orchestrate --review --conversation " + name);
    }
    if (result.verdict !== "GO" && state.reason) log("Para continuar: orchestrate --skill production-readiness-loop --mission " + mission.id);
    if (!result.completed) return 1; // the recorded verdict is not the outcome of this run
    return result.verdict === "GO" ? 0 : result.verdict === "GO_CONDITIONAL" ? 2 : 1;
  } finally { try { restore(); } finally { release(); } }
}

module.exports = { runReadiness, showStatus };
