"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-classic-default-"));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test("classic orquestrador-maestro without arguments prints help in a TTY", () => {
  // script(1) takes different arguments on Linux and macOS and does not exist on Windows: report a TTY instead.
  const tty = path.join(root, "tty.cjs");
  fs.writeFileSync(tty, "for (const s of [process.stdin, process.stdout]) Object.defineProperty(s, 'isTTY', { value: true });\n");
  const child = spawnSync(process.execPath, ["--require", tty, path.resolve(__dirname, "../bin/orquestrador-maestro.js")], {
    cwd: root, input: "", encoding: "utf8", timeout: 15000,
    env: { ...process.env, HOME: root, USERPROFILE: root, MAESTRO_HOME: root, ORQUESTRADOR_MAESTRO_SKIP_CLI_UPDATE: "1" }
  });
  assert.equal(child.status, 0, child.stderr);
  assert.match(child.stdout, /Uso:/);
  assert.doesNotMatch(child.stdout, /Maestro \| Sessão local interativa/);
});
