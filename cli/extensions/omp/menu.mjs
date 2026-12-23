// The single Maestro menu (/maestro with no text). Everything here is optional: typing a request is enough.
import { ask, clean } from "./screen.mjs";
import { STAGE_LABEL, label } from "./run-view.mjs";

const PRESETS = [
  { id: "haiku-haiku", label: "Econômico — Claude Haiku planeja e edita" },
  { id: "sonnet-haiku", label: "Equilibrado — Claude Sonnet planeja, Haiku edita" },
  { id: "strong-cheap-reviewer", label: "Com revisor — Claude Opus planeja, Haiku edita, Codex Luna revisa mudanças arriscadas" }
];
const MODES = { maestro: "Automático (recomendado)", plan: "Só planejar, sem alterar nada", native: "Usar o OMP puro, sem o Maestro" };
const HARNESSES = ["claude", "codex", "opencode", "agy"];

export async function pickAccount(ctx, catalog, { provider, title } = {}) {
  const list = await catalog(["accounts"], { cwd: ctx.cwd });
  if (!list.installed) return null;
  const free = list.accounts.filter(a => (!provider || a.provider === provider) && a.authenticated && (a.eligible || a.reason === "UNKNOWN_QUOTA"))
    .sort((x, y) => Number(y.eligible) - Number(x.eligible)).map(a => ({ ref: clean(a.provider) + ":" + clean(a.profile), known: a.eligible }));
  if (!free.length) return null;
  return ask(ctx, { title: title || "Qual conta usar?", options: free.map(({ ref, known }) => ({ key: ref, label: ref + (known ? "" : " (cota desconhecida)") })) });
}

async function newProfile(ctx, catalog) {
  const pickRole = async (name, optional) => {
    const provider = await ctx.ui.select("Programa do " + name, optional ? ["(nenhum)", ...HARNESSES] : HARNESSES);
    if (!provider) return undefined;
    if (provider === "(nenhum)") return null;
    const { models } = await catalog(["models", provider], { cwd: ctx.cwd });
    const model = models.length ? await ctx.ui.select("Modelo do " + name, models.map(m => m.id))
      : (await ctx.ui.input("ID real do modelo do " + name, provider === "opencode" ? "provedor/modelo" : "id do modelo"))?.trim();
    return model ? { provider, model } : undefined;
  };
  const planner = await pickRole("planejador"); if (!planner) return null;
  const executor = await pickRole("implementador"); if (!executor) return null;
  const reviewer = await pickRole("revisor (opcional)", true); if (reviewer === undefined) return null;
  const id = (await ctx.ui.input("Nome para salvar", "letras minúsculas, números e hífen"))?.trim();
  if (!id) return null;
  const raw = { version: 2, id, planner, executor, ...(reviewer ? { reviewer, review: "auto" } : {}), limits: { planMaxTurns: 8, implementMaxTurns: 16, timeoutMs: 600000 } };
  return (await catalog(["save-profile"], { cwd: ctx.cwd, input: JSON.stringify(raw) })).saved.id;
}

// actions: { refresh, notify, review, setSessionAccount }
export async function openMenu({ ctx, catalog, state, details, actions }) {
  const s = await state(ctx);
  const c = s.current;
  const choice = await ask(ctx, {
    title: "Maestro",
    lines: ["Modelos: " + clean(c.planner) + " → " + clean(c.executor) + (c.reviewer ? " · revisor " + clean(c.reviewer) : ""), "Modo: " + MODES[s.active.mode]],
    options: [...(s.pending ? [{ key: "pending", label: "Resultado pendente (" + s.pending.files.length + " arquivo(s))" }] : []),
      { key: "models", label: "Modelos" }, { key: "account", label: "Conta" }, { key: "mode", label: "Modo" }, { key: "undo", label: "Desfazer última alteração aplicada" },
      { key: "runs", label: "Tarefas anteriores" }, { key: "details", label: "Detalhes e diagnóstico" }]
  });
  if (choice === "pending") return actions.review();
  if (choice === "models") {
    // Presets whose programs are all installed, plus the user's own profiles. Shipped examples stay out of the menu.
    const installed = (await catalog(["installed"], { cwd: ctx.cwd })).providers;
    const usable = PRESETS.filter(preset => {
      const found = s.profiles.find(p => p.id === preset.id);
      return found && !found.invalid && [found.planner, found.executor, found.reviewer].filter(Boolean).every(role => installed.includes(role.split("/")[0]));
    });
    const others = s.profiles.filter(p => !p.invalid && p.source === "user" && !PRESETS.some(preset => preset.id === p.id));
    let id = await ask(ctx, { title: "Quais modelos usar?", options: [...usable.map(p => ({ key: p.id, label: p.label })),
      ...others.map(p => ({ key: p.id, label: p.id + " — " + clean(p.planner) + " → " + clean(p.executor) })), { key: "+", label: "Personalizar…" }] });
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
    await catalog(["set", "-", mode], { cwd: ctx.cwd });
    actions.notify("Modo: " + MODES[mode]);
  } else if (choice === "undo") {
    const last = (await catalog(["last-apply"], { cwd: ctx.cwd })).files;
    const yes = await ask(ctx, { title: "Desfazer a última alteração aplicada?", lines: last.map(f => "  " + clean(f)),
      options: [{ key: "yes", label: "Desfazer" }, { key: "no", label: "Manter" }] });
    if (yes !== "yes") return;
    const { files } = await catalog(["undo"], { cwd: ctx.cwd });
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
