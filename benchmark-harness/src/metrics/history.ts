/**
 * Benchmark history and condition comparison helpers.
 * These helpers are read-only/offline: they compare recorded run reports and
 * never execute a provider or claim that a local comparison is promotion evidence.
 */

import type { BenchmarkRunReport, Condition } from '../types/run.js';
import { ARM_DEFINITIONS, parseCondition, unsupportedConditionMessage, type ComparisonArm } from '../conditions.js';

export interface ArmSummary {
  arm: ComparisonArm;
  label: string;
  conditions: Condition[];
  runs: number;
  accepted: number;
  acceptRate: number | null;
  meanTokens: number | null;
  medianTokens: number | null;
  trustedMedianTokens?: number | null;
  meanDurationMs: number | null;
  tokenSamples: number;
  trustedTokenSamples?: number;
}

export interface HistoryComparison {
  schemaVersion: 1;
  groups: ArmSummary[];
  comparable: boolean;
  sharedScenarios: number;
  trustedTokenSamples: number;
  limitation: string;
}

const ARM_DEFINITIONS_WITH_CONDITIONS = ARM_DEFINITIONS.map((definition) => ({
  arm: definition.arm,
  label: definition.label,
  conditions: [definition.condition],
}));

function numericMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function summarizeArm(definition: { arm: ComparisonArm; label: string; conditions: Condition[] }, runs: BenchmarkRunReport[]): ArmSummary {
  const accepted = runs.filter((run) => run.results?.accepted === true).length;
  const tokenRuns = runs.filter((run) => typeof run.tokens?.total === 'number' && Number.isFinite(run.tokens.total));
  const tokens: number[] = tokenRuns.map((run) => run.tokens.total as number);
  const trustedTokens = tokenRuns.filter((run) => {
    const source = run.tokens?.source;
    const confidence = run.tokens?.confidence;
    return (source === 'provider-reported' && confidence === 'exact') || (source === 'opencode-native' && (confidence === 'exact' || confidence === 'reliable'));
  }).map((run) => run.tokens.total as number);
  const durations = runs.map((run) => run.timing?.durationMs).filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return {
    arm: definition.arm,
    label: definition.label,
    conditions: [...definition.conditions],
    runs: runs.length,
    accepted,
    acceptRate: runs.length > 0 ? accepted / runs.length : null,
    meanTokens: tokens.length > 0 ? tokens.reduce((sum, value) => sum + value, 0) / tokens.length : null,
    medianTokens: numericMedian(tokens),
    trustedMedianTokens: numericMedian(trustedTokens),
    meanDurationMs: durations.length > 0 ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null,
    tokenSamples: tokens.length,
    trustedTokenSamples: trustedTokens.length,
  };
}

function comparisonKeyOf(run: BenchmarkRunReport): string {
  return [
    run.scenarioId,
    run.scenarioHash ?? '',
    run.taskHash ?? '',
    run.fixtureHash ?? run.fixture?.hash ?? '',
    run.provider ?? '',
    run.model ?? '',
    run.driver?.name ?? '',
    run.driver?.version ?? '',
  ].join('\u0000');
}

// A run that failed before its fixture was read has no identity: two of those are not the same work.
export const isIdentified = (run: BenchmarkRunReport): boolean => Boolean(run.model && (run.fixtureHash || run.fixture?.hash));

// Between arms the driver differs by design (the tool alone against Maestro running it), so it is not part of the pair.
// The provider is: both arms must have run the same one.
function armKeyOf(run: BenchmarkRunReport): string {
  return [
    run.scenarioId,
    run.scenarioHash ?? '',
    run.taskHash ?? '',
    run.fixtureHash ?? run.fixture?.hash ?? '',
    run.provider ?? '',
    run.model ?? '',
  ].join('\u0000');
}

