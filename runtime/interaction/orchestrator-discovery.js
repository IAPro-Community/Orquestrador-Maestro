"use strict";

// Discovery only inspects executable versions, catalogues and Nexus availability.
// The session still performs preflight and verifies the actual model after each call.
const { AgyAdapter, ClaudeAdapter, CodexAdapter, OpenCodeAdapter } = require("../providers");
const { detectExecutable, runProbe } = require("../providers/process-execution");
const { supportsModelLock, toolMajor } = require("../providers/model-lock");
const { createNexusAccounts } = require("../accounts/nexus");
const { classifyComplexity } = require("../planner/complexity-gate");
const { sanitizeDiagnostic } = require("../telemetry/diagnostic-sanitizer");
const { discoverModels } = require("./model-catalog");
const { collectEvidence, summarizeEvidence, routingDecision, explainRoutingDecision } = require("../planner/routing-strategy");

// Stage policies in the adapters, not generic "sandboxControl" or a prompt.
// AGY denies write/command tools for plan only. OpenCode only scopes implement.
const hosts = new Map([
  ["claude", { adapter: new ClaudeAdapter(), roles: ["planner", "executor", "reviewer"] }],
  ["codex", { adapter: new CodexAdapter({ verifyModelFromSession: true }), roles: ["planner", "executor", "reviewer"] }],
  ["agy", { adapter: new AgyAdapter(), roles: ["planner"] }],
  ["opencode", { adapter: new OpenCodeAdapter(), roles: ["executor"] }]
]);

const labels = { planner: "planejador", executor: "executor", reviewer: "revisor" };

function assertRole(role, spec) {
  const host = hosts.get(spec?.provider);
  if (!host?.roles.includes(role)) {
    const alternatives = [...hosts].filter(([, h]) => h.roles.includes(role)).map(([id]) => id);
    throw Object.assign(new Error("Permissões incompatíveis com o papel de " + labels[role] + ". Escolha " + alternatives.join(", ") + "."),
      { code: "ORCHESTRATION_ROLE_UNSUPPORTED" });
  }
  if (!supportsModelLock(host.adapter, spec.model) || sanitizeDiagnostic(spec.model) !== spec.model)
    throw Object.assign(new Error("Informe um modelo verificável para o " + labels[role] + "."), { code: "MODEL_LOCK_DISPATCH_UNSUPPORTED" });
}

function assertOrchestrationRoles(profile) {
  for (const role of Object.keys(labels)) {
    if (role === "reviewer" && (!profile?.reviewer || profile.review === "never")) continue;
    assertRole(role, profile?.[role]);
  }
  return profile;
}

async function managedProviders(nexus, run, preferred) {
  try {
    // Nexus.detect() maps both a missing binary and a failed command to
    // installed:false. Only ENOENT allows falling back to native logins.
    nexus ??= createNexusAccounts({ run: async (bin, args) => {
      const result = await run(bin, args);
      if (!result.ok && result.code !== "ENOENT") throw new Error("NEXUS_COMMAND_FAILED");
      return result;
    } });
    const accounts = (await nexus.detect()).installed ? await nexus.list() : [];
    // Bind a suggestion to a concrete profile before showing it for consent.
    // An unavailable preference cannot silently become a different or native login.
    const bindings = new Map();
    for (const provider of hosts.keys()) {
      const own = accounts.filter(a => a.provider === provider);
      const wanted = preferred?.[provider];
      if (!own.length && !wanted) continue;
      const valid = own.filter(a => a.authenticated && a.profile !== "balance" &&
        (!wanted || provider + ":" + a.profile === wanted));
      const match = valid.find(a => a.eligible) || valid.find(a => a.reason === "UNKNOWN_QUOTA");
      bindings.set(provider, match ? provider + ":" + match.profile : null);
    }
    return { bindings, bin: nexus.bin || "nexus" };
  } catch { return null; }
}

