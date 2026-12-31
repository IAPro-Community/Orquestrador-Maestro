"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { ClaudeAdapter } = require("../runtime/providers/claude-adapter");
const { supportsModelLock } = require("../runtime/providers/model-lock");

// Event shapes captured from a real `claude --print --output-format stream-json --verbose` run
// (Claude Code 2.1.x), with identifiers replaced.
const lines = events => events.map(e => JSON.stringify(e)).join("\n");
const hook = { type: "system", subtype: "hook_started", hook_name: "SessionStart" };
const init = model => ({ type: "system", subtype: "init", model, session_id: "s" });
const assistant = model => ({ type: "assistant", message: { model, role: "assistant", content: [{ type: "text", text: "ok" }] } });
const result = (usageModels, extra = {}) => ({ type: "result", subtype: "success", is_error: false,
  usage: { input_tokens: 2, output_tokens: 4 }, modelUsage: Object.fromEntries(usageModels.map(m => [m, {}])), ...extra });
const adapter = new ClaudeAdapter();
const lock = (model, events, extra = {}) => adapter.observeModelLock(model, { stdout: lines(events), ...extra });

test("full model ID verified from init, assistant messages and modelUsage", () => {
  const verdict = lock("claude-haiku-5-5", [hook, init("claude-haiku-5-5"), assistant("claude-haiku-5-5"), result(["claude-haiku-5-5"])]);
  assert.equal(verdict.verified, true);
  assert.deepEqual(verdict.observed, ["claude-haiku-5-5"]);
});
test("aliases and non-claude IDs are refused before any run", () => {
  for (const model of ["haiku", "opus", "default", "gpt-6-luna", "claude-", "claude-x y"]) {
    assert.equal(supportsModelLock(adapter, model), false, model);
  }
  assert.equal(supportsModelLock(adapter, "claude-haiku-5-5"), true);
});
test("a different model anywhere is a mismatch (init, assistant or modelUsage)", () => {
  for (const events of [
    [init("claude-opus-5-5"), assistant("claude-haiku-5-5"), result(["claude-haiku-5-5"])],
    [init("claude-haiku-5-5"), assistant("claude-opus-5-5"), result(["claude-haiku-5-5"])],
    [init("claude-haiku-5-5"), assistant("claude-haiku-5-5"), result(["claude-haiku-5-5", "claude-opus-5-5"])]
  ]) assert.equal(lock("claude-haiku-5-5", events).code, "MODEL_LOCK_MISMATCH");
});
test("missing pieces, failures and truncation are never verified", () => {
  const ok = [init("claude-haiku-5-5"), assistant("claude-haiku-5-5"), result(["claude-haiku-5-5"])];
  assert.equal(lock("claude-haiku-5-5", ok.slice(1)).code, "MODEL_LOCK_UNVERIFIED");               // no init
  assert.equal(lock("claude-haiku-5-5", [ok[0], ok[2]]).code, "MODEL_LOCK_UNVERIFIED");           // no assistant
  assert.equal(lock("claude-haiku-5-5", ok.slice(0, 2)).code, "MODEL_LOCK_UNVERIFIED");           // no result
  assert.equal(lock("claude-haiku-5-5", [...ok.slice(0, 2), result(["claude-haiku-5-5"], { is_error: true })]).code, "PROVIDER_REPORTED_ERROR");
  assert.equal(lock("claude-haiku-5-5", ok, { stdoutTruncated: true }).code, "MODEL_LOCK_UNVERIFIED");
  assert.equal(lock("claude-haiku-5-5", [init("claude-haiku-5-5"), assistant("<synthetic>"), result(["claude-haiku-5-5"])]).code, "MODEL_LOCK_UNVERIFIED");
});
test("model named only in assistant text is not evidence", () => {
  const text = { type: "assistant", message: { model: "claude-haiku-5-5", content: [{ type: "text", text: "I am claude-opus-5-5" }] } };
  assert.equal(lock("claude-opus-5-5", [init("claude-haiku-5-5"), text, result(["claude-haiku-5-5"])]).code, "MODEL_LOCK_MISMATCH");
});

test("session policy args: planner read-only, executor limited to the approved files, shell/web/subagents denied", () => {
  const { sessionPolicyArgs } = require("../runtime/providers/claude-adapter");
  const plan = sessionPolicyArgs({ sessionStage: "plan" });
  assert.ok(plan.includes("--allowedTools=Read,Glob,Grep"));
  assert.match(plan.find(a => a.startsWith("--disallowedTools=")), /Bash.*Edit.*Write|Edit.*Write.*Bash|Bash,Task,WebFetch,WebSearch,NotebookEdit,Edit,Write/);
  assert.equal(plan[plan.indexOf("--max-turns") + 1], "8");
  const impl = sessionPolicyArgs({ sessionStage: "implement", sessionAllowedPaths: ["form.js", "src/a-b/c.test.ts"], maxTurns: 5 });
  assert.ok(impl.includes("--allowedTools=Read,Glob,Grep,Edit(form.js),Write(form.js),Edit(src/a-b/c.test.ts),Write(src/a-b/c.test.ts)"));
  assert.equal(impl[impl.indexOf("--max-turns") + 1], "5");
  assert.match(impl.find(a => a.startsWith("--disallowedTools=")), /Bash/);
  assert.ok(!impl.includes("--dangerously-skip-permissions"));
  for (const bad of [[], ["../x"], ["/etc/passwd"], ["a,b"], ["a)"], ["a b"], ["*"], ["x/../y"]]) {
    assert.throws(() => sessionPolicyArgs({ sessionStage: "implement", sessionAllowedPaths: bad }), { code: "CLAUDE_SCOPE_UNSAFE" }, JSON.stringify(bad));
  }
  assert.deepEqual(sessionPolicyArgs({}), []);
});

