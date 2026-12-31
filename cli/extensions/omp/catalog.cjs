"use strict";
// Read/write helper for the OMP selectors. One JSON line on stdout, never provider output or credentials.
//   node catalog.cjs state [key] | set-aside-pending [key] | configure-chat <key> | set <profile|-> <mode|-> | models <provider> | accounts | runs | undo <key> <id> | last-apply [key] | installed | integration | integration-plan <host> | account <provider:perfil> | doctor | save-profile | orchestrate (JSON on stdin)
const profiles = require("../../../runtime/interaction/profiles");
const { readSettings, saveSettings } = require("../../../runtime/interaction/orchestration-settings");
const { USER_MODES } = require("../../../runtime/interaction/session-modes");
const { discoverModels } = require("../../../runtime/interaction/model-catalog");
const { createNexusAccounts } = require("../../../runtime/accounts/nexus");

const out = value => process.stdout.write(JSON.stringify(value) + "\n");
const fail = error => { out({ error: { code: typeof error.code === "string" ? error.code : "CATALOG_ERROR", message: String(error.message).slice(0, 240) } }); process.exitCode = 1; };

async function main() {
  const [command, a, b] = process.argv.slice(2);
  if (command === "state") {
    // First launch: pick a working profile from what is installed, before anything is shown.
    const firstRun = await require("../../../runtime/interaction/first-run").ensureFirstRun().catch(() => ({ created: false }));
    const active = profiles.getActive();
    let settings = null, settingsError;
    if (a) {
      try { settings = readSettings(a); }
      catch (error) { settingsError = error.message; }
    }
    const history = require("../../../runtime/interaction/conversation").forConversation(settings || settingsError ? a : null);
    const broken = history.brokenPending(process.cwd());
    const pending = broken ? null : history.getPending(process.cwd());
    // A deleted or broken profile must not close the very menu that offers another one.
    let current = null, profileError;
    try { current = profiles.describe(profiles.getProfile(active.profile)); }
    catch (error) { profileError = "O perfil ativo (" + active.profile + ") não pôde ser lido. Escolha outro em /maestro → Modelos."; }
    return out({ profileError, active, firstRun, settings, settingsError, isolatedChecks: Boolean(require("../../../runtime/verification/session-command").isolationTool()), pending: broken ? { invalid: true, files: [], workspace: broken.workspace } : pending ? { failed: Boolean(pending.repair), files: pending.paths } : null, modes: USER_MODES, profiles: profiles.listProfiles(), current });
  }
  if (command === "set-aside-pending") {
    const release = require("../../../runtime/interaction/result-lifecycle").lockProject(process.cwd());
    try { require("../../../runtime/interaction/conversation").forConversation(a || null).setAsidePending(process.cwd()); } finally { release(); }
    return out({ ok: true });
  }
  if (command === "set") {
    const change = {};
    if (a && a !== "-") change.profile = a;
    if (b && b !== "-") change.mode = b;
    return out({ active: profiles.setActive(change) });
  }
  if (command === "account") return out({ active: profiles.setActive({ accounts: { [String(a).split(":")[0]]: a } }) });
  if (command === "doctor") { const { doctor, format } = require("../../launcher/doctor"); return out({ text: format(doctor()) }); }
  if (command === "installed") {
    const { detectExecutable } = require("../../../runtime/providers/process-execution");
    const found = await Promise.all(["claude", "codex", "opencode", "agy"].map(async id => (await detectExecutable({ executable: id, providerId: id })).installed ? id : null));
    return out({ providers: found.filter(Boolean) });
  }
  // Read-only integration status for the OMP screen: detected hosts, honest levels, no paths or credentials.
  if (command === "integration") {
    const { inspectHarness } = require("../../../runtime/integrations/harness/registry");
    const { SUPPORTED_HOSTS } = require("../../../runtime/integrations/harness/installer");
    const hosts = [];
    for (const id of ["claude", "codex", "opencode", "gemini"]) {
      try {
        const report = inspectHarness(id);
        hosts.push({ id, name: report.displayName, installed: Boolean(report.installed), version: report.version || null,
          level: report.compatibilityLevel, detail: report.adapterState?.detail || null, supported: SUPPORTED_HOSTS.includes(id) });
      } catch { hosts.push({ id, name: id, installed: false, version: null, level: "portable", detail: null, supported: false }); }
    }
    // goal-integrated is never derived from configuration; the level itself can only be portable/governed today.
    return out({ hosts, checkedAt: new Date().toISOString(), summary: {
      governed: hosts.filter(host => host.level === "governed").length,
      goalIntegrated: hosts.filter(host => host.level === "goal-integrated").length } });
  }
  // Install preview only: dry-run computes the change and writes nothing.
  if (command === "integration-plan") {
    const { installHarnessAdapter } = require("../../../runtime/integrations/harness/installer");
    const report = installHarnessAdapter(String(a), { dryRun: true });
    return out({ host: report.host, action: report.action, changed: Boolean(report.changed), dryRun: true, note: report.note || null });
  }
  if (command === "last-apply") return out(require("../../../runtime/interaction/apply-result").lastApplied(process.cwd(), a || undefined));
  if (command === "models") {
    let major;
    if (a === "opencode") {
      const { detectExecutable } = require("../../../runtime/providers/process-execution");
      const { toolMajor } = require("../../../runtime/providers/model-lock");
      major = toolMajor((await detectExecutable({ executable: a, providerId: a })).version);
    }
    return out({ models: await discoverModels(a, { major }) });
  }
  if (command === "accounts") {
    const nexus = createNexusAccounts();
    const detected = await nexus.detect();
    if (!detected.installed) return out({ installed: false, accounts: [] });
    return out({ installed: true, version: detected.version, accounts: await nexus.list() });
  }
  if (command === "runs") {
    // Resume support: the OMP chat is restored by OMP; Maestro's own executions are re-listed by id from the RunStore.
    const { createRuntimeApplication } = require("../../shared-context");
    const app = await createRuntimeApplication(process.cwd());
    const runs = (await app.listRuns({ projectPath: process.cwd() })).filter(run => run.metadata?.interactiveSession);
    return out({ runs: runs.sort((x, y) => String(y.startedAt).localeCompare(String(x.startedAt))).slice(0, 20).map(run => ({
      id: run.id, status: run.status, provider: run.providerId, stage: run.metadata.interactiveSession.stage,
      branch: run.metadata.interactiveSession.branch, model: run.metadata.interactiveSession.requestedModel, startedAt: run.startedAt })) });
  }
  if (command === "undo") {
    const { undoLastApply } = require("../../../runtime/interaction/apply-result");
    if (!/^[0-9a-f]{64}$/.test(b || "")) throw Object.assign(new Error("Abra o desfazer pelo menu para confirmar qual alteração será desfeita."), { code: "UNDO_CONFLICT" });
    const release = require("../../../runtime/interaction/result-lifecycle").lockProject(process.cwd());
    let undone;
    try { undone = undoLastApply(process.cwd(), a || undefined, b); } finally { release(); }
    // "legacy" is the classic history, which the Automatic mode also uses, whatever conversation asked for the undo.
    const conversation = undone.conversationKey === "legacy" ? null : undone.conversationKey;
    require("../../../runtime/interaction/conversation").forConversation(conversation).setLastOutcome(process.cwd(), "undone");
    return out({ files: undone.files });
  }
  if (["save-profile", "orchestrate", "configure-chat"].includes(command)) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const raw = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (command === "configure-chat") return out({ settings: saveSettings(a, raw) });
    if (command === "orchestrate") {
      const { discoverOrchestration, assertOrchestrationRoles } = require("../../../runtime/interaction/orchestrator-discovery");
      const { loadProfileV2 } = require("../../../runtime/interaction/task-session");
      const { withAccounts } = require("./profile-roles.cjs");
      const active = profiles.getActive();
      let current = null, unavailable;
      try {
        const saved = profiles.getProfile(active.profile);
        const pinned = withAccounts({ ...saved, version: 2, validation: { strategy: "deterministic" } }, raw.accounts, active.accounts);
        assertOrchestrationRoles(loadProfileV2(pinned));
        current = pinned;
      } catch (error) { unavailable = error.message; }
      // Discovery is optional. An unavailable catalog never silently selects a paid fallback.
      const suggestion = await discoverOrchestration({ task: raw.task, settings: raw.settings, preference: raw.preference,
        preferredAccounts: { ...active.accounts, ...raw.accounts } })
        .catch(() => ({ reason: "Descoberta indisponível." }));
      const { inspectProject, describeProject } = require("../../../runtime/interaction/project-brief");
      const project = describeProject(inspectProject(process.cwd(), raw.task));
      return out({ current, project, unavailable, providers: suggestion.providers || [], routing: suggestion.routing, suggestion: suggestion.profile, reason: suggestion.reason, summary: suggestion.summary });
    }
    return out({ saved: profiles.describe(profiles.saveProfile(raw)) });
  }
  throw Object.assign(new Error("comando desconhecido"), { code: "CATALOG_USAGE" });
}
main().catch(fail);
