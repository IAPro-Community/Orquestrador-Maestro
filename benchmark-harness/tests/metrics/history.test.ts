import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compareConditionArms, compareCurrentAgainstHistory, sanitizeRunsForHistory } from '../../src/metrics/history.js';
import { TokenConfidence, TokenSource } from '../../src/types/tokens.js';
import type { BenchmarkRunReport } from '../../src/types/run.js';

function run(overrides: Partial<BenchmarkRunReport>): BenchmarkRunReport {
  return {
    runId: 'r-' + Math.random().toString(36).slice(2),
    scenarioId: 's1',
    condition: 'vanilla',
    model: 'model-1',
    driver: { name: 'opencode', version: '1' },
    fixture: { path: '.', hash: 'fixture-1' },
    status: 'passed',
    results: { acceptanceRate: 1, accepted: true, criteria: [] },
    tokens: { inputTokens: 100, outputTokens: 50, reasoningTokens: null, cacheReadTokens: null, cacheWriteTokens: null, total: 150, source: TokenSource.ProviderReported, confidence: TokenConfidence.Exact },
    timing: { startMs: 0, endMs: 1000, durationMs: 1000 },
    evidence: { rawDir: '/tmp', agentOutput: 'secret content', verifierOutput: '' },
    taskHash: 'task-1',
    fixtureHash: 'fixture-1',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('benchmark history', () => {
  it('groups the four comparison arms descriptively', () => {
    const summary = compareConditionArms([
      run({ condition: 'vanilla', tokens: { ...run({}).tokens, total: 300 } }),
      run({ condition: 'maestro', tokens: { ...run({}).tokens, total: 200 } }),
      run({ condition: 'maestro-focus', tokens: { ...run({}).tokens, total: 170 } }),
      run({ condition: 'maestro-adaptive', results: { acceptanceRate: 0, accepted: false, criteria: [] } }),
    ]);
    assert.deepEqual(summary.groups.map((group) => group.arm), ['A', 'B', 'C', 'D']);
    assert.equal(summary.groups[0].medianTokens, 300);
    assert.equal(summary.groups[3].acceptRate, 0);
    assert.equal(summary.comparable, true);
  });

  it('separates trusted provider-reported token samples from estimated ones', () => {
    const summary = compareConditionArms([
      run({ condition: 'maestro', tokens: { ...run({}).tokens, total: 200, source: TokenSource.ProviderReported, confidence: TokenConfidence.Exact } }),
      run({ condition: 'maestro', tokens: { ...run({}).tokens, total: 250, source: TokenSource.TokenizerEstimated, confidence: TokenConfidence.Estimated } }),
      run({ condition: 'maestro', tokens: { ...run({}).tokens, total: 180, source: TokenSource.OpenCodeNative, confidence: TokenConfidence.Reliable } }),
    ]);
    const arm = summary.groups.find((group) => group.arm === 'B');
    assert.equal(arm?.tokenSamples, 3);
    assert.equal(arm?.trustedTokenSamples, 2);
    assert.equal(summary.trustedTokenSamples, 2);
  });

  it('does not mark disjoint scenario arms as comparable', () => {
    const summary = compareConditionArms([
      run({ condition: 'vanilla', scenarioId: 'scenario-a' }),
      run({ condition: 'maestro', scenarioId: 'scenario-b' }),
    ]);
    assert.equal(summary.comparable, false);
    assert.equal(summary.sharedScenarios, 0);
  });

  it('does not compare arms that differ by provider or driver identity', () => {
    const summary = compareConditionArms([
      run({ condition: 'vanilla', provider: 'provider-a' }),
      run({ condition: 'maestro', provider: 'provider-b' }),
    ]);
    assert.equal(summary.comparable, false);
    assert.equal(summary.sharedScenarios, 0);
  });

  it('compares the tool alone with Maestro running the same provider', () => {
    const summary = compareConditionArms([
      run({ condition: 'vanilla', provider: 'opencode', driver: { name: 'opencode', version: '1' } }),
      run({ condition: 'maestro', provider: 'opencode', driver: { name: 'maestro', version: '2' } }),
    ]);
    assert.equal(summary.comparable, true);
    assert.equal(summary.sharedScenarios, 1);
  });

  it('does not compare runs that failed before their fixture was read', () => {
    const failed = { status: 'error' as const, fixture: { path: '.', hash: '' }, fixtureHash: undefined, failureType: "ENOENT: no such file, open '/private/place'" };
    const runs = [run({ condition: 'vanilla', ...failed }), run({ condition: 'maestro', ...failed })];
    assert.equal(compareConditionArms(runs).comparable, false);
    assert.equal(compareCurrentAgainstHistory(runs, runs).deltas.some((item) => item.comparable), false);
    assert.doesNotMatch(JSON.stringify(sanitizeRunsForHistory(runs)), /private/u);
  });

  it('measures change over time only on scenarios present on both sides', () => {
    const failed = { acceptanceRate: 0, accepted: false, criteria: [] };
    const previous = [run({ condition: 'maestro' })];
    const current = [run({ condition: 'maestro' }), run({ condition: 'maestro', scenarioId: 'new', results: failed })];
    assert.equal(compareCurrentAgainstHistory(current, previous).deltas.find((item) => item.arm === 'B')?.acceptRateDelta, 0);
  });

  it('counts shared scenarios across present arms', () => {
    const summary = compareConditionArms([
      run({ condition: 'vanilla', scenarioId: 'scenario-a' }),
      run({ condition: 'maestro', scenarioId: 'scenario-a' }),
      run({ condition: 'maestro', scenarioId: 'scenario-b' }),
    ]);
    assert.equal(summary.comparable, true);
    assert.equal(summary.sharedScenarios, 1);
  });

  it('compares current runs with previous history without claiming promotion eligibility', () => {
    const previous = [run({ condition: 'maestro', tokens: { ...run({}).tokens, total: 300 } })];
    const current = [run({ condition: 'maestro', tokens: { ...run({}).tokens, total: 200 } })];
    const result = compareCurrentAgainstHistory(current, previous);
    assert.equal(result.deltas.find((item) => item.arm === 'B')?.medianTokenDelta, -100);
    assert.match(result.current.limitation, /promotion claims/u);
  });

  it('strips raw output and secrets from history snapshots', () => {
    const snapshot = sanitizeRunsForHistory([run({ condition: 'maestro' })]);
    assert.equal('evidence' in snapshot[0], false);
    assert.equal(JSON.stringify(snapshot), JSON.stringify(snapshot).replace(/secret content/u, 'REDACTED'));
  });

  it('records provenance metadata without raw config secrets', () => {
    const snapshot = sanitizeRunsForHistory([run({
      condition: 'maestro',
      pairId: 'pair-1',
      replicate: 2,
      scenarioHash: 'scenario-hash',
      provider: 'openai',
      driver: { name: 'opencode', version: '2.1.0', config: { maestroRuntimeCommit: 'a'.repeat(40), secretToken: 'must-not-leak', adaptiveResolutionPolicyId: 'policy-1' } },
      environment: { os: 'linux', arch: 'x64', container: true, isolated: true, containerImage: 'node:22-slim', networkMode: 'none' },
      toolUsage: { calls: 3, filesRead: 2, filesModified: 1, filesCreated: 0, filesDeleted: 0 },
    })]);
    assert.equal(snapshot[0].pairId, 'pair-1');
    assert.equal(snapshot[0].driver instanceof Object, true);
    assert.equal((snapshot[0].driver as { version: string }).version, '2.1.0');
    assert.equal((snapshot[0].driver as { config: Record<string, unknown> }).config.maestroRuntimeCommit, 'a'.repeat(40));
    assert.equal((snapshot[0].environment as { containerImage: string }).containerImage, 'node:22-slim');
    assert.equal((snapshot[0].toolUsage as { calls: number }).calls, 3);
    assert.doesNotMatch(JSON.stringify(snapshot), /must-not-leak/);
  });

  it('strips unknown nested fields from validation, resolution, tool usage and environment names', () => {
    const leaky = run({
      condition: 'maestro',
      environment: { os: 'linux', forwardedEnvNames: ['SAFE_NAME', 'TOKEN=secret', 42 as unknown as string] },
      toolUsage: { calls: 1, filesRead: 2, filesModified: 0, filesCreated: 0, filesDeleted: 0, secret: 'tool-secret' } as unknown as BenchmarkRunReport['toolUsage'],
      validation: { passed: true, agentOutput: 'validation-secret' } as unknown as BenchmarkRunReport['validation'],
      resolution: { state: 'validated', taskCount: 1, secret: 'resolution-secret' } as unknown as BenchmarkRunReport['resolution'],
    });
    const [entry] = sanitizeRunsForHistory([leaky]);
    const encoded = JSON.stringify(entry);
    assert.doesNotMatch(encoded, /validation-secret|resolution-secret|tool-secret|TOKEN=secret/u);
    assert.deepEqual(entry.validation, { passed: true });
    assert.equal((entry.resolution as Record<string, unknown>).state, 'validated');
    assert.deepEqual((entry.environment as Record<string, unknown>).forwardedEnvNames, ['SAFE_NAME']);
  });

  it('does not emit deltas for incomparable current and previous runs', () => {
    const previous = [run({ condition: 'maestro', model: 'model-a', tokens: { ...run({}).tokens, total: 300 } })];
    const current = [run({ condition: 'maestro', model: 'model-b', tokens: { ...run({}).tokens, total: 200 } })];
    const result = compareCurrentAgainstHistory(current, previous);
    const delta = result.deltas.find((item) => item.arm === 'B');
    assert.equal(delta?.comparable, false);
    assert.equal(delta?.sharedScenarios, 0);
    assert.equal(delta?.medianTokenDelta, null);
    assert.equal(delta?.acceptRateDelta, null);
  });

});

describe('benchmark history token trust', () => {
  it('does not compare token medians across mixed trust sources', () => {
    const previous = [run({ condition: 'maestro', tokens: { ...run({}).tokens, total: 300, source: TokenSource.ProviderReported, confidence: TokenConfidence.Exact } })];
    const current = [run({ condition: 'maestro', tokens: { ...run({}).tokens, total: 200, source: TokenSource.TokenizerEstimated, confidence: TokenConfidence.Estimated } })];
    const result = compareCurrentAgainstHistory(current, previous);
    const delta = result.deltas.find((item) => item.arm === 'B');
    assert.equal(delta?.comparable, true);
    assert.equal(delta?.medianTokenDelta, null);
    assert.equal(result.current.groups.find((group) => group.arm === 'B')?.trustedTokenSamples, 0);
    assert.equal(result.previous.groups.find((group) => group.arm === 'B')?.trustedTokenSamples, 1);
  });
});
