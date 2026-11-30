/**
 * Local native OpenCode comparison using two independently provisioned,
 * disposable Maestro profiles. Reuses the benchmark fixture/verifier path.
 * This is native CLI/headless evidence, not interactive TUI certification.
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { OpenCodeDriver } from '../drivers/opencode.js';
import { orchestrateRun } from '../orchestrator/index.js';
import { loadScenario } from '../scenarios/loader.js';
import { TokenConfidence, TokenSource } from '../types/tokens.js';
import type { BenchmarkRunReport } from '../types/run.js';

type Profile = { label: string; home: string; binDir: string };
type PreparedProfile = Profile & { instructionHash: string; configHash: string };
const inside = (parent: string, child: string): boolean => {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

export function buildProfileEnvironment(profile: Profile, forwarded: NodeJS.ProcessEnv, host: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  // No ambient OPENCODE_CONFIG, MAESTRO_* or inherited XDG state. Explicit
  // credentials are opt-in by name; never copy credentials from another home.
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['LANG', 'LC_ALL', 'TERM', 'TMPDIR', 'TMP', 'TEMP', 'SYSTEMROOT', 'WINDIR', 'COMSPEC']) {
    if (host[key]) env[key] = host[key];
  }
  for (const [key, value] of Object.entries(forwarded)) {
    if (!/^[A-Z][A-Z0-9_]*(?:_API_KEY|_AUTH_TOKEN)$/u.test(key) || /^(?:MAESTRO|OPENCODE|BENCHMARK)_/u.test(key) || !value) {
      throw new Error('Only explicitly named provider credential variables may be forwarded');
    }
    env[key] = value;
  }
  return {
    ...env,
    HOME: profile.home, USERPROFILE: profile.home,
    XDG_CONFIG_HOME: join(profile.home, '.config'), XDG_DATA_HOME: join(profile.home, '.local', 'share'),
    XDG_CACHE_HOME: join(profile.home, '.cache'), XDG_STATE_HOME: join(profile.home, '.local', 'state'),
    PATH: [profile.binDir, dirname(process.execPath), host.PATH || ''].filter(Boolean).join(delimiter),
  };
}

async function prepareProfile(raw: Profile): Promise<PreparedProfile> {
  if (!raw || typeof raw.label !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/u.test(raw.label) ||
      typeof raw.home !== 'string' || !isAbsolute(raw.home) ||
      typeof raw.binDir !== 'string' || !isAbsolute(raw.binDir)) throw new Error('Invalid profile: label, absolute home and binDir required');
  const home = await realpath(raw.home);
  const binDir = await realpath(raw.binDir);
  const userHome = await realpath(homedir());
  if (inside(home, userHome) || !inside(home, binDir) || !(await stat(binDir)).isDirectory()) {
    throw new Error('Use a disposable profile, not the current home, and its own bin directory');
  }
  const binary = join(binDir, process.platform === 'win32' ? 'orquestrador-maestro.cmd' : 'orquestrador-maestro');
  const binaryPath = await realpath(binary);
  if (!inside(home, binaryPath)) throw new Error('Profile Maestro executable resolves outside its home');
  const digest = async (file: string) => createHash('sha256').update(await readFile(file)).digest('hex');
  const instructionHash = await digest(join(home, 'AGENTS.md'));
  const configHash = await digest(join(home, '.config', 'opencode', 'opencode.json'));
  return { label: raw.label, home, binDir, instructionHash, configHash };
}

export function summarizeNativePair(a: BenchmarkRunReport, b: BenchmarkRunReport) {
  const comparable = Boolean(a.taskHash && a.taskHash === b.taskHash && a.fixtureHash && a.fixtureHash === b.fixtureHash &&
    a.model && a.model === b.model && a.driver.name === b.driver.name && a.driver.version === b.driver.version);
  const complete = (r: BenchmarkRunReport) => r.status === 'passed' && r.results.accepted === true &&
    r.tokens.source === TokenSource.OpenCodeNative && r.tokens.confidence === TokenConfidence.Exact &&
    typeof r.tokens.total === 'number' && Number.isSafeInteger(r.tokens.total) && r.tokens.total >= 0;
  const usable = comparable && complete(a) && complete(b);
  return {
    comparable, bothValidatedWithUsage: usable,
    baselineTokens: a.tokens.total, candidateTokens: b.tokens.total,
    deltaTokens: usable ? a.tokens.total! - b.tokens.total! : null,
    reductionFraction: usable && a.tokens.total! > 0 ? 1 - b.tokens.total! / a.tokens.total! : null,
    baselineStatus: a.status, candidateStatus: b.status,
    publicClaimEligible: false,
  };
}

async function main() {
  const { values } = parseArgs({ options: {
    profiles: { type: 'string' }, scenario: { type: 'string' }, model: { type: 'string' },
    opencode: { type: 'string' }, evidence: { type: 'string' },
    'pass-env': { type: 'string', multiple: true }, execute: { type: 'boolean' }, reverse: { type: 'boolean' },
  } });
  if (!values.profiles || !values.scenario || !values.model || !values.opencode || !isAbsolute(values.opencode)) {
    throw new Error('Required: --profiles <JSON> --scenario <file> --model <provider/model> --opencode <absolute binary>; add --execute to authorize two real invocations');
  }
  if (process.platform === 'win32') throw new Error('Native profile comparison currently requires Linux or macOS');
  const input = JSON.parse(await readFile(resolve(values.profiles), 'utf8'));
  const baseline = await prepareProfile(input.baseline);
  const candidate = await prepareProfile(input.candidate);
  if (baseline.label === candidate.label || inside(baseline.home, candidate.home) || inside(candidate.home, baseline.home)) {
    throw new Error('Profiles must have different labels and non-overlapping homes');
  }
  const scenario = await loadScenario(resolve(values.scenario));
  const binary = await realpath(values.opencode);
  if (inside(baseline.home, binary) || inside(candidate.home, binary)) throw new Error('Use the same independent OpenCode binary for both profiles');
  const forwarded: NodeJS.ProcessEnv = Object.fromEntries((values['pass-env'] ?? []).map(key => [key, process.env[key]]));
  const baselineEnv = buildProfileEnvironment(baseline, forwarded, process.env);
  const candidateEnv = buildProfileEnvironment(candidate, forwarded, process.env);
  const version = execFileSync(binary, ['--version'], { env: baselineEnv, timeout: 5000, encoding: 'utf8' }).trim();
  const candidateVersion = execFileSync(binary, ['--version'], { env: candidateEnv, timeout: 5000, encoding: 'utf8' }).trim();
  if (!version || version !== candidateVersion) throw new Error('OpenCode version mismatch');
  const plan = {
    evidenceType: 'native-cli-headless-local-analysis', profileIdentity: 'operator-provisioned-label-and-file-hashes',
    publicClaimEligible: false, scenario: scenario.id, model: values.model, openCodeVersion: version,
    baseline: { label: baseline.label, instructionHash: baseline.instructionHash, configHash: baseline.configHash },
    candidate: { label: candidate.label, instructionHash: candidate.instructionHash, configHash: candidate.configHash },
    forwardedNames: Object.keys(forwarded).sort(), order: values.reverse ? ['candidate', 'baseline'] : ['baseline', 'candidate'],
    realInvocations: values.execute ? 2 : 0,
  };
  if (!values.execute) { console.log(JSON.stringify(plan, null, 2)); return; }
  if (!values.evidence) throw new Error('--evidence is required for real execution');
  const pairId = 'native-' + randomUUID();
  const evidenceBase = join(resolve(values.evidence), pairId);
  await mkdir(evidenceBase, { recursive: true, mode: 0o700 });
  await writeFile(join(evidenceBase, 'pair-plan.json'), JSON.stringify(plan, null, 2), { mode: 0o600 });
  const run = (side: 'baseline' | 'candidate') => orchestrateRun({
    scenario, condition: 'vanilla',
    driver: new OpenCodeDriver({ binaryPath: binary, version, baseEnvironment: side === 'baseline' ? baselineEnv : candidateEnv }),
    evidenceBase: join(evidenceBase, side), model: values.model, pairId,
  });
  const first = await run(values.reverse ? 'candidate' : 'baseline');
  const second = await run(values.reverse ? 'baseline' : 'candidate');
  const a = values.reverse ? second.report : first.report;
  const b = values.reverse ? first.report : second.report;
  const summary = { ...plan, pairId, baselineRunId: a.runId, candidateRunId: b.runId, ...summarizeNativePair(a, b) };
  await writeFile(join(evidenceBase, 'pair-summary.json'), JSON.stringify(summary, null, 2), { mode: 0o600 });
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.bothValidatedWithUsage) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
}
