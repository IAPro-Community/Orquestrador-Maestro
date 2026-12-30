import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HARNESS_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function cli(args: string[]) {
  return spawnSync(process.execPath, [
    '--import', 'tsx', join(HARNESS_ROOT, 'src', 'cli', 'index.ts'), ...args,
  ], { cwd: HARNESS_ROOT, encoding: 'utf8', timeout: 60_000 });
}

function runReport(condition: string, total: number, extra: Record<string, unknown> = {}) {
  return {
    runId: `r-${condition}`,
    scenarioId: 's-cli',
    condition,
    model: 'model-1',
    driver: { name: 'opencode', version: '1' },
    fixture: { path: '.', hash: 'fixture-1' },
    fixtureHash: 'fixture-1',
    taskHash: 'task-1',
    status: 'passed',
    results: { acceptanceRate: 1, accepted: true, criteria: [] },
    tokens: {
      inputTokens: 1, outputTokens: 1, reasoningTokens: null,
      cacheReadTokens: null, cacheWriteTokens: null, total,
      source: 'provider-reported', confidence: 'exact',
    },
    timing: { startMs: 0, endMs: 10, durationMs: 10 },
    evidence: { rawDir: '/tmp', agentOutput: '', verifierOutput: '' },
    createdAt: new Date().toISOString(),
    ...extra,
  };
}

describe('CLI arms and fail-closed conditions', () => {
  it('compare-arms emits descriptive A/B/C/D JSON without promotion', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cli-compare-arms-'));
    const evidence = join(root, 'evidence');
    try {
      for (const [condition, total] of [
        ['vanilla', 300], ['maestro', 200], ['maestro-focus', 170], ['maestro-adaptive', 100],
      ] as const) {
        const dir = join(evidence, `r-${condition}`);
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, 'run-report.json'), JSON.stringify(runReport(condition, total), null, 2), 'utf-8');
      }
      const json = cli(['compare-arms', '--evidence', evidence, '--format', 'json']);
      assert.equal(json.status, 0, json.stdout + json.stderr);
      const parsed = JSON.parse(json.stdout);
      assert.equal(parsed.schemaVersion, 1);
      assert.deepEqual(parsed.groups.map((group: { arm: string }) => group.arm), ['A', 'B', 'C', 'D']);
      assert.equal(parsed.comparable, true);
      assert.equal(parsed.sharedScenarios, 1);
      assert.equal(parsed.trustedTokenSamples, 4);
      assert.equal(parsed.promotionEligible, false);
      assert.match(parsed.limitation, /promotion claims/u);

      const text = cli(['compare-arms', '--evidence', evidence]);
      assert.equal(text.status, 0, text.stdout + text.stderr);
      assert.match(text.stdout, /A\/B\/C\/D/u);
      assert.match(text.stdout, /never grants promotion/u);

      const badFormat = cli(['compare-arms', '--evidence', evidence, '--format', 'xml']);
      assert.equal(badFormat.status, 1);
      assert.match(badFormat.stdout, /unsupported --format 'xml'/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('report recognizes all four conditions in JSON, Markdown and CSV', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cli-report-arms-'));
    const evidence = join(root, 'evidence');
    try {
      for (const [condition, total] of [
        ['vanilla', 300], ['maestro', 200], ['maestro-focus', 170], ['maestro-adaptive', 100],
      ] as const) {
        const dir = join(evidence, `r-${condition}`);
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, 'run-report.json'), JSON.stringify(runReport(condition, total), null, 2), 'utf-8');
      }
      const out = join(root, 'report');
      const result = cli(['report', '--evidence', evidence, '--output', out, '--format', 'all']);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const { readFile } = await import('node:fs/promises');
      const json = JSON.parse(await readFile(`${out}.json`, 'utf-8'));
      assert.equal(json.summary.totalRuns, 4);
      assert.equal(json.summary.vanillaRuns, 1);
      assert.equal(json.summary.maestroRuns, 1);
      assert.equal(json.summary.maestroFocusRuns, 1);
      assert.equal(json.summary.maestroAdaptiveRuns, 1);
      assert.equal(json.summary.acceptanceRates.maestroAdaptive, 1);
      const md = await readFile(`${out}.md`, 'utf-8');
      assert.match(md, /Maestro Adaptive/u);
      const csv = await readFile(`${out}.csv`, 'utf-8');
      for (const condition of ['vanilla', 'maestro', 'maestro-focus', 'maestro-adaptive']) {
        assert.match(csv, new RegExp(`^s-cli,${condition}`, 'mu'));
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('unknown condition fails closed in run, compare-arms, report and compare', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cli-invalid-condition-'));
    const evidence = join(root, 'evidence');
    const bogusDir = join(evidence, 'r-bogus');
    try {
      await mkdir(bogusDir, { recursive: true });
      await writeFile(join(bogusDir, 'run-report.json'), JSON.stringify(runReport('mystery', 10), null, 2), 'utf-8');

      const run = cli(['run', '--scenario', 'scenarios/bug-fix-auth.json', '--condition', 'mystery']);
      assert.equal(run.status, 1);
      assert.match(run.stdout, /unsupported condition 'mystery'/u);

      const arms = cli(['compare-arms', '--evidence', evidence]);
      assert.equal(arms.status, 1);
      assert.match(arms.stdout, /unsupported condition 'mystery'/u);

      const report = cli(['report', '--evidence', evidence, '--format', 'json']);
      assert.equal(report.status, 1);
      assert.match(report.stdout, /unsupported condition 'mystery'/u);

      const compare = cli(['compare', evidence, evidence]);
      assert.equal(compare.status, 1);
      assert.match(compare.stdout, /unsupported condition 'mystery'/u);

      const history = cli(['history', '--evidence', evidence]);
      assert.equal(history.status, 1);
      assert.match(history.stdout, /unsupported condition 'mystery'/u);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('pair rejects an unknown --arms entry before any provider execution', () => {
    const result = cli(['pair', '--scenario', 'scenarios/bug-fix-auth.json', '--arms', 'A,Z', '--no-container']);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /unsupported arm\/condition 'Z'/u);
  });
});
