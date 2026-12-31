import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  ARM_DEFINITIONS,
  BENCHMARK_CONDITIONS,
  parseCondition,
  resolveArmsSpec,
  deterministicArmsPairId,
  isSafePairId,
  unsupportedConditionMessage,
} from '../src/conditions.js';
import { compareConditionArms } from '../src/metrics/history.js';
import { orchestrateArms, orchestrateRun } from '../src/orchestrator/index.js';
import { generateMarkdownReport } from '../src/reporter/markdown.js';
import { generateJSONReport } from '../src/reporter/json.js';
import { generateCsvReport, isCsvRunClaimEligible } from '../src/reporter/csv.js';

import { TokenConfidence, TokenSource } from '../src/types/tokens.js';
import type { BenchmarkRunReport } from '../src/types/run.js';
import type { BenchmarkReport } from '../src/types/report.js';
import type { AgentDriver } from '../src/types/driver.js';
import type { BenchmarkScenario } from '../src/types/scenario.js';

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
    tokens: {
      inputTokens: 100, outputTokens: 50, reasoningTokens: null,
      cacheReadTokens: null, cacheWriteTokens: null, total: 150,
      source: TokenSource.ProviderReported, confidence: TokenConfidence.Exact,
    },
    timing: { startMs: 0, endMs: 1000, durationMs: 1000 },
    evidence: { rawDir: '/tmp', agentOutput: '', verifierOutput: '' },
    taskHash: 'task-1',
    fixtureHash: 'fixture-1',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

function mockDriver(): AgentDriver {
  return {
    name: 'mock-driver',
    version: '0.0.1-test',
    async isAvailable() { return true; },
    async execute() {
      return {
        output: 'ok',
        exitCode: 0,
        tokens: {
          inputTokens: 1, outputTokens: 1, reasoningTokens: null,
          cacheReadTokens: null, cacheWriteTokens: null, total: 2,
          source: TokenSource.ProviderReported, confidence: TokenConfidence.Exact,
        },
        durationMs: 1,
        sessionFile: '',
        agentOutput: 'ok',
        toolUsage: null,
        metadata: null,
      };
    },
  };
}

function scenario(fixturePath: string): BenchmarkScenario {
  return {
    id: 'arms-test',
    name: 'Arms test',
    task: 'task',
    fixture: { path: fixturePath },
    acceptance: { criteria: [] },
    limits: { maxTimeMs: 60_000 },
  };
}

describe('history condition registry', () => {
  it('parses the four canonical A/B/C/D conditions', () => {
    assert.deepEqual(ARM_DEFINITIONS.map((item) => [item.arm, item.condition]), [
      ['A', 'vanilla'],
      ['B', 'maestro'],
      ['C', 'maestro-focus'],
      ['D', 'maestro-adaptive'],
    ]);
    for (const condition of ['vanilla', 'maestro', 'maestro-focus', 'maestro-adaptive']) {
      assert.equal(parseCondition(condition), condition);
    }
    assert.deepEqual([...BENCHMARK_CONDITIONS], ['vanilla', 'maestro', 'maestro-focus', 'maestro-adaptive']);
  });

  it('fails closed for unknown conditions and arms', () => {
    assert.equal(parseCondition('maestro-focus-x'), null);
    assert.equal(parseCondition(undefined), null);
    assert.match(unsupportedConditionMessage('bogus'), /bogus/u);
    assert.match(unsupportedConditionMessage('bogus'), /A\/B\/C\/D/u);
    const invalid = resolveArmsSpec('A,Z');
    assert.equal(invalid.valid, false);
    if (!invalid.valid) assert.match(invalid.message, /Z/u);
    const all = resolveArmsSpec('all');
    assert.equal(all.valid, true);
    if (all.valid) assert.deepEqual(all.conditions, ['vanilla', 'maestro', 'maestro-focus', 'maestro-adaptive']);
    const letters = resolveArmsSpec('D,A');
    assert.equal(letters.valid, true);
    if (letters.valid) assert.deepEqual(letters.conditions, ['vanilla', 'maestro-adaptive']);
  });

  it('generates deterministic safe pair ids for arms', () => {
    const s = scenario('/tmp/fixture');
    const left = deterministicArmsPairId(s, [...BENCHMARK_CONDITIONS]);
    const right = deterministicArmsPairId(s, [...BENCHMARK_CONDITIONS].reverse());
    assert.equal(left, right);
    assert.equal(isSafePairId(left), true);
    assert.equal(isSafePairId('bad id with spaces'), false);
  });
});

