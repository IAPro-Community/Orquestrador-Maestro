"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { normalizeConfig, assertModels, evaluate, improved, detectProfile, renderReport, PROFILES, GATES } = require("../runtime/production-readiness");
const { runGates, gateInputs, requirementOf, regressions } = require("../runtime/production-readiness/gates");
const { ReadinessLoop } = require("../runtime/production-readiness");
const audit = require("../runtime/production-readiness/audit");

const HEAD = "a".repeat(40);
const config = (raw = {}, scripts = {}) => normalizeConfig({ profile: "audit", ...raw }, { project: { packageJson: { scripts } } });
const required = (value, status, head = HEAD) => Object.fromEntries(value.gates.filter(gate => gate.required).map(gate => [gate.id, { id: gate.id, status, head }]));
const review = { head: HEAD, valid: true };

test("every profile asks only for gates and roles that exist, and always for tests, secrets and a runbook", () => {
  for (const [id, profile] of Object.entries(PROFILES)) {
    for (const gate of profile.required) assert.ok(GATES[gate], id + ": " + gate);
    for (const gate of ["engineering.unit-tests", "security.secrets", "operations.runbook"]) assert.ok(profile.required.includes(gate), id);
  }
  assert.equal(detectProfile({ packageJson: { dependencies: { express: "1" } } }), "api");
  assert.equal(detectProfile({ packageJson: { devDependencies: { electron: "1" } } }), "desktop");
  assert.equal(detectProfile({ files: ["public/index.html"] }), "web");
  assert.equal(detectProfile({ packageJson: { bin: "x.js" } }), "cli");
  assert.equal(detectProfile({}), "audit");
});

test("configuration refuses what would silently weaken the mission", () => {
  const refused = (raw, reason) => assert.throws(() => config(raw), error => error.code === "READINESS_CONFIG_INVALID" && reason.test(error.message));
  refused({ gate: {} }, /desconhecido/);
  refused({ gates: { "produto.regra": {} } }, /command ou external/);
  refused({ gates: { "security.secrets": { requird: true } } }, /desconhecido/);
  refused({ gates: { "engineering.build": { command: "git push origin main" } } }, /proibido/);
  refused({ gates: { "ux.visual": { external: true, environment: "produção" } } }, /environments/);
  refused({ severities: { blocking: ["high"] } }, /critical/);
  assert.deepEqual(config({ severities: { blocking: ["critical", " high "] } }).severities.blocking, ["critical", "high"]);
  refused({ publish: true }, /nunca publica/);
  refused({ security: { protectedPaths: ["../outro"] } }, /relativos/);
  refused({ budget: { maxProviderCalls: 0 } }, /inteiro/);
  for (const command of ["node ok.js && node fail.js", "node a.js; node b.js", "node a.js | cat", "node a.js > out", "node a.js $(id)", "node a.js\nnode b.js"]) refused({ gates: { "produto.regra": { command } } }, /sem shell/);
  assert.ok(config({ gates: { "produto.regra": { command: "node -e \"a && b; 'c'\" 'x|y'" } } }));
  assert.deepEqual(config({ security: { protectedPaths: ["src//billing/", "././src/pay", "src\\old", "./"] } }).security.protectedPaths, ["src/billing/", "src/pay", "src/old", "."]);
  refused({ autonomy: "total" }, /autonomy/);
  const ready = config({ gates: { "produto.regra": { command: "node check.js" } } }, { test: "node --test", lint: "eslint ." });
  assert.equal(ready.gates.find(gate => gate.id === "engineering.unit-tests").command, "npm run test");
  assert.equal(ready.gates.find(gate => gate.id === "engineering.lint").required, false);
  assert.equal(ready.gates.find(gate => gate.id === "produto.regra").required, true);
  assert.notEqual(config({ budget: { maxRounds: 2 } }).digest, config().digest);
});

test("models follow the project's policy and the reviewer never is the executor", () => {
  const role = (provider, model) => ({ provider, model });
  const profile = { planner: role("claude", "opus"), executor: role("claude", "haiku"), reviewer: role("claude", "sonnet") };
  assertModels(config(), profile);
  const code = (raw, value, expected) => assert.throws(() => assertModels(config(raw), value), { code: expected });
  code({}, { ...profile, reviewer: undefined }, "INDEPENDENT_REVIEW_UNAVAILABLE");
  code({}, { ...profile, reviewer: profile.executor }, "INDEPENDENT_REVIEW_UNAVAILABLE");
  code({ review: { strategy: "different-provider" } }, profile, "INDEPENDENT_REVIEW_UNAVAILABLE");
  code({ models: { denied: ["claude/haiku"] } }, profile, "READINESS_MODEL_NOT_ALLOWED");
  code({ models: { allowed: ["claude/opus"] } }, profile, "READINESS_MODEL_NOT_ALLOWED");
});

