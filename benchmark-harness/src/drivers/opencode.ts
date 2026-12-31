/**
 * OpenCode driver implementation.
 *
 * Executes tasks via the `opencode` CLI, captures output,
 * and extracts token usage from session files.
 *
 * @module drivers/opencode
 */

import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { AgentDriver, DriverExecuteOptions, DriverResult, ToolUsage } from '../types/driver.js';
import type { TokenUsage } from '../types/tokens.js';
import { TokenSource, TokenConfidence } from '../types/tokens.js';
import { createUnavailableTokens } from '../utils/tokens.js';

/**
 * OpenCode driver — first official driver for the benchmark harness.
 *
 * Uses `opencode run` CLI. Captures output and attempts token extraction
 * from the session file or text output.
 */
export class OpenCodeDriver implements AgentDriver {
  readonly name = 'opencode';
  readonly version: string;

  private readonly binaryPath: string;
  private readonly commandPrefixArgs: string[];
  private readonly baseEnvironment: NodeJS.ProcessEnv;
  private standalone: boolean | undefined;

  constructor(options?: { binaryPath?: string; version?: string; cliMajor?: 1 | 2; commandPrefixArgs?: string[]; baseEnvironment?: NodeJS.ProcessEnv }) {
    this.binaryPath = options?.binaryPath ?? 'opencode';
    this.commandPrefixArgs = [...(options?.commandPrefixArgs ?? [])];
    this.baseEnvironment = { ...(options?.baseEnvironment ?? process.env) };
    this.version = options?.version ?? '0.1.0';
    // Driver version and CLI version are independent. CI pins OpenCode v1.
    // Without an explicit major, the binary that will run the task is asked once.
    this.standalone = options?.cliMajor === undefined ? undefined : options.cliMajor === 2;
  }

  async isAvailable(): Promise<boolean> {
    return (await this.readVersion()) !== '';
  }

