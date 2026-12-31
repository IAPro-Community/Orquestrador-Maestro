import { settingLines, editSettings, choosePreference } from "../../orchestration-menu.mjs";
// The single Maestro menu (/maestro with no text). Everything here is optional: typing a request is enough.
import { ask, clean } from "./screen.mjs";
import { STAGE_LABEL, label } from "./run-view.mjs";

const PRESETS = [
  { id: "sonnet-haiku", label: "Econômico — Claude Sonnet planeja, Haiku edita" },
  { id: "opus-haiku", label: "Recomendado — Claude Opus planeja, Haiku edita" },
  { id: "astra-luna", label: "Codex — GPT Astra planeja, Luna edita" },
  { id: "strong-cheap-reviewer", label: "Com revisor — Claude Opus planeja, Haiku edita, GPT Sol revisa mudanças arriscadas" }
];
const MODES = { maestro: "Automático (recomendado)", plan: "Só planejar, sem alterar nada", native: "Usar o OMP puro, sem o Maestro",
  orchestrate: "Orquestrar · só nesta conversa" };
const HARNESSES = ["claude", "codex", "opencode", "agy"];


function roleLines(profile) {
  const role = spec => clean(spec.provider + "/" + spec.model + (spec.account ? " @" + spec.account : " (login do programa)"));
  return ["  Planeja: " + role(profile.planner), "  Executa: " + role(profile.executor),
    ...(profile.reviewer && profile.review !== "never" ? ["  Revisa: " + role(profile.reviewer)] : [])];
}

function settingsEditor(ctx, catalog, accounts, task) {
  return {
    select: view => ask(ctx, { ...view, scrollMenu: true }),
    sample: () => ctx.ui.input("Simular um pedido · Exemplo sem segredos", "Migrar autenticação"),
    discover: (settings, prompt = task) => catalog(["orchestrate"], { cwd: ctx.cwd, input: JSON.stringify({ task: prompt, settings, accounts }) }),
    account: async () => {
      const ref = await pickAccount(ctx, catalog);
      if (ref === null) ctx.ui.notify("Nenhuma conta disponível no Nexus.", "info");
      return ref;
    }
  };
}

export async function configureOrchestration(ctx, catalog, accounts, initial) {
  return editSettings({ initial, ...settingsEditor(ctx, catalog, accounts) });
}

export async function pickOrchestration(ctx, catalog, task, accounts, initial) {
  let settings = initial;
  const editor = settingsEditor(ctx, catalog, accounts, task);
  for (;;) {
    const { suggestion, summary, reason, current, unavailable, project } = await editor.discover(settings);
    const refs = [suggestion?.planner.account, suggestion?.executor.account, suggestion?.reviewer?.account].filter(Boolean);
    const choice = await ask(ctx, {
      scrollMenu: true, title: settings === initial ? "Quem vai trabalhar neste pedido?" : "Escolha temporária · só neste pedido",
      lines: [
        ...(project ? [clean(project)] : []),
        "", "Recomendação",
        ...(suggestion ? [clean(summary), ...[...new Set(refs)].map(ref => "Conta sugerida · " + clean(ref))] : [clean(reason)]),
        "", "Evidência",
        "Execuções anteriores: indisponível nesta tela · benchmark real pendente de homologação.",
        "", "Orçamento",
        "Cada chamada usa cota. Cada plano exige aprovação.",
        ...(current ? ["", "Perfil atual · " + clean(current.id), ...roleLines(current)] : ["Perfil indisponível. " + clean(unavailable)])
      ],
      options: [suggestion ? { key: "suggestion", label: "Usar sugestão" } : { key: "cancel", label: "Cancelar e manter o pedido" },
        ...(current ? [{ key: "current", label: "Usar perfil atual · só neste pedido" }] : []),
        { key: "change", label: "Ajustar modelos só neste pedido" },
        { key: "preference", label: "Mudar preferência só neste pedido" }, ...(suggestion ? [{ key: "cancel", label: "Cancelar" }] : [])]
    });
    if (choice === "suggestion") return suggestion;
    if (choice === "current") return current;
    if (choice === "change") {
      settings = await editSettings({ ...editor, initial: settings, once: true }) || settings;
    } else if (choice === "preference") {
      const preference = await choosePreference(editor.select);
      if (preference) { settings = { ...settings, preference }; delete settings.planner; }
    } else return null;
  }
}