async function inspect(provider, { root, detect, run, managed }) {
  const { adapter, roles } = hosts.get(provider);
  const info = { provider, installed: false, roles: [...roles], models: [], reason: null };
  const unavailable = reason => ({ ...info, reason });
  let detected;
  try { detected = await detect({ executable: provider, providerId: provider }); }
  catch { return unavailable("Não foi possível detectar a ferramenta."); }
  if (!detected?.installed) return unavailable("Ferramenta indisponível.");
  info.installed = true;
  if (provider === "opencode" && ![1, 2].includes(toolMajor(detected.version))) {
    return unavailable("OpenCode sem política de edição reconhecida. Use a versão 1.x ou 2.x.");
  }
  // Only query catalogues in the account that would be offered to the user.
  if (!managed) return unavailable("Nexus indisponível para consulta. Escolha um perfil explícito.");
  const ref = managed.bindings.get(provider);
  if (ref === null) return unavailable("Sem conta elegível no Nexus para esta seleção. Confira a conta ou o perfil.");
  info.managed = Boolean(ref);
  try {
    let failed;
    const lookup = async (...args) => {
      const result = await run(...args);
      if (!result.ok) failed = result.code || "FAILED";
      return result;
    };
    const entries = await discoverModels(provider, { root, run: lookup, major: toolMajor(detected.version), prefix: ref ? [managed.bin, ref, "--"] : [] });
    if (!entries.length && failed) return unavailable(failed === "ETIMEDOUT"
      ? "Tempo esgotado ao consultar o catálogo. Tente novamente ou configure models.json."
      : "Falha ao consultar o catálogo. Confira o programa e a conta ou configure models.json.");
    info.models = entries.filter(({ id }) => supportsModelLock(adapter, id) && sanitizeDiagnostic(id) === id)
      .map(({ id, source, homologation }) => ({ id, source, homologation }));
  } catch { return unavailable("Não foi possível consultar o catálogo de modelos."); }
  if (!info.models.length) return unavailable("Nenhum modelo verificável listado. Configure models.json ou escolha um perfil.");
  return info;
}

// Ranking is a preference, not a price or quota estimate. Never invent an ID
// when a catalogue does not contain it. Unknown models keep catalogue order.
function pick(providers, role, tier, fixed, { task = "", observed = [], level = "STANDARD", risk = false } = {}) {
  const candidates = providers.filter(p => !p.reason && p.roles.includes(role))
    .flatMap(p => p.models.map(model => ({ provider: p.provider, ...model })));
  if (fixed) {
    const match = candidates.find(c => c.provider === fixed.provider && c.id === fixed.model);
    return match && { ...match, why: "modelo fixado manualmente" };
  }
  const observedList = Array.isArray(observed) ? observed : [];
  const usableObserved = observedList.filter((entry) => entry && typeof entry === "object" && candidates.some((candidate) => candidate.provider === entry.provider && candidate.id === entry.model));
  const observedModels = new Set(usableObserved.filter((entry) => Number.isInteger(entry.samples) && entry.samples > 0).map((entry) => `${entry.provider}\u0000${entry.model}`));
  if (observedModels.size === 0) {
    const priorities = {
      economy: ["claude-haiku-5-5", "gpt-6-luna", "opencode/deepseek-v4.1-flash", "gemini-4-neon-low"],
      balanced: ["claude-sonnet-5-5", "gemini-4-neon-medium", "gpt-6-luna"],
      deep: ["claude-opus-5-5", "gemini-4-neon-xhigh", "gemini-4-neon-high"]
    };
    for (const id of priorities[tier]) {
      const candidate = candidates.find(model => model.id === id);
      if (candidate) {
        const decision = routingDecision({
          description: task,
          complexity: ({ economy: "simple", balanced: "medium", deep: "expert" })[tier] || "medium",
          kind: role === "reviewer" ? "review" : role === "planner" ? "planning" : "implementation",
          risk: Boolean(risk),
          observed: [],
          // The preference-tier branch intentionally chooses this catalogue
          // entry; keep the explanation bound to the actually chosen model.
          modelCatalog: [{ provider: candidate.provider, id: candidate.id, source: candidate.source, homologation: candidate.homologation }],
          preference: tier
        });
        return { ...candidate, why: { economy: "prioridade de economia", balanced: "equilíbrio", deep: "análise profunda" }[tier], routingDecision: decision, routingExplanation: explainRoutingDecision(decision) };
      }
    }
  }
  const decision = routingDecision({
    description: task,
    complexity: ({ economy: "simple", balanced: "medium", deep: "expert" })[tier] || "medium",
    kind: role === "reviewer" ? "review" : role === "planner" ? "planning" : "implementation",
    risk: Boolean(risk),
    observed: usableObserved,
    modelCatalog: candidates.map((candidate) => ({ provider: candidate.provider, id: candidate.id, source: candidate.source, homologation: candidate.homologation })),
    preference: tier
  });
  if (decision.selected) {
    const chose = candidates.find((candidate) => candidate.provider === decision.selected.provider && candidate.id === decision.selected.model);
    if (chose) {
      const hasObserved = Number.isInteger(decision.selected.stats?.samples) && decision.selected.stats.samples > 0;
      return {
        ...chose,
        why: hasObserved ? `evidência observada (${decision.strategy})` : `seleção advisory (${decision.strategy})`,
        routingDecision: decision,
        routingExplanation: explainRoutingDecision(decision)
      };
    }
  }
  const priorities = {
    economy: ["claude-haiku-5-5", "gpt-6-luna", "opencode/deepseek-v4.1-flash", "gemini-4-neon-low"],
    balanced: ["claude-sonnet-5-5", "gemini-4-neon-medium", "gpt-6-luna"],
    deep: ["claude-opus-5-5", "gemini-4-neon-xhigh", "gemini-4-neon-high"]
  };
  for (const id of priorities[tier]) {
    const candidate = candidates.find(model => model.id === id);
    if (candidate) return { ...candidate, why: { economy: "prioridade de economia", balanced: "equilíbrio", deep: "análise profunda" }[tier], routingDecision: decision };
  }
  return candidates.length ? { ...candidates[0], why: "primeiro compatível, desempenho desconhecido", routingDecision: decision } : null;
}