  /** `--version` output of the configured binary, or an empty string when it cannot run. */
  private readVersion(): Promise<string> {
    return new Promise((resolve) => {
      const proc = spawn(this.binaryPath, [...this.commandPrefixArgs, '--version'], {
        timeout: 5_000,
        killSignal: 'SIGKILL',
        env: this.baseEnvironment,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      proc.stdout.on('data', (d) => (stdout += d.toString()));
      proc.on('close', code => resolve(code === 0 ? stdout.trim() : ''));
      proc.on('error', () => resolve(''));
    });
  }

  async execute(task: string, options: DriverExecuteOptions): Promise<DriverResult> {
    // One measured attempt per fixture. Retrying here would discard consumed
    // tokens and re-run against a possibly modified workspace.
    return this.executeOnce(task, options);
  }

  private async executeOnce(task: string, options: DriverExecuteOptions): Promise<DriverResult> {
    // OpenCode 2.x otherwise attaches to the user's shared background service. Asked before the clock starts.
    this.standalone ??= Number(/(\d+)\.\d+\.\d+/.exec(await this.readVersion())?.[1] ?? 0) >= 2;
    const startMs = Date.now();

    const args = [
      ...this.commandPrefixArgs,
      'run',
      ...(this.standalone ? ['--standalone'] : []),
      '--model', options.model,
      '--format', 'json',
      task,
    ];

    let output = '';
    let exitCode = 0;
    let agentOutput = '';

    try {
      const result = await new Promise<{ stdout: string; stderr: string; code: number }>((resolve, reject) => {
        // OpenCode v2 can start a private server outside the CLI process group.
        const managed = this.standalone
          ? createRequire(import.meta.url)('../../../runtime/providers/managed-process.js')
          : null;
        const proc = spawn(this.binaryPath, args, {
          cwd: options.workspace,
          detached: managed?.ownProcessGroup ?? false,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...this.baseEnvironment, ...(options.env ?? {}) },
        });

        let stdout = '';
        let stderr = '';

        proc.stdout.on('data', (d) => (stdout += d.toString()));
        proc.stderr.on('data', (d) => (stderr += d.toString()));

        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          if (managed) managed.signalManagedProcess(proc, 'SIGKILL');
          else proc.kill('SIGKILL');
          proc.stdout.destroy();
          proc.stderr.destroy();
          resolve({ stdout, stderr: stderr + '\nagent-error: timeout', code: 1 });
        }, options.timeoutMs ?? 300_000);

        proc.on('close', (code) => {
          clearTimeout(timer);
          resolve({ stdout, stderr: timedOut ? stderr + '\nagent-error: timeout' : stderr, code: timedOut ? 1 : code ?? 1 });
        });

        proc.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      output = result.stdout + result.stderr;
      agentOutput = result.stdout;
      exitCode = result.code;
    } catch (err) {
      exitCode = 1;
      // Capture error message so it's visible in evidence
      const errMsg = err instanceof Error ? err.message : String(err);
      if (!output) output = `agent-error: ${errMsg}`;
      if (!agentOutput) agentOutput = `agent-error: ${errMsg}`;
    }

    const endMs = Date.now();
    const durationMs = endMs - startMs;

    // Only evidence from this invocation can be attributed to this run.
    // Never choose an arbitrary existing session file from the fixture.
    const tokens = exitCode === 0 ? this.extractTokenUsage(agentOutput) : createUnavailableTokens();

    // Extract tool usage from JSONL
    const toolUsage = this.extractToolUsage(agentOutput);

    return {
      output,
      exitCode,
      tokens,
      durationMs,
      sessionFile: '',
      agentOutput,
      toolUsage,
    };
  }

  async getTokenUsage(sessionFile: string): Promise<TokenUsage | null> {
    return this.extractTokens(sessionFile);
  }

  private async extractTokens(sessionFile: string): Promise<TokenUsage> {
    try {
      const content = await readFile(sessionFile, 'utf-8');

      // Try parsing as JSON
      try {
        const data = JSON.parse(content) as Record<string, unknown>;
        if (this.hasTokenFields(data)) {
          return this.normalizeTokens(data, TokenSource.OpenCodeNative, TokenConfidence.Exact);
        }
      } catch {
        // Not valid JSON
      }

      // Try JSONL (one JSON per line)
      const lines = content.split('\n').filter(Boolean);
      let lastStats: Record<string, unknown> | null = null;

      for (const line of lines) {
        try {
          const parsed = JSON.parse(line) as Record<string, unknown>;
          if (this.hasTokenFields(parsed)) {
            lastStats = parsed;
          }
        } catch {
          continue;
        }
      }

      if (lastStats) {
        return this.normalizeTokens(lastStats, TokenSource.SessionDerived, TokenConfidence.Reliable);
      }

      // Fallback: extract from text output
      return this.extractFromText(content);
    } catch {
      return createUnavailableTokens();
    }
  }

  private hasTokenFields(data: Record<string, unknown>): boolean {
    return 'inputTokens' in data || 'outputTokens' in data || 'totalTokens' in data;
  }

  private normalizeTokens(
    data: Record<string, unknown>,
    source: TokenSource,
    confidence: TokenConfidence,
  ): TokenUsage {
    const input = typeof data.inputTokens === 'number' ? data.inputTokens : null;
    const output = typeof data.outputTokens === 'number' ? data.outputTokens : null;
    const reasoning = typeof data.reasoningTokens === 'number' ? data.reasoningTokens : null;
    const cacheRead = typeof data.cacheReadTokens === 'number' ? data.cacheReadTokens : null;
    const cacheWrite = typeof data.cacheWriteTokens === 'number' ? data.cacheWriteTokens : null;

    let total: number | null = null;
    if (typeof data.totalTokens === 'number') {
      total = data.totalTokens;
    } else if (input !== null && output !== null) {
      total = input + output + (reasoning ?? 0);
    }

    return {
      inputTokens: input,
      outputTokens: output,
      reasoningTokens: reasoning,
      cacheReadTokens: cacheRead,
      cacheWriteTokens: cacheWrite,
      total,
      source,
      confidence,
      rawEvidenceRef: source !== TokenSource.Unavailable ? 'session-file' : undefined,
    };
  }

  private extractFromText(text: string): TokenUsage {
    const inputMatch = text.match(/input[_\s]?tokens?[:\s]+(\d[\d,]*)/i);
    const outputMatch = text.match(/output[_\s]?tokens?[:\s]+(\d[\d,]*)/i);
    const totalMatch = text.match(/total[_\s]?tokens?[:\s]+(\d[\d,]*)/i);

    const parse = (s: string | undefined): number | null => {
      if (!s) return null;
      const n = parseInt(s.replace(/,/g, ''), 10);
      return isNaN(n) ? null : n;
    };

    const input = parse(inputMatch?.[1]);
    const output = parse(outputMatch?.[1]);
    const total = parse(totalMatch?.[1]);

    if (input === null && output === null && total === null) {
      return createUnavailableTokens();
    }

    return {
      inputTokens: input,
      outputTokens: output,
      reasoningTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      total: total ?? (input !== null && output !== null ? input + output : null),
      source: TokenSource.SessionDerived,
      confidence: TokenConfidence.Estimated,
      rawEvidenceRef: 'text-parsing',
    };
  }

  /**
   * Extract tokens from JSONL stdout output (--format json).
   *
   * Looks for `step_finish` events which contain token counts:
   * ```json
   * {"type":"step_finish","part":{"tokens":{"total":N,"input":N,"output":N,"reasoning":N,"cache":{"write":N,"read":N}}}}
   * ```
   *
   * Aggregates tokens across all steps (multi-step tasks may have multiple step_finish events).
   */
  extractTokenUsage(text: string): TokenUsage {
    const fields = ['input', 'output', 'total', 'reasoning', 'cacheRead', 'cacheWrite'] as const;
    type Field = typeof fields[number];
    const sums: Record<Field, number> = { input: 0, output: 0, total: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
    const present: Record<Field, number> = { input: 0, output: 0, total: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
    const nonNegative = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
    let steps = 0;
    let lifecycle = '';
    let untrackedChild = false;
    const childIds = new Set<string>();
    const finishedIds = new Set<string>();
    const seenParts = new Set<string>();

    for (const line of String(text || '').split(/\r?\n/u)) {
      if (!line.trim()) continue;
      let event: any;
      try { event = JSON.parse(line); }
      catch {
        // A truncated JSON record can hide usage; ordinary diagnostic text
        // does not invalidate otherwise complete structured stdout.
        if (line.trimStart().startsWith('{')) return createUnavailableTokens();
        continue;
      }
      if (!event || typeof event !== 'object') continue;
      const part = event.part;
      const kind = String(event.type ?? part?.type ?? '');
      if (kind === 'error') return createUnavailableTokens();
      if (/^step[_\-.]start$/u.test(kind)) lifecycle = 'start';
      else if (/^(text|tool|tool_call|tool-result|tool_use)$/u.test(kind)) lifecycle = 'activity';
      if (part?.tool === 'task' || event.tool === 'task') {
        const child = part?.state?.metadata?.sessionId ?? part?.state?.metadata?.sessionID;
        if (typeof child === 'string' && child) childIds.add(child);
        else untrackedChild = true;
      }
      if (!/^step[_\-.]finish$/u.test(kind) && !/^step[_\-.]finish$/u.test(String(part?.type ?? ''))) continue;
      const partId = typeof part?.id === 'string' ? part.id : null;
      const sid = event.sessionID ?? event.session_id ?? part?.sessionID;
      if (partId) {
        const key = JSON.stringify([sid ?? null, partId]);
        if (seenParts.has(key)) return createUnavailableTokens();
        seenParts.add(key);
      }
      if (typeof sid === 'string' && sid) finishedIds.add(sid);
      lifecycle = 'finish';
      const tokens = part?.tokens ?? event.tokens ?? event.usage;
      if (!tokens || !nonNegative(tokens.input) || !nonNegative(tokens.output) || !nonNegative(tokens.total)) return createUnavailableTokens();
      steps++;
      const values: Record<Field, unknown> = {
        input: tokens.input, output: tokens.output, total: tokens.total,
        reasoning: tokens.reasoning, cacheRead: tokens.cache?.read, cacheWrite: tokens.cache?.write,
      };
      for (const field of fields) {
        const value = values[field];
        if (nonNegative(value)) {
          sums[field] += value;
          if (!Number.isSafeInteger(sums[field])) return createUnavailableTokens();
          present[field]++;
        }
      }
    }
    if (!steps || lifecycle !== 'finish' || untrackedChild || [...childIds].some(id => !finishedIds.has(id))) {
      return createUnavailableTokens();
    }
    const read = (field: Field): number | null => present[field] === steps ? sums[field] : null;
    return {
      inputTokens: read('input'), outputTokens: read('output'), total: read('total'),
      reasoningTokens: read('reasoning'), cacheReadTokens: read('cacheRead'), cacheWriteTokens: read('cacheWrite'),
      source: TokenSource.OpenCodeNative, confidence: TokenConfidence.Exact, rawEvidenceRef: 'jsonl-stdout',
    };
  }

  /**
   * Extract tool usage statistics from JSONL stdout output.
   *
   * Counts tool calls and file operations from `tool_call` and `tool_result` events.
   */
  private extractToolUsage(text: string): ToolUsage | null {
    if (!text) return null;

    const lines = text.split('\n').filter(Boolean);
    let calls = 0;
    let filesRead = 0;
    let filesModified = 0;
    let filesCreated = 0;
    let filesDeleted = 0;

    for (const line of lines) {
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        const type = parsed.type as string | undefined;

        if (type === 'tool_call' || type === 'tool-result' || type === 'tool_use') {
          calls++;

          // Extract file operations from tool name or parameters
          const part = parsed.part as Record<string, unknown> | undefined;
          const toolName = (part?.toolName ?? part?.tool ?? part?.name ?? '') as string;
          const state = part?.state as Record<string, unknown> | undefined;
          const input = state?.input as Record<string, unknown> | undefined;
          const params = (input ?? part?.params) as Record<string, unknown> | undefined;
          const filePath = (params?.filePath ?? params?.file_path ?? params?.path ?? '') as string;

          if (toolName.includes('read') || toolName.includes('cat') || toolName.includes('head')) {
            filesRead++;
          } else if (toolName.includes('write') || toolName.includes('create')) {
            if (filePath) filesCreated++;
          } else if (toolName.includes('edit') || toolName.includes('replace') || toolName.includes('sed')) {
            if (filePath) filesModified++;
          } else if (toolName.includes('rm') || toolName.includes('delete') || toolName.includes('remove')) {
            if (filePath) filesDeleted++;
          }
        }
      } catch {
        continue;
      }
    }

    if (calls === 0) return null;

    return { calls, filesRead, filesModified, filesCreated, filesDeleted };
  }



}
