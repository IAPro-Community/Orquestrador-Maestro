"use strict";

// Deliberately separate from usage telemetry: a requested model is not evidence.
// Only structured provider envelopes count, never assistant text or stderr.
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/;
const QUALIFIED_MODEL = /^[A-Za-z0-9][A-Za-z0-9._:+-]{0,63}\/[A-Za-z0-9][A-Za-z0-9._:+-]{0,127}$/;
function jsonEvents(stdout) {
  return String(stdout || "").split("\n").flatMap(line => {
    try { const event = JSON.parse(line); return event && typeof event === "object" ? [event] : []; }
    catch { return []; }
  });
}
// Codex also uses "error" for retry notices ("Reconnecting... 1/5"). It is a failure only when no turn completes after
// it; "turn.failed" is always one.
function codexFailed(events) {
  return events.some(event => event.type === "turn.failed") ||
    events.findLastIndex(event => event.type === "error") > events.findLastIndex(event => event.type === "turn.completed");
}
function identity(value, pattern) {
  return typeof value === "string" && pattern.test(value) ? value : null;
}
function checkModelLock(providerId, expected, stdout, truncated = false) {
  const events = jsonEvents(stdout);
  const observed = new Set();
  let complete = false;
  const sessions = new Set();
  let error = false;
  if (providerId === "agy") {
    // Official headless init.model = active model, present with --model.
    // Bind it to one successful result for the same conversation. A naked
    // init or a value repeated by the model is never a completed execution.
    let initCount = 0;
    let resultCount = 0;
    let initId = null;
    let resultId = null;
    let active = null;
    for (const event of events) {
      if (event.event === "error" || event.type === "error") error = true;
      if (event.event === "init") {
        initCount++;
        initId = event.conversation_id || null;
        active = identity(event.init?.model, MODEL);
        if (active) observed.add(active);
      }
      if (event.event === "step_update" && event.step_update?.model) {
        const model = identity(event.step_update.model, MODEL);
        if (model) observed.add(model);
      }
      if (event.event === "result") {
        resultCount++;
        resultId = event.result?.conversation_id || null;
        const model = identity(event.result?.model, MODEL);
        if (model) observed.add(model);
        if (event.result?.status !== "SUCCESS") error = true;
      }
    }
    complete = initCount === 1 && resultCount === 1 && Boolean(active && initId && initId === resultId);
  } else if (providerId === "claude") {
    // Claude Code stream-json: one system/init, assistant messages and one result. The model is read from
    // three independent structured places (init, every assistant message, result.modelUsage keys); any
    // disagreement is a mismatch and a missing piece is unverified. Never from text content.
    let initCount = 0;
    let resultCount = 0;
    let assistants = 0;
    let attributed = 0;
    let succeeded = false;
    let initialized = false, billed = false;
    for (const event of events) {
      if (["system", "assistant", "result"].includes(event.type) && event.session_id) sessions.add(event.session_id);
      if (event.type === "system" && event.subtype === "init") {
        initCount++;
        const model = identity(event.model, MODEL);
        if (model) { observed.add(model); initialized = true; }
      } else if (event.type === "assistant") {
        // Claude Code writes "<synthetic>" for locally generated messages (no inference happened).
        if (event.message?.model === "<synthetic>") continue;
        assistants++;
        const model = identity(event.message?.model, MODEL);
        if (model) { observed.add(model); attributed++; }
      } else if (event.type === "result") {
        resultCount++;
        succeeded = event.subtype === "success" && event.is_error === false;
        if (!succeeded) error = true;
        for (const key of Object.keys(event.modelUsage || {})) {
          const model = identity(key, MODEL);
          if (model) { observed.add(model); billed = true; } else error = true;
        }
      } else if (event.type === "error") error = true;
    }
    complete = initCount === 1 && resultCount === 1 && initialized && billed && sessions.size === 1 && succeeded && assistants > 0 && assistants === attributed;
  } else if (providerId === "opencode") {
    let finishes = 0;
    let attributed = 0;
    for (const event of events) {
      if (event.type === "error" || event.error) error = true;
      // Step completion is evidence of an executed generation, not a model
      // selection request. Require a provider-qualified model on every step.
      if (event.type !== "step_finish") continue;
      finishes++;
      sessions.add(event.sessionID || event.session_id || null);
      const provider = identity(event.providerID ?? event.part?.providerID, MODEL);
      const model = identity(event.modelID ?? event.part?.modelID, MODEL);
      if (provider && model) { observed.add(provider + "/" + model); attributed++; }
    }
    complete = finishes > 0 && finishes === attributed && sessions.size === 1 && !sessions.has(null);
  }
  const models = [...observed].sort();
  const code = error ? "PROVIDER_REPORTED_ERROR" : models.some(model => model !== expected)
    ? "MODEL_LOCK_MISMATCH" : truncated || !complete || models.length !== 1
      ? "MODEL_LOCK_UNVERIFIED" : null;
  return Object.freeze({ requested: expected, observed: models, source: "provider-events", verified: code === null, code });
}

