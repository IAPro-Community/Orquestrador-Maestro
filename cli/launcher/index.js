"use strict";
// `maestro-cli` launcher: finds a compatible OMP and opens it with the Maestro extension, or falls back to the classic
// interactive session. OMP stays optional: nothing here is required for the Maestro runtime to work.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, spawn } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const { maestroHome } = require("../../runtime/config/maestro-paths");
const { resolveCommand } = require("../../runtime/providers/windows-command");
const compat = require("../extensions/omp/compat.json");
const extensionFile = path.join(root, "cli/extensions/omp/maestro.mjs");
const hostModelFile = path.join(root, "cli/extensions/omp/host-model.mjs");
const MARKER = ".maestro-omp-install";
const RETAINED = ".maestro-omp-retained";

// A filename alone is not evidence that this is our installation. In
// particular, never update or remove a directory reached through a link.
function ownsHost(dir, marker = MARKER) {
  try {
    const file = path.join(dir, marker);
    if (!fs.lstatSync(dir).isDirectory() || !fs.lstatSync(file).isFile()) return false;
    const record = JSON.parse(fs.readFileSync(file, "utf8"));
    return [record.omp, record.bun].every(v => typeof v === "string" && /^\d+\.\d+\.\d+$/.test(v))
      && typeof record.installedAt === "string" && Number.isFinite(Date.parse(record.installedAt));
  } catch { return false; }
}

const parse = v => { const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(v || "")); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
const cmp = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; };
function satisfies(version, { min, below }) {
  const v = parse(version);
  return Boolean(v) && cmp(v, parse(min)) >= 0 && (!below || cmp(v, parse(below)) < 0);
}

function dataDir(env = process.env) {
  if (env.MAESTRO_OMP_DIR) return path.resolve(env.MAESTRO_OMP_DIR);
  // Under a Nexus account XDG_DATA_HOME belongs to that account: one install in the real home serves all of them.
  const base = (!env.MAESTRO_HOME && !env.NEXUS_REAL_HOME && env.XDG_DATA_HOME) || (process.platform === "win32" && env.LOCALAPPDATA) || path.join(maestroHome(env), ".local", "share");
  return path.resolve(base, "maestro", "omp");
}

function run(command, args, { env, timeout = 15000, cwd } = {}) {
  const native = resolveCommand(command);
  const result = spawnSync(native.command, [...native.prefix, ...args], { encoding: "utf8", timeout, shell: false, env: { ...process.env, ...env }, cwd, windowsHide: true });
  return { ok: !result.error && result.status === 0, status: result.status, stdout: String(result.stdout || ""), stderr: String(result.stderr || ""), error: result.error };
}

function bunBinary(dir) {
  return [path.join(dir, "node_modules", ".bin", process.platform === "win32" ? "bun.exe" : "bun"), path.join(dir, "node_modules", "bun", "bin", "bun.exe")]
    .find(file => fs.existsSync(file));
}
const ompCli = dir => path.join(dir, "node_modules", "@oh-my-pi", "pi-coding-agent", "src", "cli.ts");

// Isolated install first (the one this launcher manages), then an explicit override, then `omp` on PATH.
function detectOmp({ env = process.env, exec = run } = {}) {
  const candidates = [];
  const dir = dataDir(env);
  if (ownsHost(dir) && bunBinary(dir) && fs.existsSync(ompCli(dir))) {
    candidates.push({ kind: "isolated", dir, command: bunBinary(dir), prefix: [ompCli(dir)], agentDir: path.join(dir, "agent") });
  }
  if (env.MAESTRO_OMP_BIN) candidates.push({ kind: "override", command: env.MAESTRO_OMP_BIN, prefix: [] });
  candidates.push({ kind: "path", command: "omp", prefix: [] });
  const seen = [];
  for (const candidate of candidates) {
    const result = exec(candidate.command, [...candidate.prefix, "--version"], { env: candidate.agentDir ? { PI_CODING_AGENT_DIR: candidate.agentDir } : undefined });
    const version = result.ok ? (/(\d+\.\d+\.\d+)/.exec(result.stdout + result.stderr)?.[1] || null) : null;
    const entry = { ...candidate, found: result.ok, version, compatible: Boolean(version) && satisfies(version, compat.omp) };
    seen.push(entry);
    if (entry.compatible) return { ...entry, tried: seen };
  }
  return { found: false, compatible: false, tried: seen };
}

