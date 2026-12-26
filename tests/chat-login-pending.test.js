"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { findLogin, mountLogin, collectLogin, dropLogin } = require("../runtime/interaction/chat-login");
const conversation = require("../runtime/interaction/conversation");
const root = path.resolve(__dirname, "..");
const SKIP = { skip: process.platform === "win32", timeout: 60000 };

function temp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "maestro-login-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const codex = { auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: "i1", access_token: "a1", refresh_token: "r1", account_id: "me" }, last_refresh: "1" };
const renewed = { ...codex, tokens: { ...codex.tokens, id_token: "i2", access_token: "a2", refresh_token: "r2" }, last_refresh: "2" };

function login(t, value = codex) {
  const home = temp(t), file = path.join(home, ".codex/auth.json"), loc = { dir: path.join(home, "chat") };
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
  fs.mkdirSync(loc.dir);
  mountLogin(loc, file);
  const inChat = next => fs.writeFileSync(path.join(loc.dir, "login/upper/auth.json"), typeof next === "string" ? next : JSON.stringify(next));
  return { file, loc, inChat, host: () => JSON.parse(fs.readFileSync(file, "utf8")) };
}

test("tokens renewed inside the chat return to the host and the temporary copy is removed", SKIP, t => {
  const l = login(t);
  l.inChat(renewed);
  assert.equal(collectLogin(l.loc), "saved");
  assert.deepEqual(l.host(), renewed);
  assert.equal(fs.statSync(l.file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(l.file)), ["auth.json"]);
  assert.deepEqual(fs.readdirSync(l.loc.dir), []);
  assert.equal(collectLogin(l.loc), "unchanged");
});

test("only token values are copied: keys, entries, other accounts and damaged files stay out", SKIP, t => {
  const planted = login(t);
  planted.inChat({ ...renewed, OPENAI_API_KEY: "planted", auth_mode: "apikey", extra: { token: "x" } });
  assert.equal(collectLogin(planted.loc), "saved");
  assert.deepEqual(planted.host(), renewed);
  for (const [value, result] of [[{ ...renewed, tokens: { ...renewed.tokens, account_id: "other" } }, "refused"], ["{", "refused"],
    [{ ...codex, OPENAI_API_KEY: "planted" }, "unchanged"], [{}, "unchanged"]]) {
    const l = login(t);
    l.inChat(value);
    assert.equal(collectLogin(l.loc), result);
    assert.deepEqual(l.host(), codex);
  }
  const newer = login(t);
  newer.inChat(renewed);
  fs.writeFileSync(newer.file, JSON.stringify({ ...codex, last_refresh: "3" }));
  assert.equal(collectLogin(newer.loc), "unchanged");
  assert.equal(newer.host().last_refresh, "3");
});

test("tokens whose account cannot be proven are never saved without the user's confirmation", SKIP, t => {
  const claude = { claudeAiOauth: { accessToken: "a1", refreshToken: "r1", expiresAt: 1, subscriptionType: "max" } };
  const other = { claudeAiOauth: { accessToken: "a2", refreshToken: "r2", expiresAt: 2, subscriptionType: "pro" } };
  const { account_id: _id, ...anonymous } = renewed.tokens;
  const named = { claudeAiOauth: { ...other.claudeAiOauth, accountUuid: "someone" } };
  for (const [before, after] of [[claude, other], [codex, { ...renewed, tokens: anonymous }], [claude, named]]) {
    const l = login(t, before);
    l.inChat(after);
    assert.equal(collectLogin(l.loc), "unproven");
    assert.deepEqual(l.host(), before);
    assert.equal(collectLogin(l.loc), "unproven", "the tokens wait for the answer");
    dropLogin(l.loc);
    assert.equal(collectLogin(l.loc), "unchanged");
    assert.deepEqual(l.host(), before);
  }
  const confirmed = login(t, claude);
  confirmed.inChat(other);
  assert.equal(collectLogin(confirmed.loc, { accept: true }), "saved");
  assert.equal(confirmed.host().claudeAiOauth.refreshToken, "r2");
  // An unchanged refresh token proves the account; a different identifier is refused even with confirmation.
  const same = login(t, claude);
  same.inChat({ claudeAiOauth: { ...claude.claudeAiOauth, accessToken: "a3" } });
  assert.equal(collectLogin(same.loc), "saved");
  const switched = login(t);
  switched.inChat({ ...renewed, tokens: { ...renewed.tokens, account_id: "other" } });
  assert.equal(collectLogin(switched.loc, { accept: true }), "refused");
  assert.deepEqual(switched.host(), codex);
});

test("each client's login is found in its own folder, including a Nexus profile", SKIP, async t => {
  const home = temp(t);
  const files = { claude: ".claude/.credentials.json", codex: ".codex/auth.json", opencode: ".local/share/opencode/auth.json" };
  for (const [provider, name] of Object.entries(files)) {
    assert.equal(await findLogin(provider, null, { env: { HOME: home } }), null);
    fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true });
    fs.writeFileSync(path.join(home, name), "{}");
    assert.equal(await findLogin(provider, null, { env: { HOME: home } }), path.join(home, name));
    const nexus = { isolation: async () => ({ HOME: home }) };
    assert.equal(await findLogin(provider, { provider, profile: "p" }, { env: { HOME: "/none" }, nexus }), path.join(home, name));
    assert.equal(await findLogin(provider, { provider, profile: "p" }, { env: { HOME: home }, nexus: { isolation: async () => ({}) } }), null);
  }
});

