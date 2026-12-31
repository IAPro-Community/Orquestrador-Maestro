"use strict";

const { capabilities } = require("../core");
const { ProviderAdapter } = require("./provider-adapter");
const { detectExecutable, startProcess } = require("./process-execution");
const { jsonEvents, codexFailed } = require("./model-lock");
const { observeFromSessionRecord, UUID } = require("./codex-session-record");
const { codexHomeFor } = require("../accounts/nexus");

const CODEX_MODEL = /^gpt-[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;

// Verdict from the thread the run itself started: stdout names the thread, the session record names the model.
async function codexModelLock(model, result, { account, resolveHome = codexHomeFor, env = process.env, homedir = require("node:os").homedir() } = {}) {
  const events = jsonEvents(result.stdout);
  const threads = events.filter(event => event.type === "thread.started").map(event => event.thread_id);
  const failed = codexFailed(events);
  const completed = events.filter(event => event.type === "turn.completed").length;
  const base = { requested: model, observed: [], source: "codex-session-record" };
  const verdict = code => Object.freeze({ ...base, verified: code === null, code });
  if (failed) return verdict("PROVIDER_REPORTED_ERROR");
  if (result.stdoutTruncated || threads.length !== 1 || !UUID.test(threads[0] || "") || completed !== 1) return verdict("MODEL_LOCK_UNVERIFIED");
  let home;
  try {
    home = account ? await resolveHome(account) : (env.CODEX_HOME || require("node:path").join(homedir, ".codex"));
  } catch { return verdict("MODEL_LOCK_UNVERIFIED"); }
  const nexusHome = account?.via === "nexus" && account.provider === "codex" ? env.NEXUS_REAL_HOME || homedir : undefined;
  const record = home ? await observeFromSessionRecord(home, threads[0], { nexusHome }) : null;
  if (!record) return verdict("MODEL_LOCK_UNVERIFIED");
  const mismatch = record.models.some(observed => observed !== model);
  const code = mismatch ? "MODEL_LOCK_MISMATCH" : record.models.length === 1 && record.turns === completed ? null : "MODEL_LOCK_UNVERIFIED";
  return Object.freeze({ ...base, observed: record.models, verified: code === null, code });
}

class CodexAdapter extends ProviderAdapter {
  // verifyModelFromSession is opt-in: without it Codex has no model lock (it never reports the model on stdout).
  constructor({ executable = "codex", commandPrefixArgs = [], verifyModelFromSession = false, resolveHome } = {}) {
    super("codex");
    this.executable = executable;
    this.commandPrefixArgs = Object.freeze([...commandPrefixArgs]);
    if (verifyModelFromSession) {
      this.supportsExplicitModelLock = model => typeof model === "string" && CODEX_MODEL.test(model);
      this.observeModelLock = (model, result, context = {}) => codexModelLock(model, result, { account: context.account, ...(resolveHome ? { resolveHome } : {}) });
    }
  }

  async detect() { return detectExecutable({ executable: this.executable, args: this.commandPrefixArgs, providerId: this.id }); }
  async capabilities() {
    return capabilities({ headless: true, structuredEvents: true, streaming: true, sessionResume: true, sandboxControl: true, modelSelection: true });
  }

  supportsReadOnlyReview() { return true; }
  async sessionCapabilities() {
    const caps = await this.capabilities();
    return Object.freeze({
      explicitModelSelection: Boolean(caps.modelSelection && typeof this.supportsExplicitModelLock === "function" && typeof this.observeModelLock === "function"),
      sessionManagement: false,
      streamingEvents: caps.streaming && caps.structuredEvents,
      toolExecution: caps.sandboxControl || caps.toolApproval,
      permissionControl: Boolean(caps.sandboxControl),
      interruption: true,
      contextInjection: true,
      usageMetrics: true,
      accountManagement: false,
      nonInteractiveExecution: caps.headless
    });
  }

  async execute(request) {
    if ((request.sessionId && request.freshSession !== true) || request.continue === true) {
      const error = new Error("SESSION_RESUME_UNSUPPORTED: this adapter cannot resume a provider session");
      error.code = "SESSION_RESUME_UNSUPPORTED";
      throw error;
    }
    const args = [...this.commandPrefixArgs, "exec", "--json", "--color", "never"];
    if (request.model && request.model !== "default") args.push("--model", request.model);
    if (request.sessionStage) args.push(...codexSessionArgs(request.sessionStage));
    else if (request.sandbox) args.push("--sandbox", request.sandbox);
    if (request.workspacePath) args.push("--cd", request.workspacePath);
    return startProcess({ executable: this.executable, args, request, providerId: this.id });
  }
}

// Sessions: filesystem sandbox is the pre-dispatch fence (read-only to plan, workspace-write to implement) and
// approvals never block a headless run. Codex has no per-file allow-list, so scope is enforced by the post-run diff
// check; the session record must stay on disk (no --ephemeral) because the model lock reads it.
function codexSessionArgs(stage) {
  if (stage === "plan" || stage === "review") return ["--sandbox", "read-only", "-c", 'approval_policy="never"'];
  if (stage === "implement") return ["--sandbox", "workspace-write", "-c", 'approval_policy="never"'];
  return [];
}

module.exports = { CodexAdapter, codexModelLock, codexSessionArgs };