function launchArgs(omp, passthrough = []) {
  // Maestro's extension is loaded explicitly; the user's other OMP extensions and settings are left alone.
  // The stand-in host model goes only into our own install: it could outrank a model in an OMP the user set up.
  const host = omp.kind === "isolated" ? ["-e", hostModelFile] : [];
  return [...omp.prefix, "-e", extensionFile, ...host, ...passthrough];
}

const HOST_LOOK = {
  startup: "  checkUpdate: false\n  quiet: true\n",
  composer: "  shape: claude\n",
  statusLine: "  preset: custom\n  separator: slash\n  leftSegments: [path, git]\n  rightSegments: []\n  transparent: true\n"
};
const INITIAL_KEYS = "app.thinking.cycle: []\n";
const INITIAL_CONFIG = "setupVersion: 3\n" + Object.entries(HOST_LOOK).map(([section, body]) => section + ":\n" + body).join("");
function seedHost(agentDir) {
  // Only for the isolated install: skips OMP's first-run login wizard because Maestro mode needs no host model.
  fs.mkdirSync(agentDir, { recursive: true });
  const config = path.join(agentDir, "config.yml");
  if (!fs.lstatSync(agentDir).isDirectory() || fs.lstatSync(config, { throwIfNoEntry: false })?.isSymbolicLink()) return;
  // OMP's default bar shows its own model, context and icons that common fonts cut in half; Maestro uses none of it.
  // A section that already exists, edited or not, is kept.
  let current = fs.existsSync(config) ? fs.readFileSync(config, "utf8") : "setupVersion: 3\n";
  const before = current;
  for (const [section, body] of Object.entries(HOST_LOOK)) {
    if (!new RegExp("^" + section + ":", "m").test(current)) current = current.replace(/\n*$/, "\n") + section + ":\n" + body;
  }
  if (current !== before || !fs.existsSync(config)) fs.writeFileSync(config, current);
  // Removes the "change thinking effort" hint, which only concerns OMP's own model.
  if (!["yml", "yaml", "json"].some(ext => fs.existsSync(path.join(agentDir, "keybindings." + ext)))) {
    fs.writeFileSync(path.join(agentDir, "keybindings.yml"), INITIAL_KEYS);
  }
  // OMP would otherwise open on a dialog about importing Claude Code files, which Maestro does not need.
  const reviewed = path.join(agentDir, "foreign-config-reviewed");
  if (!fs.existsSync(reviewed)) fs.writeFileSync(reviewed, new Date().toISOString() + "\n");
}

function fallback(argv, spawnImpl = spawn) {
  const child = spawnImpl(process.execPath, [path.join(root, "bin", "orquestrador-maestro.js"), "session", ...argv], { stdio: "inherit", shell: false });
  return new Promise(resolve => { child.once("close", code => resolve(code ?? 1)); child.once("error", () => resolve(1)); });
}

function install({ env = process.env, exec = run, dryRun = false } = {}) {
  const dir = dataDir(env);
  const specs = [`${compat.omp.package}@${compat.omp.tested}`, `${compat.bun.package}@${compat.bun.install}`];
  const plan = { dir, steps: [["npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", ...specs]], [process.execPath, [path.join("node_modules", "bun", "install.js")]]] };
  if (dryRun) return { ok: true, dryRun: true, ...plan };
  const managed = ownsHost(dir) || ownsHost(dir, RETAINED);
  const linked = [dir, ...[MARKER, RETAINED, "package.json", "package-lock.json", "node_modules"].map(name => path.join(dir, name))]
    .some(file => fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink());
  if (linked || (fs.existsSync(dir) && !managed && fs.readdirSync(dir).length)) {
    return { ok: false, code: "INSTALL_DIR_NOT_OURS", message: "O diretório já existe e não foi criado pelo Maestro: " + dir };
  }
  // On a first install, keep npm's partial files out of the final directory.
  // An interrupted download must not turn the next attempt into INSTALL_DIR_NOT_OURS.
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const target = managed ? dir : fs.mkdtempSync(path.join(path.dirname(dir), ".maestro-omp-stage-"));
  try {
    const result = installInto(target, plan, exec);
    if (!result.ok) return result;
    if (!managed) {
      if (fs.existsSync(dir)) fs.rmdirSync(dir); // refuses a non-empty directory
      fs.renameSync(target, dir);
    }
    fs.rmSync(path.join(dir, RETAINED), { force: true });
    return { ok: true, dir, omp: compat.omp.tested, bun: compat.bun.install };
  } finally {
    if (!managed && fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
  }
}