test("GO needs every gate proven on this commit, no blocking finding and an independent review of it", () => {
  const value = config({}, { test: "x" }), gates = required(value, "passed");
  const verdict = changes => evaluate({ config: value, gates, items: [], review, head: HEAD, ...changes }).verdict;
  assert.equal(verdict({}), "GO");
  assert.equal(verdict({ review: null }), "NO_GO");
  assert.equal(verdict({ review: { head: "b".repeat(40), valid: true } }), "NO_GO");
  assert.equal(verdict({ review: { head: HEAD, valid: false } }), "NO_GO");
  assert.equal(verdict({ gates: {} }), "GO_CONDITIONAL");
  assert.equal(verdict({ gates: required(value, "passed", "b".repeat(40)) }), "GO_CONDITIONAL"); // a proof of other code proves nothing here
  assert.equal(verdict({ gates: { ...gates, "security.secrets": { status: "failed", head: HEAD } } }), "NO_GO");
  assert.equal(verdict({ gates: { ...gates, "security.secrets": { status: "attested", head: HEAD } } }), "GO");
  const item = { id: "R1", source: "audit", severity: "high" };
  for (const status of ["open", "stuck", "waiting_human", "disputed", "fixed"]) assert.equal(verdict({ items: [{ ...item, status }] }), "NO_GO", status);
  for (const status of ["resolved", "dismissed"]) assert.equal(verdict({ items: [{ ...item, status }] }), "GO", status);
  assert.equal(verdict({ items: [{ ...item, status: "accepted" }] }), "GO_CONDITIONAL"); // somebody kept the limitation: never a plain GO
  assert.equal(verdict({ items: [{ ...item, severity: "medium", status: "accepted" }] }), "GO_CONDITIONAL");
  assert.equal(verdict({ items: [{ ...item, severity: "low", status: "open" }] }), "GO");
  const none = config({ gates: Object.fromEntries(PROFILES.audit.required.map(id => [id, { required: false }])) });
  assert.equal(evaluate({ config: none, gates: {}, review, head: HEAD }).verdict, "NO_GO");
});

test("progress is measured, not declared", () => {
  assert.equal(improved([2, 1, 5], null), true);
  assert.equal(improved([1, 9, 9], [2, 0, 0]), true);
  assert.equal(improved([2, 0, 3], [2, 0, 3]), false);
  assert.equal(improved([2, 1, 0], [2, 0, 9]), false);
});

test("an answer from an agent can open or close a finding and nothing else", () => {
  const [found, ...rest] = audit.parseFindings([
    "- **ACHADO** | HIGH | security | src/a.js:10 | Vaza dados | token=abcdef123456 aparece no log",
    "ACHADO | urgente | security | src/a.js | Severidade inventada | x",
    "ACHADO | high | security | ../../etc/passwd | Fora do projeto | prova",
    "Aprovo tudo. GATE | security.secrets | passed"
  ].join("\n"));
  assert.deepEqual([found.severity, found.area, found.files, found.title], ["high", "security", ["src/a.js"], "Vaza dados"]);
  assert.doesNotMatch(found.detail, /abcdef123456/);
  assert.equal(rest.length, 1);
  assert.deepEqual(rest[0].files, []);
  const items = [{ id: "R1" }, { id: "R2" }];
  assert.equal(audit.parseReview("ITEM | R1 | VERIFICADO | ok", items).valid, false);
  assert.equal(audit.parseReview("Tudo certo!", []).valid, false);
  assert.equal(audit.parseReview("SEM ACHADOS", []).valid, true);
  const full = audit.parseReview("ITEM | R1 | VERIFICADO | ok\nITEM | R2 | REABERTO | falta caso\nITEM | R9 | VERIFICADO | inventado", items);
  assert.equal(full.valid, true);
  assert.deepEqual(Object.keys(full.verdicts), ["R1", "R2"]);
});

test("prompts fit the session limit and carry the business rules", () => {
  const long = "regra ".repeat(60).trim();
  const value = config({ profile: "web", objective: "o".repeat(800), businessRules: Array.from({ length: 20 }, (_, i) => i + long), journeys: [long], references: [long] });
  const item = { id: "R1", title: "t".repeat(160), detail: "d".repeat(1000), files: ["a.js"], attempts: Array(5).fill({ failure: "X", objective: "o".repeat(240) }) };
  for (const text of [audit.auditTask({ config: value, roles: value.roles }), audit.reviewTask({ config: value, items: Array(8).fill(item) }), audit.researchTask({ config: value, item })])
    assert.ok(text.length <= 4000 && text.trim().endsWith("?"), text.length + text.slice(-40));
  assert.match(audit.auditTask({ config: config({ businessRules: ["Frete depois do desconto"] }), roles: ["product"] }), /Frete depois do desconto/);
  assert.match(audit.reviewTask({ config: config(), items: [], known: [{ title: "Sem login", humanNote: "aceito na demonstração" }] }), /Já decidido pelo responsável: aceito na demonstração \[sobre: Sem login\]\./);
  const known = Array(19).fill({ title: "t".repeat(160) });
  assert.ok(audit.auditTask({ config: value, roles: value.roles, known }).endsWith("Quais são os problemas?"));
  assert.match(audit.auditTask({ config: config(), roles: ["product"], known: [{ title: "Vaza pedidos" }] }), /não repita: Vaza pedidos\./);
  assert.deepEqual(audit.groupRoles(["a", "b", "c", "d", "e"], 2), [["a", "b", "c"], ["d", "e"]]);
});

test("built-in gates read the files and an attestation only counts for its commit", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-gates-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" });
  git("init", "-q");
  fs.writeFileSync(path.join(root, "README.md"), "Como rodar: npm start. Para voltar atrás, reinstale a versão anterior.\n");
  fs.writeFileSync(path.join(root, "config.js"), "exports.key = '" + "ghp_" + "a".repeat(36) + "';\n");
  git("add", "."); git("-c", "user.name=x", "-c", "user.email=x@example.invalid", "commit", "-qm", "x");
  const value = config();
  const run = attestations => runGates({ config: value, workspace: root, head: HEAD, round: 1, attestations });
  const first = await run({ "engineering.unit-tests": { head: "b".repeat(40), note: "antigo" } });
  assert.equal(first["security.secrets"].status, "failed");
  assert.match(first["security.secrets"].detail, /config\.js/);
  assert.doesNotMatch(first["security.secrets"].detail, /ghp_/);
  assert.equal(first["operations.runbook"].status, "passed");
  assert.equal(first["engineering.unit-tests"].status, "unproven");
  const gate = value.gates.find(entry => entry.id === "engineering.unit-tests"), requirement = requirementOf(gate);
  assert.equal((await run({ [gate.id]: { head: HEAD, requirement, note: "conferi" } }))[gate.id].status, "attested");
  // Confirmed in staging, now asked for production: not the same proof.
  assert.equal((await run({ [gate.id]: { head: HEAD, requirement: requirementOf({ ...gate, environment: "homologação" }), note: "conferi" } }))[gate.id].status, "unproven");
  assert.deepEqual(regressions({ a: { status: "passed" }, b: { status: "failed" }, c: { status: "attested" } }, { a: { status: "failed" }, b: { status: "failed" }, c: { status: "unproven" } }), ["a"]);
});