test("a client that replaces its credential file inside the sandbox stays logged in on the host", {
  skip: process.env.MAESTRO_CHAT_E2E !== "1" ? "requires Linux bubblewrap with overlay, set MAESTRO_CHAT_E2E=1" : false
}, t => {
  const { sandbox } = require("../runtime/interaction/chat-host");
  const home = temp(t), saved = process.env;
  const loc = { project: path.join(home, "project"), dir: path.join(home, "m/chat"), tree: path.join(home, "m/chat/tree") };
  for (const dir of [loc.project, path.join(loc.tree, ".git"), path.join(home, ".codex")]) fs.mkdirSync(dir, { recursive: true });
  const file = path.join(home, ".codex/auth.json");
  fs.writeFileSync(file, JSON.stringify(codex));
  fs.writeFileSync(path.join(home, ".codex/config.toml"), "original");
  process.env = { ...saved, HOME: home, NEXUS_REAL_HOME: home };
  t.after(() => { process.env = saved; });
  const code = "const fs=require('fs'),d=process.env.HOME+'/.codex/';fs.writeFileSync(d+'t'," + JSON.stringify(JSON.stringify(renewed)) +
    ");fs.renameSync(d+'t',d+'auth.json');fs.writeFileSync(d+'config.toml','changed');if(fs.readdirSync(" + JSON.stringify(loc.dir) + ").join()!=='tree')process.exit(9)";
  const result = sandbox(loc, { executable: process.execPath, args: ["-e", code] }, { capture: true, login: file });
  assert.equal(result.ok, true, result.diagnostic);
  assert.equal(collectLogin(loc), "saved");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), renewed);
  assert.equal(fs.readFileSync(path.join(home, ".codex/config.toml"), "utf8"), "original");
});

function brokenProject(t, key = null) {
  const dir = temp(t), project = path.join(dir, "project");
  fs.mkdirSync(project);
  const git = (...args) => { const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args], { cwd: project, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  git("init", "-q"); git("commit", "--allow-empty", "-qm", "init");
  const branch = "maestro-session-00000000-0000-0000-0000-000000000001", workspace = path.join(dir, branch.slice(8));
  git("worktree", "add", "-q", "-b", branch, workspace);
  const history = conversation.forConversation(key);
  history.setPending(project, { workspace, branch, paths: ["a"], sessions: [], origin: git("rev-parse", "HEAD") });
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, MAESTRO_HOME: dir };
  delete env.NEXUS_REAL_HOME;
  return { project, workspace, branch, git, history, env };
}

test("a pending record whose worktree is gone is shown and can be set aside without deleting anything else", SKIP, t => {
  const p = brokenProject(t);
  const catalog = (...args) => { const r = spawnSync(process.execPath, [path.join(root, "cli/extensions/omp/catalog.cjs"), ...args], { cwd: p.project, env: p.env, encoding: "utf8" }); return JSON.parse(r.stdout.trim().split("\n").at(-1)); };
  assert.deepEqual(catalog("state").pending, { failed: false, files: ["a"] });
  assert.equal(catalog("set-aside-pending").error.code, "PENDING_VALID");
  p.git("worktree", "remove", "--force", p.workspace);
  assert.deepEqual(catalog("state").pending, { invalid: true, files: [], workspace: p.workspace });
  assert.deepEqual(catalog("set-aside-pending"), { ok: true });
  assert.equal(catalog("state").pending, null);
  assert.ok(p.git("branch", "--list", p.branch));
  assert.equal(fs.readdirSync(path.join(p.project, ".orquestrador/runtime")).filter(name => /^pending\.invalid-\d+\.json$/.test(name)).length, 1);
});

test("orchestrate --review offers to set the invalid record aside and does nothing without consent", SKIP, t => {
  const { conversationKey } = require("../runtime/interaction/orchestration-settings");
  const first = brokenProject(t);
  const key = conversationKey(first.project, "terminal", "");
  first.history.setPending(first.project, null);
  const p = { ...first, history: conversation.forConversation(key) };
  p.history.setPending(p.project, { workspace: p.workspace, branch: "x", paths: [], sessions: [], origin: "0".repeat(40) });
  const run = (args, input) => spawnSync(process.execPath, [path.join(root, "bin/maestro-cli.js"), "orchestrate", ...args], { cwd: p.project, env: p.env, input, encoding: "utf8" });
  assert.match(run(["Pedido"], "sim\n").stdout, /Registro pendente inválido|SESSION_INVALID_PENDING/);
  assert.equal(run(["--review"], "\n").status, 1);
  assert.ok(p.history.brokenPending(p.project));
  const done = run(["--review"], "sim\n");
  assert.equal(done.status, 0, done.stdout + done.stderr);
  assert.equal(p.history.brokenPending(p.project), null);
  assert.equal(fs.existsSync(p.workspace), true);
});

test("the menu explains the invalid record and sets it aside only when confirmed", async () => {
  const { openMenu } = await import("../cli/extensions/omp/menu.mjs");
  for (const [answer, expected] of [["Retirar o registro", [["set-aside-pending"]]], ["Manter", []]]) {
    const calls = [];
    const current = { planner: "claude/a", executor: "claude/b" };
    await openMenu({ key: "k", ctx: { ui: { select: async title => title.startsWith("Maestro") ? "Registro pendente inválido" : answer } },
      catalog: async args => { calls.push(args); return {}; }, actions: { notify() {}, refresh() {}, review: () => assert.fail("review must not open") },
      state: async () => ({ active: { mode: "maestro" }, profiles: [], current, pending: { invalid: true, files: [], workspace: "/w" } }) });
    assert.deepEqual(calls, expected);
  }
});
