"use strict";
// Read/write helper for the OMP selectors. One JSON line on stdout, never provider output or credentials.
//   node catalog.cjs state | set <profile|-> <mode|-> | models <provider> | accounts | runs | undo | last-apply | installed | account <provider:perfil> | doctor | save-profile (JSON on stdin)
const profiles = require("../../../runtime/interaction/profiles");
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
    const pending = require("../../../runtime/interaction/conversation").getPending(process.cwd());
    return out({ active, firstRun, pending: pending ? { failed: Boolean(pending.repair), files: pending.paths } : null, modes: USER_MODES, profiles: profiles.listProfiles(),
      current: profiles.describe(profiles.getProfile(active.profile)) });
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
  if (command === "last-apply") return out({ files: require("../../../runtime/interaction/apply-result").lastApplied(process.cwd()) });
  if (command === "models") return out({ models: await discoverModels(a) });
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
    const undone = undoLastApply(process.cwd());
    require("../../../runtime/interaction/conversation").setLastOutcome(process.cwd(), "undone");
    return out({ files: undone.files });
  }
  if (command === "save-profile") {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const raw = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return out({ saved: profiles.describe(profiles.saveProfile(raw)) });
  }
  throw Object.assign(new Error("comando desconhecido"), { code: "CATALOG_USAGE" });
}
main().catch(fail);