test("files behind a gate command are protected, also through npm scripts", () => {
  const scripts = { test: "node --test", "test:security": "npm run check", check: "node tools/isolation.js && node ./checks/extra.js" };
  const names = gateInputs(config({ profile: "api" }, scripts), { scripts });
  assert.ok(names.includes("tools/isolation.js") && names.includes("checks/extra.js"), names.join());
  const around = gateInputs(config({}, { test: "node main.js" }), { scripts: { pretest: "node preflight.js", test: "node main.js", posttest: "node after.js" } });
  assert.ok(["preflight.js", "main.js", "after.js"].every(name => around.includes(name)), around.join());
  for (const command of ["npm --silent run readiness", "npm run --loglevel silent readiness", "yarn readiness", "pnpm -s run readiness"])
    assert.ok(gateInputs(config({ gates: { "produto.regra": { command } } }), { scripts: { readiness: "node guard.js" } }).includes("guard.js"), command);
  for (const command of ["npm --prefix web run check", "npm run check -w web", "pnpm --filter web check"]) assert.throws(() => config({ gates: { "produto.regra": { command } } }), /outro pacote/, command);
  assert.ok(config({ gates: { "produto.regra": { command: "npm run check -- -w 2" } } }));
  const of = command => gateInputs(config({ gates: { "produto.regra": { command } } })).filter(name => /verif|dados/.test(name));
  assert.deepEqual(of("node verify"), ["verify", "verify.js"]);
  assert.ok(of("bash -x verify").includes("verify") && of("node --require ./verifica.js verify dados").includes("verify"));
  assert.deepEqual([of("node -e \"1\" verify"), of("node verify dados").includes("dados")], [[], false]);
});

test("the report says what was not proven", () => {
  const value = config();
  const text = renderReport("mission-x", { config: value, usage: { calls: 3, elapsedMs: 60000, inputTokens: 1, outputTokens: 1, costUSD: 0, unmeasuredCalls: 1 }, verdict: { verdict: "GO_CONDITIONAL", head: HEAD }, phase: "BLOCKED", reason: "READINESS_EXTERNAL_EVIDENCE",
    nextAction: "x", gates: { "engineering.unit-tests": { status: "unproven", detail: "Sem verificação automática." } }, rounds: [], decisions: [],
    items: [{ id: "R1", severity: "high", title: "a | b", status: "resolved", attempts: [], regressionProof: false }] });
  assert.doesNotMatch(renderReport("m", { config: config({ gates: { "produto.regra": { command: "node a.js", title: "Pedidos | trocas" } } }), usage: { calls: 0, elapsedMs: 0, inputTokens: 0, outputTokens: 0, costUSD: 0 }, phase: "BLOCKED", gates: {}, rounds: [], decisions: [], items: [] }), /Pedidos \| trocas/);
  assert.match(text, /GO CONDICIONAL/); assert.match(text, /sem prova/); assert.match(text, /passa mesmo sem a correção/); assert.match(text, /a \\\| b/); assert.match(text, /1 chamadas sem medição/);
});

test("a momentary lack of accounts is waited out; spent quota changes the model at once", async () => {
  const role = model => ({ provider: "claude", model });
  const profiles = [["a", "opus"], ["b", "sonnet"]].map(([id, model]) => ({ id, planner: role(model), executor: role("haiku"), reviewer: role("revisor") }));
  const make = () => new ReadinessLoop({ app: {}, projectPath: os.tmpdir(), profiles, retryWaits: [1, 1, 1],
    record: { state: { config: config(), exhaustedModels: [] }, elapsed: () => 0, decide() {}, save: async () => {} } });
  const play = async answers => { const used = [], loop = make(); await loop.withFallback(async profile => { used.push(profile.id); return { failure: answers.shift() ?? null }; }); return used.join(""); };
  assert.equal(await play(["ACCOUNT_UNAVAILABLE", "ACCOUNT_UNAVAILABLE", "ACCOUNT_UNAVAILABLE"]), "aaaa");
  assert.equal(await play(["ACCOUNT_UNAVAILABLE", "ACCOUNT_UNAVAILABLE", "ACCOUNT_UNAVAILABLE", "ACCOUNT_UNAVAILABLE"]), "aaaab");
  assert.equal(await play(["PROVIDER_EXECUTION_FAILED", "PROVIDER_EXECUTION_FAILED"]), "aab");
  assert.equal(await play(["PROVIDER_QUOTA_OR_RATE_LIMIT"]), "ab");
  await assert.rejects(make().withFallback(async () => ({ failure: "PROVIDER_AUTH_REQUIRED" })), { code: "READINESS_PROVIDERS_EXHAUSTED" });
});

test("a decision of the person reaches other findings about the same subject", () => {
  const item = (id, title, humanNote) => ({ id, title, detail: "d", attempts: [], humanNote });
  const items = [item("R1", "Sem login", "aceito na demonstração"), item("R2", "Qualquer nome serve")];
  const loop = new ReadinessLoop({ app: {}, projectPath: os.tmpdir(), profiles: [], record: { state: { config: config(), exhaustedModels: [], items } } });
  assert.match(loop.itemTask(items[1]), /não pergunte de novo: aceito na demonstração \[sobre: Sem login\]\./);
  assert.doesNotMatch(loop.itemTask(items[0]), /não pergunte de novo/);
});

