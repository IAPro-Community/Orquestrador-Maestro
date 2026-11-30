import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProfileEnvironment, summarizeNativePair } from '../src/cli/native-pair.js';
import { TokenConfidence, TokenSource } from '../src/types/tokens.js';
import type { BenchmarkRunReport } from '../src/types/run.js';

test('native pair environments do not inherit unrelated hook and config overrides', () => {
  const env = buildProfileEnvironment({ label: 'old', home: '/tmp/old', binDir: '/tmp/old/bin' },
    { OPENAI_API_KEY: 'test-secret' }, { PATH: '/usr/bin', HOME: '/home/user', OPENCODE_CONFIG: '/wrong', MAESTRO_HARNESS_ROUTING: 'off', GEMINI_API_KEY: 'not-forwarded' });
  assert.equal(env.HOME, '/tmp/old');
  assert.equal(env.XDG_CONFIG_HOME, '/tmp/old/.config');
  assert.equal(env.OPENCODE_CONFIG, undefined);
  assert.equal(env.MAESTRO_HARNESS_ROUTING, undefined);
  assert.equal(env.GEMINI_API_KEY, undefined);
  assert.equal(env.OPENAI_API_KEY, 'test-secret');
  assert.throws(() => buildProfileEnvironment({ label: 'x', home: '/tmp/x', binDir: '/tmp/x/bin' }, { PATH: '/unsafe' }, {}));
});

test('historical savings require equal fixture, task, model, driver and independently validated native usage', () => {
  const row = { taskHash: 'task', fixtureHash: 'fixture', model: 'provider/model', driver: { name: 'opencode', version: '2.4.1' },
    status: 'passed', results: { accepted: true }, tokens: { total: 100, source: TokenSource.OpenCodeNative, confidence: TokenConfidence.Exact } } as BenchmarkRunReport;
  const newRow = { ...row, tokens: { ...row.tokens, total: 60 } };
  assert.equal(summarizeNativePair(row, newRow).reductionFraction, 0.4);
  for (const invalid of [{ ...newRow, status: 'failed' as const }, { ...newRow, fixtureHash: 'different' },
    { ...newRow, model: 'another/model' }, { ...newRow, tokens: { ...newRow.tokens, total: null } }]) {
    assert.equal(summarizeNativePair(row, invalid).reductionFraction, null);
  }
  assert.equal(summarizeNativePair(row, newRow).publicClaimEligible, false);
});
