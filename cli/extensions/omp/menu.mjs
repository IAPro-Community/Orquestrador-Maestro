import { settingLines, editSettings, choosePreference } from "../../orchestration-menu.mjs";
// The single Maestro menu (/maestro with no text). Everything here is optional: typing a request is enough.
import { ask, clean } from "./screen.mjs";
import { STAGE_LABEL, label } from "./run-view.mjs";

const PRESETS = [
  { id: "haiku-haiku", label: "Econômico — Claude Haiku planeja e edita" },
  { id: "sonnet-haiku", label: "Equilibrado — Claude Sonnet planeja, Haiku edita" },
  { id: "strong-cheap-reviewer", label: "Com revisor — Claude Opus planeja, Haiku edita, Codex Luna revisa mudanças arriscadas" }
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
        ...(suggestion ? [clean(summary), ...[...new Set(refs)].map(ref => "Conta sugerida · " + clean(ref))] : [clean(reason)]),
        ...(current ? ["", "Perfil atual · " + clean(current.id), ...roleLines(current)] : ["Perfil indisponível. " + clean(unavailable)]),
        "Cada chamada usa cota. Cada plano exige aprovação."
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

// actions: { refresh, notify, review, setSessionAccount }
export async function openMenu({ ctx, catalog, key, state, details, actions }) {
  const s = await state(ctx);
  if (s.settingsError) return actions.configure();
  const c = s.current;
  const choice = await ask(ctx, {
    title: "Maestro",
    lines: s.settings ? ["Orquestrar · só nesta conversa", ...settingLines(s.settings)] : [!c ? clean(s.profileError) : "Modelos: " + clean(c.planner) + " → " + clean(c.executor) + (c.reviewer ? " · revisor " + clean(c.reviewer) : ""), "Modo: " + MODES[s.active.mode]],
    options: [...(s.pending ? [{ key: "pending", label: s.pending.invalid ? "Registro pendente inválido" : "Resultado pendente (" + s.pending.files.length + " arquivo(s))" }] : []),
      ...(s.settings ? [{ key: "configure", label: "Modelos desta conversa" }, { key: "off", label: "Desativar orquestração" }]
        : [{ key: "models", label: "Modelos" }, { key: "account", label: "Conta" }, { key: "mode", label: "Modo" }]), { key: "undo", label: "Desfazer última alteração aplicada" },
      { key: "runs", label: "Tarefas anteriores" }, { key: "details", label: "Detalhes e diagnóstico" }]
  });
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
    await ask(ctx, { title: "Detalhes e diagnóstico", options: [{ key: "close", label: "Fechar" }], lines: [
      ...(d.runs ? ["Última tarefa: " + [d.mode, d.strategy, d.level, d.code, d.reason].filter(Boolean).map(label).join(" · "), ...d.runs.map(r => "  " + r), ""] : []), ...text.split("\n")] });
  }
  await actions.refresh();
}