function sharedKeyCount(left: BenchmarkRunReport[], right: BenchmarkRunReport[]): number {
  const leftKeys = new Set(left.map(comparisonKeyOf));
  const rightKeys = new Set(right.map(comparisonKeyOf));
  return [...leftKeys].filter((key) => rightKeys.has(key)).length;
}

export function compareConditionArms(runs: BenchmarkRunReport[]): HistoryComparison {
  for (const run of runs) {
    if (!parseCondition(run.condition)) throw new Error(unsupportedConditionMessage(run.condition));
  }
  const groups = ARM_DEFINITIONS_WITH_CONDITIONS.map((definition) => summarizeArm(
    definition,
    runs.filter((run) => definition.conditions.includes(run.condition)),
  ));
  const present = groups.filter((group) => group.runs > 0);
  const armKeySets = present.map((group) => new Set(runs.filter((run) => group.conditions.includes(run.condition) && isIdentified(run)).map(armKeyOf)));
  const sharedKeys = armKeySets.length >= 2
    ? [...armKeySets[0]].filter((key) => armKeySets.slice(1).every((set) => set.has(key))).length
    : 0;
  return {
    schemaVersion: 1,
    groups,
    comparable: present.length >= 2 && sharedKeys > 0,
    sharedScenarios: sharedKeys,
    trustedTokenSamples: groups.reduce((sum, group) => sum + (group.trustedTokenSamples ?? 0), 0),
    limitation: 'A/B/C/D grouping is descriptive. Container isolation, fixture identity, model identity and independent verification are still required before promotion claims.',
  };
}

export function compareCurrentAgainstHistory(current: BenchmarkRunReport[], history: BenchmarkRunReport[]): {
  schemaVersion: 1;
  current: ReturnType<typeof compareConditionArms>;
  previous: ReturnType<typeof compareConditionArms>;
  deltas: Array<{ arm: ComparisonArm; comparable: boolean; sharedScenarios: number; acceptRateDelta: number | null; medianTokenDelta: number | null }>;
} {
  const currentSummary = compareConditionArms(current);
  const previousSummary = compareConditionArms(history);
  const deltas = currentSummary.groups.map((group) => {
    const previous = previousSummary.groups.find((item) => item.arm === group.arm);
    const currentRuns = current.filter((run) => group.conditions.includes(run.condition) && isIdentified(run));
    const previousRuns = history.filter((run) => group.conditions.includes(run.condition) && isIdentified(run));
    // Only scenarios present on both sides: anything else would be reported as a change over time.
    const previousKeys = new Set(previousRuns.map(comparisonKeyOf));
    const currentKeys = new Set(currentRuns.map(comparisonKeyOf));
    const definition = ARM_DEFINITIONS_WITH_CONDITIONS.find((item) => item.arm === group.arm)!;
    const now = summarizeArm(definition, currentRuns.filter((run) => previousKeys.has(comparisonKeyOf(run))));
    const before = summarizeArm(definition, previousRuns.filter((run) => currentKeys.has(comparisonKeyOf(run))));
    const shared = sharedKeyCount(currentRuns, previousRuns);
    const comparable = group.runs > 0 && (previous?.runs ?? 0) > 0 && shared > 0;
    return {
      arm: group.arm,
      comparable,
      sharedScenarios: shared,
      acceptRateDelta: comparable && now.acceptRate !== null && before.acceptRate !== null
        ? now.acceptRate - before.acceptRate : null,
      medianTokenDelta: comparable && typeof now.trustedMedianTokens === 'number' && typeof before.trustedMedianTokens === 'number'
        ? now.trustedMedianTokens - before.trustedMedianTokens : null,
    };
  });
  return { schemaVersion: 1, current: currentSummary, previous: previousSummary, deltas };
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function sanitizeResolution(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  return {
    state: typeof source.state === 'string' ? source.state : null,
    taskCount: finiteOrNull(source.taskCount),
    validatedTaskCount: finiteOrNull(source.validatedTaskCount),
    firstPassValidatedTaskCount: finiteOrNull(source.firstPassValidatedTaskCount),
    failedTaskCount: finiteOrNull(source.failedTaskCount),
    blockedTaskCount: finiteOrNull(source.blockedTaskCount),
    needsAttentionTaskCount: finiteOrNull(source.needsAttentionTaskCount),
    providerSwitches: finiteOrNull(source.providerSwitches),
    automaticRetries: finiteOrNull(source.automaticRetries),
    escalations: finiteOrNull(source.escalations),
    tokensToValidatedOutcome: finiteOrNull(source.tokensToValidatedOutcome),
  };
}

function sanitizeToolUsage(value: unknown): Record<string, number | null> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  return {
    calls: finiteOrNull(source.calls),
    filesRead: finiteOrNull(source.filesRead),
    filesModified: finiteOrNull(source.filesModified),
    filesCreated: finiteOrNull(source.filesCreated),
    filesDeleted: finiteOrNull(source.filesDeleted),
  };
}