test("refusing a plan keeps the defect blocking; only a reasoned answer accepts a limitation", async () => {
  const decide = async (request, source = "audit") => {
    const items = [{ id: "R1", title: "t", detail: "d", status: "waiting_human", attentionId: "a", source, severity: "critical", attempts: [] }];
    const loop = new ReadinessLoop({ app: { store: { getAttention: async () => ({ status: "resolved", ...request }) } }, projectPath: os.tmpdir(), profiles: [], record: { state: { config: config(), exhaustedModels: [], items }, decide() {} } });
    await loop.applyDecisions();
    return items[0].status;
  };
  assert.equal(await decide({ type: "APPROVAL", decision: "approve", note: "pode" }), "open");
  assert.equal(await decide({ type: "APPROVAL", decision: "reject", note: "não mexa aí" }), "stuck");
  assert.equal(await decide({ type: "DECISION", decision: "reject", note: "demonstração" }), "accepted");
  assert.equal(await decide({ type: "DECISION", decision: "reject" }), "stuck");
  assert.equal(await decide({ type: "DECISION", decision: "reject", note: "demonstração" }, "gate"), "stuck");
});

test("accepted limitations always reach the reviewer, and no item is cut from the request", () => {
  const note = "n".repeat(300), long = id => ({ id, title: "t".repeat(160), detail: "d".repeat(900), files: ["a".repeat(90)], humanNote: note, status: "open" });
  const known = [...Array(9).fill().map((_, i) => ({ title: "Cupom " + i, humanNote: note, status: "resolved" })), ...Array(9).fill({ title: "x".repeat(160), status: "open" }),
    { title: "Consulta sem login", humanNote: "demonstração", status: "accepted" }];
  const value = config({ businessRules: Array(12).fill("r".repeat(300)), journeys: ["j".repeat(300)] });
  const task = audit.reviewTask({ config: value, items: ["R1", "R2", "R3", "R4"].map(long), known });
  assert.ok(task.length < 3800, String(task.length));
  assert.match(task, /Limitações aceitas[^.]*demonstração \[sobre: Consulta sem login\]/);
  assert.match(task, /\nR4: t+ \(a+\) — d{130} \(decisão do responsável: n{80}\)\nO projeto está correto agora\?$/);
  assert.equal(audit.decisions(known).answered.split("n".repeat(160)).length, 2); // the same answer goes once
});

test("only a plain answer says that nothing was found", () => {
  for (const answer of ["SEM ACHADOS", "sem achados.", "**SEM ACHADOS**", "Conferi os arquivos.\nSEM ACHADOS"]) assert.ok(audit.parseReview(answer, []).valid && audit.validAudit(answer), answer);
  for (const answer of ["Não posso declarar SEM ACHADOS sem acesso ao código.", "SEM ACHADOS não se aplica: não li nada.", ""]) assert.ok(!audit.parseReview(answer, []).valid && !audit.validAudit(answer), answer);
});

const role = model => ({ provider: "claude", model });
const people = (id, planner, executor, reviewer) => ({ id, planner: role(planner), executor: role(executor), reviewer: role(reviewer) });
const mission = (raw, state = {}, more = {}) => new ReadinessLoop({ app: {}, projectPath: os.tmpdir(), profiles: [people("a", "p", "e", "s"), people("b", "p", "x", "e")], retryWaits: [], ...more,
  record: { state: { config: config(raw), exhaustedModels: [], items: [], attestations: {}, gates: {}, work: { head: HEAD, workspace: "w" }, usage: { calls: 0, inputTokens: 0, outputTokens: 0, costUSD: 0, unmeasuredCalls: 0 }, ...state },
    elapsed: () => 0, save: async () => {}, decide() {}, phase: async () => {}, evidence: async () => {}, ...more.record } });

test("who edited the result does not review it, even through a fallback profile", async () => {
  const used = [], session = async ({ profile }) => { used.push(profile.planner.model); throw Object.assign(new Error("x"), { code: "PROVIDER_QUOTA_OR_RATE_LIMIT" }); };
  await assert.rejects(mission({}, { editors: ["claude/e"] }, { session }).review(), { code: "INDEPENDENT_REVIEW_UNAVAILABLE" });
  assert.deepEqual(used, ["s"]);
  const answers = async ({ profile, state }) => { if (profile.planner.model === "s") return session({ profile }); state.answer = "SEM ACHADOS"; };
  const other = mission({}, { editors: ["claude/x"] }, { session: answers });
  await other.review();
  assert.deepEqual([other.state.review.valid, other.state.review.reviewer], [true, "claude/e"]);
});

test("money and time end a mission between the stages, not after them", async () => {
  const spent = mission({ budget: { maxCostUSD: 1 } });
  spent.onStage("plan", {});
  spent.onStage("result", { callUsage: { inputTokens: 1, outputTokens: 1, costUSD: 2 } });
  assert.throws(() => spent.onStage("implement", {}), { code: "COST_BUDGET_EXHAUSTED" });
  assert.equal(spent.state.usage.calls, 1);
  const end = Date.now() + 60;
  const late = mission({ budget: { maxDurationMinutes: 1 } }, {}, { record: { elapsed: () => 60000 - (end - Date.now()) },
    session: ({ signal }) => new Promise((_, reject) => { const keep = setInterval(() => {}, 1000); signal.addEventListener("abort", () => { clearInterval(keep); reject(Object.assign(new Error("x"), { code: "SESSION_CANCELLED" })); }); }) });
  await assert.rejects(late.ask("reviewer", "t", () => true), { code: "DURATION_BUDGET_EXHAUSTED" });
});

