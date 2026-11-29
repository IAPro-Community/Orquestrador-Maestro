import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { OpenCodeDriver } from '../../src/drivers/opencode.js';
import { TokenSource, TokenConfidence } from '../../src/types/tokens.js';

const execFileAsync = promisify(execFile);

async function binaryExists(name: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync(name, ['--version'], { timeout: 3_000 });
    return stdout.trim().length > 0;
  } catch {
    return false;
  }
}

const hasOpenCode = await binaryExists('opencode');

describe('OpenCodeDriver', () => {
  describe('constructor', () => {
    it('sets defaults when no options provided', () => {
      const driver = new OpenCodeDriver();
      assert.equal(driver.name, 'opencode');
      assert.equal(driver.version, '0.1.0');
    });

    it('uses provided options', () => {
      const driver = new OpenCodeDriver({
        binaryPath: '/usr/local/bin/opencode',
        version: '2.0.0',
      });
      assert.equal(driver.name, 'opencode');
      assert.equal(driver.version, '2.0.0');
    });
  });

  describe('isAvailable', () => {
    it('returns false when binary not found', async () => {
      const driver = new OpenCodeDriver({
        binaryPath: 'nonexistent-binary-xyz-123',
      });
      const available = await driver.isAvailable();
      assert.equal(available, false);
    });

    it('returns true when opencode is installed', { skip: hasOpenCode ? false : 'opencode not installed' }, async () => {
      const driver = new OpenCodeDriver();
      const available = await driver.isAvailable();
      assert.equal(available, true);
    });
  });

  describe('getTokenUsage', () => {
    it('returns unavailable tokens for missing file', async () => {
      const driver = new OpenCodeDriver();
      const usage = await driver.getTokenUsage('/nonexistent/path/session.json');
      assert.ok(usage);
      assert.equal(usage.source, TokenSource.Unavailable);
      assert.equal(usage.confidence, TokenConfidence.Unavailable);
      assert.equal(usage.inputTokens, null);
      assert.equal(usage.outputTokens, null);
      assert.equal(usage.total, null);
    });

    it('parses valid JSON session file', async () => {
      const { writeFile, mkdtemp, rm } = await import('node:fs/promises');
      const { join } = await import('node:path');
      const { tmpdir } = await import('node:os');

      const tmpDir = await mkdtemp(join(tmpdir(), 'opencode-test-'));
      const sessionFile = join(tmpDir, 'session.json');

      try {
        await writeFile(sessionFile, JSON.stringify({
          inputTokens: 1000,
          outputTokens: 500,
          reasoningTokens: 200,
        }), 'utf-8');

        const driver = new OpenCodeDriver();
        const usage = await driver.getTokenUsage(sessionFile);
        assert.ok(usage);
        assert.equal(usage.source, TokenSource.OpenCodeNative);
        assert.equal(usage.confidence, TokenConfidence.Exact);
        assert.equal(usage.inputTokens, 1000);
        assert.equal(usage.outputTokens, 500);
        assert.equal(usage.reasoningTokens, 200);
        assert.equal(usage.total, 1700);
      } finally {
        await rm(tmpDir, { recursive: true, force: true });
      }
    });

    it('parses JSONL session file', async () => {
      const { writeFile, mkdtemp, rm } = await import('node:fs/promises');
      const { join } = await import('node:path');
      const { tmpdir } = await import('node:os');

      const tmpDir = await mkdtemp(join(tmpdir(), 'opencode-test-'));
      const sessionFile = join(tmpDir, 'session.jsonl');

      try {
        await writeFile(sessionFile, [
          JSON.stringify({ event: 'start' }),
          JSON.stringify({ inputTokens: 300, outputTokens: 100 }),
          JSON.stringify({ event: 'end' }),
        ].join('\n'), 'utf-8');

        const driver = new OpenCodeDriver();
        const usage = await driver.getTokenUsage(sessionFile);
        assert.ok(usage);
        assert.equal(usage.source, TokenSource.SessionDerived);
        assert.equal(usage.inputTokens, 300);
        assert.equal(usage.outputTokens, 100);
        assert.equal(usage.total, 400);
      } finally {
        await rm(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('execute', () => {
    it('executes with opencode binary', { skip: hasOpenCode && process.env.MAESTRO_REAL_PROVIDER_E2E === '1' ? false : 'real provider execution requires explicit opt-in' }, async () => {
      const { mkdtemp, rm } = await import('node:fs/promises');
      const { join } = await import('node:path');
      const { tmpdir } = await import('node:os');

      const workspace = await mkdtemp(join(tmpdir(), 'opencode-exec-test-'));
      try {
        const driver = new OpenCodeDriver();
        const result = await driver.execute('echo hello', {
          workspace,
          fixture: '.',
          timeoutMs: 30_000,
          model: 'test-model',
        });
        assert.equal(typeof result.exitCode, 'number');
        assert.equal(typeof result.durationMs, 'number');
        assert.equal(typeof result.output, 'string');
        assert.equal(typeof result.agentOutput, 'string');
        assert.ok(result.durationMs >= 0);
      } finally {
        await rm(workspace, { recursive: true, force: true });
      }
    });
  });
});


describe('benchmark usage attribution', () => {
  const driver = new OpenCodeDriver();
  const step = (input: number, output: number, total: number, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ type: 'step_finish', part: { tokens: { input, output, total, ...extra } } });
  it('sums every complete step, preserves zero and distinguishes missing optional counters', () => {
    const result = driver.extractTokenUsage([
      step(100, 20, 125, { reasoning: 5, cache: { read: 0, write: 0 } }),
      step(50, 0, 50, { reasoning: 0, cache: { read: 0 } }),
    ].join('\n'));
    assert.equal(result.total, 175);
    assert.equal(result.inputTokens, 150);
    assert.equal(result.outputTokens, 20);
    assert.equal(result.reasoningTokens, 5);
    assert.equal(result.cacheReadTokens, 0);
    assert.equal(result.cacheWriteTokens, null);
    assert.equal(result.confidence, TokenConfidence.Exact);
  });
  it('refuses partial, duplicated, child-unaccounted, erroneous and truncated evidence', () => {
    const finish = step(100, 20, 120);
    for (const text of [
      finish + '\n' + JSON.stringify({ type: 'step_finish', part: { tokens: { input: 10 } } }),
      finish + '\n' + JSON.stringify({ type: 'step_start' }),
      finish + '\n' + JSON.stringify({ type: 'error' }),
      finish + '\n{"type":',
      JSON.stringify({ type: 'tool_use', part: { tool: 'task' } }) + '\n' + finish,
      ...[JSON.stringify({ type: 'step_finish', sessionID: 's', part: { id: 'p', tokens: { input: 100, output: 20, total: 120 } } })].map(s => s + '\n' + s),
    ]) assert.equal(driver.extractTokenUsage(text).source, TokenSource.Unavailable, text);
  });
  it('executes once without --dir or reading preexisting fixture session metrics', async () => {
    const { mkdtemp, mkdir, writeFile, readFile, rm } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const workspace = await mkdtemp(join(tmpdir(), 'opencode-attribution-'));
    try {
      const script = join(workspace, 'fake.cjs');
      const calls = join(workspace, 'calls.txt');
      await mkdir(join(workspace, 'sessions'));
      await writeFile(join(workspace, 'sessions', 'stale.json'), JSON.stringify({ totalTokens: 1 }));
      await writeFile(script, 'const fs = require("node:fs"); fs.appendFileSync("calls.txt", JSON.stringify(process.argv.slice(2)) + "\\n"); console.log("rate limit"); process.exitCode = 1;');
      const fake = new OpenCodeDriver({ binaryPath: process.execPath, commandPrefixArgs: [script] });
      const result = await fake.execute('test', { workspace, fixture: '.', model: 'fake/model', timeoutMs: 5000 });
      const lines = (await readFile(calls, 'utf8')).trim().split('\n');
      assert.equal(lines.length, 1);
      assert.deepEqual(JSON.parse(lines[0]), ['run', '--model', 'fake/model', '--format', 'json', 'test']);
      assert.equal(result.tokens?.source, TokenSource.Unavailable);
      assert.equal(result.sessionFile, '');
    } finally { await rm(workspace, { recursive: true, force: true }); }
  });
});
