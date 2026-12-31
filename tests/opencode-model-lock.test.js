"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { OpenCodeAdapter } = require("../runtime/providers/opencode-adapter");

test("OpenCode exports evidence through the same Nexus account and never falls back to the host", { skip: process.platform === "win32" }, async t => {
  const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-open-"));
  t.after(() => fs.rmSync(workspacePath, { recursive: true, force: true }));
  const bin = path.join(workspacePath, "nexus");
  fs.writeFileSync(bin, `#!/usr/bin/env node
    const args = process.argv.slice(2);
    if (args.join(" ") !== "opencode:one -- session export ses_fixture --sanitize --standalone") process.exit(1);
    console.log(JSON.stringify({ info: { id:"ses_fixture", outcome:"succeeded" },
      messages:[{ type:"assistant", model:{ id:"local", providerID:"test" }}] }));
  `, { mode: 0o700 });
  const adapter = new OpenCodeAdapter({ executable: path.join(workspacePath, "native-unavailable") });
  const result = { exitCode: 0, stdout: JSON.stringify({ type:"step_finish", sessionID:"ses_fixture" }) };
  const account = { via: "nexus", provider: "opencode", profile: "one", bin };
  const check = (profile, requested = "test/local") => adapter.observeModelLock(requested, result,
    { workspacePath, toolMajor: 2, account: { ...account, profile } });
  const good = await check("one");
  assert.equal(good.verified, true);
  assert.equal(good.source, "sanitized-session-metadata");
  assert.equal((await check("two")).code, "MODEL_LOCK_UNVERIFIED");
  assert.equal((await check("one", "test/different")).code, "MODEL_LOCK_MISMATCH");
  assert.equal((await check("balance")).verified, false);
});