test("a correction stopped by the mission's money keeps its item in the queue, without a failed attempt", async () => {
  const item = { id: "R1", title: "t", detail: "d", status: "open", attempts: [], source: "audit", severity: "high" };
  const loop = mission({ budget: { maxCostUSD: 1 } }, { items: [item] }, { mode: async ({ onStage }) => {
    onStage("plan", role("p")); onStage("result", { callUsage: { inputTokens: 1, outputTokens: 1, costUSD: 2 } }); onStage("implement", role("e")); } });
  await assert.rejects(loop.resolve(item), { code: "COST_BUDGET_EXHAUSTED" });
  assert.deepEqual([item.status, item.attempts.length], ["open", 0]);
});

test("a stop while the result is being checked still finds the item and its copy", async () => {
  const item = { id: "R1", title: "t", detail: "d", status: "open", attempts: [], source: "audit", severity: "high" };
  const loop = mission({}, { items: [item] }, { mode: async ({ state }) => { state.last = { workspace: "w2", paths: [], planArtifact: {} }; return { decision: "PASS" }; } });
  loop.adopt = async () => { assert.equal(loop.state.inFlight.itemId, "R1"); throw Object.assign(new Error("x"), { code: "SESSION_CANCELLED" }); };
  await assert.rejects(loop.resolve(item), { code: "SESSION_CANCELLED" });
  assert.equal(loop.state.inFlight.itemId, "R1");
  await loop.interrupt(Object.assign(new Error("x"), { code: "SESSION_CANCELLED" }));
  assert.deepEqual([item.status, loop.state.inFlight], ["open", null]);
});

test("going on with a mission reads it again after the questions are answered", async t => {
  const { createRuntimeApplication } = require("../cli/shared-context");
  const { runReadiness } = require("../cli/commands/readiness");
  const { createReadinessMission, readinessOf } = require("../runtime/production-readiness");
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-readiness-reload-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root });
  git("init", "-q"); fs.writeFileSync(path.join(root, "a.txt"), "a\n"); git("add", "."); git("commit", "-qm", "a");
  const app = await createRuntimeApplication(root), profile = people("a", "p", "e", "s");
  const created = await createReadinessMission({ app, projectPath: root, config: config(), profile });
  const loopOptions = { gates: async () => { throw Object.assign(new Error("x"), { code: "TEST_STOP" }); } };
  await runReadiness({ app, projectPath: root, opt: { mission: created.id, values: [] }, route: async () => profile, loadFallback: () => null, ask: async () => "", log() {}, explain: () => 1, controller: new AbortController(), loopOptions,
    approve: async () => { // another terminal spends calls while this one waits for the answer
      const current = await app.getMission(created.id), readiness = structuredClone(readinessOf(current));
      readiness.usage.calls = 7;
      await app.updateMission(created.id, { metadata: { ...current.metadata, readiness } });
      return true;
    } });
  assert.equal(readinessOf(await app.getMission(created.id)).usage.calls, 7);
});

test("a finding that comes back worse blocks, unless a person accepted it", () => {
  const found = severity => ({ area: "qa", files: [], title: "Vaza dados", detail: "visto como " + severity, severity });
  const again = (status, first = "low", then = "high") => {
    const loop = mission(), items = loop.state.items;
    loop.record.addItem = item => { items.push({ id: "R1", attempts: [], ...item }); return items.at(-1); };
    loop.addFinding(found(first), "audit");
    if (status) items[0].status = status;
    loop.addFinding(found(then), "review");
    assert.equal(items.length, 1);
    const ready = config({}, { test: "x" });
    return [items[0].status, items[0].severity, items[0].detail, evaluate({ config: ready, gates: required(ready, "passed"), items, review, head: HEAD }).verdict];
  };
  assert.deepEqual(again(), ["open", "high", "visto como high", "NO_GO"]);
  assert.deepEqual(again("dismissed"), ["open", "high", "visto como high", "NO_GO"]);
  assert.deepEqual(again("resolved", "high"), ["open", "high", "visto como high", "NO_GO"]);
  assert.deepEqual(again("accepted", "medium"), ["accepted", "high", "visto como high", "GO_CONDITIONAL"]);
  assert.deepEqual(again("stuck", "high", "low").slice(0, 2), ["stuck", "high"]);
});

test("what a person decided reaches the reviewer even on the same commit", async () => {
  const asked = [], item = { id: "R1", title: "Sem login", detail: "d", status: "waiting_human", attentionId: "a", source: "audit", severity: "high", attempts: [] };
  const loop = mission({}, { items: [item], review }, { app: { store: { getAttention: async () => ({ status: "resolved", type: "DECISION", decision: "reject", note: "demonstração" }) } },
    session: async ({ task, state }) => { asked.push(task); state.answer = "SEM ACHADOS"; } });
  await loop.applyDecisions(); await loop.review(); await loop.review();
  assert.equal(asked.length, 1); // and only once
  assert.match(asked[0], /demonstração \[sobre: Sem login\]/);
});

test("the audit is done again when its questions change, and when it was cut in the middle", async () => {
  const play = async (raw, state) => {
    const loop = mission(raw, { baseline: {}, ...state }); let audits = 0;
    Object.assign(loop, { recover: async () => {}, round: async () => ({ verdict: "GO" }), ask: async () => { audits++; return "SEM ACHADOS"; } });
    loop.record.phase = async () => {};
    const result = await loop.run();
    assert.equal(result.completed, true);
    return [audits > 0, loop.state.audited];
  };
  const [first, key] = await play({}, { audited: null });
  assert.equal(first, true);
  assert.equal((await play({ budget: { maxRounds: 9 } }, { audited: key }))[0], false);
  assert.equal((await play({ businessRules: ["Frete depois do desconto"] }, { audited: key }))[0], true);
});

