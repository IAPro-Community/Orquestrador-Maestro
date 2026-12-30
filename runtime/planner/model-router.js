"use strict";

const routingStrategy = require("./routing-strategy");

const COMPLEXITY_LEVELS = Object.freeze({
  SIMPLE: "simple",
  MEDIUM: "medium",
  COMPLEX: "complex",
  EXPERT: "expert"
});

// Padrões para classificação automática
const SIMPLE_PATTERNS = [
  /\b(ls|cd|mkdir|rm|cp|mv|cat|grep|find|echo|pwd|which|curl|wget)\b/i,
  /\b(npm\s+(install|i|ci|run|test|build)|yarn|pnpm|bun)\b/i,
  /\b(git\s+(status|log|diff|add|commit|push|pull|checkout|branch))\b/i,
  /\b(shell|comando|executar|rodar|instalar|listar)\b/i
];

const COMPLEX_PATTERNS = [
  /\b(arquitetura|architecture|design|planej|planejar|plan)\b/i,
  /\b(refatorar|refactor|migra|migrate|redesign)\b/i,
  /\b(crie|criar|construir|build|montar)\s.{20,}/i,  // Intenções longas
  /\b(clone|ifood|uber|airbnb|saas|dashboard)\b/i,
  /\b(prompt|spec|especificação|requisito)\b/i
];

const EXPERT_PATTERNS = [
  /\b(security|segurança|vulnerabilidade|pentest|audit)\b/i,
  /\b(performance|otimização|optimize|memory\s*leak)\b/i,
  /\b(migration|migração)\s.{30,}/i
];

// Configuração de modelos por provider e complexidade
const MODEL_MATRIX = Object.freeze({
  simple: {
    preferred: [
      { provider: "opencode", model: "deepseek/deepseek-chat-v4-0324", cost: 0.14 },
      { provider: "opencode", model: "groq/llama-3.3-70b", cost: 0 },
      { provider: "codex", model: "gpt-4o-mini", cost: 0.15 }
    ]
  },
  medium: {
    preferred: [
      { provider: "opencode", model: "deepseek/deepseek-reasoner-v4", cost: 0.44 },
      { provider: "codex", model: "gpt-4o-mini", cost: 0.15 },
      { provider: "claude", model: "claude-haiku-4", cost: 1.00 }
    ]
  },
  complex: {
    preferred: [
      { provider: "claude", model: "claude-sonnet-4-20250514", cost: 3.00 },
      { provider: "codex", model: "o3-mini", cost: 1.10 },
      { provider: "opencode", model: "deepseek/deepseek-reasoner-v4", cost: 0.44 }
    ]
  },
  expert: {
    preferred: [
      { provider: "claude", model: "claude-opus-4-20250514", cost: 15.00 },
      { provider: "claude", model: "claude-sonnet-4-20250514", cost: 3.00 },
      { provider: "codex", model: "o3", cost: 10.00 }
    ]
  }
});

function classifyComplexity(description) {
  const text = String(description || "");
  if (EXPERT_PATTERNS.some((p) => p.test(text))) return COMPLEXITY_LEVELS.EXPERT;
  if (COMPLEX_PATTERNS.some((p) => p.test(text))) return COMPLEXITY_LEVELS.COMPLEX;
  if (SIMPLE_PATTERNS.some((p) => p.test(text))) return COMPLEXITY_LEVELS.SIMPLE;
  return COMPLEXITY_LEVELS.MEDIUM;
}

function selectModel(complexity, availableProviders = [], options = {}) {
  const safeOptions = options && typeof options === "object" && !Array.isArray(options) ? options : {};
  const providers = Array.isArray(availableProviders) ? availableProviders : [];
  const key = String(complexity || "medium").toLowerCase();
  const candidates = MODEL_MATRIX[key]?.preferred || MODEL_MATRIX.medium.preferred;
  const observed = Array.isArray(safeOptions.observed) ? safeOptions.observed.filter((entry) => entry && typeof entry === "object") : [];
  const catalog = Array.isArray(safeOptions.modelCatalog) ? safeOptions.modelCatalog : candidates.map((candidate) => ({
    provider: candidate.provider,
    id: candidate.model,
    source: "configured",
    homologation: "none"
  }));
  const explicitTarget = Boolean(safeOptions.explicitModel || safeOptions.explicitProvider);
  if (observed.length > 0 || safeOptions.evidenceBased === true || explicitTarget) {
    const decision = routingStrategy.routingDecision({
      description: safeOptions.description || "",
      complexity: key,
      kind: safeOptions.kind || "implementation",
      risk: Boolean(safeOptions.risk),
      availableProviders: providers,
      observed,
      modelCatalog: catalog,
      configured: [],
      explicitProvider: safeOptions.explicitProvider || null,
      explicitModel: safeOptions.explicitModel || null,
      preference: safeOptions.preference || "balanced"
    });
    if (decision.selected) {
      const matrix = candidates.find((candidate) => candidate.provider === decision.selected.provider && candidate.model === decision.selected.model);
      return Object.freeze({
        provider: decision.selected.provider,
        model: decision.selected.model,
        cost: matrix?.cost ?? null,
        source: decision.selected.source || "evidence",
        homologation: decision.selected.homologation || null,
        score: decision.selected.stats?.successRate ?? null,
        rationale: decision.rationale,
        routingDecision: decision
      });
    }
    // Evidence-based, availability-scoped, or explicit targets never fall
    // through to an unrelated MODEL_MATRIX entry.
    return null;
  }
  // Prefer first available provider only after evidence-based selection has no candidate.
  for (const candidate of candidates) {
    if (!providers.length || providers.includes(candidate.provider)) {
      return candidate;
    }
  }
  return null;
}

function selectModelDetailed(complexity, availableProviders = [], options = {}) {
  const selected = selectModel(complexity, availableProviders, options);
  return Object.freeze({
    ...selected,
    schemaVersion: 1,
    mode: "advisory"
  });
}

function estimateCost(tasks, options = {}) {
  const list = Array.isArray(tasks) ? tasks : [];
  const safeOptions = options && typeof options === "object" ? options : {};
  return list.reduce((total, task) => {
    const model = selectModel(task?.complexity, Array.isArray(safeOptions.availableProviders) ? safeOptions.availableProviders : [], safeOptions);
    // Rough estimate: ~2000 tokens input + ~4000 output per task
    const inputTokens = (Number.isFinite(task?.estimatedInputTokens) ? task.estimatedInputTokens : 2000) / 1_000_000;
    const outputTokens = (Number.isFinite(task?.estimatedOutputTokens) ? task.estimatedOutputTokens : 4000) / 1_000_000;
    const rate = Number.isFinite(model?.cost) ? model.cost : 0;
    return total + (rate * inputTokens) + (rate * 3 * outputTokens);
  }, 0);
}

module.exports = {
  COMPLEXITY_LEVELS, MODEL_MATRIX,
  classifyComplexity, selectModel, selectModelDetailed, estimateCost
};
