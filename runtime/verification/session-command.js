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
function dependencyFolders(projectPath, treePath) {
  if (!projectPath) return [];
  const project = fs.realpathSync(projectPath), tree = fs.realpathSync(treePath);
  if (project === tree) return [];
  const manifests = execFileSync("git", ["ls-files", "-z", "--", "package.json", "*/package.json"],
    { cwd: tree, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10000, maxBuffer: 4 * 1024 * 1024 }).split("\0").filter(Boolean);
  const folders = [];
  for (const dir of new Set(["", ...manifests.map(file => path.posix.dirname(file)).filter(dir => dir !== ".")])) {
    try {
      const source = fs.realpathSync(path.join(project, dir, "node_modules"));
      const parent = path.join(tree, dir), target = path.join(parent, "node_modules");
      if (!fs.statSync(source).isDirectory() || fs.realpathSync(parent) !== parent) continue;
      // A versioned node_modules belongs to the copy; an empty folder is only the mount point of an earlier check.
      const current = fs.lstatSync(target, { throwIfNoEntry: false });
      if (current && (!current.isDirectory() || fs.readdirSync(target).length)) continue;
      folders.push([source, target]);
    } catch (error) { if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error; }
  }
  return folders;
}
function dependencyMounts(projectPath, treePath, { writable = overlaySupported() } = {}) {
  return dependencyFolders(projectPath, treePath).flatMap(([source, target]) => writable ? ["--overlay-src", source, "--tmp-overlay", target] : ["--ro-bind", source, target]);
}

// Without a sandbox there is nothing to mount. The copy gets its own node_modules while one command runs: real folders
// whose entries link to the installed packages, so what a tool creates beside them stays in the copy. A package of the
// project itself links to the copy, or the check would prove the user's code instead of the new one. Node looks for what
// an installed package imports beside its real folder, though: if one of them depends on a package of the project, it
// would load the user's code, so the check is refused instead. Returns the cleanup.
// A package linked from outside the project (npm link) resolves from its own folder: what it declares is followed there.
function assertNoWayBack(folders, project) {
  const own = new Set(), users = [], linked = [];
  const list = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  const visit = (dir, scope = "") => {
    for (const entry of list(dir)) {
      const full = path.join(dir, entry.name), name = scope + entry.name;
      if (entry.isSymbolicLink()) { (ownPath(project, full) ? own.add(name) : linked.push(full)); continue; }
      if (!entry.isDirectory()) continue;
      if (!scope && entry.name.startsWith("@")) visit(full, entry.name + "/");
      else if (entry.name === ".pnpm") for (const item of list(full)) visit(path.join(full, item.name, "node_modules"));
      else if (!entry.name.startsWith(".")) { users.push(full); visit(path.join(full, "node_modules")); }
    }
  };
  for (const [source] of folders) visit(source);
  const refuse = (dir, used) => { throw new Error("O pacote instalado " + path.basename(dir) + " usa " + used + ", que é deste projeto. Sem bubblewrap a verificação leria o código original, não a cópia."); };
  if (own.size) for (const dir of users) {
    const used = declared(dir).find(name => own.has(name));
    if (used) refuse(dir, used);
  }
  const seen = new Set();
  while (linked.length) {
    let dir;
    try { dir = fs.realpathSync(linked.pop()); } catch { continue; } // a broken link is no dependency
    if (seen.has(dir)) continue;
    seen.add(dir);
    for (const name of declared(dir)) for (const found of installedFor(dir, name)) {
      if (ownPath(project, found)) refuse(dir, name);
      linked.push(found);
    }
  }
}
function declared(dir) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    return Object.keys({ ...manifest?.dependencies, ...manifest?.peerDependencies, ...manifest?.optionalDependencies });
  } catch { return []; }
}
// Where Node may find a package imported from this folder: the nearest node_modules going up. It passes over a folder
// with nothing to load, such as what an old installation left, so the search only ends at one with a manifest.
function installedFor(dir, name) {
  const places = [];
  for (let at = dir; ; at = path.dirname(at)) {
    const found = path.join(at, "node_modules", name);
    if (path.basename(at) !== "node_modules" && fs.existsSync(found)) {
      places.push(found);
      if (fs.existsSync(path.join(found, "package.json"))) return places;
    }
    if (at === path.dirname(at)) return places;
  }
}
// Where a link leads inside the project ("." is its root), outside its installed packages; null for anything else.
function ownPath(project, link) {
  let real;
  try { real = fs.realpathSync(link); } catch { return null; }
  const inside = path.relative(project, real) || ".";
  return !path.isAbsolute(inside) && !inside.split(path.sep).some(part => part === ".." || part === "node_modules") ? inside : null;
}
function linkDependencies(projectPath, treePath) {
  const folders = dependencyFolders(projectPath, treePath);
  if (!folders.length) return () => {};
  const project = fs.realpathSync(projectPath), tree = fs.realpathSync(treePath);
  assertNoWayBack(folders, project);
  const remove = () => { for (const [, target] of folders) fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); };
  const fill = (source, target) => {
    fs.mkdirSync(target, { recursive: true });
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      if (entry.name === ".cache") continue;
      const to = path.join(target, entry.name);
      if (entry.isDirectory() && (entry.name === ".bin" || entry.name.startsWith("@"))) { fill(path.join(source, entry.name), to); continue; }
      let from;
      try { from = fs.realpathSync(path.join(source, entry.name)); } catch { continue; } // a broken link is no dependency
      const inside = ownPath(project, from);
      if (inside) from = path.join(tree, inside);
      if (!fs.existsSync(from)) continue;
      if (fs.statSync(from).isDirectory()) fs.symlinkSync(from, to, "junction");
      else if (process.platform === "win32") fs.copyFileSync(from, to); // file links need a privilege there
      else fs.symlinkSync(from, to);
    }
  };
  try { for (const [source, target] of folders) fill(source, target); } catch (error) { remove(); throw error; }
  return remove;
}

function sessionCommand(command, args, cwd, env, projectPath) {
  const bin = isolationTool();
  if (!bin) return { command, args, env, cleanup: linkDependencies(projectPath, cwd) };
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

module.exports = { sessionCommand, isolationTool, dependencyMounts, linkDependencies, hideDockerHome, hidePrivateHome };
