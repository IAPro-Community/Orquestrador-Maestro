import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { OpenCodeDriver } from '../../src/drivers/opencode.js';
import { TokenSource, TokenConfidence } from '../../src/types/tokens.js';

const execFileAsync = promisify(execFile);

const { toolMajor, jsonEvents, opencodeSessionId, checkModelLock, checkOpenCodeExport } =
  createRequire(import.meta.url)('../../../runtime/providers/model-lock.js');
const real = process.env.MAESTRO_REAL_PROVIDER_E2E === '1';
const version = await execFileAsync('opencode', ['--version'], { timeout: 5_000, killSignal: 'SIGKILL' })
  .then(result => result.stdout.trim(), () => '');

function selectFreeModel(model: string, catalog: string): string {
  assert.ok(/^opencode\/[a-zA-Z0-9][a-zA-Z0-9._-]*-free$/.test(model), 'Set MAESTRO_OPENCODE_TEST_MODEL to an explicit free OpenCode model');
  assert.ok(catalog.split(/\r?\n/).some(line => line.trim() === model), 'Model not listed by this CLI');
  return model;
}

function checkReply(output: string, expected: string): string {
  const session = opencodeSessionId(output);
  assert.ok(session, 'Missing unique completed OpenCode session');
  const events = jsonEvents(output);
  assert.ok(!events.some((e: {type: string}) => ['error', 'tool_use', 'tool_call'].includes(e.type)), 'Unexpected error or tool call');
  const replies = events.filter((e: {type: string}) => e.type === 'text');
  assert.ok(replies.length && replies.every((e: {sessionID: string}) => e.sessionID === session), 'No answer for this session');
  assert.ok(replies.map((e: {part?: {text?: string}}) => e.part?.text).join('').trim() === expected, 'Wrong answer');
  return session;
}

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
    it('reports missing executables correctly in CLI preflight', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'opencode-preflight-'));
      try {
        const cli = fileURLToPath(new URL('../../src/cli/index.ts', import.meta.url));
        const result = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), cli, 'preflight', '--evidence', dir], {
          cwd: dir, encoding: 'utf8', timeout: 30_000,
          env: { PATH: dir, HOME: dir, TMPDIR: dir, SystemRoot: process.env.SystemRoot },
        });
        assert.equal(result.status, 1);
        assert.match(result.stdout, /❌ OpenCode CLI\s+not found or --version failed/);
        assert.match(result.stdout, /❌ Node\.js\s+not found or --version failed/);
      } finally { await rm(dir, { recursive: true, force: true }); }
    });

    it('returns false when binary not found', async () => {
      const driver = new OpenCodeDriver({
        binaryPath: 'nonexistent-binary-xyz-123',
      });
      const available = await driver.isAvailable();
      assert.equal(available, false);
    });

    it('returns true when opencode is installed', { skip: version ? false : 'opencode not installed' }, async () => {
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
    it('rejects missing, paid, unlisted or partial catalog choices before inference', () => {
      const catalog = 'opencode/fixture-free\n';
      for (const choice of ['', 'other/fixture-free', 'opencode/fixture', 'opencode/other-free', 'opencode/fixture-free\n']) {
        assert.throws(() => selectFreeModel(choice, catalog));
      }
      assert.equal(selectFreeModel('opencode/fixture-free', catalog), 'opencode/fixture-free');
    });

    it('requires an exact answer from a completed session, not merely a zero process exit', () => {
      const finish = JSON.stringify({ type: 'step_finish', sessionID: 'ses_test' });
      const text = JSON.stringify({ type: 'text', sessionID: 'ses_test', part: { text: 'OK' } });
      for (const invalid of ['', text, finish, text.replace('OK', 'wrong') + '\n' + finish,
        text.replace('ses_test', 'ses_other') + '\n' + finish, text + '\n' + finish + '\n{"type":"error"}']) {
        assert.throws(() => checkReply(invalid, 'OK'));
      }
      assert.equal(checkReply(text + '\n' + finish, 'OK'), 'ses_test');
    });

    it('uses a private server only for CLI v2 and rejects a failed version probe with stdout', async () => {
      const workspace = await mkdtemp(join(tmpdir(), 'opencode-cli-'));
      try {
        const script = join(workspace, 'cli.cjs');
        await writeFile(script, 'console.log(JSON.stringify(process.argv.slice(2))); if (process.argv.includes("--version")) process.exitCode = 1;');
        const driver = new OpenCodeDriver({ binaryPath: process.execPath, commandPrefixArgs: [script], cliMajor: 2 });
        assert.equal(await driver.isAvailable(), false);
        const result = await driver.execute('prompt', { workspace, fixture: '.', model: 'fixture/model', timeoutMs: 5000 });
        assert.deepEqual(JSON.parse(result.agentOutput), ['run', '--standalone', '--model', 'fixture/model', '--format', 'json', 'prompt']);
      } finally { await rm(workspace, { recursive: true, force: true }); }
    });

    it('asks the binary itself for its major version when the caller does not say it', async () => {
      const workspace = await mkdtemp(join(tmpdir(), 'opencode-major-'));
      try {
        const script = join(workspace, 'cli.cjs');
        await writeFile(script, 'const a = process.argv.slice(2); console.log(a.includes("--version") ? "opencode v" + process.env.FAKE_VERSION : JSON.stringify(a));');
        for (const [version, expected] of [['1.9.0', false], ['2.4.6', true]] as const) {
          const driver = new OpenCodeDriver({ binaryPath: process.execPath, commandPrefixArgs: [script], baseEnvironment: { ...process.env, FAKE_VERSION: version } });
          const result = await driver.execute('prompt', { workspace, fixture: '.', model: 'fixture/model', timeoutMs: 5000 });
          assert.equal(JSON.parse(result.agentOutput).includes('--standalone'), expected, version);
        }
      } finally { await rm(workspace, { recursive: true, force: true }); }
    });

    it('executes with a listed free OpenCode model and confirms the assistant identity', {
      skip: real ? false : 'set MAESTRO_REAL_PROVIDER_E2E=1 and MAESTRO_OPENCODE_TEST_MODEL to opt in',
    }, async t => {
      const major = toolMajor(version);
      assert.ok(major === 1 || major === 2, 'An installed OpenCode v1 or v2 CLI is required');
      const workspace = await mkdtemp(join(tmpdir(), 'opencode-exec-test-'));
      try {
        const options = { cwd: workspace, timeout: 60_000, killSignal: 'SIGKILL' as const, maxBuffer: 1024 * 1024 };
        await execFileAsync('git', ['init', '-q'], options);
        const flags = major === 2 ? ['--standalone'] : [];
        const catalog = await execFileAsync('opencode', ['models', ...flags], options);
        const model = selectFreeModel(process.env.MAESTRO_OPENCODE_TEST_MODEL ?? '', catalog.stdout);
        const expected = 'MAESTRO_' + randomUUID().replaceAll('-', '').slice(0, 10);
        const driver = new OpenCodeDriver({ cliMajor: major });
        const env: Record<string, string> = {};
        if (major === 2) {
          const permissions = [{ action: '*', resource: '*', effect: 'deny' }];
          await mkdir(join(workspace, '.opencode'));
          await writeFile(join(workspace, '.opencode', 'opencode.json'), JSON.stringify({ permissions, policies: [{ permissions }] }));
        } else env.OPENCODE_PERMISSION = JSON.stringify({ '*': 'deny' });
        const result = await driver.execute('Reply with only the exact ASCII text ' + expected + '. No tools, explanations or markdown.', {
          workspace, fixture: '.', timeoutMs: 90_000, model, env,
        });
        const error = jsonEvents(result.agentOutput).find((event: {type: string}) => event.type === 'error');
        const status = Number(error?.error?.status ?? error?.error?.data?.statusCode);
        if (error || result.exitCode !== 0) {
          t.diagnostic('OpenCode exit=' + result.exitCode + ' errorEvent=' + Boolean(error) +
            (Number.isInteger(status) && status >= 100 && status < 600 ? ' HTTP=' + status : '') + ' durationMs=' + result.durationMs);
        }
        assert.equal(result.exitCode, 0, 'OpenCode did not complete');
        const session = checkReply(result.agentOutput, expected);
        assert.equal(result.tokens?.source, TokenSource.OpenCodeNative);
        assert.equal(result.tokens?.confidence, TokenConfidence.Exact);
        assert.ok((result.tokens?.total ?? 0) > 0);
        let lock = checkModelLock('opencode', model, result.agentOutput);
        if (lock.code === 'MODEL_LOCK_UNVERIFIED') {
          const args = major === 2 ? ['session', 'export', session, '--sanitize', ...flags] : ['export', session, '--sanitize'];
          const data = await execFileAsync('opencode', args, options);
          lock = checkOpenCodeExport(model, session, JSON.parse(data.stdout));
        }
        assert.equal(lock?.verified, true, 'Provider metadata did not confirm the requested model');
        t.diagnostic('OpenCode v' + major + ' confirmed ' + model + ' via ' + lock.source);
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
    const { readFile } = await import('node:fs/promises');
    const workspace = await mkdtemp(join(tmpdir(), 'opencode-attribution-'));
    try {
      const script = join(workspace, 'fake.cjs');
      const calls = join(workspace, 'calls.txt');
      await mkdir(join(workspace, 'sessions'));
      await writeFile(join(workspace, 'sessions', 'stale.json'), JSON.stringify({ totalTokens: 1 }));
      await writeFile(script, 'const fs = require("node:fs"); fs.appendFileSync("calls.txt", JSON.stringify(process.argv.slice(2)) + "\\n"); console.log("rate limit"); process.exitCode = 1;');
      const fake = new OpenCodeDriver({ binaryPath: process.execPath, commandPrefixArgs: [script], cliMajor: 1 });
      const result = await fake.execute('test', { workspace, fixture: '.', model: 'fake/model', timeoutMs: 5000 });
      const lines = (await readFile(calls, 'utf8')).trim().split('\n');
      assert.equal(lines.length, 1);
      assert.deepEqual(JSON.parse(lines[0]), ['run', '--model', 'fake/model', '--format', 'json', 'test']);
      assert.equal(result.tokens?.source, TokenSource.Unavailable);
      assert.equal(result.sessionFile, '');
    } finally { await rm(workspace, { recursive: true, force: true }); }
  });
});