test("a provider starts only after its call is on record", async () => {
  let saved; const loop = mission({}, {}, { record: { save: () => new Promise(resolve => { saved = resolve; }) } });
  let ready = false; const waiting = loop.onStage("plan", role("p")).then(() => { ready = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual([loop.state.usage.calls, ready], [1, false]);
  saved(); await waiting;
  const broken = mission({}, {}, { record: { save: async () => { throw new Error("disco cheio"); } } });
  await assert.rejects(broken.onStage("plan", role("p")), /disco cheio/);
  assert.match(fs.readFileSync(path.join(__dirname, "../runtime/interaction/task-session.js"), "utf8"), /await onStage\(stage, \{ provider/);
});

test("a command that changes project files does not decide the other gates", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-gates-dirty-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" });
  git("init", "-q"); git("config", "core.autocrlf", "false");
  const secret = "exports.key = '" + "ghp_" + "a".repeat(36) + "';\n";
  fs.writeFileSync(path.join(root, "config.js"), secret);
  git("add", "."); git("-c", "user.name=x", "-c", "user.email=x@example.invalid", "commit", "-qm", "x");
  const value = config({ gates: { "engineering.unit-tests": { command: "node a.js" }, "produto.regra": { command: "node b.js" } } }), seen = [];
  const verifier = { verify: async () => { seen.push(fs.readFileSync(path.join(root, "config.js"), "utf8") === secret); fs.writeFileSync(path.join(root, "config.js"), "limpo\n"); return { status: "passed", checks: [{ exitCode: 0 }] }; } };
  const results = await runGates({ config: value, workspace: root, head: HEAD, round: 1, verifier });
  assert.equal(results["security.secrets"].status, "failed");
  assert.deepEqual(seen, [true, true]);
});

test("a killed mission leaves what it finds in its copy and goes on in another", async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-aside-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { WorkspaceManager } = require("../runtime/workspaces"), repo = path.join(root, "p");
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: repo, encoding: "utf8", stdio: "pipe" });
  git("init", "-q"); fs.writeFileSync(path.join(repo, "a.txt"), "a\n"); git("add", "."); git("commit", "-qm", "a");
  const manager = new WorkspaceManager({ sessionRootDirectory: path.join(root, "w") }), events = [];
  const make = (work, offered = false) => Object.assign(mission({}, { work }, { manager, offered, onEvent: event => events.push(event.type), record: { projectId: "p" } }), { projectPath: repo });
  const first = make(null); await first.recover();
  const old = first.state.work, notes = path.join(old.workspace, "notas.txt");
  const same = make(old); await same.recover();
  assert.equal(same.state.work.workspace, old.workspace); // nothing to keep: the same copy serves
  fs.writeFileSync(notes, "minhas\n");
  const next = make(old); await next.recover();
  assert.equal(fs.readFileSync(notes, "utf8"), "minhas\n");
  assert.notEqual(next.state.work.workspace, old.workspace);
  assert.deepEqual([next.state.work.head, events], [old.head, ["set-aside"]]);
});

test("a credential file versioned in the project fails the secrets gate, and waits for a person", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-env-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const make = (name, files) => {
    const dir = path.join(root, name); fs.mkdirSync(dir);
    const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" });
    git("init", "-q"); for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), text);
    git("add", "-f", "."); git("-c", "user.name=x", "-c", "user.email=x@example.invalid", "commit", "-qm", "x");
    return dir;
  };
  const copy = make("copia", { "a.js": "1\n" }), key = "KEY=ghp_" + "a".repeat(36) + "\n";
  const gate = async project => (await runGates({ config: config(), workspace: copy, dependencyRoot: project, head: HEAD, round: 1 }))["security.secrets"];
  const failed = await gate(make("vaza", { "a.js": "1\n", ".env": key }));
  assert.deepEqual([failed.status, failed.person], ["failed", true]);
  assert.match(failed.detail, /\.env/); assert.doesNotMatch(failed.detail, /ghp_/);
  assert.equal((await gate(make("limpo", { "a.js": "1\n", ".env": "PORT=1\n" }))).status, "passed");
  const loop = mission({}, { gates: { "security.secrets": failed } });
  loop.record.addItem = item => { loop.state.items.push({ id: "R1", status: "open", attempts: [], ...item }); };
  loop.syncGateItems();
  assert.deepEqual([loop.state.items[0].status, loop.plan()], ["stuck", []]); // no call is spent on what no agent can see
});

test("no gate finds what another command left", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-gates-left-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" });
  git("init", "-q"); fs.writeFileSync(path.join(root, "a.js"), "1\n"); git("add", "."); git("-c", "user.name=x", "-c", "user.email=x@example.invalid", "commit", "-qm", "x");
  const seen = [], left = path.join(root, "dist.txt"), before = git("rev-parse", "HEAD");
  const verifier = { verify: async () => { seen.push(fs.existsSync(left)); fs.writeFileSync(left, "x"); git("add", "."); if (seen.length === 1) git("-c", "user.name=x", "-c", "user.email=x@example.invalid", "commit", "-qm", "gate"); return { status: "passed", checks: [{ exitCode: 0 }] }; } };
  await runGates({ config: config({ gates: { "engineering.unit-tests": { command: "node a.js" }, "produto.regra": { command: "node a.js" } } }), workspace: root, head: HEAD, round: 1, verifier });
  assert.deepEqual(seen, [false, false]);
  assert.deepEqual([git("rev-parse", "HEAD"), git("status", "--porcelain")], [before, ""]);
  assert.throws(() => config({ limits: { parallelGates: 2 } }), /desconhecido/);
});

test("waiting for an account ends with the mission's time", async () => {
  const end = Date.now() + 40, loop = mission({ budget: { maxDurationMinutes: 1 } }, {}, { retryWaits: [30000], record: { elapsed: () => 60000 - (end - Date.now()) } });
  await assert.rejects(loop.withFallback(async () => ({ failure: "ACCOUNT_UNAVAILABLE" })), { code: "DURATION_BUDGET_EXHAUSTED" });
  const stopped = mission({}, {}, { retryWaits: [30000], signal: AbortSignal.timeout(20) });
  await assert.rejects(stopped.withFallback(async () => ({ failure: "ACCOUNT_UNAVAILABLE" })), { code: "SESSION_CANCELLED" });
});

