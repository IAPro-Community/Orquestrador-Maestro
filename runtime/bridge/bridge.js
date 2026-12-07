"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { buildBrief } = require("../../orquestrador/bin/context-brief");
const { createScopedMemoryAPI } = require("./memory-api");
const { createGuardedMemoryWriter } = require("./memory-write");
const { memoryCapabilities, validateMemorySurface } = require("./memory-contract");
const { validatePlanPreview } = require("./plan-validation");
const { createComposePreview } = require("./project-compose");
const { createRoutePreview } = require("./provider-route-preview");
const { createRunObserver } = require("./run-observation");
const { createSubmissionStatusReader } = require("./submission-status");
const { submitExecutablePlan } = require("../runs/executable-submission");
const { samePhysicalPath } = require("../runs/workspace-authority");
const { prepareWorkspaceTurn } = require("../integrations/harness/workspace-turn");
const { resolveGitContext } = require("../../orquestrador/lib/git-context");

const PROTOCOL_VERSION = 1;
const JSON_RPC_VERSION = "2.0";
const ERROR_CODES = Object.freeze({
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603
});

function createBridge(options = {}) {
  if (options.trustMode !== undefined && options.trustMode !== "trusted-local") throw new TypeError("Bridge v1 is a trusted-local transport, not a remote authorization boundary");
  const protocolVersion = options.protocolVersion || PROTOCOL_VERSION;
  if (!Number.isInteger(protocolVersion) || protocolVersion <= 0) {
    throw new TypeError("protocolVersion must be a positive integer");
  }

  const projectRoot = path.resolve(options.projectRoot || process.cwd());
  const services = options.services || {};
  const composer = createComposePreview({ projectRoot, application: services.runtime });
  const routingProviders = services.runtime?.providers || services.providerRegistry;
  const router = createRoutePreview({ projectRoot, providerRegistry: routingProviders });
  const observer = createRunObserver({ projectRoot, runtime: services.runtime });
  const submissions = createSubmissionStatusReader({ projectRoot, store: services.runStore });
  const submissionCapabilities = {
    read: Boolean(services.runStore?.listRunSubmissions),
    poll: Boolean(services.runStore?.listRunSubmissions &&
      services.runStore?.getRunSubmission && services.runStore?.listProjects),
    cancel: Boolean(services.runStore?.requestRunSubmissionCancellation),
    // runs.submit is advertiseable only when the full durable admission
    // contract exists in this runtime. Dispatch itself is the worker's job
    // (`maestro runs worker` / bridge --with-worker): a queued submission
    // stays observably PENDING_WORKER until a worker claims it, so the ACK
    // never fakes execution.
    submit: Boolean(services.runStore?.putExecutableManifest &&
      services.runStore?.saveApprovalReceipt && services.runStore?.saveTask &&
      services.runStore?.getExecutableManifest && services.runStore?.admitRunSubmission &&
      services.runStore?.listProjects)
  };
  const memory = createScopedMemoryAPI({ projectRoot, memory: services.memory });
  const memoryWriteEnabled = options.memoryWriteEnabled === true ||
    (options.memoryWriteEnabled === undefined && process.env.ORQUESTRADOR_MAESTRO_BRIDGE_MEMORY_WRITE === "1");
  const writer = createGuardedMemoryWriter({ projectRoot, memory: services.memory, enabled: memoryWriteEnabled });
  const methods = {
    initialize: (params) => initialize(params, protocolVersion, {
      memoryWriteEnabled,
      projectCompose: Boolean(services.runtime?.providers?.get),
      plansRoutePreview: Boolean(routingProviders?.get),
      runsObserve: Boolean(services.runtime?.inspectRun),
      runsSubmissionsRead: submissionCapabilities.read,
      runsSubmissionsPoll: submissionCapabilities.poll,
      runsSubmissionsCancel: submissionCapabilities.cancel,
      runsSubmit: submissionCapabilities.submit
    }),
    "project.inspect": (params) => inspectProject(params, projectRoot, services.projectInspector),
    "project.context": (params) => projectContext(params, projectRoot, services.projectInspector),
    "workspace.turn.prepare": (params) => prepareScopedWorkspaceTurn(params, projectRoot),
    "plans.validate": (params) => validatePlanPreview(params, projectRoot),
    "project.compose": (params) => composer.compose(params),
    "plans.routePreview": (params) => router.preview(params),
    "context.brief": (params) => contextBrief(params, projectRoot),
    "memory.search": (params) => memory.search(params),
    "memory.get": (params) => memory.get(params),
    "memory.timeline": (params) => memory.timeline(params),
    "memory.record": (params) => writer.record(params),
    "projects.list": (params) => invokeList(services.runtime, "listProjects", params),
    "projects.get": (params) => invokeGet(services.runtime, "getProject", params, "projectId"),
    "projects.register": (params) => invokeCall(services.runtime, "registerProject", params),
    "missions.list": (params) => invokeList(services.runtime, "listMissions", params),
    "missions.get": (params) => invokeGet(services.runtime, "getMission", params, "missionId"),
    "missions.create": (params) => invokeCall(services.runtime, "createMission", params),
    "missions.update": (params) => invokeMissionUpdate(services.runtime, params),
    "skills.list": (params) => invokeList(services.skillRegistry, "list", params),
    "providers.list": (params) => invokeList(services.providerRegistry, "list", params),
    "runs.list": (params) => invokeList(services.runStore, "listRuns", params),
    "runs.get": (params) => invokeGet(services.runStore, "getRun", params, "runId"),
    "runs.inspect": (params) => invokeGet(services.runtime, "inspectRun", params, "runId"),
    "runs.observe": (params) => observer.observe(params),
    "runs.submissions.list": (params) => submissions.list(params),
    "runs.submissions.get": (params) => submissions.get(params),
    "runs.submissions.poll": (params) => submissions.poll(params),
    "runs.submissions.cancel": (params) => submissions.cancel(params),
    "runs.create": (params) => invokeRunCreate(services.runtime, scopedExecutionParams(params, projectRoot)),
    "runs.submit": (params) => submitRun(params, projectRoot, services),
    "resolution.get": (params) => invokeResolutionGet(services.runtime, params),
    "evidence.list": (params) => invokeList(services.runtime, "listEvidence", params),
    "evidence.get": (params) => invokeGet(services.runtime, "getEvidence", params, "evidenceId"),
    "proof.task": (params) => invokeGet(services.runtime, "getTaskProofBundle", params, "taskId"),
    "proof.mission": (params) => invokeGet(services.runtime, "getMissionProofBundle", params, "missionId"),
    "runs.cancel": (params) => invokeCall(services.runtime, "cancelRun", params, "runId"),
    "runs.subscribe": () => unsupported("Run subscriptions are not available in protocol version 1"),
    "artifacts.list": (params) => invokeList(services.runStore, "listArtifacts", params),
    "artifacts.get": (params) => invokeGet(services.runStore, "getArtifact", params, "artifactId"),
    "verification.get": (params) => invokeGet(services.runStore, "getVerification", params, "runId"),
    // Compatibilidade com o contrato inicial de comandos gerenciados.
    "terminals.start": (params) => invokeCall(services.runtime, "startTerminal", scopedExecutionParams(params, projectRoot)),
    "terminals.stop": (params) => invokeCall(services.runtime, "stopTerminal", params, "terminalId"),
    "terminals.input": (params) => invokeTerminalInput(services.runtime, params),
    "events.subscribe": () => unsupported("Push event subscriptions are unavailable; poll runs.observe"),
    "approvals.respond": () => unsupported("Approvals are not available in protocol version 1")
  };

  // Construction-time gate: a memory method added, renamed or dropped without
  // updating the canonical contract and its documentation is a hard failure.
  validateMemorySurface(methods);

  return Object.freeze({
    protocolVersion,
    subscribe(listener) {
      if (!services.runtime || typeof services.runtime.subscribe !== "function") return () => {};
      return services.runtime.subscribe(listener);
    },
    async handle(request) {
      return handleRequest(request, methods);
    }
  });
}

