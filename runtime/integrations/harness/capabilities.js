"use strict";

const { EVENTS } = require("./contract");

// Explicit capability vocabulary shared by every host report. A status is only
// descriptive: `supported`/`advisory` mean the integration has an implemented,
// inspectable path for that host configuration. It never promotes a host level
// or authorizes enforcement. `doctor`, synthetic hooks and config detection are
// configuration evidence, not live host homologation.
const CAPABILITY_SCHEMA_VERSION = 1;
const CAPABILITY_STATUSES = Object.freeze(["supported", "advisory", "unsupported", "unverified"]);
const CAPABILITY_IDS = Object.freeze([
  "observeEvents",
  "blockTool",
  "injectContext",
  "setModel",
  "rotateAccount",
  "readUsage",
  "resumeSession",
  "goalLifecycle",
  "mcp",
  "hooks",
  "plugin"
]);

// Hosts whose adapter "healthy" state is verified against the host's own
// configuration (matched settings hooks, or a plugin registered in the host
// config with its SDK present). Codex is excluded: desktopPluginStatus only
// proves the plugin manifest/marketplace/version match, not that the host
// delivers hook events or context, so Codex event/context stays unverified.
const EVENT_CONFIG_HOSTS = Object.freeze(["claude", "gemini", "opencode"]);
const COMMAND_HOOK_HOSTS = Object.freeze(["claude", "gemini"]);
const PLUGIN_HOSTS = Object.freeze(["codex", "opencode"]);
const ABSENT_API = Object.freeze({
  setModel: "runtime/integrations/harness (no model mutation API)",
  rotateAccount: "runtime/integrations/harness (no account rotation API)",
  readUsage: "runtime/integrations/harness (no usage/token reading API)",
  resumeSession: "runtime/integrations/harness (no session resume API)"
});

function capabilityEntry(id, status, reason, evidence) {
  if (!CAPABILITY_IDS.includes(id)) throw new TypeError(`Unknown capability id: ${id}`);
  if (!CAPABILITY_STATUSES.includes(status)) throw new TypeError(`Unknown capability status: ${status}`);
  return Object.freeze({
    id,
    status,
    failClosed: status !== "supported",
    reason: reason || null,
    evidence: Object.freeze(evidence.filter(Boolean))
  });
}

function adapterUnavailableReason(adapter, installed) {
  if (!installed && !adapter?.installed) return "HOST_BINARY_AND_ADAPTER_UNAVAILABLE";
  if (!adapter?.supported) return "NO_OFFICIAL_EXECUTABLE_HOOK_CONTRACT";
  if (!adapter.installed) return "EXECUTABLE_ADAPTER_NOT_CONFIGURED";
  if (!adapter.healthy) return `EXECUTABLE_ADAPTER_UNHEALTHY:${adapter.detail || "unknown"}`;
  return null;
}

function baseEvidence(harnessId, inspected) {
  return [
    `file:runtime/integrations/harness/registry.js#HARNESS_SPECS.${harnessId}`,
    `file:runtime/integrations/harness/contract.js#EVENTS`,
    `adapter:${inspected.adapterState?.detail || "unknown"}`,
    `version:${inspected.version || "unverified"}`
  ];
}

/**
 * Build the explicit capability schema for one inspected host. Every status is
 * derived from the registry spec, the inspected adapter state and the shared
 * contract; missing evidence degrades to `unverified`/`unsupported` and never
 * to `supported`. `claimPolicy` and `promotionAllowed` are fixed so no caller,
 * doctor result or synthetic hook can turn this report into a public claim.
 */
