"use strict";

const { ROUTING_POLICY_V1 } = require("../resolution/routing-policy");

const COMPLEXITY_LEVELS = Object.freeze({
  MICRO: "micro",
  SIMPLE: "simple",
  MEDIUM: "medium",
  COMPLEX: "complex",
  EXPERT: "expert"
});

const HARD_RISK = /(\b(?:security|seguran[cç]a|vulnerab\w*|pentest|audit\w*|production|produ[cç][aã]o|billing|payment|migra[cç][aã]o|migration|schema|rls|auth(?:entication|orization|entica[cç][aã]o|oriza[cç][aã]o)?|permission|permiss[aã]o|secret|token|credential)\b)/iu;
const EXPERT_PATTERNS = [/\b(security|seguran[cç]a|vulnerabilidade|pentest|audit)\b/iu, /\b(performance|otimiza[cç][aã]o|optimize|memory\s*leak)\b/iu, /\b(migration|migra[cç][aã]o)\s.{30,}/iu];
const COMPLEX_PATTERNS = [/\b(arquitetura|architecture|design|planej\w*|plan)\b/iu, /\b(refatorar|refactor|migra\w*|migrate|redesign)\b/iu, /\b(monorepo|multi\s*service|m[úu]ltiplos?\s+(?:m[óo]dulos?|servi[cç]os?))\b/iu];
const SIMPLE_PATTERNS = [/\b(ls|cd|git\s+(status|log|diff))\b/iu, /\b(typo|alinhamento|spacing|espa[cç]amento|label|overflow)\b/iu];
const INVESTIGATION_PATTERN = /\b(investig\w*|debug\w*|diagnos\w*|root\s*cause|por que|why\b|correlat\w*|analis\w*)\b/iu;

function normalizeText(value) { return String(value || "").toLocaleLowerCase("pt-BR"); }

function classifyComplexity(description, details = {}) {
  const text = normalizeText(description);
  if (details.level && Object.values(COMPLEXITY_LEVELS).includes(String(details.level).toLowerCase())) return String(details.level).toLowerCase();
  if (EXPERT_PATTERNS.some((pattern) => pattern.test(text))) return COMPLEXITY_LEVELS.EXPERT;
  if (HARD_RISK.test(text)) return COMPLEXITY_LEVELS.COMPLEX;
  const fileCount = Number(details.fileCount || 0);
  if (fileCount >= 20) return COMPLEXITY_LEVELS.EXPERT;
  if (fileCount >= 8 || COMPLEX_PATTERNS.some((pattern) => pattern.test(text))) return COMPLEXITY_LEVELS.COMPLEX;
  if (SIMPLE_PATTERNS.some((pattern) => pattern.test(text)) && !INVESTIGATION_PATTERN.test(text)) return COMPLEXITY_LEVELS.SIMPLE;
  if (text.length < 32) return COMPLEXITY_LEVELS.MICRO;
  return COMPLEXITY_LEVELS.MEDIUM;
}

function taskKind(description) {
  const text = normalizeText(description);
  if (/\b(plan|planej\w*|arquitetura|architecture|design|spec)\b/iu.test(text)) return "planning";
  if (INVESTIGATION_PATTERN.test(text)) return "investigation";
  if (/\b(review|revis\w*|audit\w*)\b/iu.test(text)) return "review";
  return "implementation";
}

function complexityScore(level) {
  return COMPLEXITY_LEVELS[String(level || "medium").toUpperCase()] ? { micro: 0.1, simple: 0.25, medium: 0.5, complex: 0.75, expert: 1 }[level.toLowerCase()] : 0.5;
}