async function handleRequest(request, methods) {
  if (!isValidRequest(request)) {
    return errorResponse(null, ERROR_CODES.invalidRequest, "Invalid Request");
  }

  const isNotification = request.id === undefined;
  const method = Object.hasOwn(methods, request.method) ? methods[request.method] : null;
  if (!method) {
    return isNotification ? null : errorResponse(request.id, ERROR_CODES.methodNotFound, "Method not found");
  }

  try {
    const result = await method(normalizeParams(request.params));
    return isNotification ? null : successResponse(request.id, result);
  } catch (error) {
    const response = toErrorResponse(request.id, error);
    return isNotification ? null : response;
  }
}

function isValidRequest(request) {
  return request
    && typeof request === "object"
    && !Array.isArray(request)
    && request.jsonrpc === JSON_RPC_VERSION
    && typeof request.method === "string"
    && request.method.length > 0
    && (request.id === undefined || typeof request.id === "string" || Number.isFinite(request.id) || request.id === null);
}

function normalizeParams(params) {
  if (params === undefined) {
    return {};
  }
  if (!params || typeof params !== "object" || Array.isArray(params)) {
    throw invalidParams("params must be an object when provided");
  }
  return params;
}

function initialize(params, protocolVersion, capabilities = {}) {
  if (params.protocolVersion !== undefined && params.protocolVersion !== protocolVersion) {
    throw protocolError("Unsupported protocol version", {
      supportedProtocolVersions: [protocolVersion]
    });
  }

  return Object.freeze({
    protocolVersion,
    serverInfo: Object.freeze({ name: "maestro-bridge" }),
    capabilities: Object.freeze({
      subscriptions: false, approvals: false, contextBrief: true, projectContext: true,
      plansValidate: true, workspaceTurnPrepare: true,
      projectCompose: capabilities.projectCompose === true,
      plansRoutePreview: capabilities.plansRoutePreview === true,
      runsObserve: capabilities.runsObserve === true,
      runsSubmissionsRead: capabilities.runsSubmissionsRead === true,
      runsSubmissionsPoll: capabilities.runsSubmissionsPoll === true,
      runsSubmissionsCancel: capabilities.runsSubmissionsCancel === true,
      runsSubmit: capabilities.runsSubmit === true,
      memory: memoryCapabilities({ writeEnabled: capabilities.memoryWriteEnabled === true })
    })
  });
}

