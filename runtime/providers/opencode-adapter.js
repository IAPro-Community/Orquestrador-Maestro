"use strict";

const { capabilities } = require("../core");
const { ProviderAdapter } = require("./provider-adapter");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { ownProcessGroup, signalManagedProcess } = require("./managed-process");
const { detectExecutable, startProcess, safeEnvironment } = require("./process-execution");
const { QUALIFIED_MODEL, checkModelLock, opencodeSessionId, checkOpenCodeExport } = require("./model-lock");
const { assertSandboxHonourable } = require("./sandbox-contract");

// OpenCode v2 documents project .opencode/opencode.json as a configuration
// source; do not assume v1's env override is understood. Install only an
// exclusive temporary file inside the isolated worktree, never touch a
// user's existing configuration, and refuse a mutated policy.
// Like execFile, but a timeout also reaches the private server OpenCode 2.x starts
// in its own session (setsid), which execFile's kill would leave running.
function captureManaged(executable, args, { cwd, timeoutMs, maxBytes }) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, env: safeEnvironment(), shell: false, detached: ownProcessGroup, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    let stdout = "";
    let failed;
    const fail = (error) => { if (!failed) { failed = error; signalManagedProcess(child, "SIGKILL"); } };
    const timer = setTimeout(() => fail(new Error("OPENCODE_EXPORT_TIMEOUT")), timeoutMs);
    child.stdout.on("data", chunk => { stdout += chunk; if (stdout.length > maxBytes) fail(new Error("OPENCODE_EXPORT_TOO_LARGE")); });
    child.once("error", fail);
    child.once("close", code => {
      clearTimeout(timer);
      if (failed) reject(failed);
      else if (code !== 0) reject(new Error(`OPENCODE_EXPORT_EXIT_${code}`));
      else resolve(stdout);
    });
  });
}

function withV2Policy(workspacePath, config, launch) {
  const directory = path.join(workspacePath, ".opencode");
  const file = path.join(directory, "opencode.json");
  let createdDirectory = false;
  try { fs.mkdirSync(directory, { mode: 0o700 }); createdDirectory = true; }
  catch (error) {
    if (error.code !== "EEXIST" || !fs.lstatSync(directory).isDirectory() || fs.lstatSync(directory).isSymbolicLink()) throw error;
  }
  const directoryIdentity = fs.lstatSync(directory);
  const content = JSON.stringify(config);
  const cleanupDirectory = () => { if (createdDirectory) { try { fs.rmdirSync(directory); } catch {} } };
  try {
    try { fs.lstatSync(path.join(directory, "opencode.jsonc")); throw new Error("OPENCODE_POLICY_CONFLICT"); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    fs.writeFileSync(file, content, { flag: "wx", mode: 0o600 });
  } catch (error) {
    cleanupDirectory();
    if (error.code === "EEXIST") throw new Error("OPENCODE_POLICY_CONFLICT");
    throw error;
  }
  const original = fs.lstatSync(file);
  const cleanup = () => {
    try {
      const parent = fs.lstatSync(directory);
      if (!parent.isDirectory() || parent.isSymbolicLink() || parent.ino !== directoryIdentity.ino || parent.dev !== directoryIdentity.dev) return false;
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.ino !== original.ino || stat.dev !== original.dev ||
          stat.size !== original.size || fs.readFileSync(file, "utf8") !== content) return false;
      fs.unlinkSync(file);
      cleanupDirectory();
      return true;
    } catch { return false; }
  };
  let handle;
  try { handle = launch(); } catch (error) { cleanup(); throw error; }
  return Object.freeze({ ...handle, result: handle.result.then(result => {
    if (result.terminationUncertain) return result;
    return cleanup() ? result : Object.freeze({ ...result, exitCode: 1, sessionPolicyChanged: true,
      error: "OPENCODE_POLICY_CHANGED" });
  }, error => { cleanup(); throw error; }) });
}

class OpenCodeAdapter extends ProviderAdapter {
  constructor({ executable = "opencode", commandPrefixArgs = [] } = {}) {
    super("opencode");
    this.executable = executable;
    this.commandPrefixArgs = Object.freeze([...commandPrefixArgs]);
  }

