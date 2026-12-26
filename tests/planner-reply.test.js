"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixture } = require("./fixtures/interactive-session/setup");
const { parsePlannerReply } = require("../runtime/interaction/task-session");
const { openUi } = require("./fixtures/omp-ui");
const O = { skip: process.platform === "win32", timeout: 60000 };
const reply = value => JSON.stringify({ type: "result", subtype: "success", is_error: false, result: typeof value === "string" ? value : JSON.stringify(value) });

test("planner replies: useful ones are accepted, unsafe ones are not", O, t => {
  const f = fixture(); t.after(f.cleanup);
  const parse = (value, task = "corrigir") => parsePlannerReply(reply(value), f.root, { task });
  const ok = { objective: "x", files: ["form.js"] };
  assert.deepEqual(parse(ok).plan.files, ["form.js"]);
  assert.equal(parse({ ...ok, constraints: Array(30).fill("y".repeat(450)), acceptanceCriteria: "uma frase" }).plan.constraints.length, 12);
  assert.equal(parse("Já está assim.").answer, "Já está assim.");
  assert.deepEqual(parse("Claro:\n```json\n" + JSON.stringify(ok) + "\n```").plan.files, ["form.js"]);
  assert.deepEqual(parse({ objective: "x", files: ["form.js", "src/novo.js"] }).plan.create, ["src/novo.js"], "a new file in the wrong list is still a new file");
  assert.deepEqual(parse({ ...ok, tests: ["test/form.test.js"] }).plan.files, ["form.js"], "tests are dropped unless the user mentioned them");
  assert.deepEqual(parse({ ...ok, tests: ["test/form.test.js"] }, "ajuste os testes").plan.tests, ["test/form.test.js"]);
  for (const files of [["../fora.js"], ["/etc/passwd"], [".env"], [".git/config"], ["secrets/x.js"], []]) assert.throws(() => parse({ objective: "x", files }), { code: "PLAN_INVALID" }, files.join());
  assert.throws(() => parse({ objective: "x", files: ["package.json"] }, "ajuste os testes"), { code: "PLAN_INVALID" }, "configuration is never editable");
  assert.throws(() => parse("{ quebrado"), { code: "PLAN_INVALID" });
  assert.throws(() => parse({ objective: "x", steps: Array(6).fill(ok) }), { code: "PLAN_INVALID" });
});
test("a malformed plan is corrected once; prose is shown as an answer", O, async t => {
  const s = await openUi(t, { scenario: "claude-bad-plan" });
  await s.say("corrigir cadastro", "Sim", "Aplicar");
  assert.deepEqual(s.calls(), ["plan", "plan", "implement"]);
  assert.match(s.prompts(), /resposta anterior foi recusada: A resposta não é um JSON válido/);
  const prose = await openUi(t, { scenario: "claude-prose" });
  await prose.say("corrigir cadastro", "Sim");
  assert.match(prose.last(), /já faz isso/);
  assert.deepEqual(prose.calls(), ["plan"]);
});
