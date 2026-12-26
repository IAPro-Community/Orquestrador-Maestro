"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const launcher = require("../cli/launcher");
const { doctor } = require("../cli/launcher/doctor");

test("dataDir resolves a relative XDG_DATA_HOME to an absolute directory", () => {
  const env = { HOME: "/tmp/home", XDG_DATA_HOME: "relative-data" };
  const dir = launcher.dataDir(env);
  assert.equal(path.isAbsolute(dir), true);
  assert.equal(dir, path.resolve("relative-data", "maestro", "omp"));
});

test("doctor never reports a missing account when Nexus listing fails", () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), "maestro-doctor-test-"));
  const saved = { ...process.env };
  process.env.HOME = state;
  process.env.MAESTRO_HOME = state;
  process.env.MAESTRO_NEXUS_BIN = path.join(state, "nexus");
  fs.writeFileSync(process.env.MAESTRO_NEXUS_BIN, "#!/bin/sh\necho 1.2.3\nexit 0\n", { mode: 0o755 });
  const nexus = process.env.MAESTRO_NEXUS_BIN;
  const report = doctor({
    env: { ...process.env, PATH: state, MAESTRO_NEXUS_BIN: nexus },
    exec: (command, args) => {
      if (command === nexus && args[0] === "version") return { ok: true, status: 0, stdout: "Nexus 1.2.3\n", stderr: "" };
      if (command === nexus && args[0] === "accounts") return { ok: false, status: 1, stdout: "", stderr: "permission denied" };
      if (command === "git") return { ok: true, status: 0, stdout: "git version 2.0", stderr: "" };
      return { ok: false, status: 1, stdout: "", stderr: "" };
    },
    cwd: state
  });
  assert.equal(report.checks.some(check => check.id === "account-planner"), false);
  assert.match(JSON.stringify(report.checks), /contas ilegíveis/);
  process.env = saved;
  fs.rmSync(state, { recursive: true, force: true });
});