async function discoverOrchestration({ task = "", root, routingRoot = root, settings = {}, preference = settings.preference || "balanced", detect = detectExecutable, run = runProbe, nexus, preferredAccounts, observed = [], store = null, projectId = null } = {}) {
  if (!["economy", "balanced", "deep"].includes(preference)) {
    throw Object.assign(new Error("Escolha economy, balanced ou deep."), { code: "ORCHESTRATION_PREFERENCE_INVALID" });
  }
  const preferred = { ...(preferredAccounts ?? require("./profiles").getActive({ root }).accounts), ...settings.accounts };
  const managed = await managedProviders(nexus, run, preferred);
  const providers = await Promise.all([...hosts.keys()].map(provider => inspect(provider, { root, detect, run, managed })));
  const { extractMentions } = require("./session-modes");
  const { level, evidence } = classifyComplexity(task, { changedFiles: extractMentions(task) });
  const tier = preference !== "balanced" ? preference :
    ["MICRO", "SIMPLE"].includes(level) ? "economy" : ["COMPLEX", "DEEP"].includes(level) ? "deep" : "balanced";
  let effectiveObserved = Array.isArray(observed) ? observed : [];
  if (effectiveObserved.length === 0) {
    const catalog = providers.filter(p => !p.reason).flatMap(p => p.models.map(model => ({
      provider: p.provider, id: model.id, source: model.source, homologation: model.homologation
    })));
    let storedRuns = [];
    let history = null;
    if (store && typeof store.listRuns === "function") {
      try {
        const listed = await store.listRuns(projectId ? { projectId } : {});
        storedRuns = Array.isArray(listed) ? listed : [];
      } catch { storedRuns = []; }
    }
    if (routingRoot) {
      try {
        history = await require("./routing-evidence").loadRoutingEvidence({ root: routingRoot, projectId });
      } catch { /* evidence is advisory */ }
    }
    const benchmarkRuns = Array.isArray(settings.benchmarkRuns) ? settings.benchmarkRuns : [];
    const historyRuns = Array.isArray(history?.runs) && history.runs.length > 0 ? history.runs : null;
    if (historyRuns) {
      const seen = new Set(historyRuns.map((run) => typeof run?.id === "string" ? run.id : null).filter(Boolean));
      const uniqueStored = storedRuns.filter((run) => !run?.id || !seen.has(run.id));
      effectiveObserved = summarizeEvidence(collectEvidence({
        runs: [...historyRuns, ...uniqueStored],
        benchmarkRuns,
        modelCatalog: catalog
      }));
    } else {
      const historySummary = Array.isArray(history?.summary) ? history.summary : [];
      const observedFromStore = summarizeEvidence(collectEvidence({
        runs: storedRuns,
        benchmarkRuns,
        modelCatalog: catalog
      }));
      const mergedObserved = new Map();
      for (const entry of [...historySummary, ...observedFromStore]) {
        if (!entry || typeof entry.provider !== "string" || typeof entry.model !== "string") continue;
        const key = `${entry.provider}\u0000${entry.model}`;
        const current = mergedObserved.get(key);
        if (!current) { mergedObserved.set(key, { ...entry }); continue; }
        const samples = (Number.isFinite(current.samples) ? current.samples : 0) + (Number.isFinite(entry.samples) ? entry.samples : 0);
        const validatedSamples = (Number.isFinite(current.validatedSamples) ? current.validatedSamples : 0) + (Number.isFinite(entry.validatedSamples) ? entry.validatedSamples : 0);
        const failures = (Number.isFinite(current.failures) ? current.failures : 0) + (Number.isFinite(entry.failures) ? entry.failures : 0);
        const average = (left, right, leftWeight, rightWeight) => {
          const lw = Number.isFinite(leftWeight) ? leftWeight : 0;
          const rw = Number.isFinite(rightWeight) ? rightWeight : 0;
          if (!Number.isFinite(left) && !Number.isFinite(right)) return null;
          if (!Number.isFinite(left)) return right;
          if (!Number.isFinite(right)) return left;
          const total = lw + rw;
          return total > 0 ? (left * lw + right * rw) / total : (left + right) / 2;
        };
        mergedObserved.set(key, {
          ...current, ...entry, samples, validatedSamples, failures,
          successRate: samples > 0 ? validatedSamples / samples : null,
          avgTokens: average(current.avgTokens, entry.avgTokens, current.samples, entry.samples),
          avgDurationMs: average(current.avgDurationMs, entry.avgDurationMs, current.samples, entry.samples),
          avgCostUSD: average(current.avgCostUSD, entry.avgCostUSD, current.samples, entry.samples),
          homologation: entry.homologation || current.homologation || null,
          catalogSource: entry.catalogSource || current.catalogSource || null,
          sources: [...new Set([...(Array.isArray(current.sources) ? current.sources : []), ...(Array.isArray(entry.sources) ? entry.sources : [])])].sort()
        });
      }
      effectiveObserved = [...mergedObserved.values()];
    }
  }
  const plannerOptions = { task, observed: effectiveObserved, level, risk: evidence.some((entry) => entry.kind === "risk-escalation") };
  const planner = pick(providers, "planner", tier, settings.planner, plannerOptions);
  const executor = pick(providers, "executor", "economy", settings.executor, plannerOptions);
  const reviewer = settings.reviewer && pick(providers, "reviewer", "balanced", settings.reviewer, plannerOptions);
  const missing = Object.entries({ planner, executor, ...(settings.reviewer ? { reviewer } : {}) })
    .filter(([, candidate]) => !candidate).map(([role]) => labels[role] + (settings[role] ? " fixado" : ""));
  if (missing.length) {
    const details = providers.filter(p => p.installed && p.reason).map(p => p.provider + ": " + p.reason);
    const reason = ["Sem sugestão para " + missing.join(" e ") + ".", ...details,
      "Confira as ferramentas com doctor ou escolha um perfil com --profile."].join(" ");
    return { profile: null, providers, reason, summary: reason };
  }
  const role = candidate => {
    const account = managed.bindings.get(candidate.provider);
    return { provider: candidate.provider, model: candidate.id, ...(account ? { account } : {}) };
  };
  const profile = assertOrchestrationRoles({
    version: 2, id: "orchestrate", planner: role(planner), executor: role(executor),
    ...(reviewer ? { reviewer: role(reviewer), review: settings.review === "auto" ? "auto" : "always" } : {}),
    limits: { planMaxTurns: 8, implementMaxTurns: 16, timeoutMs: 600000 }
  });
  const describe = candidate => (candidate.id.startsWith(candidate.provider + "/") ? candidate.id : candidate.provider + "/" + candidate.id) +
    (candidate.source === "discovered" ? " (listado)" : " (configurado)");
  const risk = evidence.find(e => e.kind === "risk-escalation");
  const scope = evidence.find(e => e.kind === "scope-files");
  const signals = [risk && "risco em " + risk.value, scope && scope.value + " arquivos citados"].filter(Boolean);
  const complexity = { MICRO: "Ajuste pontual", SIMPLE: "Pedido simples", STANDARD: "Tarefa comum", COMPLEX: "Tarefa complexa", DEEP: "Mudança ampla" }[level];
  const routing = {
    level, tier, assessment: task ? [complexity, ...signals].join(" · ") : "Prévia sem pedido",
    planner: planner.why, executor: executor.why, reviewer: !reviewer ? "sem revisão por IA"
      : profile.review === "auto" ? "em tarefas complexas ou com 3+ arquivos" : "em toda edição"
  };
  const summary = [
    routing.assessment,
    "Planeja em leitura · " + describe(planner) + " · " + planner.why,
    "Executa na cópia · " + describe(executor) + " · " + executor.why,
    reviewer ? "Revisa · " + describe(reviewer) + " · " + routing.reviewer : "Verificação do projeto · sem revisor de IA",
    "Acesso ao modelo, cota e custo não confirmados."
  ].join("\n");
  return { profile, providers, routing, routingDecision: executor?.routingDecision || planner?.routingDecision || null, summary, reason: null };
}

module.exports = { assertRole, assertOrchestrationRoles, discoverOrchestration };