describe('reporter four-arm reporting', () => {
  const runs = [
    run({ condition: 'vanilla', scenarioId: 's1', results: { acceptanceRate: 1, accepted: true, criteria: [] }, tokens: { ...run({}).tokens, total: 300 } }),
    run({ condition: 'maestro', scenarioId: 's1', tokens: { ...run({}).tokens, total: 200 } }),
    run({ condition: 'maestro-focus', scenarioId: 's1', tokens: { ...run({}).tokens, total: 170 } }),
    run({ condition: 'maestro-adaptive', scenarioId: 's1', results: { acceptanceRate: 0, accepted: false, criteria: [] } }),
  ];

  it('groups A/B/C/D in descriptive comparison without promotion', () => {
    const comparison = compareConditionArms(runs);
    assert.deepEqual(comparison.groups.map((group) => group.arm), ['A', 'B', 'C', 'D']);
    assert.equal(comparison.schemaVersion, 1);
    assert.equal(comparison.comparable, true);
    assert.equal(comparison.sharedScenarios, 1);
    assert.equal(comparison.trustedTokenSamples, 4);
    assert.match(comparison.limitation, /promotion claims/u);
  });

  it('fails closed when comparing an unknown condition', () => {
    const bogus = run({ condition: 'mystery' as never });
    assert.throws(() => compareConditionArms([bogus]), /unsupported condition 'mystery'/u);
  });

  it('emits all four conditions in JSON, Markdown and CSV reports', () => {
    const report: BenchmarkReport = {
      benchmarkId: 'b1',
      version: '3',
      createdAt: new Date().toISOString(),
      methodology: { description: 'desc', containerRequired: false, externalVerifier: true },
      scenarios: [],
      pairs: [{
        pairId: 'p1',
        scenarioId: 's1',
        vanilla: { runId: 'v1', status: 'passed', accepted: true, tokens: 300, durationMs: 1, acceptanceRate: 1 },
        maestro: { runId: 'm1', status: 'passed', accepted: true, tokens: 200, durationMs: 1, acceptanceRate: 1 },
        maestroFocus: { runId: 'mf1', status: 'passed', accepted: true, tokens: 170, durationMs: 1, acceptanceRate: 1 },
        maestroAdaptive: { runId: 'ma1', status: 'failed', accepted: false, tokens: 50, durationMs: 1, acceptanceRate: 0 },
      }],
      summary: {
        totalRuns: 4,
        vanillaRuns: 1,
        maestroRuns: 1,
        maestroFocusRuns: 1,
        maestroAdaptiveRuns: 1,
        acceptanceRates: { vanilla: 1, maestro: 1, maestroFocus: 1, maestroAdaptive: 0 },
      },
      claims: [],
    };
    const json = JSON.parse(generateJSONReport(report));
    assert.equal(json.summary.maestroAdaptiveRuns, 1);
    assert.equal(json.summary.acceptanceRates.maestroAdaptive, 0);
    assert.equal(json.pairs[0].maestroAdaptive.accepted, false);
    const md = generateMarkdownReport(report);
    assert.match(md, /Maestro Adaptive/u);
    assert.match(md, /maestro-adaptive/u);
    const csv = generateCsvReport(report);
    assert.match(csv, /maestro-adaptive/u);
    assert.match(csv, /maestro-focus/u);
  });

  it('csv rows and run claim gate never mark eligible without isolation, validation and trusted tokens', () => {
    const eligible = run({
      condition: 'maestro',
      environment: { container: true, containerImage: 'img', containerId: 'cid', isolated: true },
      validation: { passed: true },
      evidence: {
        rawDir: '/tmp', agentOutput: '', verifierOutput: '',
        executionType: 'real-execution', reproducible: true, isolated: true, publicClaimEligible: true,
      },
    });
    assert.equal(isCsvRunClaimEligible(eligible), 'true');
    const badCases: Array<[string, BenchmarkRunReport]> = [
      ['no isolation flag', { ...eligible, evidence: { ...eligible.evidence, isolated: false } }],
      ['environment not isolated', { ...eligible, environment: { ...eligible.environment, isolated: false } }],
      ['no validation', { ...eligible, validation: { passed: false } }],
      ['missing validation', { ...eligible, validation: undefined }],
      ['estimated tokens', { ...eligible, tokens: { ...eligible.tokens, confidence: TokenConfidence.Estimated } }],
      ['untrusted source', { ...eligible, tokens: { ...eligible.tokens, source: TokenSource.TokenizerEstimated } }],
      ['not public claim eligible', { ...eligible, evidence: { ...eligible.evidence, publicClaimEligible: false } }],
      ['failed status', { ...eligible, status: 'failed' }],
      ['not accepted', { ...eligible, results: { acceptanceRate: 0, accepted: false, criteria: [] } }],
      ['container without provenance', { ...eligible, environment: { ...eligible.environment, containerId: undefined } }],
    ];
    for (const [label, candidate] of badCases) {
      assert.equal(isCsvRunClaimEligible(candidate), 'false', label);
    }

    const report: BenchmarkReport = {
      benchmarkId: 'b1', version: '3',
      methodology: { description: 'desc', containerRequired: false, externalVerifier: true },
      scenarios: [],
      pairs: [{
        pairId: 'p1', scenarioId: 's1',
        vanilla: { runId: 'v1', status: 'passed', accepted: true, tokens: 1, durationMs: 1, acceptanceRate: 1 },
        maestro: { runId: 'm1', status: 'passed', accepted: true, tokens: 1, durationMs: 1, acceptanceRate: 1 },
      }],
      summary: { totalRuns: 1, vanillaRuns: 0, maestroRuns: 1, acceptanceRates: { maestro: 1 } },
      claims: [],
    };
    assert.doesNotMatch(generateCsvReport(report).split('\n').slice(1).join('\n'), /,true$/u);
  });
});

