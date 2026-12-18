"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { parseStatusPorcelain, isSensitivePath } = require("../git/monitor");
const { isVerifierPath } = require("../verification/input-integrity");

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10000, maxBuffer: 4 * 1024 * 1024 });
}
function trackedEditableFile(workspacePath, file) {
  // Exact regular tracked files only: no globs, new files, credential paths,
  // symlinks, traversal, or project metadata. This is a deliberately small MVP.
  if (typeof file !== "string" || !/^[A-Za-z0-9_][A-Za-z0-9_. /-]{0,239}$/.test(file) ||
      file.split("/").some(part => !part || part === "." || part === ".." || part.startsWith(".")) ||
      isSensitivePath(file) || isVerifierPath(file) || /(?:^|\/)(?:AGENTS\.md|opencode\.jsonc?)$/i.test(file)) return false;
  try {
    const root = fs.realpathSync(workspacePath);
    const full = path.join(root, file);
    return fs.realpathSync(full) === full && fs.lstatSync(full).isFile() &&
      git(root, "ls-files", "--error-unmatch", "--", file).trim() === file;
  } catch { return false; }
}
function checkSessionScope(workspacePath, scope) {
  try {
    if (git(workspacePath, "rev-parse", "HEAD").trim() !== scope.head ||
        git(workspacePath, "branch", "--show-current").trim() !== scope.branch)
      return "SESSION_WORKTREE_CHANGED";
    const entries = parseStatusPorcelain(git(workspacePath, "status", "--porcelain=v1", "--untracked-files=all", "--ignored", "-z"));
    if (scope.stage === "plan") return entries.length === 0 ? null : "PLANNER_WRITE_DETECTED";
    // Only unstaged modifications of existing approved files are acceptable.
    // This also blocks staged commits, deletes, new and ignored files.
    if (entries.some(file => file.status !== " M" || !scope.allowedPaths.includes(file.path) ||
      !trackedEditableFile(workspacePath, file.path))) return "SESSION_SCOPE_VIOLATION";
    return entries.length ? null : "SESSION_NO_CHANGES";
  } catch { return "SESSION_SCOPE_UNVERIFIED"; }
}
module.exports = { git, trackedEditableFile, checkSessionScope };
