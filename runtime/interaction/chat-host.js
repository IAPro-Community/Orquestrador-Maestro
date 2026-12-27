"use strict";
// Linux-only interactive pilot. The host has its own approval UI, permissions and
// model selection. It does not receive Maestro approval or an unconstrained shell.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { stripVTControlCharacters } = require("node:util");
const { wrapWithAccount } = require("../accounts/nexus");
const { detectExecutable } = require("../providers/process-execution");
const { toolMajor, MODEL, QUALIFIED_MODEL } = require("../providers/model-lock");
const { dependencyMounts, hideDockerHome, hidePrivateHome } = require("../verification/session-command");
const { mountLogin } = require("./chat-login");
const { fault } = require("./chat-workspace");

const hosts = ["codex", "claude", "opencode"];

async function listHosts() {
  return Promise.all(hosts.map(async id => {
    try {
      const result = await detectExecutable({ executable: id, providerId: id });
      return { id, installed: result.installed, version: /\d+\.\d+\.\d+/.exec(result.version || "")?.[0] || null };
    } catch { return { id, installed: false, version: null }; }
  }));
}

function launchSpec(host, model, account) {
  if (!hosts.includes(host?.id) || !host.installed) throw fault("CHAT_HOST", "Cliente nativo indisponível.");
  if (model !== undefined && !(host.id === "opencode" ? QUALIFIED_MODEL : MODEL).test(model))
    throw fault("CHAT_MODEL", "Identificador de modelo inválido para esse cliente.");
  const args = model ? ["--model", model] : [];
  if (host.id === "opencode" && toolMajor(host.version) === 2) {
    // 2.x accepts --model on run, not on the interactive root command.
    if (model !== undefined) throw fault("CHAT_MODEL_IN_CLIENT", "No OpenCode 2 escolha o modelo dentro da tela. Remova --model ou use maestro-cli orchestrate para fixar o modelo.");
    args.push("--standalone");
  }
  return wrapWithAccount({ executable: host.id, providerId: host.id, args, account });
}

function environment(check) {
  // Do not pass API keys, Git redirections, editor sockets or shell startup hooks.
  const keys = ["PATH", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "COLORTERM", "TZ"];
  if (!check) keys.push("HOME", "USER", "LOGNAME", "SHELL", "NEXUS_REAL_HOME", "XDG_CONFIG_HOME",
    "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR");
  const env = Object.fromEntries(keys.filter(key => process.env[key]).map(key => [key, process.env[key]]));
  if (check) env.PATH = path.dirname(process.execPath) + path.delimiter + (env.PATH || "");
  return env;
}

function sandbox(loc, spec, { check = false, capture = false, login = null, readOnly = [] } = {}) {
  if (process.platform !== "linux") return { ok:false, unavailable:true };
  const home = fs.realpathSync(os.homedir());
  const owner = fs.realpathSync(process.env.NEXUS_REAL_HOME || home);
  const roots = [owner, home].filter((root, i) => !i || (root !== owner && !root.startsWith(owner + "/")));
  if (roots.some(root => root === "/" || root === loc.project || root.startsWith(loc.project + "/"))) return { ok:false, unavailable:true };
  const args = ["--die-with-parent", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--ro-bind", "/", "/",
    "--proc", "/proc", "--dev", "/dev", "--ro-bind-try", "/dev/shm", "/dev/shm", "--tmpfs", "/tmp"];
  // Overlay clients' homes so they can use their normal login without changing
  // preferences on the host. Project checks receive an empty home and no network.
  // Read-only mounts and a private network do not stop connections to host sockets (session bus, Docker), so
  // their folders are hidden. A new session also takes away the user's terminal, where a script could type commands.
  if (check) args.push("--new-session", "--tmpfs", "/run", ...hideDockerHome(), ...hidePrivateHome(), "--unshare-net", "--dir", "/tmp/home", "--setenv", "HOME", "/tmp/home", "--setenv", "CI", "true");
  else for (const root of roots) args.push("--overlay-src", root, "--tmp-overlay", root);
  if (login && !check) args.push(...mountLogin(loc, login));
  args.push("--tmpfs", loc.project, "--remount-ro", loc.project, "--tmpfs", loc.dir);
  if (check) args.push("--overlay-src", loc.tree, "--tmp-overlay", loc.tree, ...dependencyMounts(loc.project, loc.tree, { writable: true }));
  else args.push("--bind", loc.tree, loc.tree);
  // The files that would be applied cannot be rewritten by a script: what passes the tests is what the user gets.
  for (const file of readOnly) args.push("--ro-bind", path.join(loc.tree, file), path.join(loc.tree, file));
  const git = path.join(loc.tree, ".git");
  args.push("--ro-bind", git, git, "--chdir", loc.tree, "--setenv", "TMPDIR", "/tmp",
    "--setenv", "PWD", loc.tree, "--", spec.executable, ...spec.args);
  const result = spawnSync("bwrap", args, {
    cwd: loc.tree, shell: false, env: environment(check), stdio: check || capture ? ["ignore", "pipe", "pipe"] : "inherit",
    ...(check || capture ? { timeout: check ? 120000 : 15000, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024, encoding: "utf8" } : {})
  });
  return { ok: result.status === 0, unavailable: result.error?.code === "ENOENT",
    diagnostic: stripVTControlCharacters(String(result.error?.code || result.stderr || result.stdout || "")).slice(-1200) };
}

function checkIsolation(loc) {
  const result = sandbox(loc, { executable: "/bin/true", args: [] }, { capture: true });
  if (!result.ok) throw fault("CHAT_SANDBOX", "Isolamento indisponível. Este piloto requer Linux com bubblewrap e suporte a overlay. Use maestro-cli orchestrate ou maestro-cli.");
}

function verifyCopy(loc, record, files = []) {
  const readOnly = files.map(file => file.path);
  for (const command of record.checks) {
    if (!/^npm run (?:test|tests|lint|build|typecheck)$/.test(command)) throw fault("CHAT_CHECK", "Verificação desconhecida.");
    const result = sandbox(loc, { executable: "npm", args: ["run", command.slice(8)] }, { check: true, readOnly });
    if (!result.ok) return { ok:false, command, diagnostic: result.diagnostic };
  }
  return { ok:true, verified:record.checks.length > 0 };
}
module.exports = { listHosts, launchSpec, checkIsolation, sandbox, verifyCopy };
