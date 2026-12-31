"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createNexusAccounts, parseAccountRef, wrapWithAccount } = require("../runtime/accounts/nexus");
const { startProcess } = require("../runtime/providers/process-execution");

// Synthetic accounts: identifying fields exist only to prove they are dropped.
const ACCOUNTS = [
  { provider_id: "claude", profile_id: "work", authenticated: true, account: "person@example.invalid",
    account_scope: { account_id: "acct-secret" }, eligibility: { eligible: true, reason: "" } },
  { provider_id: "claude", profile_id: "empty", authenticated: true, eligibility: { eligible: false, reason: "EXHAUSTED" } },
  { provider_id: "codex", profile_id: "nologin", authenticated: false, eligibility: { eligible: false, reason: "AUTH" } },
  { provider_id: "opencode", profile_id: "local", authenticated: true, eligibility: { eligible: true } }
];

function fakeNexus(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-nexus-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const trace = path.join(dir, "trace.jsonl");
  const bin = path.join(dir, "nexus");
  fs.writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(trace)}, JSON.stringify({ args, pid: process.pid }) + "\\n");
if (args[0] === "version") { console.log("IAPro Nexus 1.4.0 (linux/amd64)"); process.exit(0); }
if (args.join(" ") === "accounts list --json") { console.log(${JSON.stringify(JSON.stringify(ACCOUNTS))}); process.exit(0); }
if (args[0] === "explain") { console.log(JSON.stringify({ selected_profile: { provider: args[1], name: args[1] === "claude" ? "work" : "balance" } })); process.exit(0); }
if (/^[a-z]+:/.test(args[0]) && args[1] === "--") {
  const native = args.slice(2);
  if (native.includes("--hang")) {
    const child = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    fs.writeFileSync(${JSON.stringify(path.join(dir, "grandchild.pid"))}, String(child.pid));
    setInterval(() => {}, 1000);
  } else { console.log(JSON.stringify({ via: args[0], native })); }
} else process.exit(64);
`, { mode: 0o700 });
  return { bin, dir, trace: () => fs.readFileSync(trace, "utf8").trim().split("\n").map(line => JSON.parse(line)) };
}

test("account refs: explicit, balance and invalid", () => {
  assert.deepEqual({ ...parseAccountRef("claude:work") }, { provider: "claude", profile: "work", balanced: false });
  assert.equal(parseAccountRef("codex:balance").balanced, true);
  for (const bad of ["claude", "unknown:x", "claude:", "claude:../x", "claude:a b", 7]) {
    assert.throws(() => parseAccountRef(bad), { code: "ACCOUNT_REF_INVALID" });
  }
});

test("absent Nexus is reported, not thrown", async () => {
  const accounts = createNexusAccounts({ env: { MAESTRO_NEXUS_BIN: path.join(os.tmpdir(), "no-such-nexus-bin") } });
  assert.deepEqual({ ...await accounts.detect() }, { installed: false, version: null });
  await assert.rejects(accounts.list(), { code: "NEXUS_NOT_INSTALLED" });
});

test("listing drops identifying fields", { skip: process.platform === "win32" }, async t => {
  const nexus = fakeNexus(t);
  const accounts = createNexusAccounts({ env: { MAESTRO_NEXUS_BIN: nexus.bin } });
  assert.deepEqual({ ...await accounts.detect() }, { installed: true, version: "1.4.0" });
  const list = await accounts.list();
  assert.equal(list.length, 4);
  assert.doesNotMatch(JSON.stringify(list), /example\.invalid|acct-secret/);
  assert.deepEqual(Object.keys(list[0]).sort(), ["authenticated", "eligible", "profile", "provider", "reason"]);
});

test("resolve: explicit ok, exhausted/no-login/missing/mismatch blocked, balance pinned to Nexus pick", { skip: process.platform === "win32" }, async t => {
  const nexus = fakeNexus(t);
  const accounts = createNexusAccounts({ env: { MAESTRO_NEXUS_BIN: nexus.bin } });
  const work = await accounts.resolve("claude:work", { expectedProvider: "claude" });
  assert.equal(work.profile, "work");
  assert.equal(work.balanced, false);
  await assert.rejects(accounts.resolve("claude:empty"), { code: "ACCOUNT_EXHAUSTED" });
  await assert.rejects(accounts.resolve("codex:nologin"), { code: "ACCOUNT_AUTH_REQUIRED" });
  await assert.rejects(accounts.resolve("claude:ghost"), { code: "ACCOUNT_NOT_FOUND" });
  await assert.rejects(accounts.resolve("claude:work", { expectedProvider: "opencode" }), { code: "ACCOUNT_PROVIDER_MISMATCH" });
  const balanced = await accounts.resolve("claude:balance");
  assert.equal(balanced.profile, "work");
  assert.equal(balanced.requested, "claude:balance");
  // Nexus answering with no concrete profile must not fall through to an implicit choice.
  await assert.rejects(accounts.resolve("codex:balance"), { code: "ACCOUNT_UNAVAILABLE" });
});

test("wrap requires a resolved account for the same provider", () => {
  const account = { via: "nexus", bin: "nexus", provider: "claude", profile: "work" };
  assert.deepEqual(wrapWithAccount({ executable: "claude", args: ["--print"], providerId: "claude", account }),
    { executable: "nexus", args: ["claude:work", "--", "--print"] });
  assert.deepEqual(wrapWithAccount({ executable: "claude", args: ["--print"], providerId: "claude" }),
    { executable: "claude", args: ["--print"] });
  assert.throws(() => wrapWithAccount({ executable: "x", args: [], providerId: "codex", account }), { code: "ACCOUNT_PROVIDER_MISMATCH" });
  assert.throws(() => wrapWithAccount({ executable: "x", args: [], providerId: "claude", account: { ...account, profile: "balance" } }), { code: "ACCOUNT_UNRESOLVED" });
});

test("provider spawn runs through Nexus with native args after --", { skip: process.platform === "win32" }, async t => {
  const nexus = fakeNexus(t);
  const account = { via: "nexus", bin: nexus.bin, provider: "opencode", profile: "local" };
  const run = startProcess({ executable: "opencode", args: ["run", "--model", "opencode/x"], providerId: "opencode",
    request: { prompt: "PROMPT", workspacePath: nexus.dir, account } });
  const result = await run.result;
  assert.equal(result.exitCode, 0);
  assert.deepEqual(JSON.parse(result.stdout), { via: "opencode:local", native: ["run", "--model", "opencode/x", "PROMPT"] });
});

test("cancel terminates Nexus and the harness grandchild", { skip: process.platform === "win32" }, async t => {
  const nexus = fakeNexus(t);
  const account = { via: "nexus", bin: nexus.bin, provider: "claude", profile: "work" };
  const run = startProcess({ executable: "claude", args: ["--hang"], providerId: "claude",
    request: { prompt: "PROMPT", workspacePath: nexus.dir, account } });
  const pidFile = path.join(nexus.dir, "grandchild.pid");
  for (let i = 0; i < 80 && !fs.existsSync(pidFile); i++) await new Promise(r => setTimeout(r, 50));
  const grandchild = Number(fs.readFileSync(pidFile, "utf8"));
  run.cancel();
  await run.result;
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 60 && alive(grandchild); i++) await new Promise(r => setTimeout(r, 50));
  assert.equal(alive(grandchild), false, "harness grandchild survived cancel");
});

test("banner filter drops Nexus identity lines even when split across chunks, keeps provider stderr", () => {
  const { createBannerFilter } = require("../runtime/accounts/nexus");
  const filter = createBannerFilter();
  let out = "";
  for (const piece of ["⚡ [nexus] iniciando cl", "aude…\n⚡ [nexus] Using profile: claude:w (a@b.invalid; q)\nreal warn", "ing\nlast line without newline"]) out += filter.push(piece);
  out += filter.flush();
  assert.equal(out, "real warning\nlast line without newline");
  const lone = createBannerFilter();
  assert.equal(lone.push("⚡ [nexus] unterminated banner") + lone.flush(), "");
  assert.doesNotMatch(out, /a@b|nexus/);
});

test("unknown quota is not exhaustion: the named account is used; real blocks still block", async () => {
  const list = reason => [{ provider_id: "claude", profile_id: "work", authenticated: true, eligibility: { eligible: false, reason } }];
  const accounts = reason => createNexusAccounts({ env: {}, run: async () => ({ ok: true, stdout: JSON.stringify(list(reason)) }) });
  assert.equal((await accounts("UNKNOWN_QUOTA").resolve("claude:work")).profile, "work");
  await assert.rejects(accounts("EXHAUSTED").resolve("claude:work"), { code: "ACCOUNT_EXHAUSTED" });
  await assert.rejects(accounts("DISABLED").resolve("claude:work"), { code: "ACCOUNT_UNAVAILABLE" });
});