// Only the Bridge's trusted local workspace may be inspected. No model call,
 // dispatch, approval or continuation is implied by preparation.
function prepareScopedWorkspaceTurn(params, projectRoot) {
  let scoped = false;
  try {
    scoped = typeof params.cwd === "string" && path.isAbsolute(params.cwd) && samePhysicalPath(params.cwd, projectRoot);
  } catch { /* fail closed */ }
  if (!scoped) throw invalidParams("workspace turn must match the Bridge project root");
  try {
    return prepareWorkspaceTurn({ ...params, cwd: projectRoot });
  } catch (error) {
    if (["INVALID_WORKSPACE_TURN", "INVALID_WORKSPACE_DIRECTORY"].includes(error.code)) {
      throw invalidParams("invalid workspace turn request");
    }
    throw error;
  }
}

// The Bridge exposes the *existing* canonical Maestro context builder. It
// does not keep a parallel history, nor does a caller provide arbitrary paths
// within a differently scoped project. Project scoping is set at Bridge launch.
function contextBrief(params, projectRoot) {
  if (params.projectPath !== undefined) {
    requireNonEmptyString(params.projectPath, "projectPath");
    if (path.resolve(params.projectPath) !== projectRoot) {
      throw invalidParams("projectPath must match the Bridge project root");
    }
  }
  if (params.task !== undefined && (typeof params.task !== "string" || params.task.length > 500)) {
    throw invalidParams("task must be a string of at most 500 characters");
  }
  if (params.taskId !== undefined && (typeof params.taskId !== "string" || !/^[a-zA-Z0-9._:-]{1,128}$/.test(params.taskId))) {
    throw invalidParams("taskId must be a safe project-scoped identifier");
  }
  if (params.since !== undefined && (typeof params.since !== "string" || !/^[A-Za-z0-9_./~^-]{1,80}$/.test(params.since))) {
    throw invalidParams("since must be a git reference without spaces");
  }
  const maxChars = params.maxChars === undefined ? 16000 : params.maxChars;
  if (!Number.isInteger(maxChars) || maxChars < 1000 || maxChars > 16000) {
    throw invalidParams("maxChars must be an integer between 1000 and 16000");
  }
  return buildBrief({
    projectPath: projectRoot,
    task: params.task || "",
    taskId: params.taskId || null,
    since: params.since || null,
    maxChars
  });
}

