"use strict";
// Interactive tasks execute project code, including tests supplied by a user.
// Keep the checkout and the user's home read-only even when a script knows
// their absolute paths. Never retry a failed command outside its sandbox.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const base = ["--die-with-parent", "--unshare-pid", "--unshare-ipc", "--unshare-net", "--ro-bind", "/", "/",
  "--proc", "/proc", "--dev", "/dev", "--ro-bind-try", "/dev/shm", "/dev/shm", "--tmpfs", "/run",
  "--dir", "/run/maestro", "--setenv", "HOME", "/run/maestro", "--setenv", "TMPDIR", "/run/maestro"];
let available;

function isolationTool() {
  if (available !== undefined) return available;
  const bin = process.platform === "linux" && ["/usr/bin/bwrap", "/bin/bwrap"].find(file => fs.existsSync(file));
  available = bin && spawnSync(bin, [...base, "--", "/bin/true"], { timeout: 3000, stdio: "ignore" }).status === 0 ? bin : null;
  return available;
}

function sessionCommand(command, args, cwd, env) {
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
  return { command: bin, env: clean, args: [...base, "--bind", tree, tree,
    "--ro-bind", metadata, metadata, "--chdir", tree, "--", command, ...args] };
}

module.exports = { sessionCommand, isolationTool };