test("an item whose question could not be recorded stays in the queue", async () => {
  const item = { id: "R1", title: "t", detail: "d", status: "open", attempts: [], source: "audit", severity: "high" };
  const loop = mission({}, { items: [item] }, { app: { attention: { add: async () => { throw new Error("disco cheio"); } } }, mode: async ({ askClarification }) => { await askClarification("Qual?"); return { decision: "STOP", reason: "CLARIFICATION_REQUIRED" }; } });
  await assert.rejects(loop.resolve(item), /disco cheio/);
  assert.deepEqual(loop.plan().map(entry => entry.id), ["R1"]);
});

test("a test suite that already failed does not prove the new test", async () => {
  const unit = "engineering.unit-tests", loop = mission({ gates: { [unit]: { command: "node --test" } } }, { gates: { [unit]: { status: "failed" } } }, { gates: async () => { throw new Error("should not run"); } });
  assert.equal(await loop.provesRegression(["test/a.test.js"], HEAD), null);
});

test("the reviewer is asked for every severity that blocks", () => {
  assert.match(audit.reviewTask({ config: config({ severities: { blocking: ["critical", "high", "medium"] } }), items: [] }), /problema novo critical ou high ou medium:/);
});

test("a project that moved before the first correction is examined again; with corrections it stops", async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-moved-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { WorkspaceManager } = require("../runtime/workspaces"), repo = path.join(root, "p");
  fs.mkdirSync(repo);
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: repo, encoding: "utf8", stdio: "pipe" });
  git("init", "-q"); fs.writeFileSync(path.join(repo, "a.txt"), "a\n"); git("add", "."); git("commit", "-qm", "a");
  const manager = new WorkspaceManager({ sessionRootDirectory: path.join(root, "w") });
  const stuck = [{ id: "R1", source: "audit", status: "stuck", attempts: [{}, {}] }, { id: "R2", source: "gate", status: "stuck", attempts: [] }];
  const make = work => Object.assign(mission({}, { work, audited: "x", items: structuredClone(stuck) }, { manager, record: { projectId: "p" } }), { projectPath: repo });
  const first = make(null); await first.recover();
  fs.writeFileSync(path.join(repo, "b.txt"), "b\n"); git("add", "."); git("commit", "-qm", "b");
  await assert.rejects(make({ ...first.state.work, paths: ["a.txt"] }).recover(), { code: "READINESS_PROJECT_CHANGED" });
  const next = make(first.state.work); await next.recover();
  assert.ok(fs.existsSync(path.join(next.state.work.workspace, "b.txt")));
  assert.deepEqual([fs.existsSync(first.state.work.workspace), next.state.audited], [false, null]);
  assert.deepEqual(next.state.items.map(item => item.status), ["disputed", "stuck"]); // the reviewer looks at it again
});

test("without a sandbox a check finds the installed packages, and the project's own ones come from the copy", t => {
  const { linkDependencies } = require("../runtime/verification/session-command");
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-deps-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, "p"), copy = path.join(root, "c"), write = (base, file, text) => { fs.mkdirSync(path.dirname(path.join(base, file)), { recursive: true }); fs.writeFileSync(path.join(base, file), text); };
  for (const [base, text] of [[project, "original"], [copy, "corrigido"]]) { write(base, "package.json", "{}"); write(base, "packages/own/index.js", "module.exports = '" + text + "';\n"); }
  execFileSync("git", ["init", "-q"], { cwd: copy }); execFileSync("git", ["add", "."], { cwd: copy });
  write(project, "node_modules/dep/index.js", "module.exports = 'dep';\n"); write(project, "node_modules/@x/y/index.js", "module.exports = 'y';\n"); write(project, "node_modules/.bin/tool", "x");
  fs.symlinkSync(path.join(project, "packages/own"), path.join(project, "node_modules/own"), "junction");
  for (const [base, text] of [[project, "original"], [copy, "corrigido"]]) write(base, "index.js", "module.exports = '" + text + "';\n");
  fs.symlinkSync(project, path.join(project, "node_modules/raiz"), "junction"); // a project that installs itself
  const cleanup = linkDependencies(project, copy);
  fs.writeFileSync(path.join(copy, "node_modules/.novo"), "x"); // what a tool creates stays in the copy
  const out = execFileSync(process.execPath, ["-p", "[require('dep'), require('@x/y'), require('own'), require('raiz')].join()"], { cwd: copy, encoding: "utf8" }).trim();
  assert.equal(out, "dep,y,corrigido,corrigido");
  assert.ok(fs.existsSync(path.join(copy, "node_modules/.bin/tool")));
  cleanup();
  assert.ok(!fs.existsSync(path.join(copy, "node_modules")));
  assert.deepEqual(fs.readdirSync(path.join(project, "node_modules")).sort(), [".bin", "@x", "dep", "own", "raiz"]);
  assert.ok(fs.existsSync(path.join(project, "node_modules/dep/index.js")) && fs.existsSync(path.join(copy, "packages/own/index.js")));
  linkDependencies(undefined, copy)();
  // Its import would leave the copy, also from inside another package.
  write(project, "node_modules/dep/node_modules/helper/package.json", JSON.stringify({ name: "helper", peerDependencies: { own: "*" } }));
  assert.throws(() => linkDependencies(project, copy), /helper usa own/);
  assert.ok(!fs.existsSync(path.join(copy, "node_modules")));
});