export async function pickAccount(ctx, catalog, { provider, title } = {}) {
  const list = await catalog(["accounts"], { cwd: ctx.cwd });
  if (!list.installed) return null;
  const free = list.accounts.filter(a => (!provider || a.provider === provider) && a.authenticated && (a.eligible || a.reason === "UNKNOWN_QUOTA"))
    .sort((x, y) => Number(y.eligible) - Number(x.eligible)).map(a => ({ ref: clean(a.provider) + ":" + clean(a.profile), known: a.eligible }));
  if (!free.length) return null;
  return ask(ctx, { title: title || "Qual conta usar?", options: free.map(({ ref, known }) => ({ key: ref, label: ref + (known ? "" : " (cota desconhecida)") })) });
}
// Meta-harness main menu (mockup 01): mission first, harnesses second, configuration last.
// Builder exported for tests: the same options feed the overlay screen and the legacy select fallback.
export function mainMenu({ state: s }) {
  return {
    title: "Maestro",
    lines: [
      "Controle de missão · seus harnesses continuam sendo seus", "",
      ...(s.settings ? ["Orquestrar · só nesta conversa", ...settingLines(s.settings)]
        : ["Modelos: " + clean(cOf(s)) + " → " + clean(eOf(s)) + (rOf(s) ? " · revisor " + clean(rOf(s)) : ""), "Modo: " + MODES[s.active.mode]])
    ],
    options: [
      { heading: "Começar" },
      { key: "new", label: "Nova missão", desc: "Descreva o objetivo; o Maestro decide se vale orquestrar" },
      { key: "resume", label: "Continuar de onde parei", desc: "Retoma o resultado pendente ou mostra a última tarefa" },
      ...(s.pending ? [{ key: "pending", label: s.pending.invalid ? "Registro pendente inválido" : "Resultado pendente (" + s.pending.files.length + " arquivo(s))", desc: "Revise, aplique, desfaça ou descarte" }] : []),
      { key: "runs", label: "Tarefas anteriores", desc: "Histórico com evidências, custo e resultado" },
      { key: "undo", label: "Desfazer última alteração aplicada" },
      { heading: "Harnesses" },
      { key: "integration", label: "Integração", desc: "Status real dos seus harnesses · nada substitui o host" },
      { heading: "Configuração" },
      ...(s.settings ? [{ key: "configure", label: "Modelos desta conversa" }, { key: "off", label: "Desativar orquestração" }]
        : [{ key: "models", label: "Modelos" }, { key: "account", label: "Conta" }, { key: "mode", label: "Modo" }]),
      { key: "details", label: "Diagnóstico", desc: "Ambiente, modelo lock, último erro" }
    ]
  };
}
const roleText = (s, role) => clean(s.current?.[role] ?? "");
const cOf = s => roleText(s, "planner"), eOf = s => roleText(s, "executor"), rOf = s => s.current?.reviewer ? roleText(s, "reviewer") : "";

// Mockup 08: detected harnesses, honest Portable/Governed/Goal-integrated status, dry-run only.
const ADAPTER_STATE = { "hooks-configured": "hooks configurados", "hooks-not-configured": "hooks disponíveis",
  "hooks-absent": "hooks disponíveis", "settings-absent": "sem arquivo de configuração",
  "desktop-plugin-ready": "plugin de desktop pronto", "desktop-plugin-version-mismatch": "plugin de desktop desatualizado",
  "opencode-v2-plugin-ready": "plugin V2 pronto", "opencode-sdk-install-required": "plugin requer instalação do SDK",
  "plugin-not-configured": "plugin disponível", "not-installed": "não configurado",
  "portable-only": "portável · sem adapter" };
const statusLine = host => "  " + host.name + (host.version ? " " + host.version : "") + "   " +
  (host.installed ? cap(host.level) + " · " + (ADAPTER_STATE[host.detail] || clean(host.detail) || "detectado") : "não detectado");
const cap = level => level === "governed" ? "Governed" : level === "goal-integrated" ? "Goal integrated" : "Portable";