function supportsModelLock(adapter, model) {
  return typeof adapter?.supportsExplicitModelLock === "function" &&
    adapter.supportsExplicitModelLock(model) === true &&
    typeof adapter.observeModelLock === "function";
}
function opencodeSessionId(stdout) {
  const events = jsonEvents(stdout);
  const ids = new Set(events.filter(event => event.type === "step_finish")
    .map(event => event.sessionID || event.session_id || null));
  const id = ids.size === 1 ? [...ids][0] : null;
  return typeof id === "string" && /^ses_[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null;
}
// OpenCode 2.x export: assistant messages carry model: { id, providerID } and the session ends with outcome "succeeded".
function checkOpenCodeV2Export(expected, sessionId, exported) {
  const messages = exported?.messages;
  if (exported?.info?.id !== sessionId || !Array.isArray(messages) || exported.info.outcome !== "succeeded") return null;
  const assistants = messages.filter(message => message?.type === "assistant");
  if (!assistants.length) return null;
  const observed = assistants.map(message => {
    const provider = identity(message.model?.providerID, MODEL);
    const model = identity(message.model?.id, MODEL);
    return provider && model ? provider + "/" + model : null;
  });
  if (observed.includes(null)) return null;
  // The session-level model, when present, must agree with every assistant turn.
  if (exported.info.model) {
    const provider = identity(exported.info.model.providerID, MODEL);
    const model = identity(exported.info.model.id, MODEL);
    if (!provider || !model) return null;
    observed.push(provider + "/" + model);
  }
  const models = [...new Set(observed)].sort();
  const verified = models.length === 1 && models[0] === expected;
  return Object.freeze({ requested: expected, observed: models, source: "sanitized-session-metadata",
    verified, code: verified ? null : "MODEL_LOCK_MISMATCH" });
}
function checkOpenCodeExport(expected, sessionId, exported) {
  if (Array.isArray(exported?.messages) && exported.messages.some(message => message?.type === "assistant")) return checkOpenCodeV2Export(expected, sessionId, exported);
  const messages = exported?.messages;
  if (exported?.info?.id !== sessionId || !Array.isArray(messages)) return null;
  const assistants = messages.filter(message => message?.info?.role === "assistant");
  if (!assistants.length || assistants.some(message => message.info.sessionID !== sessionId)) return null;
  const observed = assistants.map(message => {
    const provider = identity(message.info.providerID, MODEL);
    const model = identity(message.info.modelID, MODEL);
    return provider && model ? provider + "/" + model : null;
  });
  if (observed.includes(null)) return null;
  const models = [...new Set(observed)].sort();
  const verified = models.length === 1 && models[0] === expected;
  return Object.freeze({ requested: expected, observed: models, source: "sanitized-session-metadata",
    verified, code: verified ? null : "MODEL_LOCK_MISMATCH" });
}
// Major version out of a CLI banner: "2.4.6", "v2.4.6" and "opencode v2.4.6" all work (a bare \b would reject the "v").
function toolMajor(version) {
  const major = String(version || "").match(/(?:^|[^0-9A-Za-z.])v?(\d+)\.\d+\.\d+(?![0-9.])/)?.[1];
  return major === undefined ? NaN : Number(major);
}
module.exports = { toolMajor, MODEL, QUALIFIED_MODEL, jsonEvents, codexFailed, checkModelLock, supportsModelLock, opencodeSessionId, checkOpenCodeExport };
