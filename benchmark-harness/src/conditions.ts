/**
 * Canonical benchmark condition and comparison-arm registry.
 *
 * The four experimental conditions map 1:1 to the A/B/C/D arms used by the
 * descriptive history comparison:
 *   A = vanilla           (harness directs the agent, single agent)
 *   B = maestro           (Maestro workflow, single agent)
 *   C = maestro-focus     (Maestro workflow with separate focus profile)
 *   D = maestro-adaptive  (policy-bound multi-agent Adaptive Resolution)
 *
 * Unknown conditions always fail closed: they are never silently coerced to
 * a valid arm.
 */

import { createHash } from 'node:crypto';
import type { Condition } from './types/run.js';

export type { Condition } from './types/run.js';

export type ComparisonArm = 'A' | 'B' | 'C' | 'D';

export interface ArmDefinition {
  arm: ComparisonArm;
  label: string;
  condition: Condition;
}

export const ARM_DEFINITIONS: ReadonlyArray<ArmDefinition> = [
  { arm: 'A', label: 'single-agent-direct', condition: 'vanilla' },
  { arm: 'B', label: 'maestro-single-agent', condition: 'maestro' },
  { arm: 'C', label: 'maestro-separate-planning', condition: 'maestro-focus' },
  { arm: 'D', label: 'maestro-multi-agent', condition: 'maestro-adaptive' },
];

/** All conditions in arm order. */
export const BENCHMARK_CONDITIONS: ReadonlyArray<Condition> = ARM_DEFINITIONS.map((item) => item.condition);

export function isBenchmarkCondition(value: unknown): value is Condition {
  return typeof value === 'string' && (BENCHMARK_CONDITIONS as ReadonlyArray<string>).includes(value);
}

/**
 * Parse a condition argument. Returns `null` for unknown values so callers can
 * fail closed with a clear message instead of guessing an arm.
 */
export function parseCondition(value: unknown): Condition | null {
  return isBenchmarkCondition(value) ? value : null;
}

/** Condition string used for unsupported input in error messages. */
export function unsupportedConditionMessage(value: unknown): string {
  return `unsupported condition '${String(value)}'. Supported conditions (A/B/C/D): ${BENCHMARK_CONDITIONS.join(', ')}`;
}

/** Arm that a condition belongs to, or `null` when the condition is unknown. */
export function armForCondition(condition: unknown): ComparisonArm | null {
  const definition = ARM_DEFINITIONS.find((item) => item.condition === condition);
  return definition ? definition.arm : null;
}

/** Definition for an unknown arm returns `null` rather than a fallback. */
export function definitionForArm(arm: unknown): ArmDefinition | null {
  return ARM_DEFINITIONS.find((item) => item.arm === arm) ?? null;
}

/** Conditions executed by the historical `pair` command. */
export const DEFAULT_PAIR_CONDITIONS: ReadonlyArray<Condition> = ['vanilla', 'maestro', 'maestro-focus'];

/** Conditions required by the explicit four-arm `pair --arms a,b,c,d` mode. */
export const ALL_ARM_CONDITIONS: ReadonlyArray<Condition> = [...BENCHMARK_CONDITIONS];

/** `maestro-adaptive` is policy-bound and must never be inferred. */
export function requiresPolicyBoundIdentity(condition: Condition): boolean {
  return condition === 'maestro-adaptive';
}

/**
 * Adaptive pair identifiers accepted by the runtime: opaque, non-sensitive,
 * bounded length. Mirrors runtime/resolution/progressive-planning.js.
 */
export function isSafePairId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value);
}

export type ArmsSpecResult =
  | { valid: true; conditions: Condition[] }
  | { valid: false; message: string };

/**
 * Parse an explicit `--arms` list. Accepts `all`, canonical condition names
 * and arm letters (A/B/C/D). Unknown entries fail closed with a clear message.
 */
export function resolveArmsSpec(value: unknown): ArmsSpecResult {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return { valid: false, message: 'arms specification is required' };
  }
  const raw = value.trim();
  if (raw.toLowerCase() === 'all') {
    return { valid: true, conditions: [...BENCHMARK_CONDITIONS] };
  }
  const requested = new Set<Condition>();
  for (const token of raw.split(',').map((item) => item.trim()).filter(Boolean)) {
    const byCondition = parseCondition(token);
    if (byCondition) {
      requested.add(byCondition);
      continue;
    }
    const byArm = ARM_DEFINITIONS.find((definition) => definition.arm === token.toUpperCase());
    if (byArm) {
      requested.add(byArm.condition);
      continue;
    }
    return {
      valid: false,
      message: `unsupported arm/condition '${token}'. Use A/B/C/D or ${BENCHMARK_CONDITIONS.join(', ')}`,
    };
  }
  if (requested.size === 0) {
    return { valid: false, message: 'arms specification selects no conditions' };
  }
  return {
    valid: true,
    conditions: BENCHMARK_CONDITIONS.filter((condition) => requested.has(condition)),
  };
}

/**
 * Deterministic pairId for explicit four-arm executions that include
 * maestro-adaptive. Derived only from scenario identity and selected arms; it
 * is an opaque grouping key and never claims policy confirmation.
 */
export function deterministicArmsPairId(
  scenario: { id: string; task: string; fixture: { path: string } },
  conditions: Condition[],
): string {
  const digest = createHash('sha256')
    .update([scenario.id, scenario.task, scenario.fixture.path, [...conditions].sort().join(',')].join('\u0000'))
    .digest('hex')
    .slice(0, 24);
  return `arms-${digest}`;
}
