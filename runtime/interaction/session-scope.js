"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { parseStatusPorcelain, isSensitivePath } = require("../git/monitor");
const { isVerifierPath, isTestPath } = require("../verification/input-integrity");

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000, maxBuffer: 4 * 1024 * 1024 });
}
// Shape rules shared by existing and new files: no globs, credential paths, traversal or project metadata.
function allowedShape(file, allowTests) {
  return typeof file === "string" && /^[A-Za-z0-9_][A-Za-z0-9_. /-]{0,239}$/.test(file) &&
    !file.split("/").some(part => !part || part === "." || part === ".." || part.startsWith(".")) &&
    !isSensitivePath(file) && !(isVerifierPath(file) && !(allowTests && isTestPath(file))) && !/(?:^|\/)(?:AGENTS\.md|opencode\.jsonc?)$/i.test(file);
}
function trackedEditableFile(workspacePath, file, { allowTests = false } = {}) {
  // Exact regular tracked files only, no symlinks.
  if (!allowedShape(file, allowTests)) return false;
  try {
    const root = fs.realpathSync(workspacePath);
    const full = path.join(root, file);
    return fs.realpathSync(full) === full && fs.lstatSync(full).isFile() &&
      git(root, "ls-files", "--error-unmatch", "--", file).trim() === file;
  } catch { return false; }
}
// On a path error, give the planner a few real alternatives without reading
// file contents. Never guess a replacement or make the suggestions editable.
function similarTrackedPaths(workspacePath, file, allowTests) {
  if (!allowedShape(file, allowTests)) return [];
  const name = path.basename(file).toLowerCase();
  try {
    const matches = [];
    for (const record of git(workspacePath, "ls-files", "--stage", "-z").split("\0")) {
      if (!/^100(?:644|755) /.test(record)) continue;
      const candidate = record.slice(record.indexOf("\t") + 1);
      if (path.basename(candidate).toLowerCase() === name && allowedShape(candidate, allowTests)) matches.push(candidate);
      if (matches.length === 4) break;
    }
    return matches;
  } catch { return []; } // Large listings and Git errors never grant write access.
}

// A file the plan may create: does not exist yet, stays inside the repository and would be visible to Git.
function creatableFile(workspacePath, file, { allowTests = false } = {}) {
  if (!allowedShape(file, allowTests) || file.endsWith("/")) return false;
  try {
    const root = fs.realpathSync(workspacePath);
    const full = path.join(root, file);
    if (fs.lstatSync(full, { throwIfNoEntry: false })) return false;
    let parent = path.dirname(full);
    while (!fs.lstatSync(parent, { throwIfNoEntry: false })) parent = path.dirname(parent);
    if (fs.realpathSync(parent) !== parent || !fs.lstatSync(parent).isDirectory()) return false;
    try { git(root, "check-ignore", "-q", "--", file); return false; } catch (error) { return error.status === 1; }
  } catch { return false; }
}
// Maestro keeps its run records in <project>/.orquestrador. Hide that folder from `git status` through the
// repository's local exclude file (never committed), unless the project already ignores it.
function excludeMaestroState(repositoryPath) {
  try {
    try { git(repositoryPath, "check-ignore", "-q", ".orquestrador/"); return false; } catch { /* not ignored yet */ }
    const file = path.resolve(repositoryPath, git(repositoryPath, "rev-parse", "--git-path", "info/exclude").trim());
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const current = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    fs.appendFileSync(file, (current && !current.endsWith("\n") ? "\n" : "") + "# Orquestrador Maestro (registro local de execuções)\n.orquestrador/\n");
    return true;
  } catch { return false; } // best effort: never blocks a task
}

// A test can rewrite the implementation it just checked. Include unstaged
// creations, the index and branch as well as the approved source bytes.
function editedInputs(workspacePath, scope) {
  const hash = require("node:crypto").createHash("sha256");
  try {
    const root = fs.realpathSync(workspacePath);
    hash.update(git(root, "rev-parse", "HEAD"));
    hash.update(git(root, "branch", "--show-current"));
    hash.update(git(root, "diff", "--cached", "--raw", "-z", "--no-ext-diff"));
    hash.update(git(root, "status", "--porcelain=v1", "-z", "--untracked-files=no"));
    for (const file of scope.allowedPaths || []) {
      const full = path.resolve(root, file);
      if (!full.startsWith(root + path.sep)) return null;
      const info = fs.lstatSync(full, { throwIfNoEntry: false });
      if (!info) { hash.update(JSON.stringify([file, null])); continue; }
      if (!info.isFile() || info.nlink !== 1 || fs.realpathSync(full) !== full) return null;
      hash.update(JSON.stringify([file, info.mode, info.size])).update(fs.readFileSync(full));
    }
    return hash.digest("hex");
  } catch { return null; }
}

function checkSessionScope(workspacePath, scope) {
  try {
    if (git(workspacePath, "rev-parse", "HEAD").trim() !== scope.head ||
        git(workspacePath, "branch", "--show-current").trim() !== scope.branch)
      return "SESSION_WORKTREE_CHANGED";
    const entries = parseStatusPorcelain(git(workspacePath, "status", "--porcelain=v1", "--untracked-files=all", "--ignored", "-z"));
    if (scope.stage === "plan") return entries.length === 0 ? null : "PLANNER_WRITE_DETECTED";
    const created = scope.createPaths || [], tests = scope.testPaths || [];
    // Review runs after implementation: the approved edits stay, but nothing may change while reviewing.
    if (scope.stage === "review") {
      const same = entries.every(file => (file.status === " M" && scope.allowedPaths.includes(file.path)) || (file.status === " A" && created.includes(file.path))) &&
        require("node:crypto").createHash("sha256").update(git(workspacePath, "diff", "--no-color")).digest("hex") === scope.diffHash;
      return same ? null : "REVIEWER_WRITE_DETECTED";
    }
    // Only unstaged edits of approved existing files and approved new regular files are acceptable.
    // This also blocks staged commits, deletes, unapproved new files and ignored files.
    const root = fs.realpathSync(workspacePath);
    const accepted = file => file.status === " M"
      ? scope.allowedPaths.includes(file.path) && !created.includes(file.path) && trackedEditableFile(workspacePath, file.path, { allowTests: tests.includes(file.path) })
      : file.status === "??" && created.includes(file.path) && fs.realpathSync(path.join(root, file.path)) === path.join(root, file.path) && fs.lstatSync(path.join(root, file.path)).isFile();
    if (!entries.every(accepted)) return "SESSION_SCOPE_VIOLATION";
    if (!entries.length) return "SESSION_NO_CHANGES";
    if (scope.requireCreates && created.some(file => !entries.some(entry => entry.path === file)))
      return "SESSION_INCOMPLETE";
    return null;
  } catch { return "SESSION_SCOPE_UNVERIFIED"; }
}
module.exports = { git, editedInputs, allowedShape, trackedEditableFile, similarTrackedPaths, creatableFile, checkSessionScope, excludeMaestroState };