describe('orchestrator orchestrateArms', () => {
  it('runs the four conditions on fixtures and preserves legacy pair defaults', async () => {
    const tmpDir = await mkdtemp(join(tmpdir(), 'arms-fixture-'));
    const fixtureDir = join(tmpDir, 'fixture');
    const evidenceDir = join(tmpDir, 'evidence');
    try {
      await mkdir(fixtureDir, { recursive: true });
      await writeFile(join(fixtureDir, 'index.ts'), 'export const x = 1;\n', 'utf-8');
      await mkdir(evidenceDir, { recursive: true });
      const result = await orchestrateArms({
        scenario: scenario(fixtureDir),
        conditions: ['vanilla', 'maestro', 'maestro-focus'],
        driver: mockDriver(),
        evidenceBase: evidenceDir,
        useContainer: false,
      });
      assert.deepEqual(Object.keys(result.results), ['vanilla', 'maestro', 'maestro-focus']);
      assert.ok(result.pairId.startsWith('arms-'));
      for (const condition of ['vanilla', 'maestro', 'maestro-focus'] as const) {
        assert.equal(result.results[condition]?.report.condition, condition);
        assert.equal(result.results[condition]?.report.pairId, result.pairId);
      }

      // adaptive without policy identity fails closed and never marks claim eligibility
      const adaptive = await orchestrateRun({
        scenario: scenario(fixtureDir),
        condition: 'maestro-adaptive',
        driver: mockDriver(),
        evidenceBase: evidenceDir,
        pairId: 'pair-adaptive-x',
        env: { BENCHMARK_ADAPTIVE_POLICY_ID: 'p', BENCHMARK_ADAPTIVE_POLICY_FINGERPRINT: 'a'.repeat(64) },
      });
      assert.equal(adaptive.report.status, 'benchmark-integrity-violation');
      assert.equal(adaptive.report.evidence.publicClaimEligible, false);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects unknown conditions and unsafe pair ids', async () => {
    const tmpDir = await mkdtemp(join(tmpdir(), 'arms-invalid-'));
    try {
      await assert.rejects(() => orchestrateArms({
        scenario: scenario(tmpDir),
        conditions: ['mystery' as never],
        driver: mockDriver(),
        evidenceBase: tmpDir,
        useContainer: false,
      }), /unsupported condition 'mystery'/u);
      await assert.rejects(() => orchestrateArms({
        scenario: scenario(tmpDir),
        conditions: ['maestro-adaptive'],
        driver: mockDriver(),
        evidenceBase: tmpDir,
        pairId: 'bad pair id',
        useContainer: false,
      }), /opaque non-sensitive identifier/u);
      await assert.rejects(() => orchestrateRun({
        scenario: scenario(tmpDir),
        condition: 'mystery' as never,
        driver: mockDriver(),
        evidenceBase: tmpDir,
      }), /unsupported condition 'mystery'/u);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
