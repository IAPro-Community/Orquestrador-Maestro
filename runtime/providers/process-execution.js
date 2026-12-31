"use strict";

const { spawn } = require("node:child_process");
const { spawnProvider } = require("../runs/provider-lifetime");
const { ownProcessGroup, signalManagedProcess } = require("./managed-process");
const { resolveCommand } = require("./windows-command");
const { isDeniedCommand } = require("../governance/policy-enforcer");
const { wrapWithAccount, createBannerFilter } = require("../accounts/nexus");

function requiredPrompt(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new TypeError("execution request must be an object");
  }
  if (typeof request.prompt !== "string" || request.prompt.trim() === "") {
    throw new TypeError("execution request.prompt must be a non-empty string");
  }
  return request.prompt;
}

function optionalPositiveInteger(value, name) {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return value;
}

const BLOCKED_ENV_KEYS = new Set(["LD_PRELOAD", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH", "NODE_OPTIONS", "NODE_TEST_CONTEXT", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_ACCESS_KEY_ID", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GITHUB_TOKEN", "BASH_ENV", "PYTHONPATH", "AZURE_OPENAI_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY"]);
const BLOCKED_ENV_PREFIXES = ["MAESTRO_ADAPTIVE_", "MAESTRO_BENCHMARK_", "BENCHMARK_ADAPTIVE_"];

function safeEnvironment(environment) {
  if (environment !== undefined) {
    if (!environment || typeof environment !== "object" || Array.isArray(environment)) {
      throw new TypeError("execution request.environment must be an object");
    }
    for (const [key, value] of Object.entries(environment)) {
      if (typeof value !== "string") {
        throw new TypeError(`execution request.environment.${key} must be a string`);
      }
    }
  }
  const env = { ...process.env, ...(environment || {}) };
  for (const key of BLOCKED_ENV_KEYS) delete env[key];
  for (const key of Object.keys(env)) {
    const normalized = key.toUpperCase();
    if (BLOCKED_ENV_KEYS.has(normalized) || BLOCKED_ENV_PREFIXES.some(prefix => normalized.startsWith(prefix)) || /(?:^|_)(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|CREDENTIALS?)(?:_|$)/.test(normalized)) delete env[key];
  }
  return env;
}

function emit(onEvent, type, data) {
  if (typeof onEvent === "function") {
    onEvent(Object.freeze({ type, occurredAt: new Date().toISOString(), ...data }));
  }
}

// The approved Goal deadline is checked where the call really starts: everything awaited before may have used it up.
function assertBeforeDeadline(deadline) {
  if (deadline === undefined || deadline === Infinity || Date.now() < deadline) return;
  const error = new Error(`GOAL_DEADLINE_EXPIRED: the approved Goal time ended at ${new Date(deadline).toISOString()}, before the provider was launched. No call was made.`);
  error.code = "GOAL_DEADLINE_EXPIRED";
  throw error;
}

// A provider runs in its own process group, so it would outlive the CLI. Whatever ends this process
// (a prompt library calling process.exit on Ctrl+C, an uncaught error) takes its providers with it.
const running = new Set();
let exitHook = false;
function trackUntilExit(child) {
  running.add(child);
  if (exitHook) return;
  exitHook = true;
  process.on("exit", () => { for (const entry of running) { try { signalManagedProcess(entry, "SIGKILL"); } catch { /* already gone */ } } });
}

function startProcess({ executable: nativeExecutable, args: nativeArgs, request, providerId }) {
  const prompt = requiredPrompt(request);
  // A resolved Nexus account runs the same official CLI inside that account's profile.
  const { executable, args } = wrapWithAccount({ executable: nativeExecutable, args: nativeArgs, providerId, account: request.account });
  const timeoutMs = optionalPositiveInteger(request.timeoutMs, "execution request.timeoutMs");
  const startedAt = Date.now();
  const commandArgs = [...args, prompt];
  // Deterministic deny policy on the provider spawn path. Previously the deny
  // rules only guarded post-run verification commands, so a provider CLI could
  // still be launched with a denied git/rm/pipe-to-shell invocation in its args.
  // The prompt is deliberately NOT scanned: it is model-authored task content,
  // not an operator-authored command line.
  const denial = isDeniedCommand([executable, ...args].join(" "));
  if (denial) {
    const error = new Error(`Denied by ${denial.rule}: ${denial.description}`);
    error.code = "POLICY_DENIED";
    error.rule = denial.rule;
    throw error;
  }
  const native = resolveCommand(executable);
  assertBeforeDeadline(request.deadline);
  const child = spawnProvider(native.command, [...native.prefix, ...commandArgs], {
    cwd: request.workspacePath,
    env: safeEnvironment(request.environment),
    shell: false,
    detached: ownProcessGroup,
    stdio: ["ignore", "pipe", "pipe"]
  });

  trackUntilExit(child);

  let stdout = "";
  let stderr = "";
  let stdoutTruncated = false;
  let cancelled = false;
  let timedOut = false;
  let settled = false;
  let timeout;
  let escalation;
  let terminationDeadline;
  let resolveResult;

  const result = new Promise((resolve) => {
    resolveResult = resolve;
  });
  const finish = (partial) => {
    if (settled) return;
    settled = true;
    running.delete(child);
    if (timeout) clearTimeout(timeout);
    if (escalation) clearTimeout(escalation);
    if (terminationDeadline) clearTimeout(terminationDeadline);
    if ((timedOut || cancelled) && ownProcessGroup) signalManagedProcess(child, "SIGKILL");
    const completed = Object.freeze({
      providerId,
      pid: child.pid,
      command: executable,
      args: Object.freeze([...commandArgs]),
      stdout,
      stdoutTruncated,
      stderr,
      cancelled,
      timedOut,
      durationMs: Date.now() - startedAt,
      ...partial
    });
    // Durable vs ephemeral split: the full result (stdout/stderr/args with
    // prompt) stays in memory for parsers/UI subscribers. The persisted
    // lifecycle event carries only a sanitized summary (no prompt, no raw
    // output). See MaestroApplication.record() ephemeral routing.
    emit(request.onEvent, "provider.completed", {
      providerId,
      pid: child.pid,
      command: executable,
      exitCode: completed.exitCode ?? null,
      signal: completed.signal ?? null,
      cancelled,
      timedOut,
      durationMs: completed.durationMs,
      ...(completed.error ? { error: completed.error } : {})
    });
    resolveResult(completed);
  };

  const MAX_OUTPUT = 512 * 1024;
  // The model lock of a session needs the whole event stream, from the first event to the result, and refuses a cut
  // one. File reads alone go past the default limit in ordinary tasks.
  const maxStdout = request.sessionStage ? 16 * 1024 * 1024 : MAX_OUTPUT;
  const truncate = (store, text, max = MAX_OUTPUT) => {
    const next = store + text;
    return next.length > max ? next.slice(-max) : next;
  };

  child.stdout.on("data", (chunk) => {
    const text = chunk.toString("utf8");
    if (stdout.length + text.length > maxStdout) stdoutTruncated = true;
    stdout = truncate(stdout, text, maxStdout);
    emit(request.onEvent, "provider.output", { providerId, stream: "stdout", chunk: text });
  });
  // Through Nexus, stderr starts with an identity-bearing banner that must never reach the RunStore.
  const bannerFilter = request.account ? createBannerFilter() : null;
  const takeStderr = (text) => {
    if (!text) return;
    stderr = truncate(stderr, text);
    emit(request.onEvent, "provider.output", { providerId, stream: "stderr", chunk: text });
  };
  child.stderr.on("data", (chunk) => {
    const text = chunk.toString("utf8");
    takeStderr(bannerFilter ? bannerFilter.push(text) : text);
  });
  child.stderr.once("end", () => { if (bannerFilter) takeStderr(bannerFilter.flush()); });
  child.once("error", (error) => finish({ exitCode: null, signal: null, error: error.message }));
  child.once("close", (exitCode, signal) => finish({ exitCode, signal, error: undefined }));

  function terminate() {
    if (settled || escalation) return;
    if (ownProcessGroup) signalManagedProcess(child, "SIGTERM");
    else signalManagedProcess(child, "SIGKILL");
    escalation = setTimeout(() => { if (!settled) signalManagedProcess(child, "SIGKILL"); }, 2000);
    terminationDeadline = setTimeout(() => {
      if (settled) return;
      child.stdout?.destroy(); child.stderr?.destroy(); child.unref();
      finish({exitCode:null,signal:null,terminationUncertain:true,error:"PROCESS_TERMINATION_UNCERTAIN"});
    }, 7000);
  }
  if (timeoutMs) {
    timeout = setTimeout(() => {
      if (settled || cancelled) return;
      timedOut = true;
      terminate();
    }, request.deadline === undefined ? timeoutMs : Math.max(1, Math.min(timeoutMs, request.deadline - Date.now())));
  }

  emit(request.onEvent, "provider.started", { providerId, pid: child.pid, command: executable });
  return Object.freeze({
    providerId,
    pid: child.pid,
    result,
    cancel() {
      if (!settled && !timedOut) {
        cancelled = true;
        terminate();
      }
    }
  });
}

function detectExecutable({ executable, args = [], providerId, timeoutMs = 5000 }) {
  return new Promise((resolve) => {
    let child;
    const native = resolveCommand(executable);
    try { child = spawn(native.command, [...native.prefix, ...args, "--version"], { shell: false, detached: ownProcessGroup, env: safeEnvironment(), stdio: ["ignore", "pipe", "pipe"] }); }
    catch { resolve(Object.freeze({id:providerId,installed:false,executable,error:"DETECTION_SPAWN_FAILED"})); return; }
    let stdout = "", stderr = "", settled = false;
    const done = result => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(Object.freeze({id:providerId,executable,...result}));
    };
    const timer = setTimeout(() => {
      signalManagedProcess(child, "SIGKILL");
      child.stdout?.destroy(); child.stderr?.destroy(); child.unref();
      done({installed:false,error:"DETECTION_TIMEOUT"});
    }, timeoutMs);
    child.stdout.on("data", chunk => { stdout = (stdout + chunk.toString("utf8")).slice(-8192); });
    child.stderr.on("data", chunk => { stderr = (stderr + chunk.toString("utf8")).slice(-8192); });
    child.once("error", () => done({installed:false,error:"DETECTION_SPAWN_FAILED"}));
    child.once("close", exitCode => done({installed:exitCode===0,version:exitCode===0?(stdout.trim()||stderr.trim()||undefined):undefined,error:exitCode===0?undefined:"DETECTION_EXIT_"+exitCode}));
  });
}

// Short catalogue, version and export requests can start a private server.
// Use the same managed process group as the other provider calls. A partial
// UTF-8 response is never usable as a catalogue or proof of model identity.
function runProbe(executable, args, { cwd, timeoutMs = 15000, maxBytes = 4 * 1024 * 1024 } = {}) {
  return new Promise(resolve => {
    const native = resolveCommand(executable);
    const child = spawn(native.command, [...native.prefix, ...args], { cwd, env: safeEnvironment(), shell: false, detached: ownProcessGroup,
      stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    const chunks = [];
    let bytes = 0, settled = false;
    const finish = (code, terminate = false) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (terminate) {
        signalManagedProcess(child, "SIGKILL");
        child.stdout?.destroy();
        child.unref();
      }
      resolve({ ok:code === 0, code, stdout:code === 0 ? Buffer.concat(chunks).toString("utf8") : "" });
    };
    const timer = setTimeout(() => finish("ETIMEDOUT", true), timeoutMs);
    child.stdout.on("data", chunk => {
      bytes += chunk.length;
      if (bytes > maxBytes) { finish("OUTPUT_LIMIT", true); return; }
      chunks.push(chunk);
    });
    child.once("error", error => finish(error.code || "SPAWN_FAILED"));
    child.once("close", code => finish(code));
  });
}

module.exports = { detectExecutable, startProcess, assertBeforeDeadline, safeEnvironment, runProbe };
