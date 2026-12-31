"use strict";

const { capabilities } = require("../core");
const { ProviderAdapter } = require("./provider-adapter");
const { detectExecutable, startProcess } = require("./process-execution");
const { checkModelLock } = require("./model-lock");

// Full model IDs only (e.g. claude-haiku-5-5): aliases like "haiku" resolve silently to whatever is current,
// so they could never match the model Claude Code reports back.
const CLAUDE_MODEL = /^claude-[a-z0-9][a-z0-9.-]{1,62}$/;

class ClaudeAdapter extends ProviderAdapter {
  constructor({ executable = "claude", commandPrefixArgs = [] } = {}) {
    super("claude");
    this.executable = executable;
    this.commandPrefixArgs = Object.freeze([...commandPrefixArgs]);
  }

  async detect() { return detectExecutable({ executable: this.executable, args: this.commandPrefixArgs, providerId: this.id }); }
  async capabilities() {
    return capabilities({ headless: true, structuredEvents: true, streaming: true, sessionResume: true, toolApproval: true, modelSelection: true, mcp: true });
  }

  async sessionCapabilities() {
    const caps = await this.capabilities();
    return Object.freeze({
      explicitModelSelection: Boolean(caps.modelSelection && typeof this.supportsExplicitModelLock === "function" && typeof this.observeModelLock === "function"),
      sessionManagement: false,
      streamingEvents: caps.streaming && caps.structuredEvents,
      toolExecution: caps.toolApproval,
      permissionControl: typeof this.supportsReadOnlyReview === "function" && this.supportsReadOnlyReview() === true,
      interruption: true,
      contextInjection: true,
      usageMetrics: true,
      accountManagement: false,
      nonInteractiveExecution: caps.headless
    });
  }
  supportsExplicitModelLock(model) { return typeof model === "string" && CLAUDE_MODEL.test(model); }
  observeModelLock(model, result) { return checkModelLock(this.id, model, result.stdout, result.stdoutTruncated); }

  async execute(request) {
    if ((request.sessionId && request.freshSession !== true) || request.continue === true) {
      const error = new Error("SESSION_RESUME_UNSUPPORTED: this adapter cannot resume a provider session");
      error.code = "SESSION_RESUME_UNSUPPORTED";
      throw error;
    }
    const args = [...this.commandPrefixArgs, "--print", "--output-format", "stream-json",
      // Sessions read whole messages only; token deltas would just multiply the output that has to be kept.
      ...(request.sessionStage ? [] : ["--include-partial-messages"]), "--verbose"];
    if (request.model && request.model !== "default") args.push("--model", request.model);
    if (request.permissionMode) args.push("--permission-mode", request.permissionMode);
    if (request.sessionStage) args.push(...sessionPolicyArgs(request));
    return startProcess({ executable: this.executable, args, request, providerId: this.id });
  }
}

// --allowedTools alone inherits broader rules and additional directories from Claude settings.
// Restrict file access to the working directory, disable customizations and expose only the tools
// needed by this stage. Older CLIs must fail on unsupported flags, never retry without isolation.
const SAFE_PATH = /^[A-Za-z0-9._@+\-]+(?:\/[A-Za-z0-9._@+\-]+)*$/;
const DENIED_TOOLS = ["Bash", "Task", "WebFetch", "WebSearch", "NotebookEdit"];
function sessionPolicyArgs(request) {
  const readOnly = ["Read", "Glob", "Grep"];
  const tools = request.sessionStage === "implement" ? [...readOnly, "Edit", "Write"] : readOnly;
  const isolated = ["--restricted", "--safe-mode", "--strict-mcp-config", "--tools=" + tools.join(",")];
  const turns = Number.isInteger(request.maxTurns) && request.maxTurns > 0 ? request.maxTurns
    : request.sessionStage === "implement" ? 24 : 8;
  if (request.sessionStage === "plan" || request.sessionStage === "review") {
    return [...isolated, "--permission-mode", "default", "--allowedTools=" + readOnly.join(","),
      "--disallowedTools=" + [...DENIED_TOOLS, "Edit", "Write"].join(","), "--max-turns", String(turns)];
  }
  if (request.sessionStage === "implement") {
    const paths = request.sessionAllowedPaths || [];
    if (!paths.length || !paths.every(file => typeof file === "string" && SAFE_PATH.test(file) && !file.includes("..") && !file.startsWith("/"))) {
      throw Object.assign(new Error("Caminhos permitidos inválidos para o Claude Code."), { code: "CLAUDE_SCOPE_UNSAFE" });
    }
    return [...isolated, "--permission-mode", "default",
      "--allowedTools=" + [...readOnly, ...paths.flatMap(file => ["Edit(" + file + ")", "Write(" + file + ")"])].join(","),
      "--disallowedTools=" + DENIED_TOOLS.join(","), "--max-turns", String(turns)];
  }
  return [];
}

module.exports = { ClaudeAdapter, sessionPolicyArgs };
