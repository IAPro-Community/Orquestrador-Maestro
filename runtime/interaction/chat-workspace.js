"use strict";

// Native clients need Git and terminal access. Give them a separate repository
// with one baseline commit, no remote, no link to the user's refs or history.
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { resolveMaestroRoot } = require("../config/maestro-paths");
const { sameRealPath } = require("../path-identity");
const { git, allowedShape } = require("./session-scope");
const { headOf, projectRef, assertLocalGit } = require("./session-base");
const { summarizeChange, readPatch, applyChange } = require("./apply-result");
const { parseStatusPorcelain } = require("../git/monitor");
const { ignore, inspectProject } = require("./project-brief");
const { isTestPath } = require("../verification/input-integrity");

const fault = (code, message) => Object.assign(new Error(message), { code });
const invalid = () => fault("CHAT_INVALID", "Não foi possível validar a cópia desta conversa. Nada foi removido.");
const digest = text => createHash("sha256").update(text).digest("hex");
const inside = (dir, file) => {
  const relative = path.relative(dir, file);
  return relative === "" || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
};

function hasNoSymlinkComponents(target) {
  const absolute = path.resolve(target);
  const root = path.parse(absolute).root;
  let current = root;
  const parts = absolute.slice(root.length).split(path.sep).filter(Boolean);
  try {
    for (const part of parts) {
      current = path.join(current, part);
      const stat = fs.lstatSync(current);
      if (stat.isSymbolicLink()) return false;
    }
    return true;
  } catch { return false; }
}

function locate(projectPath, name = "default", home = resolveMaestroRoot()) {
  const project = fs.realpathSync(projectPath);
  assertLocalGit();
  if (!sameRealPath(git(project, "rev-parse", "--show-toplevel").trim(), project)) {
    throw fault("PROJECT_ROOT_REQUIRED", "Abra a raiz Git do projeto.");
  }
  const key = digest(JSON.stringify([project, name]));
  const base = path.resolve(home, "runtime", "chats");
  // Resolve existing parent directories even on first launch.
  let parent = base;
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  const dir = path.join(fs.realpathSync(parent), path.relative(parent, base), key);
  if (inside(project, dir) || inside(dir, project) || project === path.parse(project).root) throw invalid();
  return { project, key, dir, tree: path.join(dir, "tree"), file: path.join(dir, "session.json") };
}

function regular(root, file) {
  const from = path.resolve(root, file);
  if (!inside(root, from) || from === root) return false;
  const stat = fs.lstatSync(from, { throwIfNoEntry: false });
  return Boolean(stat?.isFile() && hasNoSymlinkComponents(from));
}

function openCopy(loc) {
  if (!fs.lstatSync(loc.dir, { throwIfNoEntry: false })) return null;
  try {
    const gitDir = path.join(loc.tree, ".git");
    const dirStat = fs.lstatSync(loc.dir, { throwIfNoEntry: false });
    const treeStat = fs.lstatSync(loc.tree, { throwIfNoEntry: false });
    const gitStat = fs.lstatSync(gitDir, { throwIfNoEntry: false });
    if (!dirStat?.isDirectory() || dirStat.isSymbolicLink() || !hasNoSymlinkComponents(loc.dir) ||
        !treeStat?.isDirectory() || treeStat.isSymbolicLink() || !hasNoSymlinkComponents(loc.tree) ||
        !regular(loc.dir, "session.json") || !gitStat?.isDirectory() || gitStat.isSymbolicLink() ||
        !sameRealPath(git(loc.tree, "rev-parse", "--show-toplevel").trim(), loc.tree)) throw invalid();
    const record = JSON.parse(fs.readFileSync(loc.file, "utf8"));
    if (record.key !== loc.key || record.version !== 1 || typeof record.allowTests !== "boolean" ||
        !Number.isSafeInteger(record.omitted) || record.omitted < 0 || !/^[a-f0-9-]{36}$/.test(record.id) ||
        typeof record.ref !== "string" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64}):/.test(record.ref) ||
        !fs.lstatSync(gitDir).isDirectory() ||
        !Array.isArray(record.checks) || record.base !== headOf(loc.tree) ||
        !sameRealPath(git(loc.tree, "rev-parse", "--show-toplevel").trim(), loc.tree)) throw invalid();
    return record;
  } catch { throw invalid(); }
}

