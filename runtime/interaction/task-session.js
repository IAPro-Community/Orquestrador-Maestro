"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { WorkspaceManager } = require("../workspaces");
const { git, trackedEditableFile } = require("./session-scope");
const { supportsModelLock, jsonEvents } = require("../providers/model-lock");
const { isValidatedRunSuccess } = require("../resolution/resolution-state");
const { verifierConfigSnapshot } = require("../verification/input-integrity");
const builtinProfile = require("./neon-deepseek.json");

function blocked(code, reason) {
  const error = new Error(reason || code);
  error.code = code;
  return error;
}
function loadTaskProfile(file) {
  const raw = file ? JSON.parse(fs.readFileSync(file, "utf8")) : builtinProfile;
  const validKeys = (object, keys) => object && typeof object === "object" && !Array.isArray(object) &&
    Object.keys(object).length === keys.length && keys.every(key => Object.hasOwn(object, key));
  if (!validKeys(raw, ["id", "planner", "executor"]) || !/^[a-z0-9-]{1,64}$/.test(raw.id) ||
      !validKeys(raw.planner, ["provider", "model"]) || !validKeys(raw.executor, ["provider", "model"]) ||
      raw.planner.provider !== "agy" || raw.executor.provider !== "opencode" ||
      !/^gemini-4-neon(?:-(?:low|medium|high|xhigh))?$/.test(raw.planner.model) ||
      !/^[A-Za-z0-9._+-]+\/deepseek[A-Za-z0-9._+-]*$/i.test(raw.executor.model)) {
    throw blocked("PROFILE_INCOMPATIBLE", "Esta versão aceita somente agy/Neon e OpenCode/DeepSeek com IDs explícitos, sem credenciais.");
  }
  return Object.freeze({ id: raw.id, planner: Object.freeze({ ...raw.planner }), executor: Object.freeze({ ...raw.executor }) });
}

function parsePlan(stdout, workspacePath) {
  const final = jsonEvents(stdout).filter(event => event.event === "result" && event.result?.status === "SUCCESS").at(-1);
  const response = final?.result?.response;
  if (typeof response !== "string" || response.length > 5000) throw blocked("PLAN_INVALID", "Resposta final do planejador ausente ou extensa.");
  let plan;
  try { plan = JSON.parse(response.trim().replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/u, "$1")); }
  catch { throw blocked("PLAN_INVALID", "O planejador não produziu JSON de plano."); }
  const list = (value, max, maxChars) => Array.isArray(value) && value.length > 0 && value.length <= max &&
    value.every(item => typeof item === "string" && item.trim() && item.length <= maxChars);
  if (!plan || typeof plan !== "object" || Object.keys(plan).length !== 4 ||
      typeof plan.objective !== "string" || !plan.objective.trim() || plan.objective.length > 800 ||
      !list(plan.files, 12, 240) || !list(plan.constraints, 12, 400) ||
      !list(plan.acceptanceCriteria, 12, 400) ||
      !plan.files.every(file => trackedEditableFile(workspacePath, file))) {
    throw blocked("PLAN_INVALID", "Plano exige objetivo, arquivos rastreados válidos, restrições e critérios de aceite.");
  }
  return Object.freeze({ objective: plan.objective, files: Object.freeze([...new Set(plan.files)]),
    constraints: Object.freeze([...plan.constraints]), acceptanceCriteria: Object.freeze([...plan.acceptanceCriteria]) });
}

function resultReason(result) {
  // Never show raw provider stderr: it may contain credentials or account data.
  const raw = String(result?.execution?.stderr || "") + "\n" + String(result?.execution?.stdout || "");
  if (result?.execution?.exitCode !== 0 || result?.stageBlock === "PROVIDER_REPORTED_ERROR") {
    if (/\b(?:429|rate.limit|quota|resource.exhausted|insufficient.credits)\b/i.test(raw)) return "PROVIDER_QUOTA_OR_RATE_LIMIT";
    if (/\b(?:401|403|unauthenticated|unauthorized|not logged in|sign in|login required|authentication required)\b/i.test(raw)) return "PROVIDER_AUTH_REQUIRED";
    if (/\b(?:unknown model|model not found|invalid model|unsupported model)\b/i.test(raw)) return "PROVIDER_MODEL_UNAVAILABLE";
  }
  if (result?.stageBlock === "OPENCODE_POLICY_CHANGED") return result.stageBlock;
  if (result?.execution?.error === "OPENCODE_POLICY_CONFLICT") return "OPENCODE_POLICY_CONFLICT";
  if (result?.execution?.exitCode != null && result.execution.exitCode !== 0) return "PROVIDER_EXECUTION_FAILED";
  return result?.stageBlock || result?.qualityFindings?.find(finding => finding.blocking)?.code ||
    result?.run?.metadata?.preflightBlock || (result?.verification?.status === "failed" ? "VERIFICATION_FAILED" : null) ||
    (result?.execution?.exitCode !== 0 ? "PROVIDER_EXECUTION_FAILED" : "RUN_NOT_COMPLETED");
}

