"use strict";

const { capabilities } = require("../core");
const { ProviderAdapter } = require("./provider-adapter");
const { detectExecutable, startProcess } = require("./process-execution");
const { MODEL, checkModelLock } = require("./model-lock");
const { assertSandboxHonourable } = require("./sandbox-contract");

class AgyAdapter extends ProviderAdapter {
  constructor({ executable = "agy", commandPrefixArgs = [] } = {}) {
    super("agy");
    this.executable = executable;
    this.commandPrefixArgs = Object.freeze([...commandPrefixArgs]);
  }

  async detect() { return detectExecutable({ executable: this.executable, args: this.commandPrefixArgs, providerId: this.id }); }
  // sandboxControl stays true: agy can sandbox. But it cannot guarantee a
  // read-only filesystem mode, so read-only review is refused (fail-closed)
  // instead of silently running with write access.
  async capabilities() { return capabilities({ headless: true, structuredEvents: true, streaming: true, sessionResume: true, toolApproval: true, sandboxControl: true, modelSelection: true }); }
  async sessionCapabilities() {
    const caps = await this.capabilities();
    return Object.freeze({
      explicitModelSelection: Boolean(caps.modelSelection && typeof this.supportsExplicitModelLock === "function" && typeof this.observeModelLock === "function"),
      sessionManagement: false,
      streamingEvents: caps.streaming && caps.structuredEvents,
      toolExecution: caps.sandboxControl,
      permissionControl: caps.sandboxControl,
      interruption: true,
      contextInjection: true,
      usageMetrics: true,
      accountManagement: false,
      nonInteractiveExecution: caps.headless
    });
  }
  supportsExplicitModelLock(model) { return typeof model === "string" && model !== "default" && MODEL.test(model); }
  observeModelLock(model, result) { return checkModelLock(this.id, model, result.stdout, result.stdoutTruncated); }
  async execute(request) {
    if ((request.sessionId && request.freshSession !== true) || request.continue === true) {
      const error = new Error("SESSION_RESUME_UNSUPPORTED: this adapter cannot resume a provider session");
      error.code = "SESSION_RESUME_UNSUPPORTED";
      throw error;
    }
    // `agy --print` consumes the next positional as its prompt, so every other
    // flag must come first and `--print` must be the last flag. Passing
    // `--output-format` after `--print` made the real CLI abort with
    // "--print took --output-format as its prompt" (exit 2).
    const args = [...this.commandPrefixArgs, "--output-format", "stream-json"];
    if (request.model && request.model !== "default") args.push("--model", request.model);
    if (request.mode) args.push("--mode", request.mode);
    if (request.sessionStage === "plan") {
      // Official per-session settings, not a rewrite of the user's settings.
      // Deny write/tool execution even if a persistent allow rule exists.
      args.push("--settings", JSON.stringify({
        toolPermission: "request-review", useG1Credits: false,
        permissions: { deny: ["write_file(*)", "command(*)", "unsandboxed(*)",
          "read_url(*)", "execute_url(*)", "download_url(*)", "mcp(*)"] }
      }));
    }
    assertSandboxHonourable({
      requested: request.sandbox,
      providerId: this.id,
      supported: true,
      honoursReadOnly: false
    });
    if (request.sandbox !== undefined && request.sandbox !== null && request.sandbox !== false &&
        request.sandbox !== "" && request.sandbox !== true && request.sandbox !== "enabled") {
      throw new Error(`provider ${this.id} cannot enforce requested sandbox mode "${request.sandbox}"`);
    }
    if (request.sandbox === true || request.sandbox === "enabled") args.push("--sandbox");
    args.push("--print");
    return startProcess({ executable: this.executable, args, request, providerId: this.id });
  }
}

module.exports = { AgyAdapter };
