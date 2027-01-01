"use strict";

const { spawn, spawnSync } = require("node:child_process");
const { sessionCommand } = require("./session-command");
const { safeEnvironment } = require("../providers/process-execution");
const { ownProcessGroup, signalManagedProcess } = require("../providers/managed-process");
const path = require("node:path");
const { createVerification, createVerificationCheck } = require("../core");
const { parseShellCommand } = require("./command-line");
const { isDeniedCommand } = require("../governance/policy-enforcer");
const { sanitizeDiagnostic } = require("../telemetry/diagnostic-sanitizer");
const fs = require("node:fs");
const os = require("node:os");

const SAFE_SCRIPT_NAMES = new Set(["lint", "typecheck", "test", "tests", "build"]);

// cmd.exe gets only names made of these characters: no space, quote, %, ^, &, | or redirection can reach it.
const PLAIN_SCRIPT_NAME = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,80}$/;

function inferCommands(packageJson) {
  const scripts = packageJson && packageJson.scripts ? packageJson.scripts : {};
  return Object.entries(scripts)
    .filter(([name]) => SAFE_SCRIPT_NAMES.has(name))
    .map(([name]) => ({ name, command: `npm run ${name}` }));
}

function hasRegularMarker(root, file) {
  try {
    const info = fs.lstatSync(path.join(root, file));
    return info.isFile() && !info.isSymbolicLink();
  } catch { return false; }
}

// Only real executables: runCommand uses no shell, so a Windows .cmd shim cannot start.
function toolInstalled(name) {
  const file = process.platform === "win32" ? name + ".exe" : name;
  return String(process.env.PATH || "").split(path.delimiter).filter(Boolean).some((dir) => {
    try {
      fs.accessSync(path.join(dir, file), fs.constants.X_OK);
      return fs.statSync(path.join(dir, file)).isFile();
    } catch { return false; }
  });
}

const PYTHON_TEST = /^(?:test_.*|.*_test)\.py$/u;
const NOT_PROJECT_CODE = new Set(["node_modules", "venv", "env", "build", "dist", "site-packages", "__pycache__"]);

// Bounded search for a file pytest collects by default.
function hasPythonTests(root) {
  const pending = [[root, 0]];
  let entries = 0;
  while (pending.length) {
    const [directory, depth] = pending.shift();
    let listed;
    try { listed = fs.readdirSync(directory, { withFileTypes: true }); } catch { continue; }
    for (const entry of listed) {
      if (++entries > 4096) return false;
      if (entry.isFile() && PYTHON_TEST.test(entry.name)) return true;
      if (entry.isDirectory() && depth < 6 && !entry.name.startsWith(".") && !NOT_PROJECT_CODE.has(entry.name)) {
        pending.push([path.join(directory, entry.name), depth + 1]);
      }
    }
  }
  return false;
}

// The probe runs outside the project, so a pytest.py in there is never imported.
function pythonWithPytest() {
  return ["python3", "python"].find((name) => toolInstalled(name) &&
    spawnSync(name, ["-c", "import pytest"], { cwd: os.homedir(), env: safeEnvironment(), stdio: "ignore", timeout: 10000, windowsHide: true }).status === 0);
}