/**
 * Read-only projection of the existing canonical context and project identity.
 * This is not an independent planner or memory store, and does not promise
 * an atomic snapshot across Git, context files and the RunStore.
 */
async function projectContext(params, projectRoot, projectInspector) {
  // Validate caller scope, budget, task and taskId via the same fail-closed
  // canonical context contract before reading any project metadata.
  const context = contextBrief(params, projectRoot);
  const inspected = await inspectProject({ projectPath: projectRoot }, projectRoot, projectInspector);
  if (!inspected || typeof inspected !== "object") {
    throw new TypeError("project inspection unavailable");
  }
  return Object.freeze({
    schemaVersion: 1,
    authority: "MAESTRO",
    project: Object.freeze({
      id: typeof inspected.id === "string" ? inspected.id : null,
      name: typeof inspected.name === "string" ? inspected.name : null,
      known: inspected.known === true,
      status: typeof inspected.status === "string" ? inspected.status : null
    }),
    context
  });
}

async function inspectProject(params, projectRoot, projectInspector) {
  if (projectInspector && typeof projectInspector.inspect === "function") {
    return projectInspector.inspect(params);
  }

  if (params.projectPath !== undefined) {
    requireNonEmptyString(params.projectPath, "projectPath");
  }
  const inspectedPath = path.resolve(params.projectPath || projectRoot);
  const packagePath = path.join(inspectedPath, "package.json");
  const packageInfo = readPackageInfo(packagePath);

  return Object.freeze({
    path: inspectedPath,
    exists: fs.existsSync(inspectedPath),
    package: packageInfo,
    git: Object.freeze({ detected: fs.existsSync(path.join(inspectedPath, ".git")) })
  });
}

function readPackageInfo(packagePath) {
  if (!fs.existsSync(packagePath)) {
    return null;
  }

  try {
    const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8"));
    return Object.freeze({
      name: typeof packageJson.name === "string" ? packageJson.name : null,
      version: typeof packageJson.version === "string" ? packageJson.version : null
    });
  } catch {
    return Object.freeze({ name: null, version: null });
  }
}

async function invokeList(service, method, params) {
  if (!service || typeof service[method] !== "function") {
    return Object.freeze([]);
  }
  const result = await service[method](params);
  if (!Array.isArray(result)) {
    throw new TypeError(`${method} must return an array`);
  }
  return result;
}

async function invokeGet(service, method, params, idName) {
  requireNonEmptyString(params[idName], idName);
  if (!service || typeof service[method] !== "function") {
    return null;
  }
  const result = await service[method](params[idName], params);
  return result === undefined ? null : result;
}

async function invokeCall(service, method, params, idName) {
  if (idName) requireNonEmptyString(params[idName], idName);
  if (!service || typeof service[method] !== "function") return unsupported(`${method} is unavailable`);
  return service[method](idName ? params[idName] : params);
}

async function invokeTerminalInput(service, params) {
  requireNonEmptyString(params.terminalId, "terminalId");
  requireTerminalData(params.input, "input");
  if (!service || typeof service.sendTerminalInput !== "function") return unsupported("sendTerminalInput is unavailable");
  return service.sendTerminalInput(params.terminalId, params.input);
}

