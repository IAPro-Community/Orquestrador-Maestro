"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

test("go --auto stops before planning when the interview needs a human", t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-batch-"));
  t.after(() => fs.rmSync(tmp, {recursive:true,force:true}));
  const app = path.resolve(__dirname, "../runtime/planner/ai-interviewer");
  const go = path.resolve(__dirname, "../cli/commands/go");
  const mock = [
    'const {AiInterviewer}=require('+JSON.stringify(app)+')',
    'AiInterviewer.prototype.runBatch=async function(){return this._buildAutoStatus("HUMAN_INPUT_REQUIRED", ["scope"])}',
    'require('+JSON.stringify(go)+').handleGoCommand(["--auto","--project-path",process.cwd(),"test"]).then(code=>process.exitCode=code).catch(e=>{ console.log(e.message); process.exitCode=1 })'
  ].join(";");
  const child = spawnSync(process.execPath, ["-e",mock], { cwd:tmp, encoding:"utf8",timeout:20000,
    env:{...process.env, PATH:tmp, MAESTRO_HOME:path.join(tmp,"maestro"),HOME:tmp} });
  assert.equal(child.status,1);
  assert.match(child.stdout, /HUMAN_INPUT_REQUIRED/);
  assert.doesNotMatch(child.stdout, /Montando plano de engenharia/);
});

test("go --project-path sends discovery to the selected project, even from another cwd", t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-project-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const project = path.join(tmp, "project");
  fs.mkdirSync(project);
  const mock = `
    const shared = require(${JSON.stringify(path.resolve(__dirname, "../cli/shared-context"))});
    const original = shared.createRuntimeApplication;
    shared.createRuntimeApplication = async path => {
      const app = await original(path);
      const provider = app.providers.get("codex");
      provider.detect = async () => ({ installed: true });
      provider.execute = async request => {
        console.log("IN_PROJECT=" + (request.workspacePath === path) + ";STAGE=" + request.sessionStage);
        const questions = [{ id: "q", dimension: "scope", text: "Escopo?", decisionRequired: "HUMAN_REQUIRED" }];
        return { result: Promise.resolve({ stdout: JSON.stringify({ questions }), exitCode: 0 }) };
      };
      return app;
    };
    require(${JSON.stringify(path.resolve(__dirname, "../cli/commands/go"))}).handleGoCommand(
      ["--auto", "--interviewer", "codex", "--project-path", "project", "test"]
    ).then(code => process.exitCode = code);
  `;
  const child = spawnSync(process.execPath, ["-e", mock], { cwd: tmp, encoding: "utf8", timeout: 20000,
    env: { ...process.env, PATH: tmp, MAESTRO_HOME: path.join(tmp, "maestro"), HOME: tmp } });
  assert.equal(child.status, 1);
  assert.match(child.stdout, /IN_PROJECT=true;STAGE=plan/);
  assert.match(child.stdout, /HUMAN_INPUT_REQUIRED/);
  assert.doesNotMatch(child.stdout, /Montando plano de engenharia/);
});

