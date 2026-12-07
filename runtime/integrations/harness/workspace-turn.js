"use strict";

const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { routePrompt, compactNativeRoute } = require("./routing");

const MAX_PROMPT_BYTES = 64 * 1024;
const ID = /^[A-Za-z0-9_.:-]{1,128}$/u;
const SKILL_ID = /^[a-z0-9][a-z0-9-]{0,79}$/u;
const LEVELS = new Set(["MICRO", "SIMPLE", "STANDARD", "COMPLEX", "DEEP"]);
const HOSTS = new Set(["codex", "claude", "opencode", "gemini", "antigravity", "cursor", "windsurf", "grok", "freebuff", "mimo", "kimi"]);
const FIELDS = new Set(["schemaVersion", "turnId", "sessionId", "provider", "cwd", "prompt"]);

function fail(code) {
  const err = new Error(code);
  err.code = code;
  throw err;
}

// Read-only preparation, not dispatch authority. The native host retains
// continuation ownership; the caller must separately verify its launch policy
// and harness installation. This reuses the canonical skill router.
function prepareWorkspaceTurn(request, options = {}) {
  if (!request || typeof request !== "object" || Array.isArray(request) ||
      Object.keys(request).some(key => !FIELDS.has(key)) ||
      request.schemaVersion !== 1 ||
      typeof request.turnId !== "string" || !ID.test(request.turnId) ||
      typeof request.sessionId !== "string" || !ID.test(request.sessionId) ||
      !HOSTS.has(request.provider) ||
      typeof request.cwd !== "string" || !path.isAbsolute(request.cwd) ||
      typeof request.prompt !== "string" || !request.prompt.trim() ||
      Buffer.byteLength(request.prompt, "utf8") > MAX_PROMPT_BYTES) {
    fail("INVALID_WORKSPACE_TURN");
  }

  let cwd;
  try {
    cwd = fs.realpathSync(request.cwd);
    if (!fs.statSync(cwd).isDirectory()) fail("INVALID_WORKSPACE_DIRECTORY");
  } catch {
    fail("INVALID_WORKSPACE_DIRECTORY");
  }

  let route;
  try {
    route = compactNativeRoute(routePrompt(request.prompt, cwd, options));
  } catch {
    fail("WORKSPACE_TURN_ROUTE_FAILED");
  }
  if (route.routingVersion !== 3 || !LEVELS.has(route.complexity) ||
      !Number.isSafeInteger(route.contextBudget) || route.contextBudget < 0 ||
      !Number.isSafeInteger(route.estimatedSkillTokens) || route.estimatedSkillTokens < 0 ||
      typeof route.estimatedContextOverBudget !== "boolean" ||
      !Array.isArray(route.skills) || route.skills.length > 128 ||
      route.skills.some(skill => typeof skill.id !== "string" || !SKILL_ID.test(skill.id))) {
    fail("INVALID_WORKSPACE_ROUTE");
  }

  // No raw prompt, workspace paths, credentials, rejected candidates,
  // or skill contents in the response. No implicit subagent authorization.
  return {
    schemaVersion: 1,
    turnId: request.turnId,
    sessionId: request.sessionId,
    provider: request.provider,
    promptDigest: crypto.createHash("sha256").update(request.prompt, "utf8").digest("hex"),
    routingVersion: route.routingVersion,
    complexity: route.complexity,
    contextBudget: route.contextBudget,
    estimatedSkillTokens: route.estimatedSkillTokens,
    estimatedContextOverBudget: route.estimatedContextOverBudget,
    skills: [...new Set(route.skills.map(skill => skill.id))],
    subagentsEligible: route.allowSubagents === true,
    continuationOwner: "native-provider",
    dispatchAllowed: false
  };
}

module.exports = { prepareWorkspaceTurn };
