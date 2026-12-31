"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { resolveMaestroRoot } = require("../config/maestro-paths");
const { isSensitivePath } = require("../git/monitor");

const MAX_UNTRACKED_BYTES = 10 * 1024 * 1024;

function runGit(args, cwd, { input, encoding = "utf8" } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, { cwd, shell: false, windowsHide: true, stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
    const stdout = [];
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout.push(chunk); });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve(encoding === null ? Buffer.concat(stdout) : Buffer.concat(stdout).toString(encoding)) : reject(new Error(stderr || `git exited ${code}`)));
    if (input) child.stdin.end(input);
  });
}

function assertSafeSegment(value, name) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(value)) {
    throw new TypeError(`${name} must contain only path-safe characters`);
  }
  if (value === "." || value === "..") {
    throw new TypeError(`${name} must not be a relative path segment`);
  }
}

class WorkspaceManager {
  constructor({ rootDirectory = ".maestro/worktrees", sessionRootDirectory = path.join(resolveMaestroRoot(), "runtime", "worktrees") } = {}) {
    this.rootDirectory = rootDirectory;
    this.sessionRootDirectory = path.resolve(sessionRootDirectory);
  }

  async createWorktree({ repositoryPath, runId, stepId, ref = "HEAD" }) {
    assertSafeSegment(runId, "runId");
    assertSafeSegment(stepId, "stepId");
    const directory = path.isAbsolute(this.rootDirectory)
      ? path.resolve(this.rootDirectory, `${runId}-${stepId}`)
      : path.resolve(repositoryPath, this.rootDirectory, `${runId}-${stepId}`);
    const repositoryRoot = path.resolve(repositoryPath);
    const relative = path.relative(path.isAbsolute(this.rootDirectory) ? path.resolve(this.rootDirectory) : repositoryRoot, directory);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error("workspace path escaped the repository root");
    }
    if (fs.existsSync(directory)) throw new Error(`workspace already exists: ${directory}`);
    fs.mkdirSync(path.dirname(directory), { recursive: true });
    try {
      await runGit(["worktree", "add", "--detach", directory, ref], repositoryPath);
    } catch (error) {
      try { fs.rmSync(directory, { recursive: true, force: true }); } catch { /* Best-effort rollback. */ }
      throw error;
    }
    return Object.freeze({ id: `${runId}-${stepId}`, path: directory, isolated: true });
  }

  async createSessionWorktree({ repositoryPath, projectId, sessionId, ref = "HEAD", includeWorkingTree = true, branch }) {
    assertSafeSegment(projectId, "projectId"); assertSafeSegment(sessionId, "sessionId");
    if (branch !== undefined) assertSafeSegment(branch, "branch");
    const repositoryRoot = path.resolve((await runGit(["rev-parse", "--show-toplevel"], repositoryPath)).trim());
    const directory = path.resolve(this.sessionRootDirectory, projectId, sessionId);
    const relative = path.relative(this.sessionRootDirectory, directory);
    if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("workspace path escaped the runtime worktree root");
    if (fs.existsSync(directory)) throw new Error(`workspace already exists: ${directory}`);
    fs.mkdirSync(path.dirname(directory), { recursive: true, mode: 0o700 });
    try {
      await runGit(["-c", "core.hooksPath=/dev/null", "worktree", "add", ...(branch ? ["-b", branch] : ["--detach"]), directory, ref], repositoryRoot);
      if (includeWorkingTree) await this.copyWorkingTreeState(repositoryRoot, directory);
      // The checkout also materializes committed credentials and symlinks. Exclude
      // those from the visible session tree before its baseline is recorded.
      const index = (await runGit(["ls-files", "-z"], directory)).split("\0").filter(Boolean);
      const root = fs.realpathSync(directory);
      let filtered = false;
      const drop = (file, full) => {
        if (fs.realpathSync(path.dirname(full)) !== path.dirname(root + path.sep + file)) throw new Error("session path outside workspace");
        fs.unlinkSync(full);
        filtered = true;
      };
      const links = [];
      for (const file of index) {
        const full = path.join(directory, file);
        const info = fs.lstatSync(full, { throwIfNoEntry: false });
        if (info?.isSymbolicLink()) links.push([file, full]);
        else if (info?.isFile() && isSensitivePath(file)) drop(file, full);
      }
      // A link to another versioned path of the copy is part of the project and its build may need it. Any other link
      // could reach the original checkout, the home folder or Git's own metadata. Judged once, before any is removed:
      // the target of a chain is its final destination.
      const tracked = new Set(index);
      const inside = full => {
        try {
          const target = path.relative(root, fs.realpathSync(full)).split(path.sep).join("/");
          if (!target || path.isAbsolute(target) || target === ".." || target.startsWith("../")) return false;
          return tracked.has(target) || index.some(name => name.startsWith(target + "/"));
        } catch { return false; } // dangling or cyclic
      };
      for (const [file, full] of links.filter(([file, full]) => isSensitivePath(file) || !inside(full))) drop(file, full);
      return Object.freeze({ id: sessionId, path: directory, filtered, isolated: true, repositoryPath: repositoryRoot, ref });
    } catch (error) {
      try { await runGit(["worktree", "remove", "--force", directory], repositoryRoot); } catch { /* Best-effort rollback. */ }
      throw error;
    }
  }

  async copyWorkingTreeState(repositoryRoot, worktreePath) {
    // Staged or modified credential files stay out of the copy, like untracked ones.
    const changed = await runGit(["diff", "--name-only", "--no-renames", "-z", "HEAD"], repositoryRoot);
    const excluded = changed.split("\0").filter(file => file && isSensitivePath(file)).map(file => `:(top,exclude,literal)${file}`);
    const patch = await runGit(["diff", "--binary", "--no-renames", "--no-color", "-U3", "--no-ext-diff", "--no-textconv", "--src-prefix=a/", "--dst-prefix=b/", "HEAD", "--", ":/", ...excluded], repositoryRoot, { encoding: null });
    if (patch.length > 0) await runGit(["apply", "--binary", "--whitespace=nowarn", "-"], worktreePath, { input: patch });
    const untracked = await runGit(["ls-files", "--others", "--exclude-standard", "-z"], repositoryRoot, { encoding: null });
    for (const relativePath of untracked.toString("utf8").split("\0").filter(Boolean)) {
      const source = path.resolve(repositoryRoot, relativePath); const target = path.resolve(worktreePath, relativePath);
      if (!source.startsWith(`${repositoryRoot}${path.sep}`) || !target.startsWith(`${worktreePath}${path.sep}`)) throw new Error("untracked path escaped workspace");
      // Credentials never reach an agent's copy; nested repositories, links and very large files are not task input.
      const info = fs.lstatSync(source);
      if (isSensitivePath(relativePath) || !info.isFile() || info.size > MAX_UNTRACKED_BYTES) continue;
      fs.mkdirSync(path.dirname(target), { recursive: true }); fs.cpSync(source, target, { recursive: true, dereference: false });
    }
  }
}

module.exports = { WorkspaceManager, assertSafeSegment, runGit };