// Node refuses to start npm.cmd without a shell (EINVAL). cmd.exe receives only the fixed arguments of plan.steps.
const npmCommand = args => process.platform === "win32"
  ? [process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm.cmd", ...args]] : ["npm", args];
const failureText = result => result.stderr.trim().split("\n").slice(-3).join(" | ") || result.error?.code || "código de saída " + result.status;

function installInto(dir, plan, exec) {
  if (!fs.existsSync(path.join(dir, "package.json"))) fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "maestro-omp-host", private: true }) + "\n");
  const first = exec(...npmCommand(plan.steps[0][1]), { cwd: dir, timeout: 600000 });
  if (!first.ok) return { ok: false, code: "INSTALL_NPM_FAILED", message: first.error?.code === "ENOENT"
    ? "npm não encontrado. Instale o npm e repita maestro-cli install."
    : failureText(first) };
  const second = exec(process.execPath, [path.join(dir, "node_modules", "bun", "install.js")], { cwd: path.join(dir, "node_modules", "bun"), timeout: 600000 });
  if (!second.ok) return { ok: false, code: "INSTALL_BUN_FAILED", message: failureText(second) };
  fs.writeFileSync(path.join(dir, MARKER), JSON.stringify({ omp: compat.omp.tested, bun: compat.bun.install, installedAt: new Date().toISOString() }) + "\n");
  seedHost(path.join(dir, "agent"));
  return { ok: true };
}

// A used OMP host stores settings, local models and sessions in agent/. Keep
// that directory in place. Never copy credentials into a new backup.
function hasHostData(dir) {
  const generated = [MARKER, "node_modules", "package.json", "package-lock.json", "agent"];
  if (fs.readdirSync(dir).some(name => !generated.includes(name))) return true;
  const agent = path.join(dir, "agent");
  const stat = fs.lstatSync(agent, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory()) return true;
  return fs.readdirSync(agent).some(name => {
    const file = path.join(agent, name);
    if (!fs.lstatSync(file).isFile()) return true;
    if (name === "config.yml") return fs.readFileSync(file, "utf8") !== INITIAL_CONFIG;
    if (name === "keybindings.yml") return fs.readFileSync(file, "utf8") !== INITIAL_KEYS;
    if (name === "foreign-config-reviewed") return !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\n$/.test(fs.readFileSync(file, "utf8"));
    return true;
  });
}

// Removes only a directory this launcher created (marker file); never the global OMP nor Maestro's own state.
function uninstall({ env = process.env, dryRun = false } = {}) {
  const dir = dataDir(env);
  if (!fs.existsSync(dir)) return { ok: true, removed: false, dir };
  if (!ownsHost(dir)) {
    if (ownsHost(dir, RETAINED)) return { ok: true, ...(dryRun ? { dryRun: true } : {}), removed: false, retained: true, nothingToRemove: true, dir };
    return { ok: false, code: "UNINSTALL_NOT_OURS", message: "Recusado: " + dir + " não foi instalado por este launcher." };
  }
  if (dryRun) return { ok: true, dryRun: true, removed: false, retained: hasHostData(dir), dir };
  if (hasHostData(dir)) {
    fs.rmSync(path.join(dir, "node_modules"), { recursive: true, force: true });
    fs.renameSync(path.join(dir, MARKER), path.join(dir, RETAINED));
    return { ok: true, removed: true, retained: true, dir };
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return { ok: true, removed: true, dir };
}

module.exports = { resolveCommand, compat, extensionFile, hostModelFile, satisfies, dataDir, detectOmp, launchArgs, seedHost, fallback, install, uninstall, run, bunBinary, ownsHost, MARKER, root };