async function preflight(app, profile) {
  const tools = {};
  for (const [stage, spec] of Object.entries({ plan: profile.planner, implement: profile.executor })) {
    const adapter = app.providers.get(spec.provider);
    if (!supportsModelLock(adapter, spec.model)) throw blocked("MODEL_LOCK_DISPATCH_UNSUPPORTED", spec.provider + ": modelo não verificável.");
    const detected = await adapter.detect();
    if (!detected.installed) throw blocked("PROVIDER_NOT_INSTALLED", spec.provider + ": ferramenta oficial ausente ou indisponível.");
    if (stage === "implement") {
      const major = Number(String(detected.version || "").match(/\b(\d+)\.\d+\.\d+\b/)?.[1]);
      if (![1, 2].includes(major)) throw blocked("OPENCODE_PERMISSION_VERSION_UNSUPPORTED", "Versão do OpenCode não reconhecida.");
      tools.executorMajor = major;
    }
  }
  return tools;
}

// A thin interactive flow over two ordinary Maestro Runs, not a scheduler.
// The caller controls approval and presentation; the RunStore remains the
// only persistent execution registry. Raw plan/diff stay in the live session.
async function executeTaskSession({ app, projectPath, profile, task, approvePlan, onStage = () => {},
  manager = new WorkspaceManager(), signal, state = {}, approvedPlannerUse = false }) {
  if (approvedPlannerUse !== true) throw blocked("MODEL_USE_NOT_APPROVED");
  if (typeof task !== "string" || !task.trim() || task.length > 4000) throw blocked("INVALID_TASK");
  const tools = await preflight(app, profile);
  const repo = git(projectPath, "rev-parse", "--show-toplevel").trim();
  if (fs.realpathSync(repo) !== fs.realpathSync(projectPath)) throw blocked("PROJECT_ROOT_REQUIRED", "Abra a raiz Git do projeto.");
  const head = git(repo, "rev-parse", "HEAD").trim();
  const project = await app.inspectProject({ projectPath: repo });
  if (!project.known) await app.store.createProject({ id: project.id, path: repo, name: project.name, createdAt: new Date().toISOString() });
  const sessionId = "session-" + crypto.randomUUID();
  const branch = "maestro-" + sessionId;
  const workspace = await manager.createSessionWorktree({ repositoryPath: repo, projectId: project.id,
    sessionId, ref: head, includeWorkingTree: false, branch });
  Object.assign(state, { workspace: workspace.path, branch, head });
  onStage("workspace", state);
  // Freeze verifier commands before the planner receives any task data.
  const commands = Object.freeze(app.inferProjectVerification(workspace.path).map(command => Object.freeze({ ...command })));
  if (!commands.length) throw blocked("VERIFICATION_COMMANDS_MISSING", "Projeto sem scripts de verificação predefinidos.");
  if (verifierConfigSnapshot(workspace.path).unsafe) throw blocked("VERIFICATION_BASELINE_UNSAFE");
  const run = async (stage, spec, description, extra) => {
    if (signal?.aborted) throw blocked("SESSION_CANCELLED");
    onStage(stage, { provider: spec.provider, model: spec.model });
    const request = Object.freeze({
      projectId: project.id, workspacePath: workspace.path, providerId: spec.provider,
      model: spec.model, description, requireVerificationConfigIntegrity: true,
      interactiveScope: Object.freeze({ stage, branch, head, ...extra.scope }),
      ...extra.request
    });
    const prepared = await app.createRun(request);
    const result = await app.executePreparedRun(prepared, request, { signal });
    state[stage] = result;
    onStage("result", { stage, result });
    if (result.run.status !== "completed" || !result.modelLock?.verified)
      throw blocked(resultReason(result));
    return result;
  };

  const planning = await run("plan", profile.planner,
    "SOMENTE PLANEJAR. Leia os arquivos rastreados; não escreva, execute comandos, delegue, confirme plano no Antigravity, altere Git ou leia credenciais. Não inclua segredos no plano. " +
    "Retorne somente JSON curto (até 4000 caracteres): { \"objective\": string, \"files\": [caminhos exatos de arquivos existentes a editar], " +
    "\"constraints\": [string], \"acceptanceCriteria\": [string] }. Inclua as restrições da tarefa e preserve testes/configuração.\nTarefa: " + task,
    { scope: {}, request: { profileId: "architect", mode: "plan", sandbox: "enabled",
      verificationCommands: [], verificationNotApplicable: true, verificationNotApplicableReason: "Planning only; no implementation." } });
  state.planArtifact = parsePlan(planning.execution.stdout, workspace.path);
  onStage("plan-ready", state.planArtifact);
  if (!await approvePlan(state.planArtifact, commands)) throw blocked("PLAN_NOT_APPROVED");
  if (signal?.aborted) throw blocked("SESSION_CANCELLED");
  const implementation = await run("implement", profile.executor,
    "Implemente exclusivamente este plano aprovado. Edite apenas os arquivos listados; não altere testes, configuração de validação, Git, arquivos externos ou dependências. " +
    "Não rode comandos de shell nem subagentes; Maestro executará os testes. Sem push/merge/deploy.\nPlano aprovado:\n" + JSON.stringify(state.planArtifact),
    { scope: { allowedPaths: state.planArtifact.files, toolMajor: tools.executorMajor },
      request: { profileId: "developer", verificationCommands: commands, approval: { approved: true } } });
  if (implementation.verification?.status !== "passed" || !isValidatedRunSuccess(implementation.run)) throw blocked(resultReason(implementation));
  return state;
}
module.exports = { loadTaskProfile, parsePlan, executeTaskSession, resultReason, blocked };