export async function integrationView(ctx, catalog) {
  const { hosts, summary, checkedAt } = await catalog(["integration"], { cwd: ctx.cwd });
  const list = hosts.map(statusLine);
  const supported = hosts.filter(host => host.installed && host.supported);
  const choice = await ask(ctx, {
    title: "Maestro › Integração",
    lines: ["Seu harness continua sendo o host. O Maestro adiciona controle e evidência.", "",
      "Detectados", "  OMP (host atual)   Portable · extensão ativa", ...list, "",
      "Estado: " + summary.governed + " governed · " + summary.goalIntegrated + " goal-integrated",
      "Instalar hooks/extensões não substitui o harness atual. Nada foi alterado.",
      "Verificado em " + clean(String(checkedAt).slice(0, 16)).replace("T", " ")],
    options: [
      ...supported.map(host => ({ key: "plan:" + host.id, label: "Instalar integração no " + host.name + " (dry-run)", desc: "Mostra o que mudaria; nada é gravado" })),
      { key: "status", label: "Ver status / rollback", desc: "Nível por harness e como reverter pela CLI" },
      { key: "cli", label: "Usar CLI standalone (headless/CI)", desc: "Comandos de controle fora do harness" },
      { key: "close", label: "Voltar" }
    ]
  });
  if (choice?.startsWith("plan:")) {
    const host = supported.find(item => item.id === choice.slice(5));
    const plan = await catalog(["integration-plan", host.id], { cwd: ctx.cwd });
    await ask(ctx, { title: "Dry-run · " + host.name, lines: [
      plan.changed ? "O Maestro gravaria os hooks dele no arquivo de configuração do host. Nada foi alterado."
        : "Nada a fazer: " + (plan.action === "unchanged" ? "já está configurado." : "o host não oferece ponto de instalação."),
      "Instalar não substitui o harness nem sobrescreve suas configurações.",
      "Rollback: orquestrador-maestro harness rollback " + host.id],
      options: [{ key: "close", label: "Voltar" }] });
  } else if (choice === "status") {
    await ask(ctx, { title: "Status e rollback", lines: [
      ...list, "",
      "Governed: hooks do Maestro configurados e íntegros. O bloqueio dentro do host ainda não foi homologado.",
      "Cada instalação gera backup; para reverter:", "orquestrador-maestro harness rollback <host>",
      "orquestrador-maestro harness status · doctor"],
      options: [{ key: "close", label: "Voltar" }] });
  } else if (choice === "cli") {
    await ask(ctx, { title: "CLI standalone (headless/CI)", lines: [
      "Controle fora do harness: status, rollback, auditoria e recuperação.", "",
      "orquestrador-maestro harness status", "orquestrador-maestro harness rollback <host>",
      "orquestrador-maestro status", "orquestrador-maestro runs"],
      options: [{ key: "close", label: "Voltar" }] });
  }
}

// Mockup 01: continuation is honest — the host owns session resume; Maestro owns pending results and history.
export async function continueView(ctx, catalog) {
  const { runs } = await catalog(["runs"], { cwd: ctx.cwd });
  await ask(ctx, { title: "Continuar de onde parei", lines: [
    "A continuidade da conversa é do OMP: ele restaura a sessão onde você parou.",
    "O Maestro guarda o resultado pendente e o histórico de tarefas.", "",
    ...(runs.length ? ["Última tarefa: " + clean(String(runs[0].startedAt).slice(0, 16)).replace("T", " ") + " · " +
      (STAGE_LABEL[runs[0].stage] || clean(runs[0].stage)) + " · " + label(runs[0].status)] : ["Nada para retomar neste projeto."])],
    options: [{ key: "close", label: "Fechar" }] });
}

async function newProfile(ctx, catalog) {
  const pickRole = async (name, optional, harnesses = HARNESSES.filter(id => id !== "opencode")) => {
    const provider = await ctx.ui.select("Programa do " + name, optional ? ["(nenhum)", ...harnesses] : harnesses);
    if (!provider) return undefined;
    if (provider === "(nenhum)") return null;
    const { models } = await catalog(["models", provider], { cwd: ctx.cwd });
    const model = models.length ? await ctx.ui.select("Modelo do " + name, models.map(m => m.id))
      : (await ctx.ui.input("ID real do modelo do " + name, provider === "opencode" ? "provedor/modelo" : "id do modelo"))?.trim();
    return model ? { provider, model } : undefined;
  };
  const planner = await pickRole("planejador"); if (!planner) return null;
  const executor = await pickRole("implementador", false, HARNESSES); if (!executor) return null;
  const reviewer = await pickRole("revisor (opcional)", true); if (reviewer === undefined) return null;
  const id = (await ctx.ui.input("Nome para salvar", "letras minúsculas, números e hífen"))?.trim();
  if (!id) return null;
  const raw = { version: 2, id, planner, executor, ...(reviewer ? { reviewer, review: "auto" } : {}), limits: { planMaxTurns: 8, implementMaxTurns: 16, timeoutMs: 600000 } };
  return (await catalog(["save-profile"], { cwd: ctx.cwd, input: JSON.stringify(raw) })).saved.id;
}