test("Claude sessions isolate file tools from inherited permissions, hooks and MCP servers", () => {
  const { sessionPolicyArgs } = require("../runtime/providers/claude-adapter");
  for (const sessionStage of ["plan", "implement", "review"]) {
    const args = sessionPolicyArgs({ sessionStage, sessionAllowedPaths: ["form.js"] });
    for (const flag of ["--restricted", "--safe-mode", "--strict-mcp-config"]) assert.ok(args.includes(flag), flag);
    assert.equal(args.find(arg => arg.startsWith("--tools=")), sessionStage === "implement"
      ? "--tools=Read,Glob,Grep,Edit,Write" : "--tools=Read,Glob,Grep");
    assert.ok(!args.includes("--add-dir"));
  }
});

test("tool major version is read from real CLI banners, including the v-prefixed OpenCode one", () => {
  const { toolMajor } = require("../runtime/providers/model-lock");
  const cases = { "2.4.6": 2, "v2.4.6": 2, "opencode v2.4.6": 2, "opencode 1.9.0": 1, "1.9.0\n": 1, "OpenCode (v1.2.3)": 1,
    "": NaN, "opencode": NaN, "x12.3.4": NaN, "2.4": NaN, "1.2.3.4": NaN };
  for (const [banner, expected] of Object.entries(cases)) assert.ok(Object.is(toolMajor(banner), expected), JSON.stringify(banner) + " → " + toolMajor(banner));
});

test("Claude requires the identity at initialization, every real assistant and final usage", () => {
  const id = "claude-haiku-5-5";
  for (const events of [
    [init(undefined), assistant(id), result([id])],
    [init(id), assistant(id), result([])],
    [init(id), assistant(id), result([], { modelUsage: undefined })],
    [init(id), assistant(id), result([id], { session_id: "different" })]
  ]) assert.equal(lock(id, events).code, "MODEL_LOCK_UNVERIFIED");
});

test("Claude model lock requires a session identity anchor", () => {
  const id = "claude-haiku-5-5";
  const verdict = lock(id, [
    { type: "system", subtype: "init", model: id },
    { type: "assistant", message: { model: id, role: "assistant", content: [] } },
    { type: "result", subtype: "success", is_error: false, modelUsage: { [id]: {} } }
  ]);
  assert.equal(verdict.verified, false);
  assert.equal(verdict.code, "MODEL_LOCK_UNVERIFIED");
});

test("adapters without resume fail closed on session resume requests", async () => {
  const { CodexAdapter } = require("../runtime/providers/codex-adapter");
  const { AgyAdapter } = require("../runtime/providers/agy-adapter");
  for (const candidate of [adapter, new CodexAdapter(), new AgyAdapter()]) {
    await assert.rejects(candidate.execute({ prompt: "x", sessionId: "s1", workspacePath: process.cwd() }), { code: "SESSION_RESUME_UNSUPPORTED" });
    await assert.rejects(candidate.execute({ prompt: "x", continue: true, workspacePath: process.cwd() }), { code: "SESSION_RESUME_UNSUPPORTED" });
  }
});

test("a long session keeps its whole event stream; other runs keep the smaller limit and token deltas", async t => {
  const { startProcess } = require("../runtime/providers/process-execution");
  const code = "process.stdout.write('first\\n' + 'x'.repeat(2 * 1024 * 1024) + '\\nlast')";
  const run = request => startProcess({ executable: process.execPath, args: ["-e", code], request: { prompt: "p", ...request }, providerId: "claude" }).result;
  const long = await run({ sessionStage: "implement" });
  assert.equal(long.stdoutTruncated, false);
  assert.ok(long.stdout.startsWith("first\n") && long.stdout.endsWith("last"));
  const ordinary = await run({});
  assert.equal(ordinary.stdoutTruncated, true);
  assert.equal(ordinary.stdout.length, 512 * 1024);
  const echo = new (require("../runtime/providers/claude-adapter").ClaudeAdapter)({ executable: process.execPath, commandPrefixArgs: ["-p", "process.argv.join(' ')", "--"] });
  for (const [stage, partial] of [["plan", false], [undefined, true]]) {
    const { stdout } = await (await echo.execute({ prompt: "p", sessionStage: stage })).result;
    assert.match(stdout, /--output-format stream-json/);
    assert.equal(stdout.includes("--include-partial-messages"), partial);
  }
});
