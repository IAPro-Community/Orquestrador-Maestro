"use strict";
// Interactive tasks execute project code, including tests supplied by a user.
// Keep the checkout and the user's home read-only even when a script knows
// their absolute paths. Never retry a failed command outside its sandbox.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, execFileSync } = require("node:child_process");

const base = ["--die-with-parent", "--unshare-pid", "--unshare-ipc", "--unshare-net", "--ro-bind", "/", "/",
  "--proc", "/proc", "--dev", "/dev", "--ro-bind-try", "/dev/shm", "/dev/shm", "--tmpfs", "/run",
  "--dir", "/run/maestro", "--setenv", "HOME", "/run/maestro", "--setenv", "TMPDIR", "/run/maestro"];
let available, overlay;

function isolationTool() {
  if (available !== undefined) return available;
  const bin = process.platform === "linux" && ["/usr/bin/bwrap", "/bin/bwrap"].find(file => fs.existsSync(file));
  available = bin && spawnSync(bin, [...base, "--", "/bin/true"], { timeout: 3000, stdio: "ignore" }).status === 0 ? bin : null;
  return available;
}

// Docker Desktop keeps its control socket in the home folder instead of /run. Checks never need that folder.
function hideDockerHome() {
  return [...new Set([os.homedir(), process.env.NEXUS_REAL_HOME].filter(Boolean).map(home => path.join(home, ".docker")))]
    .filter(dir => fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()).flatMap(dir => ["--tmpfs", dir]);
}

// Checks may run code an AI has just written, and their output goes back to it. They see the system and the project, not
// the folders where clients, SSH and cloud tools keep credentials.
const PRIVATE = [".ssh", ".gnupg", ".aws", ".azure", ".kube", ".config/gh", ".config/gcloud", ".password-store", ".local/share/keyrings",
  ".claude", ".claude.json", ".codex", ".gemini", ".local/share/opencode", ".netrc", ".npmrc", ".pypirc", ".git-credentials"];
function hidePrivateHome(homes = [os.homedir(), process.env.NEXUS_REAL_HOME]) {
  const mounts = [];
  for (const home of new Set(homes.filter(Boolean))) for (const name of PRIVATE) {
    let target, info;
    try { target = fs.realpathSync(path.join(home, name)); info = fs.statSync(target); } catch { continue; }
    if (process.execPath.startsWith(target + path.sep)) continue; // Node itself must stay reachable
    if (info.isDirectory()) mounts.push("--tmpfs", target);
    else if (info.isFile()) mounts.push("--ro-bind", "/dev/null", target);
  }
  return mounts;
}

// Older bubblewrap or kernels have no overlay support: dependencies are then mounted read-only.
function overlaySupported() {
  const bin = isolationTool();
  if (overlay === undefined) overlay = Boolean(bin) &&
    spawnSync(bin, [...base, "--overlay-src", "/usr", "--tmp-overlay", "/usr", "--", "/bin/true"], { timeout: 3000, stdio: "ignore" }).status === 0;
  return overlay;
}

// node_modules is ignored by Git, so a disposable copy never has it and no check could find its test runner.
// Mount the project's own installation (root and tracked packages) over the copy. Writes made by a check, such as
// tool caches, go to a temporary layer: the user's installation never changes.
function dependencyMounts(projectPath, treePath, { writable = overlaySupported() } = {}) {
  if (!projectPath) return [];
  const project = fs.realpathSync(projectPath), tree = fs.realpathSync(treePath);
  if (project === tree) return [];
  const manifests = execFileSync("git", ["ls-files", "-z", "--", "package.json", "*/package.json"],
    { cwd: tree, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10000, maxBuffer: 4 * 1024 * 1024 }).split("\0").filter(Boolean);
  const mounts = [];
  for (const dir of new Set(["", ...manifests.map(file => path.posix.dirname(file)).filter(dir => dir !== ".")])) {
    try {
      const source = fs.realpathSync(path.join(project, dir, "node_modules"));
      const parent = path.join(tree, dir), target = path.join(parent, "node_modules");
      if (!fs.statSync(source).isDirectory() || fs.realpathSync(parent) !== parent) continue;
      // A versioned node_modules belongs to the copy; an empty folder is only the mount point of an earlier check.
      const current = fs.lstatSync(target, { throwIfNoEntry: false });
      if (current && (!current.isDirectory() || fs.readdirSync(target).length)) continue;
      mounts.push(...(writable ? ["--overlay-src", source, "--tmp-overlay", target] : ["--ro-bind", source, target]));
    } catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
  }
  return mounts;
}

function sessionCommand(command, args, cwd, env, projectPath) {
  const bin = isolationTool();
  if (!bin) return { command, args, env };
  const tree = fs.realpathSync(cwd);
  const metadata = path.join(tree, ".git");
  if (fs.lstatSync(metadata).isSymbolicLink()) throw Error("Unsafe worktree metadata");
  // Deliberately avoid inheriting account, Git, editor and npm configuration.
  const clean = {};
  for (const [key, value] of Object.entries(env)) {
    if (/^(?:HOME|USERPROFILE|NEXUS_.*|MAESTRO_.*|XDG_.*|GIT_.*|NPM_CONFIG_.*|TMUX.*|SSH_.*|DBUS_.*|CODEX_HOME|CLAUDE_CONFIG_DIR)$/i.test(key)) continue;
    clean[key] = value;
  }
  return { command: bin, env: clean, args: [...base, ...hideDockerHome(), ...hidePrivateHome(), "--bind", tree, tree, ...dependencyMounts(projectPath, tree),
    "--ro-bind", metadata, metadata, "--chdir", tree, "--", command, ...args] };
}

module.exports = { sessionCommand, isolationTool, dependencyMounts, hideDockerHome, hidePrivateHome };