for (const [reason, status] of [["cancelled", "CANCELLED"], ["blocked", "HUMAN_INPUT_REQUIRED"]]) {
  test("go interactive stops before brief, planning and execution when " + reason, t => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-interview-"));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    const mock = `
      const shared = require(${JSON.stringify(path.resolve(__dirname, "../cli/shared-context"))});
      const { BatchRefinementCoordinator } = require(${JSON.stringify(path.resolve(__dirname, "../runtime/planner/batch-refinement-coordinator"))});
      BatchRefinementCoordinator.prototype.run = async intentSpec => ({
        ${reason}: true, intentSpec, blockers: [{dimension:"scope", description:"Escopo pendente"}]
      });
      const original = shared.createRuntimeApplication;
      shared.createRuntimeApplication = async path => {
        const app = await original(path);
        const forbidden = async () => { console.log("UNEXPECTED_AFTER_STOP"); throw Error("stopped"); };
        app.providers.get("codex").detect = async () => ({ installed: true });
        app.providers.get("codex").execute = forbidden;
        app.approveMissionBrief = app.listProviders = app.createMission = forbidden;
        return app;
      };
      require(${JSON.stringify(path.resolve(__dirname, "../cli/commands/go"))}).handleGoCommand(
        ["--interviewer", "codex", "test"]
      ).then(code => process.exitCode = code);
    `;
    const child = spawnSync(process.execPath, ["-e", mock], { cwd: tmp, encoding: "utf8", timeout: 20000,
      env: { ...process.env, PATH: tmp, MAESTRO_HOME: path.join(tmp, "maestro"), HOME: tmp } });
    assert.equal(child.status, 1);
    assert.ok(child.stdout.includes(status));
    assert.doesNotMatch(child.stdout, /UNEXPECTED_AFTER_STOP|Montando plano de engenharia/);
  });
}

test("go rejects invalid --max-parallel before creating runtime state", t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-go-parallel-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const shared = path.resolve(__dirname, "../cli/shared-context");
  const go = path.resolve(__dirname, "../cli/commands/go");
  const mock = `
    const shared = require(${JSON.stringify(shared)});
    shared.createRuntimeApplication = async () => { console.log("APP_CALLED"); throw new Error("should not run"); };
    require(${JSON.stringify(go)}).handleGoCommand(["--max-parallel", "1x", "--project-path", process.cwd(), "test"])
      .then(() => process.exitCode = 0)
      .catch((error) => { console.log(error.message); process.exitCode = 1; });
  `;
  const child = spawnSync(process.execPath, ["-e", mock], { cwd: tmp, encoding: "utf8", timeout: 20000,
    env: { ...process.env, MAESTRO_HOME: path.join(tmp, "maestro"), HOME: tmp } });
  assert.equal(child.status, 1);
  assert.match(child.stdout, /--max-parallel/u);
  assert.doesNotMatch(child.stdout, /APP_CALLED/u);
});

test("go interrupted during execution ends as cancelled with exit code 130", { skip: process.platform === "win32" }, t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-go-interrupt-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const at = file => JSON.stringify(path.resolve(__dirname, "..", file));
  const mock = `
    const shared = require(${at("cli/shared-context")});
    const { AiInterviewer } = require(${at("runtime/planner/ai-interviewer")});
    const { SemanticPlanner } = require(${at("runtime/planner/semantic-planner")});
    AiInterviewer.prototype.runBatch = async () => ({ status: "READY", answers: {} });
    const plan = SemanticPlanner.prototype.plan;
    const offline = new SemanticPlanner({ application: { providers: { get: () => null } }, plannerTarget: { providerId: "opencode", model: "default", local: true } });
    SemanticPlanner.prototype.plan = async input => ({ ...await plan.call(offline, input), planningMode: "local-ai" });
    const original = shared.createRuntimeApplication;
    let app;
    shared.createRuntimeApplication = async root => {
      app = await original(root);
      const codex = app.providers.get("codex");
      codex.detect = async () => ({ id: "codex", installed: true });
      codex.execute = async () => { throw new Error("no real provider"); };
      app.executeTaskWithHandoff = ({ signal }) => new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("stopped")));
        process.kill(process.pid, "SIGINT");
      });
      return app;
    };
    require(${at("cli/commands/go")}).handleGoCommand(["--auto", "--provider", "codex", "--project-path", process.cwd(), "corrigir label do formulário"])
      .then(async code => {
        console.log("CODE=" + code + ";MISSION=" + (await app.store.listMissions()).map(row => row.status).join());
        process.exitCode = code;
      }).catch(error => { console.log("ERROR=" + error.stack); process.exit(1); });
  `;
  const child = spawnSync(process.execPath, ["-e", mock], { cwd: tmp, encoding: "utf8", timeout: 40000,
    env: { ...process.env, PATH: tmp, MAESTRO_HOME: path.join(tmp, "maestro"), HOME: tmp } });
  assert.match(child.stdout, /CODE=130;MISSION=cancelled/, child.stdout.slice(-1500) + child.stderr.slice(-500));
  assert.equal(child.status, 130);
  assert.doesNotMatch(child.stdout, /Execução concluída/);
});