export function sanitizeRunsForHistory(runs: BenchmarkRunReport[]): Array<Record<string, unknown>> {
  return runs.map((run) => {
    const config = run.driver?.config ?? {};
    const allowedConfig = ['maestroRuntimeCommit', 'adaptiveResolutionPolicyId', 'adaptiveResolutionPolicyFingerprint', 'policyId', 'policyFingerprint', 'preference']
      .filter((key) => typeof config[key] === 'string' || typeof config[key] === 'number' || typeof config[key] === 'boolean')
      .reduce<Record<string, unknown>>((result, key) => ({ ...result, [key]: config[key] }), {});
    const validation = run.validation && typeof run.validation === 'object' && !Array.isArray(run.validation)
      ? { passed: run.validation.passed === true }
      : null;
    return {
      runId: run.runId,
      pairId: run.pairId ?? null,
      replicate: run.replicate ?? null,
      scenarioId: run.scenarioId,
      scenarioHash: run.scenarioHash ?? null,
      condition: run.condition,
      model: run.model ?? null,
      provider: run.provider ?? null,
      driver: { name: run.driver?.name ?? null, version: run.driver?.version ?? null, config: allowedConfig },
      environment: run.environment ? {
        os: run.environment.os ?? null,
        arch: run.environment.arch ?? null,
        container: run.environment.container ?? null,
        containerImage: run.environment.containerImage ?? null,
        networkMode: run.environment.networkMode ?? null,
        forwardedEnvNames: Array.isArray(run.environment.forwardedEnvNames)
          ? run.environment.forwardedEnvNames
            .filter((name): name is string => typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,127}$/u.test(name))
            .slice(0, 64)
          : null,
        isolated: run.environment.isolated ?? null,
        nodeVersion: run.environment.nodeVersion ?? null,
      } : null,
      status: run.status,
      // A code is kept; a message may carry local paths or output.
      failureType: run.failureType ? (/^[\w.:-]{1,64}$/u.test(run.failureType) ? run.failureType : 'unclassified') : null,
      accepted: run.results?.accepted === true,
      publicClaimEligible: run.evidence?.publicClaimEligible === true,
      acceptanceRate: finiteOrNull(run.results?.acceptanceRate),
      tokens: {
        total: finiteOrNull(run.tokens?.total),
        source: typeof run.tokens?.source === 'string' ? run.tokens.source : null,
        confidence: typeof run.tokens?.confidence === 'string' ? run.tokens.confidence : null,
      },
      durationMs: finiteOrNull(run.timing?.durationMs),
      taskHash: run.taskHash ?? null,
      fixtureHash: run.fixtureHash ?? run.fixture?.hash ?? null,
      toolUsage: sanitizeToolUsage(run.toolUsage),
      validation,
      resolution: sanitizeResolution(run.resolution),
      createdAt: run.createdAt,
    };
  });
}