function normalizeLabel(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function verifiedLockedModel(run) {
  const lock = run?.metadata?.modelLock;
  if (lock?.verified !== true || !Array.isArray(lock.observed) || lock.observed.length !== 1) return null;
  return normalizeLabel(lock.observed[0]);
}

function collectEvidence({ runs = [], benchmarkRuns = [], modelCatalog = [], configured = [] } = {}) {
  const evidence = [];
  const safeRuns = Array.isArray(runs) ? runs : [];
  const safeBenchmarks = Array.isArray(benchmarkRuns) ? benchmarkRuns : [];
  const safeModelCatalog = Array.isArray(modelCatalog) ? modelCatalog : [];
  const safeConfigured = Array.isArray(configured) ? configured : [];
  for (const run of safeRuns) {
    if (!run || typeof run !== "object") continue;
    const telemetry = run?.metadata?.cognitiveTelemetry || {};
    const lock = run?.metadata?.modelLock || null;
    const lockedModel = verifiedLockedModel(run);
    const lockVerified = lockedModel !== null;
    const routeOutcome = run?.metadata?.routeOutcome || null;
    const model = lockedModel
      || (routeOutcome?.matched === true ? normalizeLabel(routeOutcome?.observedModel) : null)
      || normalizeLabel(telemetry.model);
    const provider = normalizeLabel(run?.providerId) || normalizeLabel(telemetry.tool);
    if (!model || !provider || model === "unknown" || provider === "unknown") continue;
    const status = run?.status || telemetry.outcome || "unknown";
    const validated = status === "completed" && (telemetry.resolution?.hardValidated === true || routeOutcome?.resolutionValidated === true);
    const verified = status === "completed" && (
      lock
        ? lockVerified
        : routeOutcome?.matched === true && run?.metadata?.routingObservation?.modelVerified !== false
    );
    evidence.push({
      source: "run-store",
      provider,
      model,
      status,
      verified,
      resolutionValidated: validated,
      policyBound: Boolean(routeOutcome?.policyFingerprint),
      matchedRecommended: routeOutcome ? routeOutcome.matched === true : null,
      tokenInput: Number.isFinite(telemetry.tokenInput) ? telemetry.tokenInput : null,
      tokenOutput: Number.isFinite(telemetry.tokenOutput) ? telemetry.tokenOutput : null,
      tokenSource: telemetry.tokenSource || null,
      durationMs: Number.isFinite(telemetry.durationMs) ? telemetry.durationMs : null,
      costUSD: Number.isFinite(telemetry.costUSD) ? telemetry.costUSD : null,
      complexity: telemetry.budgetTier || null,
    routingPolicyId: routeOutcome?.policyId || null,
    routingPolicyFingerprint: routeOutcome?.policyFingerprint || null,
    skillCount: Number.isInteger(telemetry.skillsLoaded) ? telemetry.skillsLoaded : null,
    childAgentsObserved: Number.isInteger(telemetry.childAgentsObserved) ? telemetry.childAgentsObserved : null
    });
  }
  for (const benchmark of safeBenchmarks) {
    if (!benchmark || typeof benchmark !== "object") continue;
    const name = benchmark?.driver?.name || "benchmark";
    const model = normalizeLabel(benchmark?.model);
    const provider = normalizeLabel(benchmark?.provider);
    if (!model || !provider || model === "unknown" || provider === "unknown") continue;
    const accepted = benchmark?.results?.accepted === true && benchmark?.validation?.passed === true;
    const validated = accepted && benchmark?.evidence?.publicClaimEligible === true;
    const tokens = Number.isFinite(benchmark?.tokens?.total) ? benchmark.tokens.total : null;
    evidence.push({
      source: "benchmark",
      provider,
      model,
      status: accepted ? "completed" : "failed",
      accepted,
      verified: validated,
      resolutionValidated: validated,
      tokenInput: tokens,
      tokenOutput: null,
      tokenSource: benchmark?.tokens?.source || benchmark?.usage?.tokenSource || null,
      durationMs: Number.isFinite(benchmark?.timing?.durationMs) ? benchmark.timing.durationMs : null,
      costUSD: null,
      complexity: benchmark?.scenarioId || null,
      driver: name
    });
  }
  for (const entry of safeModelCatalog) {
    if (!entry || !entry.provider || !entry.id) continue;
    evidence.push({
      source: "catalog",
      provider: entry.provider,
      model: entry.id,
      status: "available",
      verified: false,
      homologation: entry.homologation || null,
      catalogSource: entry.source || "unknown",
      tokenInput: null,
      tokenOutput: null,
      durationMs: null,
      costUSD: null,
      complexity: null
    });
  }
  for (const entry of safeConfigured) {
    if (!entry || !entry.provider || !entry.model) continue;
    evidence.push({
      source: "configured",
      provider: entry.provider,
      model: entry.model,
      status: "available",
      verified: false,
      homologation: entry.homologation || null,
      catalogSource: entry.source || "unknown",
      tokenInput: null,
      tokenOutput: null,
      durationMs: null,
      costUSD: null,
      complexity: null
    });
  }
  return evidence;
}

function summarizeEvidence(evidence = []) {
  const byModel = new Map();
  for (const entry of Array.isArray(evidence) ? evidence : []) {
    if (!entry || typeof entry !== "object" || typeof entry.provider !== "string" || typeof entry.model !== "string") continue;
    const key = `${entry.provider}\u0000${entry.model}`;
    const current = byModel.get(key) || {
      provider: entry.provider,
      model: entry.model,
      samples: 0,
      validatedSamples: 0,
      failures: 0,
      observedTokens: 0,
      observedDurationMs: 0,
      observedCostUSD: 0,
      observedCount: 0,
      homologation: null,
      catalogSource: null,
      sources: new Set()
    };
    current.sources.add(entry.source);
    if (entry.source === "catalog" || entry.source === "configured") {
      current.homologation = entry.homologation || current.homologation;
      current.catalogSource = entry.catalogSource || current.catalogSource;
      continue;
    }
    current.samples += 1;
    const succeeded = entry.status === "completed" && (
      entry.source === "benchmark"
        ? entry.verified === true
        : entry.verified === true && entry.resolutionValidated === true
    );
    if (succeeded) current.validatedSamples += 1;
    if (!succeeded || entry.status === "failed" || entry.status === "blocked" || entry.accepted === false) current.failures += 1;
    const measuredTokenSource = !entry.tokenSource || ["provider-reported", "derived", "opencode-native"].includes(entry.tokenSource);
    if (measuredTokenSource && (Number.isFinite(entry.tokenInput) || Number.isFinite(entry.tokenOutput))) {
      current.observedTokens += (Number.isFinite(entry.tokenInput) ? entry.tokenInput : 0) + (Number.isFinite(entry.tokenOutput) ? entry.tokenOutput : 0);
      current.observedCount += 1;
    }
    if (Number.isFinite(entry.durationMs)) {
      current.observedDurationMs += entry.durationMs;
      current.observedDurationCount = (current.observedDurationCount || 0) + 1;
    }
    if (Number.isFinite(entry.costUSD)) {
      current.observedCostUSD += entry.costUSD;
      current.observedCostCount = (current.observedCostCount || 0) + 1;
    }
    byModel.set(key, current);
  }
  return [...byModel.values()].map((item) => Object.freeze({
    provider: item.provider,
    model: item.model,
    samples: item.samples,
    validatedSamples: item.validatedSamples,
    successRate: item.samples > 0 ? item.validatedSamples / item.samples : null,
    failures: item.failures,
    avgTokens: item.observedCount > 0 ? item.observedTokens / item.observedCount : null,
    avgDurationMs: item.observedDurationCount > 0 ? item.observedDurationMs / item.observedDurationCount : null,
    avgCostUSD: item.observedCostCount > 0 ? item.observedCostUSD / item.observedCostCount : null,
    homologation: item.homologation,
    catalogSource: item.catalogSource,
    sources: Object.freeze([...item.sources].sort())
  })).sort((a, b) => b.validatedSamples - a.validatedSamples || (b.successRate ?? -1) - (a.successRate ?? -1) || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
}

function routingSignals(description, details = {}) {
  return {
    description: String(description || ""),
    complexity: classifyComplexity(description, details),
    kind: taskKind(description),
    risk: HARD_RISK.test(normalizeText(description)),
    files: Array.isArray(details.changedFiles) ? details.changedFiles : [],
    needsTools: /\b(test|tests|teste|git|run|exec|shell|patch|edit|write|criar|criar\s+um)\b/iu.test(normalizeText(description)),
    needsPlanning: ["planning", "review"].includes(taskKind(description)) || complexityScore(classifyComplexity(description, details)) >= 0.75,
    needsInvestigation: taskKind(description) === "investigation",
    contextExtent: Number(details.contextTokens || 0)
  };
}

function normalizeObservedEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
      typeof entry.provider !== "string" || typeof entry.model !== "string") return null;
  const count = (value) => Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
  const measure = (value) => Number.isFinite(value) && value >= 0 ? value : null;
  const samples = count(entry.samples);
  const claimedRate = Number.isFinite(entry.successRate)
    ? Math.min(1, Math.max(0, entry.successRate)) : null;
  const validatedSamples = Number.isFinite(entry.validatedSamples) && entry.validatedSamples >= 0
    ? Math.min(samples, Math.floor(entry.validatedSamples))
    : claimedRate === null ? 0 : Math.round(claimedRate * samples);
  return {
    provider: entry.provider,
    model: entry.model,
    samples,
    validatedSamples,
    failures: count(entry.failures),
    successRate: samples > 0 ? validatedSamples / samples : null,
    avgTokens: measure(entry.avgTokens),
    avgDurationMs: measure(entry.avgDurationMs),
    avgCostUSD: measure(entry.avgCostUSD),
    homologation: typeof entry.homologation === "string" ? entry.homologation : null,
    catalogSource: typeof entry.catalogSource === "string" ? entry.catalogSource : null,
    sources: Array.isArray(entry.sources) ? entry.sources.filter((item) => typeof item === "string") : []
  };
}

