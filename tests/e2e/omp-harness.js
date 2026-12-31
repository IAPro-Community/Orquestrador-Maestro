"use strict";
// Drives a real, isolated OMP TUI through tmux. Opt-in: set MAESTRO_OMP_ISO to a directory
// prepared by scripts/omp-isolated-install.sh. Never touches the global OMP installation.
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const { fixture } = require("../fixtures/interactive-session/setup");

const iso = process.env.MAESTRO_OMP_ISO || (fs.existsSync(path.join(require("node:os").homedir(), ".local/share/maestro/omp")) ?
  path.join(require("node:os").homedir(), ".local/share/maestro/omp") : undefined);
const extension = path.resolve(__dirname, "../../cli/extensions/omp/maestro.mjs");
const skip = !iso ? "MAESTRO_OMP_ISO not set" :
  !fs.existsSync(path.join(iso, "node_modules/.bin/bun")) ? "isolated OMP not installed" :
  process.platform === "win32" ? "tmux driver is POSIX-only" : false;

// The CI job that installs OMP must fail, not pass, when these flows would be skipped.
if (skip && process.env.MAESTRO_OMP_E2E_REQUIRED === "1") throw new Error("OMP e2e required but unavailable: " + skip);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const tmux = (...args) => execFileSync("tmux", args, { encoding: "utf8" });

async function startMock(logFile) {
  const child = spawn(process.execPath, [path.resolve(__dirname, "../fixtures/mock-llm/server.js"), logFile],
    { stdio: ["ignore", "pipe", "ignore"] });
  const port = await new Promise((resolve, reject) => {
    child.stdout.once("data", data => resolve(JSON.parse(String(data)).port));
    child.once("exit", () => reject(new Error("mock exited")));
  });
  return { port, stop: () => child.kill("SIGTERM") };
}

// Seeds the host dir so the first-run wizard is skipped and the only model is the local mock.
function seedAgentDir(dir, port, hostModels) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "config.yml"), "setupVersion: 3\n");
  fs.writeFileSync(path.join(dir, "last-changelog-version"), "99.0.0");
  fs.writeFileSync(path.join(dir, "foreign-config-reviewed"), new Date().toISOString());
  if (hostModels) fs.writeFileSync(path.join(dir, "models.yml"), [
    "providers:",
    "  mock:",
    `    baseUrl: http://127.0.0.1:${port}/v1`,
    "    apiKey: mock-not-a-secret",
    "    api: openai-completions",
    "    models:",
    "      - id: mock-1",
    "        name: Mock 1",
    ""
  ].join("\n"));
}

async function startOmp({ scenario = "success", withModel = true, args = [], extension: extensionPath = extension, firstRun = false, hostModels = true, profile = "haiku-haiku", mode = "maestro", env = {} } = {}) {
  const f = fixture(scenario);
  // A saved choice keeps these flows deterministic; firstRun: true starts from nothing.
  if (!firstRun) {
    fs.mkdirSync(path.join(f.home, ".orquestrador/profiles"), { recursive: true });
    if (typeof profile === "object") fs.writeFileSync(path.join(f.home, ".orquestrador/profiles", profile.id + ".json"), JSON.stringify(profile));
    fs.writeFileSync(path.join(f.home, ".orquestrador/interaction-state.json"), JSON.stringify({ profile: profile.id || profile, mode }));
  }
  const mockLog = path.join(f.tmp, "mock.jsonl");
  const mock = await startMock(mockLog);
  const agentDir = path.join(f.tmp, "omp-agent");
  seedAgentDir(agentDir, mock.port, hostModels);
  const session = "maestro-e2e-" + path.basename(f.tmp).replace(/[^A-Za-z0-9]/g, "");
  const launcher = path.join(f.tmp, "launch.sh");
  const quote = value => "'" + String(value).replace(/'/g, "'\\''") + "'";
  fs.writeFileSync(launcher, [
    "#!/bin/sh",
    `export HOME=${quote(f.home)} MAESTRO_HOME=${quote(f.home)} PATH=${quote(f.env.PATH)} MAESTRO_SESSION_CASE=${quote(scenario)}`,
    "unset NEXUS_REAL_HOME",
    ...Object.entries(env).map(([name, value]) => `export ${name}=${quote(value)}`),
    `export PI_CODING_AGENT_DIR=${quote(agentDir)}`,
    `cd ${quote(f.root)}`,
    `exec ${quote(path.join(iso, "node_modules/.bin/bun"))} ${quote(path.join(iso, "node_modules/@oh-my-pi/pi-coding-agent/src/cli.ts"))}` +
      ` --no-extensions -e ${quote(extensionPath)}` + (withModel && hostModels ? " --model mock/mock-1" : "") +
      args.map(arg => " " + quote(arg)).join(""),
    ""
  ].join("\n"), { mode: 0o700 });
  tmux("new-session", "-d", "-s", session, "-x", "160", "-y", "50", launcher);

  const screen = () => { try { return tmux("capture-pane", "-t", session, "-p"); } catch { return ""; } };
  let settled = false;
  const waitFor = async (pattern, timeoutMs = 30000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const text = screen();
      if (pattern.test(text)) {
        // The model line paints before the composer accepts input; keys sent in that window are lost.
        if (!settled && /Mock 1/.test(text)) { settled = true; await sleep(3000); return screen(); }
        return text;
      }
      await sleep(250);
    }
    throw new Error("timeout waiting for " + pattern + "\n--- screen ---\n" + screen());
  };
  const keys = (...k) => tmux("send-keys", "-t", session, ...k);
  const type = text => { tmux("send-keys", "-t", session, "-l", text); tmux("send-keys", "-t", session, "Enter"); };
  const mockCalls = () => fs.existsSync(mockLog) ?
    fs.readFileSync(mockLog, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line)) : [];
  const inferences = () => mockCalls().filter(call => call.kind === "inference");
  const alive = () => { try { tmux("has-session", "-t", session); return true; } catch { return false; } };
  const stop = () => {
    try { tmux("kill-session", "-t", session); } catch {}
    // OMP keeps a helper daemon per home. Everything still running inside this throwaway directory must be gone
    // before it is removed, or it would keep writing there and outlive the test.
    for (let round = 0; round < 20 && fs.existsSync("/proc"); round++) {
      const left = fs.readdirSync("/proc").filter(name => /^\d+$/.test(name)).filter(pid => {
        try { return (fs.readlinkSync("/proc/" + pid + "/cwd") + path.sep).startsWith(f.tmp + path.sep); } catch { return false; }
      });
      if (!left.length) break;
      for (const pid of left) { try { process.kill(Number(pid), "SIGKILL"); } catch { /* already gone */ } }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
    mock.stop();
    f.cleanup();
  };
  return { f, agentDir, session, screen, waitFor, keys, type, mockCalls, inferences, alive, stop };
}

module.exports = { skip, startOmp, sleep };