// Stack-agnostic fallback for projects without Node test scripts. The marker
// files are already covered by verifierConfigSnapshot, so an agent cannot
// silently replace the build configuration during a durable Run.
// Nobody declared these commands: one that cannot start here is not inferred,
// because a missing tool says nothing about the change.
function inferProjectCommands(workspacePath) {
  if (typeof workspacePath !== "string" || !workspacePath.trim()) return [];
  const root = path.resolve(workspacePath);
  const has = (...files) => files.some((file) => hasRegularMarker(root, file));
  const check = (tool, command) => toolInstalled(tool) ? [{ name: "test", command }] : [];
  if (has("pom.xml")) return check("mvn", "mvn test");
  if (has("build.gradle", "build.gradle.kts")) return check("gradle", "gradle test");
  if (has("pyproject.toml", "requirements.txt")) {
    const python = hasPythonTests(root) && pythonWithPytest();
    return python ? [{ name: "test", command: `${python} -m pytest` }] : [];
  }
  if (has("go.mod")) return check("go", "go test ./...");
  if (has("Cargo.toml")) return check("cargo", "cargo test");
  return [];
}
function runCommand(command, options = {}) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const denial = isDeniedCommand(command);
    if (denial) {
      resolve({ exitCode: 1, stdout: "", stderr: `Denied by ${denial.rule}: ${denial.description}`, durationMs: Date.now() - startedAt, timedOut: false, denied: denial.rule });
      return;
    }
    if (options.signal?.aborted) {
      resolve({ exitCode: 1, stdout: "", stderr: "", durationMs: Date.now() - startedAt, timedOut: false, truncated: false, error: "VERIFICATION_CANCELLED" });
      return;
    }
    const MAX_OUTPUT = 512 * 1024;
    // Always use shell:false to prevent injection. Parse into argv manually.
    const argv = parseShellCommand(command);
    if (argv.length === 0) {
      resolve({ exitCode: 1, stdout: "", stderr: "Empty command", durationMs: Date.now() - startedAt, timedOut: false, error: "Empty command" });
      return;
    }
    let spawnCommand = argv[0];
    let spawnArgs = argv.slice(1);
    // CreateProcess does not execute .cmd/.bat files directly with shell:false.
    // Only the fixed npm run <safe-script> form may use cmd.exe; never pass an
    // arbitrary parsed command line into cmd.exe (metacharacter injection).
    if (process.platform === "win32") {
      const basename = path.win32.basename(spawnCommand).toLowerCase();
      if (basename === "npm" || basename === "npm.cmd") {
        if (spawnArgs.length !== 2 || spawnArgs[0] !== "run" || !PLAIN_SCRIPT_NAME.test(spawnArgs[1])) {
          resolve({ exitCode: 1, stdout: "", stderr: "Unsupported npm invocation on Windows", durationMs: Date.now() - startedAt, timedOut: false });
          return;
        }
        const script = spawnArgs[1]; // plain identifier; nothing to quote
        spawnCommand = "cmd.exe";
        spawnArgs = ["/d", "/s", "/c", "npm.cmd run " + script];
      } else if (/\.(?:cmd|bat)$/iu.test(basename)) {
        resolve({ exitCode: 1, stdout: "", stderr: "Batch shims are not permitted in verification commands", durationMs: Date.now() - startedAt, timedOut: false });
        return;
      }
    }
    let child, cleanup = () => {};
    try {
      const env = safeEnvironment();
      const launch = options.interactive ? sessionCommand(spawnCommand, spawnArgs, options.cwd, env, options.dependencyRoot)
        : { command: spawnCommand, args: spawnArgs, env };
      if (launch.cleanup) cleanup = () => { try { launch.cleanup(); } catch { /* a file still in use: the copy is cleaned later */ } };
      child = spawn(launch.command, launch.args, { cwd: options.cwd, shell: false, detached: ownProcessGroup, windowsHide: true, env: launch.env });
    } catch (error) {
      cleanup();
      resolve({ exitCode: 1, stdout: "", stderr: String((error && error.message) || error), durationMs: Date.now() - startedAt, timedOut: false, error: String((error && error.message) || error) });
      return;
    }
    const append = (store, chunk) => {
      const next = store.value + chunk;
      store.value = next.length > MAX_OUTPUT ? next.slice(-MAX_OUTPUT) : next;
      store.truncated = store.truncated || next.length >= MAX_OUTPUT;
    };
    const out = { value: "", truncated: false };
    const err = { value: "", truncated: false };
    let timedOut = false;
    let settled = false;
    let escalation, deadline;
    let cancelled = false;
    let terminating = false;
    const terminate = () => {
      if (settled || terminating) return;
      terminating = true;
      signalManagedProcess(child, ownProcessGroup ? "SIGTERM" : "SIGKILL");
      escalation = setTimeout(() => { if (!settled) signalManagedProcess(child,"SIGKILL"); }, 2000);
      deadline = setTimeout(() => {
        if (settled) return;
        child.stdout?.destroy(); child.stderr?.destroy(); child.unref();
        done({exitCode:1,stdout:out.value,stderr:err.value,durationMs:Date.now()-startedAt,timedOut,terminationUncertain:true,error:"PROCESS_TERMINATION_UNCERTAIN"});
      },7000);
    };
    const killTimer = options.timeoutMs ? setTimeout(() => {
      if (settled || cancelled) return;
      timedOut = true;
      terminate();
    }, options.timeoutMs) : null;
    const abort = () => { if (!settled && !timedOut) { cancelled = true; terminate(); } };
    options.signal?.addEventListener("abort", abort, { once: true });
    const done = (result) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", abort);
      if (killTimer) clearTimeout(killTimer);
      if (escalation) clearTimeout(escalation);
      if (deadline) clearTimeout(deadline);
      if ((timedOut || cancelled) && ownProcessGroup) signalManagedProcess(child,"SIGKILL");
      cleanup();
      // A cancelled check never counts as passed, whatever the process answered while dying.
      resolve(cancelled ? { ...result, exitCode: 1, error: result.error || "VERIFICATION_CANCELLED" } : result);
    };
    if (options.signal?.aborted) abort();
    if (child.stdout) child.stdout.on("data", (chunk) => append(out, String(chunk)));
    if (child.stderr) child.stderr.on("data", (chunk) => append(err, String(chunk)));
    child.on("error", (error) => { done({ exitCode: 1, stdout: out.value, stderr: err.value + String((error && error.message) || error), durationMs: Date.now() - startedAt, timedOut, truncated: out.truncated || err.truncated, error: String((error && error.message) || error) }); });
    child.on("close", (code) => {
      done({ exitCode: Number.isInteger(code) ? code : 1, stdout: out.value, stderr: err.value, durationMs: Date.now() - startedAt, timedOut, truncated: out.truncated || err.truncated });
    });
  });
}