// Compatibility execution is a trusted local operator operation, not a
// substitute for the fenced admission API. Internal durable fields cannot
// be supplied by legacy RPC clients.
function scopedExecutionParams(params, projectRoot) {
  for (const field of ["durableSubmissionId","durableManifestId","requireVerificationConfigIntegrity","executionTimeoutMs","resolutionEnforceAuthorized"]) {
    if (Object.hasOwn(params,field)) throw invalidParams("Internal execution field is not accepted: "+field);
  }
  if (params.workspacePath === undefined) return { ...params, workspacePath: projectRoot };
  if (typeof params.workspacePath !== "string" || !params.workspacePath.trim()) throw invalidParams("Invalid workspacePath");
  const workspacePath = path.resolve(params.workspacePath);
  try {
    if (!samePhysicalPath(projectRoot, workspacePath)) {
      const root = resolveGitContext(projectRoot), target = resolveGitContext(workspacePath);
      if (root.vcs !== "git" || target.vcs !== "git" || !samePhysicalPath(target.projectRoot,workspacePath) ||
          !samePhysicalPath(root.commonGitDir,target.commonGitDir)) throw Error("scope");
    }
  } catch { throw invalidParams("Execution workspace is outside the active project"); }
  return { ...params, workspacePath };
}

async function invokeRunCreate(service, params) {
  if (!service) return unsupported("runtime is unavailable");
  if (typeof service.executeTaskWithHandoff === "function") return service.executeTaskWithHandoff(params);
  if (typeof service.executeRun === "function") return service.executeRun(params);
  return unsupported("executeRun is unavailable");
}

/**
 * Durable submission admission. The ACK is a fenced ledger entry — never a
 * promise of completion. It stays unavailable while the runtime lacks the
 * canonical store contract, because a submission that can never be admitted
 * is a false ACK.
 */
async function submitRun(params, projectRoot, services) {
  if (!services.runStore?.putExecutableManifest || !services.runStore?.saveApprovalReceipt) {
    return unsupported("Canonical RunStore contract is unavailable for durable submission");
  }
  try {
    return await submitExecutablePlan({
      store: services.runStore,
      providers: services.runtime?.providers,
      projectRoot,
      workspacePath: projectRoot,
      params
    });
  } catch (error) {
    // Admission blockers are constant fail-closed codes (no secrets); expose
    // them so clients can translate and act on specific blockers.
    if (error && typeof error.code === "string" && /^[A-Z0-9_]{4,64}$/.test(error.code)) {
      const wrapped = new Error("Maestro admission rejected: " + error.code);
      wrapped.code = ERROR_CODES.invalidParams;
      wrapped.data = { code: error.code };
      throw wrapped;
    }
    throw error;
  }
}

async function invokeResolutionGet(service, params) {
  requireNonEmptyString(params.runId, "runId");
  if (!service || typeof service.inspectRun !== "function") return unsupported("inspectRun is unavailable");
  const inspection = await service.inspectRun(params.runId);
  return inspection?.resolution || null;
}

async function invokeMissionUpdate(service, params) {
  requireNonEmptyString(params.missionId, "missionId");
  if (!service || typeof service.updateMission !== "function") return unsupported("updateMission is unavailable");
  const { missionId, ...patch } = params;
  return service.updateMission(missionId, patch);
}

function unsupported(message) {
  const error = new Error(message);
  error.code = ERROR_CODES.methodNotFound;
  throw error;
}

function requireNonEmptyString(value, name) {
  if (typeof value !== "string" || value.trim() === "") {
    throw invalidParams(`${name} must be a non-empty string`);
  }
}

function requireTerminalData(value, name) {
  if (typeof value !== "string" || value.length === 0) {
    throw invalidParams(`${name} must be a non-empty string`);
  }
}

function invalidParams(message) {
  const error = new Error(message);
  error.code = ERROR_CODES.invalidParams;
  return error;
}

function protocolError(message, data) {
  const error = new Error(message);
  error.code = ERROR_CODES.invalidParams;
  error.data = data;
  return error;
}

function successResponse(id, result) {
  return { jsonrpc: JSON_RPC_VERSION, id, result };
}

function errorResponse(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) {
    error.data = data;
  }
  return { jsonrpc: JSON_RPC_VERSION, id, error };
}

function toErrorResponse(id, error) {
  if (error && [ERROR_CODES.invalidParams, ERROR_CODES.methodNotFound].includes(error.code)) {
    return errorResponse(id, error.code, error.message, error.data);
  }
  return errorResponse(id, ERROR_CODES.internal, "Internal error");
}

module.exports = {
  ERROR_CODES,
  JSON_RPC_VERSION,
  PROTOCOL_VERSION,
  createBridge,
  errorResponse,
  handleRequest
};