// actions: { mission, refresh, notify, review, setSessionAccount }
export async function openMenu({ ctx, catalog, key, state, details, actions }) {
  const s = await state(ctx);
  if (s.settingsError) return actions.configure();
  const view = mainMenu({ state: s });
  // A result waiting for a decision is the most urgent item: it starts focused.
  const start = s.pending ? view.options.slice(0, view.options.findIndex(entry => entry.key === "pending")).filter(entry => !entry.heading).length : 0;
  const choice = await ask(ctx, { ...view, start, scrollMenu: true, escape: "fecha" });
  if (choice === "new") {
    const task = await ctx.ui.input("Nova missão", "Descreva o resultado que você quer entregar (uma frase).");
    if (task?.trim()) return actions.mission(task.trim());
    return;
  }
  if (choice === "resume") return s.pending && !s.pending.invalid ? actions.review() : continueView(ctx, catalog);
  if (choice === "integration") return integrationView(ctx, catalog);
  if (choice === "configure") return actions.configure();
  if (choice === "off") return actions.disable();
  if (choice === "pending" && s.pending.invalid) {
    const yes = await ask(ctx, { title: "Retirar o registro pendente inválido?", lines: ["A cópia da tarefa foi removida ou alterada, então o resultado não pode ser aplicado.",
      ...(s.pending.workspace ? ["Cópia registrada: " + clean(s.pending.workspace)] : []), "Só o registro sai do caminho. Nenhum arquivo ou branch é apagado."],
      options: [{ key: "yes", label: "Retirar o registro" }, { key: "no", label: "Manter" }] });
    if (yes !== "yes") return;
    await catalog(["set-aside-pending", ...(s.settings ? [key || s.key] : [])], { cwd: ctx.cwd });
    actions.notify("Registro retirado. Já é possível enviar novos pedidos.");
  } else if (choice === "pending") return actions.review();
  if (choice === "models") {
    // Presets whose programs are all installed, plus the user's own profiles. Shipped examples stay out of the menu.
    const installed = (await catalog(["installed"], { cwd: ctx.cwd })).providers;
    const usable = PRESETS.filter(preset => {
      const found = s.profiles.find(p => p.id === preset.id);
      return found && found.source !== "user" && !found.invalid && [found.planner, found.executor, found.reviewer].filter(Boolean).every(role => installed.includes(role.split("/")[0]));
    });
    const others = s.profiles.filter(p => !p.invalid && p.source === "user");
    let id = await ask(ctx, { title: "Quais modelos usar?", options: [...usable.map(p => ({ key: p.id, label: p.label })),
      ...others.map(p => ({ key: p.id, label: p.id + " — " + clean(p.planner) + " → " + clean(p.executor) +
        (p.reviewer && p.review !== "never" ? " · revisor " + clean(p.reviewer) : "") })), { key: "+", label: "Personalizar…" }] });
    if (id === "+") id = await newProfile(ctx, catalog);
    if (!id) return;
    await catalog(["set", id, "-"], { cwd: ctx.cwd });
    actions.notify("Modelos: " + id);
  } else if (choice === "account") {
    const ref = await pickAccount(ctx, catalog);
    if (ref === null) return actions.notify("Nenhuma conta do Nexus disponível: o Maestro usa o login feito em cada programa.");
    if (!ref) return;
    await catalog(["account", ref], { cwd: ctx.cwd });
    actions.setSessionAccount(ref);
    actions.notify("Conta: " + ref);
  } else if (choice === "mode") {
    const mode = await ask(ctx, { title: "Como trabalhar?", options: Object.entries(MODES).map(([key, label]) => ({ key, label })) });
    if (!mode) return;
    if (mode === "orchestrate") return actions.configure();
    await catalog(["set", "-", mode], { cwd: ctx.cwd });
    actions.notify("Modo: " + MODES[mode]);
  } else if (choice === "undo") {
    const conversation = key || s.key;
    const last = (await catalog(["last-apply", ...(conversation ? [conversation] : [])], { cwd: ctx.cwd }));
    const yes = await ask(ctx, { title: "Desfazer a última alteração aplicada?", lines: last.files.map(f => "  " + clean(f)),
      options: [{ key: "yes", label: "Desfazer" }, { key: "no", label: "Manter" }] });
    if (yes !== "yes") return;
    const { files } = await catalog(["undo", conversation || "", last.id], { cwd: ctx.cwd });
    actions.notify("Desfeito: " + files.map(clean).join(", "));
  } else if (choice === "runs") {
    const { runs } = await catalog(["runs"], { cwd: ctx.cwd });
    await ask(ctx, { title: "Tarefas anteriores", options: [{ key: "close", label: "Fechar" }], lines: runs.length ? runs.map(r => clean(String(r.startedAt).slice(0, 16)).replace("T", " ") + "  " +
      (STAGE_LABEL[r.stage] || clean(r.stage)) + "  " + label(r.status) + "  " + clean(r.model) + "  " + clean(r.id)) : ["Nenhuma neste projeto."] });
  } else if (choice === "details") {
    const { text } = await catalog(["doctor"], { cwd: ctx.cwd });
    const d = details;
    await ask(ctx, { title: "Maestro › Diagnóstico", options: [{ key: "close", label: "Fechar" }], lines: [
      "Ambiente, modelo lock e último erro. Ajustes secundários.", "",
      ...(d.runs ? ["Última tarefa: " + [d.mode, d.strategy, d.level, d.code, d.reason].filter(Boolean).map(label).join(" · "), ...d.runs.map(r => "  " + r), ""] : []), ...text.split("\n")] });
  }
  await actions.refresh();
}