class VerificationEngine {
  async verify({ id, runId, commands, cwd, timeoutMs, deadline = Infinity, signal, interactive = false, dependencyRoot, notApplicable = false, notApplicableReason = null }) {
    const checks = [];
    for (const entry of commands || []) {
      if (signal?.aborted && checks.length) break; // cancelled: the failed check stands, nothing else starts
      // deadline: moment after which nothing may run, shared by all commands. A check that cannot start did not pass.
      const remaining = deadline - Date.now();
      const result = remaining < 1 ? { exitCode: 1, timedOut: true, stderr: "Approved time limit reached before this check", durationMs: 0 }
        : await runCommand(entry.command, { cwd, signal, interactive, dependencyRoot, timeoutMs: Math.min(entry.timeoutMs || timeoutMs || 900000, timeoutMs || 900000, remaining) });
      checks.push(createVerificationCheck({
        name: entry.name,
        command: sanitizeDiagnostic(entry.command, { maxChars: 2000 }),
        exitCode: result.timedOut || result.error || result.denied ? 1 : result.exitCode,
        timedOut: result.timedOut,
        truncated: result.truncated,
        failureCode: result.terminationUncertain ? "PROCESS_TERMINATION_UNCERTAIN" : result.timedOut ? "VERIFICATION_TIMEOUT" : result.denied ? "VERIFICATION_DENIED" : result.error === "VERIFICATION_CANCELLED" ? "VERIFICATION_CANCELLED" : result.error ? "VERIFICATION_PROCESS_ERROR" : undefined,
        stdout: sanitizeDiagnostic(result.stdout || "", { maxChars: 8000 }),
        stderr: sanitizeDiagnostic(result.stderr || "", { maxChars: 8000 }),
        durationMs: result.durationMs
      }));
      if (result.terminationUncertain) break;
    }
    return createVerification({
      id,
      runId,
      status: checks.length === 0 ? "skipped" : checks.some((check) => check.exitCode !== 0) ? "failed" : "passed",
      checks,
      completedAt: new Date().toISOString(),
      metadata: checks.length === 0 ? {
        applicability: notApplicable === true ? "not_applicable" : "unspecified",
        ...(notApplicable === true && typeof notApplicableReason === "string" && notApplicableReason.trim()
          ? { reason: sanitizeDiagnostic(notApplicableReason.trim(), { maxChars: 512 }) }
          : {})
      } : undefined
    });
  }
}

module.exports = { VerificationEngine, inferCommands, inferProjectCommands, runCommand };
