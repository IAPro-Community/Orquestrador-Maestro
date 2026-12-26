// Shared by the OMP overlay and the numbered terminal menu. Editing a draft
// never authorizes a provider and never mutates the caller's settings.
export const preferences = { balanced: "Adaptável", economy: "Econômico", deep: "Profundo" };
const roles = { planner: "Planejador", executor: "Executor", reviewer: "Revisor" };
const fallback = { planner: "Automático", executor: "Automático · econômico", reviewer: "Desligado" };
const describe = spec => spec.model.startsWith(spec.provider + "/") ? spec.model : spec.provider + "/" + spec.model;

export function settingLines(settings) {
  return Object.entries(roles).map(([key, name]) => {
    const spec = settings[key];
    const option = key === "reviewer" && spec ? (settings.review === "auto" ? " · por risco" : " · sempre") : "";
    return name + " · " + (spec ? describe(spec) : key === "planner" ? preferences[settings.preference] : fallback[key]) + option;
  });
}

export async function choosePreference(select) {
  return select({ title: "Prioridade do planejador", lines: ["Escolher uma prioridade libera o planejador fixo. O executor mantém sua seleção."],
    options: [
      { key: "balanced", label: "Adaptável · leve para ajustes, profundo para risco ou grande escopo" },
      { key: "economy", label: "Econômico · priorizar modelos leves em todo pedido" },
      { key: "deep", label: "Profundo · priorizar análise detalhada em todo pedido" }
    ] });
}

async function pickRole(key, providers, select) {
  const options = providers.filter(p => p.installed && !p.reason && p.roles.includes(key));
  const provider = await select({
    title: roles[key] + " · ferramenta",
    lines: [key === "planner" ? "Lê o projeto, pergunta e propõe o plano." : key === "executor" ?
      "Edita a cópia conforme o plano. O Maestro roda os testes." : "Examina as alterações sem editar. Gasta uma chamada adicional.",
      ...providers.filter(p => p.installed && p.roles.includes(key) && p.reason).map(p => p.provider + " · " + p.reason)],
    options: [{ key: "auto", label: fallback[key] }, ...options.map(p => ({ key: p.provider, label: p.provider + " · " + p.models.length + " modelo(s)" }))]
  });
  if (!provider || provider === "auto") return provider;
  const { models } = options.find(p => p.provider === provider);
  let from = 0;
  for (;;) {
    const choice = await select({ title: roles[key] + " · " + provider,
      lines: ["Listado pelo programa ou configurado localmente. Confirme o acesso antes de usar."],
      options: [...models.slice(from, from + 6).map((m, i) => ({ key: String(from + i), label: m.id + (m.source === "discovered" ? " · listado" : " · configurado") })),
        ...(from > 0 ? [{ key: "back", label: "Página anterior" }] : []),
        ...(from + 6 < models.length ? [{ key: "next", label: "Próxima página" }] : [])] });
    if (choice === "back") { from -= 6; continue; }
    if (choice === "next") { from += 6; continue; }
    if (choice == null) return;
    return { provider, model: models[Number(choice)].id };
  }
}

export async function editSettings({ initial, select, discover, account, sample, once = false, terminal = false }) {
  const draft = { ...(initial || { preference: "balanced" }) };
  let providers;
  for (;;) {
    const choice = await select({
      title: once ? "Modelos · somente este pedido" : "Orquestração · esta conversa",
      lines: [...settingLines(draft), ...Object.values(draft.accounts || {}).map(ref => "Conta · " + ref),
        "", "Planejar em leitura → editar a cópia → conferir o resultado.",
        "Configurar não autoriza chamadas."],
      options: [
        { key: "save", label: once ? "Conferir seleção" : initial || terminal ? "Salvar nesta conversa" : "Ativar nesta conversa" },
        { key: "preference", label: "Prioridade do planejador" },
        ...Object.entries(roles).map(([key, label]) => ({ key, label: label + " · escolher modelo" })),
        ...(account ? [{ key: "account", label: "Conta · escolher no Nexus" }] : []),
        ...(!once && sample ? [{ key: "preview", label: "Simular um pedido sem chamar modelos" }] : []),
        { key: "reset", label: "Restaurar seleção automática" },
        ...(!once && initial ? [{ key: "off", label: terminal ? "Limpar preferências desta conversa" : "Desativar nesta conversa" }] : []),
        { key: "cancel", label: "Cancelar" }
      ]
    });
    if (!choice || choice === "cancel") return undefined;
    if (choice === "save") return draft;
    if (choice === "off") return null;
    if (choice === "preview") {
      const task = (await sample())?.trim();
      if (!task) continue;
      const info = await discover(draft, task);
      providers = info.providers;
      await select({ title: "Prévia · nenhuma tarefa iniciada", lines: [info.project, info.summary || info.reason].filter(Boolean),
        options: [{ key: "back", label: "Voltar aos modelos" }] });
    } else if (choice === "reset") {
      for (const key of Object.keys(draft)) delete draft[key];
      draft.preference = "balanced";
      providers = null;
    } else if (choice === "account") {
      const ref = await account();
      if (ref) { draft.accounts = { ...draft.accounts, [ref.split(":")[0]]: ref }; providers = null; }
    } else if (choice === "preference") {
      const preferred = await choosePreference(select);
      if (preferred) { draft.preference = preferred; delete draft.planner; }
    } else {
      providers ??= (await discover(draft)).providers;
      const spec = await pickRole(choice, providers, select);
      if (!spec) continue;
      if (spec === "auto") {
        delete draft[choice];
        if (choice === "reviewer") delete draft.review;
      } else {
        if (choice === "reviewer") {
          const review = await select({ title: "Quando revisar?", options: [
            { key: "auto", label: "Por risco · tarefa complexa ou 3+ arquivos" }, { key: "always", label: "Sempre após editar" }] });
          if (!review) continue;
          draft.review = review;
        }
        draft[choice] = spec;
      }
    }
  }
}