function mergeObserved(observed = []) {
  // Duplicate summaries from different evidence surfaces must be combined,
  // never overwritten by whichever source happened to be read last.
  const merged = new Map();
  for (const raw of Array.isArray(observed) ? observed : []) {
    const entry = normalizeObservedEntry(raw);
    if (!entry) continue;
    const key = `${entry.provider}\u0000${entry.model}`;
    const current = merged.get(key);
    if (!current) {
      merged.set(key, entry);
      continue;
    }
    const samples = current.samples + entry.samples;
    const validatedSamples = current.validatedSamples + entry.validatedSamples;
    const failures = current.failures + entry.failures;
    merged.set(key, {
      ...current,
      ...entry,
      samples,
      validatedSamples,
      failures,
      successRate: samples > 0 ? validatedSamples / samples : null,
      avgTokens: weightedAverage(current.avgTokens, current.samples, entry.avgTokens, entry.samples),
      avgDurationMs: weightedAverage(current.avgDurationMs, current.samples, entry.avgDurationMs, entry.samples),
      avgCostUSD: weightedAverage(current.avgCostUSD, current.samples, entry.avgCostUSD, entry.samples),
      homologation: entry.homologation || current.homologation || null,
      catalogSource: entry.catalogSource || current.catalogSource || null,
      sources: [...new Set([...current.sources, ...entry.sources])].sort()
    });
  }
  return merged;
}