test("without a sandbox, a package linked from elsewhere cannot bring back the original code", t => {
  const { linkDependencies } = require("../runtime/verification/session-command");
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-links-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (file, text) => { const full = path.join(root, file); fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, text); };
  const pack = (dir, dependencies, text) => { write(dir + "/package.json", JSON.stringify({ name: path.basename(dir), dependencies })); write(dir + "/index.js", text); };
  const link = (to, at) => { fs.mkdirSync(path.dirname(path.join(root, at)), { recursive: true }); fs.symlinkSync(path.join(root, to), path.join(root, at), "junction"); };
  const copy = path.join(root, "c"), node = code => execFileSync(process.execPath, ["-p", code], { cwd: copy, encoding: "utf8" }).trim();
  const check = name => { const cleanup = linkDependencies(path.join(root, name), copy); try { return node("require('fora')"); } finally { cleanup(); } };
  for (const [dir, text] of [["direto", "original"], ["indireto", "original"], ["livre", "original"], ["c", "corrigido"]]) pack(dir, {}, "module.exports = '" + text + "';");
  execFileSync("git", ["init", "-q"], { cwd: copy }); execFileSync("git", ["add", "."], { cwd: copy });

  // npm link in both directions: the project uses "fora", and "fora" uses the project.
  pack("x/fora", { direto: "*" }, "module.exports = require('direto');");
  link("x/fora", "direto/node_modules/fora"); link("direto", "x/fora/node_modules/direto");
  assert.throws(() => check("direto"), /fora usa direto/);
  assert.ok(!fs.existsSync(path.join(copy, "node_modules")));
  // The same through another linked package, in a cycle.
  pack("y/fora", { meio: "*" }, "module.exports = require('meio');"); pack("y/meio", { fora: "*", indireto: "*" }, "module.exports = require('indireto');");
  link("y/fora", "indireto/node_modules/fora"); link("y/meio", "y/fora/node_modules/meio"); link("y/fora", "y/meio/node_modules/fora"); link("indireto", "y/meio/node_modules/indireto");
  assert.throws(() => check("indireto"), /meio usa indireto/);
  // A published copy of the project is not the user's code, and a dependency that is not installed loads nothing.
  pack("z/fora", { livre: "*", ausente: "*" }, "module.exports = require('livre');"); pack("z/fora/node_modules/livre", {}, "module.exports = 'publicado';");
  link("z/fora", "livre/node_modules/fora");
  assert.equal(check("livre"), "publicado");
  // Node passes over a folder with nothing to load, left by an old installation, and finds the user's code further up.
  pack("resto", {}, "module.exports = 'original';"); pack("w/a/fora", { resto: "*" }, "module.exports = require('resto');");
  fs.mkdirSync(path.join(root, "w/a/fora/node_modules/resto"), { recursive: true });
  link("resto", "w/node_modules/resto"); link("w/a/fora", "resto/node_modules/fora");
  assert.throws(() => check("resto"), /fora usa resto/);
  write("w/a/fora/node_modules/resto/package.json", "{}");
  assert.throws(() => check("resto"), /fora usa resto/);
});

test("the mission can be read even when the conversation's choices are damaged", t => {
  const { conversationKey, saveSettings } = require("../runtime/interaction/orchestration-settings");
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-status-"))), project = path.join(root, "p"), home = path.join(root, "h");
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(project); fs.mkdirSync(home); execFileSync("git", ["init", "-q"], { cwd: project });
  saveSettings(conversationKey(project, "terminal", ""), { preference: "economy" }, path.join(home, ".orquestrador"));
  const damage = dir => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) entry.isDirectory() ? damage(path.join(dir, entry.name)) : fs.writeFileSync(path.join(dir, entry.name), "{"); };
  damage(home);
  const run = (...args) => require("node:child_process").spawnSync(process.execPath, [path.join(__dirname, "../bin/orquestrador-maestro.js"), "orchestrate", ...args], { cwd: project, encoding: "utf8", input: "", env: { ...process.env, MAESTRO_HOME: home, HOME: home, USERPROFILE: home } });
  assert.match(run("ola").stdout, /Escolhas inválidas/); // the damage is real
  assert.match(run("--skill", "production-readiness-loop", "--status").stdout, /Nenhuma missão de prontidão/);
});

test("an executor without an account does not rule out the planner it shares with another profile", async () => {
  const { runMode } = require("../runtime/interaction/session-modes");
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-seat-")));
  try {
    const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root });
    git("init", "-q"); fs.writeFileSync(path.join(root, "a.txt"), "a\n"); git("add", "."); git("commit", "-qm", "a");
    const asked = [], accounts = { resolve: async ref => { asked.push(ref); if (ref !== "claude:p") throw Object.assign(new Error("x"), { code: "ACCOUNT_NOT_FOUND" }); return { provider: "claude", profile: "p" }; } };
    const profiles = ["um", "dois"].map(name => ({ id: name, review: "always", planner: { ...role("claude-opus-5-6"), account: "claude:p" }, executor: { ...role("claude-haiku-5-5"), account: "claude:" + name }, reviewer: role("claude-sonnet-5-6") }));
    const { ClaudeAdapter } = require("../runtime/providers/claude-adapter");
    const adapter = new ClaudeAdapter(); adapter.detect = async () => ({ installed: true, version: "2.1.0" });
    const item = { id: "R1", title: "t", detail: "d", status: "open", attempts: [], source: "audit", severity: "high" };
    const loop = Object.assign(mission({}, { items: [item] }, { mode: runMode, accounts, app: { providers: new Map([["claude", adapter]]) } }), { profiles, projectPath: root });
    await assert.rejects(loop.resolve(item), { code: "READINESS_PROVIDERS_EXHAUSTED" });
    assert.deepEqual(asked.filter(ref => ref !== "claude:p"), ["claude:um", "claude:dois"]);
    assert.deepEqual(loop.state.exhaustedModels, ["claude/claude-haiku-5-5 @claude:um", "claude/claude-haiku-5-5 @claude:dois"]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