function buildCapabilityReport({
  harnessId,
  spec = null,
  catalogAdapter = null,
  inspected,
  surfaces,
  surface = null,
  checkedAt = new Date().toISOString()
}) {
  if (!inspected || typeof inspected !== "object") throw new TypeError("inspected harness state is required");
  const declaredSurfaces = Object.freeze([...(surfaces || inspected.surfaces || ["unknown"])]);
  const requestedSurface = typeof surface === "string" && surface.trim() ? surface.trim().toLowerCase() : null;
  const adapter = inspected.adapterState || {};
  const healthy = adapter.healthy === true;
  const installed = inspected.installed === true;
  const adapterReason = adapterUnavailableReason(adapter, installed);
  const surfaceValid = !requestedSurface || declaredSurfaces.includes(requestedSurface);
  const surfaceEvidence = requestedSurface ? `surface:${requestedSurface}` : `surface:declared(${declaredSurfaces.join("|")})`;
  const evidence = (extra = []) => [...baseEvidence(harnessId, inspected), surfaceEvidence, ...extra];
  const capability = (id, status, reason, extra = []) => {
    if (!surfaceValid) {
      return capabilityEntry(id, "unverified", "SURFACE_NOT_DECLARED", evidence(extra));
    }
    return capabilityEntry(id, status, reason, evidence(extra));
  };
  const specCaps = spec?.capabilities || {};
  const catalogCaps = Array.isArray(catalogAdapter?.capabilities) ? catalogAdapter.capabilities : [];
  const eventContract = Object.hasOwn(EVENTS, harnessId);
  const capabilities = [];

  // Event observation: only hosts with a shared event contract and a verified
  // adapter configuration. An installed binary without hooks stays unverified.
  if (eventContract && healthy && EVENT_CONFIG_HOSTS.includes(harnessId)) {
    capabilities.push(capability("observeEvents", "supported", null, [
      "file:runtime/integrations/harness/contract.js#observeHarnessEvent",
      "test:tests/harness-contract.test.js"
    ]));
  } else if (eventContract && harnessId === "codex") {
    // A healthy desktop plugin is manifest evidence only; it does not prove
    // that the Codex host delivers hook events in this session.
    capabilities.push(capability("observeEvents", "unverified", "HOOK_EVENT_DELIVERY_NOT_VERIFIED", [
      "file:runtime/integrations/openai/installer.js#desktopPluginStatus",
      "absence:no host-side event registration check for codex"
    ]));
  } else if (eventContract) {
    capabilities.push(capability("observeEvents", "unverified", adapterReason || "HOST_EVENT_CONTRACT_UNVERIFIED"));
  } else if (adapter.supported) {
    capabilities.push(capability("observeEvents", "unverified", adapterReason || "HOST_EVENT_CONTRACT_UNVERIFIED"));
  } else {
    capabilities.push(capability("observeEvents", "unsupported", "NO_HOST_EVENT_CONTRACT", [
      `absence:file:runtime/integrations/harness/contract.js#EVENTS.${harnessId}`
    ]));
  }

  // Tool blocking: Claude has an opt-in PreToolUse contract (reusing the
  // deterministic guard), but no live host event has been homologated, so it
  // stays unverified. Other hosts keep the fail-open advisory contract.
  if (harnessId === "claude") {
    capabilities.push(capability("blockTool", "unverified", "PRETOOLUSE_CONTRACT_NOT_HOST_HOMOLOGATED", [
      "file:runtime/integrations/harness/pre-tool-guard.js",
      "file:scripts/harness-hook.js#PreToolUse",
      "test:tests/harness-pre-tool-guard.test.js",
      "note:opt-in hook renderer --include-pre-tool-use; host event not homologated"
    ]));
  } else {
    capabilities.push(capability("blockTool", "unsupported", "NO_ENFORCEMENT_CONTRACT", [
      "file:runtime/integrations/harness/contract.js#hookResponse",
      "absence:runtime/integrations/harness (no blocking decision/continue output)"
    ]));
  }

  // Context injection: advisory by construction for hosts whose adapter
  // health is verified against the host's own configuration. Codex is
  // excluded: plugin manifest health is not context-injection evidence.
  if (harnessId === "codex") {
    capabilities.push(capability("injectContext", "unverified", "HOOK_EVENT_DELIVERY_NOT_VERIFIED", [
      "file:runtime/integrations/openai/installer.js#desktopPluginStatus",
      "absence:no host-side context delivery check for codex"
    ]));
  } else if (EVENT_CONFIG_HOSTS.includes(harnessId) && healthy) {
    const injectionFile = harnessId === "opencode"
      ? "file:runtime/integrations/harness/contract.js#createOpenCodeHooks"
      : "file:runtime/integrations/harness/contract.js#hookResponse";
    capabilities.push(capability("injectContext", "advisory", "ADVISORY_CONTEXT_ONLY_HOST_OWNS_TRUST", [
      injectionFile,
      "test:tests/harness-contract.test.js"
    ]));
  } else if (EVENT_CONFIG_HOSTS.includes(harnessId)) {
    capabilities.push(capability("injectContext", "unverified", adapterReason || "INJECTION_ADAPTER_UNHEALTHY"));
  } else if (specCaps.hooks === false && !eventContract) {
    capabilities.push(capability("injectContext", "unsupported", "NO_CONTEXT_INJECTION_INTERFACE", [
      `spec:HARNESS_SPECS.${harnessId}.capabilities.hooks=false`
    ]));
  } else {
    capabilities.push(capability("injectContext", "unverified", "NO_IMPLEMENTED_INJECTION_PATH"));
  }

  for (const [id, subject] of Object.entries(ABSENT_API)) {
    capabilities.push(capability(id, "unsupported", `NO_${id.replace(/([A-Z])/g, "_$1").toUpperCase()}_CONTRACT`, [
      `absence:${subject}`
    ]));
  }

  // Goal lifecycle: never supported by configuration evidence. Observation of
  // a turn boundary or literal /goal text is not lifecycle state.
  capabilities.push(capability("goalLifecycle", "unverified", "NATIVE_GOAL_LIFECYCLE_NOT_CERTIFIED", [
    "file:runtime/integrations/harness/contract.js#DEFAULT_UNAVAILABILITY",
    `spec:HARNESS_SPECS.${harnessId}.nativeGoalSurface=${spec?.nativeGoalSurface || "none-verified"}`,
    "test:tests/harness-contract.test.js"
  ]));

  // MCP: a standalone Maestro state server exists, but no host registration
  // or host-delivered MCP event has been verified. A catalog declaration is
  // host-side metadata only, so both stay unverified/unsupported as below.
  if (catalogCaps.includes("mcp") || specCaps.mcp === true) {
    capabilities.push(capability("mcp", "unverified", "HOST_DECLARES_MCP_AND_MAESTRO_STATE_SERVER_EXISTS_NOT_HOST_REGISTERED", [
      `file:orquestrador/TOOL_ADAPTERS.json#adapters.${harnessId}.capabilities`,
      "file:runtime/integrations/harness/mcp-state-server.js",
      "test:tests/harness-mcp-state.test.js"
    ]));
  } else {
    capabilities.push(capability("mcp", "unsupported", "NO_HOST_MCP_REGISTRATION", [
      "absence:host MCP registration (standalone state server exists at runtime/integrations/harness/mcp-state-server.js)"
    ]));
  }

  // Hooks: supported only where command hook config is actually verified
  // (Claude/Gemini). Plugin-only hosts and catalog declarations stay unverified.
  const hooksDeclared = spec ? specCaps.hooks === true : catalogCaps.includes("hooks");
  if (!hooksDeclared) {
    if (spec) capabilities.push(capability("hooks", "unsupported", "HARNESS_SPECS_DECLARES_NO_HOOKS", [
      `spec:HARNESS_SPECS.${harnessId}.capabilities.hooks=false`
    ]));
    else capabilities.push(capability("hooks", "unverified", "HOOK_SUPPORT_UNDECLARED"));
  } else if (COMMAND_HOOK_HOSTS.includes(harnessId) && healthy) {
    capabilities.push(capability("hooks", "supported", null, [
      "file:runtime/integrations/harness/installer.js#installHarnessAdapter",
      "file:scripts/harness-hook.js#editHookConfig",
      "test:tests/harness-installer.test.js"
    ]));
  } else if (COMMAND_HOOK_HOSTS.includes(harnessId)) {
    capabilities.push(capability("hooks", "unverified", adapterReason || "HOOK_CONFIG_UNVERIFIED"));
  } else {
    capabilities.push(capability("hooks", "unverified", "HOOK_REGISTRATION_NOT_INSPECTED", [
      `spec:HARNESS_SPECS.${harnessId}.capabilities.hooks=true`
    ]));
  }

  // Plugins: supported only for hosts whose plugin adapter is inspected and
  // healthy (Codex desktop plugin, OpenCode V2 SDK). Others stay unverified.
  const pluginDeclared = spec ? specCaps.plugin === true : catalogCaps.includes("plugin");
  if (!pluginDeclared) {
    if (spec) capabilities.push(capability("plugin", "unsupported", "HARNESS_SPECS_DECLARES_NO_PLUGIN", [
      `spec:HARNESS_SPECS.${harnessId}.capabilities.plugin=false`
    ]));
    else capabilities.push(capability("plugin", "unverified", "PLUGIN_SUPPORT_UNDECLARED"));
  } else if (PLUGIN_HOSTS.includes(harnessId) && healthy) {
    capabilities.push(capability("plugin", "supported", null, [
      `file:runtime/integrations/harness/registry.js#inspectExecutableAdapterState.${harnessId}`,
      `spec:HARNESS_SPECS.${harnessId}.adapterMode=${spec?.adapterMode || "unknown"}`,
      "test:tests/harness-installer.test.js"
    ]));
  } else if (PLUGIN_HOSTS.includes(harnessId)) {
    capabilities.push(capability("plugin", "unverified", adapterReason || "PLUGIN_ADAPTER_UNHEALTHY"));
  } else {
    capabilities.push(capability("plugin", "unverified", "PLUGIN_REGISTRATION_NOT_INSPECTED"));
  }

  const ordered = CAPABILITY_IDS.map((id) => capabilities.find((entry) => entry.id === id));
  if (ordered.some((entry) => !entry)) throw new Error("capability report is incomplete");

  const adapterEvidence = {
    supported: adapter.supported === true,
    installed: adapter.installed === true,
    registered: adapter.registered === true,
    healthy,
    detail: adapter.detail || "unknown"
  };

  return Object.freeze({
    schemaVersion: CAPABILITY_SCHEMA_VERSION,
    harnessId,
    displayName: inspected.displayName || catalogAdapter?.displayName || harnessId,
    version: inspected.version || null,
    installed,
    surface: requestedSurface || "declared",
    surfaces: declaredSurfaces,
    capabilities: Object.freeze(ordered),
    compatibilityLevel: inspected.compatibilityLevel || "portable",
    maxSupportedLevel: inspected.maxSupportedLevel || "portable",
    adapterMode: inspected.adapterMode || "portable-adapter-blueprint",
    adapterState: Object.freeze(adapterEvidence),
    unavailabilityReasons: Object.freeze([...(inspected.unavailabilityReasons || [])]),
    evidence: Object.freeze([
      "file:runtime/integrations/harness/registry.js#HARNESS_SPECS",
      "file:runtime/integrations/harness/contract.js#EVENTS",
      "test:tests/harness-contract.test.js",
      "test:tests/harness-installer.test.js",
      `version:${inspected.version || "unverified"}`,
      surfaceEvidence,
      `date:${checkedAt}`
    ]),
    checkedAt,
    claimPolicy: "descriptive-only",
    promotionAllowed: false,
    promotionBlockedReason: "DOCTOR_OR_SYNTHETIC_HOOK_OR_CONFIG_DETECTION_IS_NOT_LIVE_HOST_EVIDENCE"
  });
}

module.exports = {
  CAPABILITY_SCHEMA_VERSION,
  CAPABILITY_STATUSES,
  CAPABILITY_IDS,
  buildCapabilityReport
};