function weightedAverage(left, leftWeight, right, rightWeight) {
  const lw = Number.isFinite(leftWeight) ? leftWeight : 0;
  const rw = Number.isFinite(rightWeight) ? rightWeight : 0;
  if (!Number.isFinite(left) && !Number.isFinite(right)) return null;
  if (!Number.isFinite(left)) return right;
  if (!Number.isFinite(right)) return left;
  const total = lw + rw;
  return total > 0 ? (left * lw + right * rw) / total : (left + right) / 2;
}

function routingDecision({ description, complexity, kind, risk, availableProviders = [], observed = [], modelCatalog = [], configured = [], explicitProvider = null, explicitModel = null, preference = "balanced", needsTools = null, contextExtent = null, domain = null } = {}) {
  const signals = { complexity, kind, risk, explicitProvider, explicitModel, preference, needsTools, contextExtent, domain };
  const candidates = [];
  const safeObserved = Array.isArray(observed) ? observed : [];
  const safeCatalog = Array.isArray(modelCatalog) ? modelCatalog : [];
  const safeConfigured = Array.isArray(configured) ? configured : [];
  const providerList = Array.isArray(availableProviders) ? availableProviders : [];
  const observedByKey = mergeObserved(safeObserved);
  const observedEvidence = safeObserved.map(normalizeObservedEntry).filter(Boolean).slice(0, 10);
  const catalog = [...safeCatalog, ...safeConfigured]
    .filter((entry) => entry && typeof entry.provider === "string" && (typeof entry.id === "string" || typeof entry.model === "string"))
    .map((entry) => ({ provider: entry.provider, id: entry.id || entry.model, source: entry.source || "configured", homologation: entry.homologation || null, capabilities: Array.isArray(entry.capabilities) ? entry.capabilities : [] }));
  const providerSet = new Set(providerList.length ? providerList : catalog.map((entry) => entry.provider));
  const seenCatalog = new Set();
  const catalogByKey = new Map();
  for (const entry of catalog) {
    const key = `${entry.provider}\u0000${entry.id}`;
    if (!seenCatalog.has(key)) { seenCatalog.add(key); catalogByKey.set(key, entry); }
    if (providerSet.size && !providerSet.has(entry.provider)) continue;
    if (candidates.some((candidate) => candidate.provider === entry.provider && candidate.model === entry.id)) continue;
    const stats = observedByKey.get(key) || null;
    candidates.push({ provider: entry.provider, model: entry.id, source: entry.source, homologation: entry.homologation, capabilities: entry.capabilities, stats });
  }
  for (const entry of safeObserved) {
    if (!entry || typeof entry.provider !== "string" || typeof entry.model !== "string") continue;
    if (providerSet.size && !providerSet.has(entry.provider)) continue;
    if (!candidates.some((candidate) => candidate.provider === entry.provider && candidate.model === entry.model)) {
      const key = `${entry.provider}\u0000${entry.model}`;
      const declared = catalogByKey.get(key);
      const mergedStats = observedByKey.get(key) || entry;
      candidates.push({
        provider: entry.provider,
        model: entry.model,
        source: "observed",
        homologation: entry.homologation || declared?.homologation || null,
        capabilities: Array.isArray(entry.capabilities) ? entry.capabilities : declared?.capabilities || [],
        stats: mergedStats
      });
    }
  }
  if (explicitModel) {
    const explicitMatches = candidates.filter((candidate) => candidate.model === explicitModel && (!explicitProvider || candidate.provider === explicitProvider));
    const ambiguous = !explicitProvider && explicitMatches.length > 1;
    const explicit = ambiguous ? null : explicitMatches[0] || null;
    const providerAvailable = explicitProvider && (providerSet.size === 0 || providerSet.has(explicitProvider));
    const availableLiteral = !explicit && !ambiguous && explicitProvider && providerAvailable
      ? { provider: explicitProvider, model: explicitModel, source: "explicit", homologation: null, stats: observedByKey.get(`${explicitProvider}\u0000${explicitModel}`) || null }
      : null;
    const selected = explicit || availableLiteral;
    const rationale = ambiguous
      ? ["explicit model target has multiple providers; specify provider"]
      : selected
        ? ["explicit model target"]
        : ["explicit model target is not available; no provider can satisfy it"];
    return Object.freeze({
      schemaVersion: 1,
      strategy: "explicit",
      policy: Object.freeze({ id: ROUTING_POLICY_V1.id, fingerprint: ROUTING_POLICY_V1.fingerprint }),
      signals,
      selected,
      alternatives: candidates.filter((candidate) => !(candidate.model === explicitModel && (!explicitProvider || candidate.provider === explicitProvider))).slice(0, 5),
      rationale,
      evidence: { observed: observedEvidence, catalog: candidates.slice(0, 20) }
    });
  }
  const scoringPool = explicitProvider
    ? candidates.filter((candidate) => candidate.provider === explicitProvider)
    : candidates;
  const scored = scoringPool.map((candidate) => {
    const stats = candidate.stats;
    const successRate = stats?.successRate ?? null;
    const evidenceScore = stats?.samples
      // Failed observations remain negative evidence, even as sample count grows.
      ? (successRate ?? 0.5) * 0.55 + Math.min(1, stats.samples / 10) * 0.25 * Math.max(0, successRate ?? 0.5) + (stats.homologation === "real" ? 0.1 : 0)
      : candidate.homologation === "real" ? 0.35 : 0.2;
    const costScore = Number.isFinite(stats?.avgCostUSD) && stats.avgCostUSD > 0
      ? Math.max(0, 1 - stats.avgCostUSD / 10) * 0.15
      : Number.isFinite(stats?.avgTokens) ? Math.max(0, 1 - stats.avgTokens / 20000) * 0.15 : 0.05;
    const latencyScore = Number.isFinite(stats?.avgDurationMs) ? Math.max(0, 1 - stats.avgDurationMs / 120000) * 0.05 : 0.02;
    const capabilityScore = capabilityFit(candidate, complexity, preference, signals);
    const total = Number((evidenceScore * 0.55 + capabilityScore * 0.25 + costScore * 0.15 + latencyScore * 0.05).toFixed(6));
    const requested = [signals.domain, signals.needsTools ? "tools" : null, Number(signals.contextExtent) >= 8000 ? "long-context" : null].filter(Boolean);
    const capabilities = Array.isArray(candidate.capabilities) ? candidate.capabilities : [];
    const missingCapabilities = requested.filter((item) => !capabilities.includes(item));
    return {
      ...candidate,
      score: total,
      missingCapabilities,
      rationale: {
        evidence: Number((evidenceScore * 0.55).toFixed(6)),
        capability: Number((capabilityScore * 0.25).toFixed(6)),
        cost: Number((costScore * 0.15).toFixed(6)),
        latency: Number((latencyScore * 0.05).toFixed(6))
      }
    };
  }).sort((a, b) => b.score - a.score || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
  const selected = scored[0] || null;
  const rationale = [];
  if (!selected) rationale.push(explicitProvider ? `no eligible model evidence for explicit provider=${explicitProvider}` : "no eligible model evidence");
  else {
    if (Array.isArray(selected.missingCapabilities) && selected.missingCapabilities.length) rationale.push(`missing capabilities=${selected.missingCapabilities.join(",")}`);
    const selectedSamples = Number.isFinite(selected.stats?.samples) ? selected.stats.samples : 0;
    const selectedValidated = Number.isFinite(selected.stats?.validatedSamples) ? selected.stats.validatedSamples : 0;
    if (selectedSamples > 0) {
      rationale.push(selected.homologation ? "catalog evidence plus observed outcomes" : "observed outcomes; catalog metadata unverified");
      rationale.push(`observed outcome sample=${selectedSamples}, validated=${selectedValidated}`);
    } else {
      rationale.push(selected.homologation ? "catalog evidence available" : "catalog entry only; performance unverified");
      rationale.push(selected.homologation && selected.homologation !== "real"
        ? `catalog homologation=${selected.homologation}; no observed outcome samples`
        : "no observed outcome samples");
    }
    rationale.push(`complexity=${complexity}; kind=${kind}; risk=${risk ? "high" : "standard"}`);
  }
  return Object.freeze({
    schemaVersion: 1,
    strategy: "evidence-based",
    policy: Object.freeze({ id: ROUTING_POLICY_V1.id, fingerprint: ROUTING_POLICY_V1.fingerprint }),
    signals,
    selected: selected ? { provider: selected.provider, model: selected.model, source: selected.source, homologation: selected.homologation, stats: selected.stats || null, missingCapabilities: selected.missingCapabilities || [] } : null,
    alternatives: scored.slice(1, 6).map((candidate) => ({ provider: candidate.provider, model: candidate.model, score: candidate.score, rationale: candidate.rationale })),
    rationale: Object.freeze(rationale),
    evidence: Object.freeze({ observed: observedEvidence, catalog: candidates.slice(0, 20).map((candidate) => ({ provider: candidate.provider, model: candidate.model, source: candidate.source, homologation: candidate.homologation })) })
  });
}

function capabilityFit(candidate, complexity, preference, signals = {}) {
  const score = complexityScore(complexity);
  const real = candidate.homologation === "real" ? 0.15 : candidate.homologation === "simulated" ? 0.05 : 0;
  const preferenceBonus = preference === "deep" ? (score >= 0.75 ? 0.2 : 0.02) : preference === "economy" ? (score <= 0.25 ? 0.2 : 0.02) : score >= 0.75 ? 0.12 : 0.08;
  const capabilities = Array.isArray(candidate.capabilities) ? candidate.capabilities : [];
  const requested = [signals.domain, signals.needsTools ? "tools" : null, Number(signals.contextExtent) >= 8000 ? "long-context" : null].filter(Boolean);
  const fit = requested.length ? requested.filter((item) => capabilities.includes(item)).length / requested.length : 0.5;
  return Math.min(1, real + preferenceBonus + score * 0.35 + fit * 0.1);
}

function explainRoutingDecision(decision) {
  if (!decision || typeof decision !== "object") return "";
  const lines = [
    "Routing: " + decision.strategy,
    "Signals: complexity=" + decision.signals.complexity + "; kind=" + decision.signals.kind + "; risk=" + (decision.signals.risk ? "high" : "standard"),
    "Selected: " + (decision.selected ? decision.selected.provider + "/" + decision.selected.model : "none")
  ];
  if (decision.selected?.missingCapabilities?.length) lines.push("Missing capabilities: " + decision.selected.missingCapabilities.join(", "));
  for (const reason of decision.rationale || []) lines.push("  - " + reason);
  return lines.join("\n");
}

module.exports = { COMPLEXITY_LEVELS, classifyComplexity, taskKind, routingSignals, collectEvidence, summarizeEvidence, routingDecision, explainRoutingDecision };

async function loadRoutingEvidence({ store = null, projectId = null, benchmarkRuns = [], modelCatalog = [], configured = [] } = {}) {
  let runs = [];
  if (store && typeof store.listRuns === "function") {
    try {
      runs = await store.listRuns(projectId ? { projectId } : {});
      if (!Array.isArray(runs)) runs = [];
    } catch { runs = []; }
  }
  const evidence = collectEvidence({ runs, benchmarkRuns, modelCatalog, configured });
  return Object.freeze({ runs: runs.slice(0, 500), benchmarkRuns: benchmarkRuns.slice(0, 200), modelCatalog, configured, evidence, summary: summarizeEvidence(evidence) });
}

module.exports = { ...module.exports, loadRoutingEvidence };

function providerSummary(evidence = []) {
  const byProvider = new Map();
  for (const entry of Array.isArray(evidence) ? evidence : []) {
    if (!entry || typeof entry !== "object" || typeof entry.provider !== "string" || !entry.provider || typeof entry.model !== "string" || !entry.model) continue;
    const current = byProvider.get(entry.provider) || { provider: entry.provider, samples: 0, validated: 0, failures: 0, models: new Set() };
    current.models.add(entry.model);
    if (entry.source === "run-store" || entry.source === "benchmark") {
      current.samples += 1;
      const validated = entry.source === "benchmark"
        ? entry.verified === true
        : entry.verified === true && entry.resolutionValidated === true;
      if (validated) current.validated += 1;
      if (entry.status === "failed" || entry.status === "blocked" || entry.accepted === false) current.failures += 1;
    }
    byProvider.set(entry.provider, current);
  }
  return [...byProvider.values()].map((item) => Object.freeze({
    provider: item.provider,
    samples: item.samples,
    validated: item.validated,
    failures: item.failures,
    models: Object.freeze([...item.models].sort())
  })).sort((a, b) => b.validated - a.validated || a.provider.localeCompare(b.provider));
}

module.exports = { ...module.exports, providerSummary };

function routeOutcomeRecord({ run = null, decision = null, observed = null } = {}) {
  if (!run || !decision) return null;
  const lockedModel = verifiedLockedModel(run);
  const observedModel = lockedModel || normalizeLabel(observed?.observedModel);
  const modelVerified = lockedModel !== null;
  const matched = modelVerified && lockedModel !== null &&
    decision.selected?.provider === run.providerId && decision.selected?.model === lockedModel;
  const observedModelForRecord = matched ? lockedModel : (modelVerified ? observedModel : "unknown");
  return Object.freeze({
    schemaVersion: 1,
    policyId: decision.policy?.id || null,
    policyFingerprint: decision.policy?.fingerprint || null,
    selectedProvider: decision.selected?.provider || null,
    selectedModel: decision.selected?.model || null,
    observedProvider: observed?.observedProvider || run.providerId || null,
    observedModel: observedModelForRecord,
    matched,
    outcome: run.status || observed?.outcome || "unknown",
    resolutionValidated: run.metadata?.resolution?.outcome?.state === "validated",
    usageComplete: run.metadata?.cognitiveTelemetry?.usageComplete === true,
    tokens: Number.isFinite(run.metadata?.cognitiveTelemetry?.tokenInput) && Number.isFinite(run.metadata?.cognitiveTelemetry?.tokenOutput)
      && run.metadata?.cognitiveTelemetry?.usageComplete === true
      && ["provider-reported", "derived"].includes(run.metadata?.cognitiveTelemetry?.tokenSource)
      ? run.metadata.cognitiveTelemetry.tokenInput + run.metadata.cognitiveTelemetry.tokenOutput
      : null,
    durationMs: run.metadata?.cognitiveTelemetry?.durationMs ?? null,
    childAgents: run.metadata?.cognitiveTelemetry?.childAgentsObserved ?? null,
    createdAt: run.completedAt || new Date().toISOString()
  });
}

module.exports = { ...module.exports, routeOutcomeRecord };