  async detect() { return detectExecutable({ executable: this.executable, args: this.commandPrefixArgs, providerId: this.id }); }
  // opencode exposes no sandbox flag in this adapter, so sandboxControl is
  // reported honestly as false and any explicit sandbox request is refused
  // (fail-closed) instead of being silently ignored.
  async capabilities() { return capabilities({ headless: true, structuredEvents: true, streaming: true, sessionResume: true, modelSelection: true, mcp: true }); }
  supportsExplicitModelLock(model) { return typeof model === "string" && QUALIFIED_MODEL.test(model); }
  async observeModelLock(model, result, { workspacePath, toolMajor } = {}) {
    const observed = checkModelLock(this.id, model, result.stdout, result.stdoutTruncated);
    if (observed.code !== "MODEL_LOCK_UNVERIFIED" || result.exitCode !== 0 || result.stdoutTruncated || !workspacePath) return observed;
    // Some versions omit modelID/providerID from step_finish. The official
    // sanitized session export can supply assistant metadata without another
    // inference call. Never fall back to an unsanitized export or local DB.
    const sessionId = opencodeSessionId(result.stdout);
    if (!sessionId) return observed;
    try {
      const stdout = await captureManaged(this.executable,
        // 2.x talks to a background service by default, which can already be owned by the user's own OpenCode;
        // --standalone is the official private-server mode and reads the same session store.
        [...this.commandPrefixArgs, "session", "export", sessionId, "--sanitize", ...(toolMajor === 2 ? ["--standalone"] : [])],
        { cwd: workspacePath, timeoutMs: toolMajor === 2 ? 60000 : 10000, maxBytes: 1024 * 1024 });
      return checkOpenCodeExport(model, sessionId, JSON.parse(stdout)) || observed;
    } catch { return observed; }
  }
  // OpenCode 2.x otherwise attaches to the user's background service, where a
  // headless run can hang forever. --standalone starts a private server.
  async needsStandalone() {
    this.standalone ??= this.detect().then((found) => Number(/(\d+)\.\d+\.\d+/.exec(found.version || "")?.[1]) >= 2);
    return this.standalone;
  }

  async execute(request) {
    const args = [...this.commandPrefixArgs, "run", "--format", "json"];
    // Outside the user's real HOME (Nexus profiles, isolated homes) the 2.x background service
    // collides with the user's own service on its fixed port; a private server avoids that.
    if (request.sessionToolMajor ? request.sessionToolMajor >= 2 : await this.needsStandalone()) args.push("--standalone");
    if (request.model && request.model !== "default") args.push("--model", request.model);
    if (request.agent) args.push("--agent", request.agent);
    if (request.sessionId) args.push("--session", request.sessionId);
    else if (request.continue === true) args.push("--continue");
    // `opencode run` has no `--dir` flag; the working directory comes from the
    // process cwd (set to the workspace by the executor). Passing `--dir` made
    // the real CLI abort with "Unrecognized flag: --dir" (exit 1).
    assertSandboxHonourable({
      requested: request.sandbox,
      providerId: this.id,
      supported: false
    });
    if (request.sessionStage === "implement") {
      const major = request.sessionToolMajor;
      if (![1, 2].includes(major)) throw new Error("OPENCODE_PERMISSION_VERSION_UNSUPPORTED");
      const paths = request.sessionAllowedPaths || [];
      const permission = major === 1
        ? { "*": "deny", read: "allow", glob: "allow", grep: "allow",
            edit: { "*": "deny", ...Object.fromEntries(paths.map(file => [file, "allow"])) },
            external_directory: "deny", bash: "deny", task: "deny" }
        : [
            { action: "*", resource: "*", effect: "deny" },
            ...["read", "glob", "grep"].map(action => ({ action, resource: "*", effect: "allow" })),
            ...paths.map(resource => ({ action: "edit", resource, effect: "allow" })),
            ...["external_directory", "shell", "subagent"].map(action => ({ action, resource: "*", effect: "deny" }))
          ];
      if (major === 2) {
        return withV2Policy(request.workspacePath, { permissions: permission, policies: [{ permissions: permission }] },
          () => startProcess({ executable: this.executable, args, request: { ...request,
            environment: { OPENCODE_CONFIG_CONTENT: "", OPENCODE_PERMISSION: "" } }, providerId: this.id }));
      }
      request = { ...request, environment: {
        OPENCODE_CONFIG_CONTENT: JSON.stringify({ permission, formatter: false }),
        OPENCODE_PERMISSION: JSON.stringify(permission)
      } };
    }
    return startProcess({ executable: this.executable, args, request, providerId: this.id });
  }
}

module.exports = { OpenCodeAdapter };