function createCopy(loc, allowTests = false) {
  const ref = projectRef(loc.project);
  fs.mkdirSync(path.dirname(loc.dir), { recursive: true, mode: 0o700 });
  fs.mkdirSync(loc.dir, { mode: 0o700 });
  try {
    fs.mkdirSync(loc.tree, { mode: 0o700 });
    const names = new Set(git(loc.project, "ls-files", "--cached", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean));
    let omitted = 0;
    for (const file of names) {
      if (ignore(file) || file.split("/").includes(".git") || !regular(loc.project, file)) { omitted++; continue; }
      const dest = path.resolve(loc.tree, file);
      if (!inside(loc.tree, dest)) throw invalid();
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(loc.project, file), dest, fs.constants.COPYFILE_EXCL);
    }
    git(loc.tree, "init", "-q", "--template=");
    git(loc.tree, "-c", "core.hooksPath=/dev/null", "add", "-f", "-A");
    git(loc.tree, "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.name=Maestro",
      "-c", "user.email=maestro@localhost", "commit", "--allow-empty", "-qm", "Maestro");
    if (projectRef(loc.project) !== ref) throw fault("APPLY_STALE", "A branch mudou durante a cópia.");
    const meta = inspectProject(loc.tree);
    if (!meta || meta.invalidManifest) throw fault("CHAT_MANIFEST", "Não foi possível identificar as verificações do projeto.");
    const record = { version: 1, key: loc.key, id: randomUUID(), ref, base: headOf(loc.tree), omitted, allowTests, checks: meta.checks };
    fs.writeFileSync(loc.file, JSON.stringify(record), { mode: 0o600, flag: "wx" });
    return record;
  } catch (error) { fs.rmSync(loc.dir, { recursive: true, force: true }); throw error; }
}

function inspectCopy(loc, record) {
  if (openCopy(loc)?.id !== record.id) throw invalid();
  const entries = parseStatusPorcelain(git(loc.tree, "status", "--porcelain=v1", "--no-renames", "--untracked-files=all", "-z"));
  const add = [];
  for (const { path: file, status } of entries) {
    if (![" M", " A", "??"].includes(status) || !allowedShape(file, record.allowTests === true) || ignore(file) ||
        !regular(loc.tree, file) || fs.lstatSync(path.join(loc.tree, file)).nlink !== 1) {
      throw fault("CHAT_SCOPE", "A cópia tem exclusão, link, caminho protegido ou tipo de arquivo incompatível. Ajuste a cópia antes de aplicar.");
    }
    if (status === "??") add.push(file);
  }
  // Only the original project determines the checks. A missing or damaged
  // field in persisted metadata must never silently turn them off on resume.
  const meta = inspectProject(loc.tree);
  if (!meta || meta.invalidManifest || JSON.stringify(meta.checks) !== JSON.stringify(record.checks)) throw invalid();
  if (add.length) git(loc.tree, "-c", "core.hooksPath=/dev/null", "add", "-N", "--", ...add);
  const files = summarizeChange(loc.tree);
  const patch = readPatch(loc.tree);
  if (patch.length > 400000 || files.some(file => file.added === null) || !Buffer.from(patch.toString("utf8")).equals(patch))
    throw fault("CHAT_DIFF", "Diff binário, muito grande ou fora de UTF-8. Separe em alterações menores.");
  return { files, patch, testsChanged: files.some(file => isTestPath(file.path)) };
}

function discardCopy(loc, record) {
  if (openCopy(loc)?.id !== record.id) throw invalid();
  fs.rmSync(loc.dir, { recursive: true });
}

function applyCopy(loc, record, proposal) {
  if (!inspectCopy(loc, record).patch.equals(proposal.patch)) throw fault("APPLY_STALE", "A proposta mudou.");
  return applyChange({ workspacePath: loc.tree, projectPath: loc.project, expectedPatch: proposal.patch,
    expectedRef: record.ref, conversationKey: loc.key });
}

module.exports = { locate, openCopy, createCopy, inspectCopy, discardCopy, applyCopy, fault };
