"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { parseShellCommand } = require("./command-line");
const { resolveGitContext } = require("../../orquestrador/lib/git-context");
// Bounded drift guard, not a sandbox or a transitive dependency resolver.
const VERIFIER_CONFIG_FILES = Object.freeze([
  "package.json", ".npmrc", "Makefile", "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml",
  "yarn.lock", "bun.lock", "bun.lockb",
  "vitest.config.js", "vitest.config.ts", "vitest.config.mjs",
  "jest.config.js", "jest.config.ts", "jest.config.cjs", "jest.config.mjs",
  "playwright.config.ts", "playwright.config.js",
  "eslint.config.js", "eslint.config.mjs", "eslint.config.cjs",
  "tsconfig.json", "pytest.ini", "pyproject.toml", "tox.ini",
  "pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle",
  "settings.gradle.kts", "go.mod", "go.sum", "Cargo.toml", "Cargo.lock"
]);
const MAX_VERIFIER_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_ENTRIES = 4096;
const ROOTS = ["test", "tests", "__tests__", "spec", "specs", "e2e", "scripts", "tools"];
const EXCLUDED = new Set([".git","node_modules","dist","build","coverage","__pycache__"]);
const FILE = /\.(?:[cm]?js|[cm]?ts|jsx|tsx|sh|ps1|py|java|kt|go|rs|json|ya?ml|toml|xml|feature|snap|sql)$/i;
const TEST_NAME = /(?:^|\/)(?:__tests__|tests?|e2e|specs?)(?:\/|$)|(?:(?:^|[/._-])tests?|\.spec)\.[^/]+$|(?:^|\/)test_[^/]*\.py$/i;
// FormTest.java and FormTests.cs are tests; latest.js and contest.ts are not, so here the capital letter counts.
const TEST_CLASS = /Tests?\.[^/]+$/;
const isTestName = relative => TEST_NAME.test(relative) || TEST_CLASS.test(relative);
// scripts/ and tools/ hold verifier code at the root of the project or of a package, not inside its source folder.
const SCRIPT_DIR = /^(?:(?!(?:src|lib|source)\/)[^/]+\/)*(?:scripts|tools)(?:\/|$)/;
// npm also runs the pre and post scripts of the checks Maestro calls.
const LINT_OR_BUILD = /^(?:pre|post)?(?:lint|build)$/;
const RUNNER = /^(?:.*[/\\])?(?:node|bun|deno|tsx|ts-node|python[\d.]*|py|bash|sh|zsh|pwsh|powershell)(?:\.exe)?$/i;
const CHECK_SCRIPT = /test|check|verif/i, NAMED_CHECK = /(?:tests?|specs?|checks?|verify)\.[^.]+$/i;
const LINT_FILE = /(?:^|[._-])lint\.[^.]+$/i;
const INLINE_FLAGS = new Map([
  ["node", new Set(["-e", "--eval", "-p", "--print"])],
  ["bun", new Set(["-e", "--eval", "-p", "--print"])],
  ["deno", new Set(["eval"])],
  ["python", new Set(["-c"])],
  ["python3", new Set(["-c"])],
  ["py", new Set(["-c"])],
  ["bash", new Set(["-c"])],
  ["sh", new Set(["-c"])],
  ["zsh", new Set(["-c"])],
  ["pwsh", new Set(["-command", "-c"])],
  ["powershell", new Set(["-command", "-c"])]
]);
const runnerName = word => path.posix.basename(word.replaceAll("\\", "/")).replace(/\.exe$/i, "").toLowerCase();
function inlineProgramIndex(words) {
  const runnerIndex = words.findIndex(word => RUNNER.test(word));
  if (runnerIndex < 0) return -1;
  const flags = INLINE_FLAGS.get(runnerName(words[runnerIndex]));
  if (!flags) return -1;
  return words.findIndex((word, index) => index > runnerIndex && flags.has(word.toLowerCase()));
}
// Node keeps parsing options after an inline program: `node -e "" --require ./check.js` runs the preload,
// while the first data argument (or --) ends option parsing, and an -e after the script path is its argument.
// Only long options take an attached =value; -r=... and -e=... are bad options. A -p/--print program is only
// the word right after it, so `node -p --require ./check.js main.js` still runs main.js as the script.
const NODE_PRELOAD_FLAGS = new Set(["-r", "--require", "--import", "--loader", "--experimental-loader"]);
const NODE_VALUE_FLAGS = new Set([
  "-C", "--conditions", "--input-type", "--env-file", "--env-file-if-exists", "--experimental-config-file",
  "--experimental-package-map", "--experimental-sea-config", "--build-snapshot-config", "--snapshot-blob",
  "--openssl-config", "--icu-data-dir", "--localstorage-file", "--redirect-warnings", "--diagnostic-dir",
  "--report-dir", "--report-directory", "--report-filename", "--tls-keylog", "--allow-fs-read", "--allow-fs-write",
  "--watch-path", "--test-global-setup", "--test-reporter", "--test-reporter-destination", "--disable-warning",
  "--title", "--inspect-port", "--debug-port", "--dns-result-order", "--disable-proto", "--unhandled-rejections",
  "--trace-event-categories", "--trace-event-file-pattern", "--trace-require-module", "--test-name-pattern",
  "--test-skip-pattern", "--experimental-test-tag-filter", "--test-isolation", "--run", "--max-old-space-size",
  "--stack-trace-limit", "--v8-pool-size", "--max-http-header-size", "--test-concurrency", "--test-timeout"
]);
function nodeCommand(words, runnerIndex) {
  const inputs = words.slice(0, runnerIndex + 1), preloads = [];
  let inline = false, script = null;
  for (let index = runnerIndex + 1; index < words.length; index++) {
    const word = words[index];
    if (word === "--") { if (!inline) script = words[index + 1] ?? null; break; }
    if (!word.startsWith("-") || word === "-") { if (!inline) script = word; break; }
    const equals = word.indexOf("="), attached = equals >= 0 && word.startsWith("--") ? word.slice(equals + 1) : null;
    const rawName = equals >= 0 ? word.slice(0, equals) : word;
    const name = rawName.startsWith("--") ? rawName.toLowerCase() : rawName; // -C takes a value, -c does not
    const next = words[index + 1], separate = equals < 0 && next !== undefined && !next.startsWith("-") ? next : null;
    if (name === "-e" || name === "--eval" || name === "-p" || name === "--print") {
      // The inline program itself is code, not an executed file path; --print=... sets no program at all.
      if (attached !== null) { if (name === "--eval") inline = true; }
      else if (separate !== null) { inline = true; inputs.push(word); index++; }
      else inputs.push(word);
    } else if (NODE_PRELOAD_FLAGS.has(name) || NODE_VALUE_FLAGS.has(name)) {
      const value = attached ?? separate;
      if (value && NODE_PRELOAD_FLAGS.has(name)) preloads.push(value);
      inputs.push(word);
      if (separate !== null) { inputs.push(separate); index++; }
    } else inputs.push(word);
  }
  return { inline, script, preloads, inputs };
}
function commandInputs(words) {
  const runnerIndex = words.findIndex(word => RUNNER.test(word));
  if (runnerIndex >= 0 && runnerName(words[runnerIndex]) === "node") {
    const command = nodeCommand(words, runnerIndex);
    // Without an inline program every word stays, as before; with one, only the option
    // region (preloads included) is kept and the program and its data arguments are not.
    return command.inline ? command.inputs : words;
  }
  const inlineIndex = inlineProgramIndex(words);
  if (inlineIndex < 0) return words;
  // The inline program and all later argv entries are code/data, not executed file paths.
  return words.slice(0, inlineIndex);
}
// The commands of a script, each split like the shell does: a quoted path with spaces is one word. An open quote runs to
// the end, so a long malformed script is still read once.
const scriptCommands = script => (script.match(/(?:"(?:\\.|[^"\\])*"?|'[^']*'?|[^"';&|()\n])+/g) || []).map(parseShellCommand);
// Files that decide the result of a script and are named like a check. Other names, such as src/index.js, may be the
// product itself. In lint and build a file may be only an argument (build src/healthcheck.js), so there it must be run.
function namedChecks(name, script) {
  const all = CHECK_SCRIPT.test(name), found = [];
  if (!all && !LINT_OR_BUILD.test(name)) return found;
  const add = (word, pattern = NAMED_CHECK) => {
    const file = path.posix.normalize(word.replaceAll("\\", "/"));
    if (pattern.test(path.posix.basename(file)) && FILE.test(file) && !/^(?:\.\.?(?:\/|$)|\/)|:/.test(file) && !/[*?{}$<>]/.test(file)) found.push(file);
  };
  if (all) for (const word of script.split(/[\s"'=;&|()]+/)) add(word);
  for (const words of scriptCommands(script)) {
    if (all) { for (const word of words) add(word.startsWith("-") ? word.split("=").slice(1).join("=") : word); continue; }
    const start = words.findIndex(word => !/^[A-Za-z_]\w*=/.test(word) && !/^(?:npx|cross-env|env)$/.test(word));
    if (start < 0) continue;
    const runnerWords = words.slice(start);
    const patterns = [NAMED_CHECK, ...(name.endsWith("lint") ? [LINT_FILE] : [])];
    if (runnerName(words[start]) === "node") {
      // Preloads run even beside an inline program; the script is the first positional word.
      const command = nodeCommand(runnerWords, 0);
      for (const executed of [...command.preloads, ...(command.script ? [command.script] : [])])
        for (const pattern of patterns) add(executed, pattern);
      continue;
    }
    if (inlineProgramIndex(runnerWords) >= 0) continue;
    const executed = RUNNER.test(words[start]) ? runnerWords.slice(1).find(word => !word.startsWith("-") && FILE.test(word)) : words[start];
    if (executed) for (const pattern of patterns) add(executed, pattern);
  }
  return found;
}
function collectInputs(workspacePath, paths) {
  let count = 0;
  const visit = relative => {
    const info = verifierInputStat(workspacePath, relative);
    if (!info.isDirectory()) throw Error("Unsafe verifier directory");
    const dir = fs.opendirSync(path.join(workspacePath, relative));
    try {
      for (let entry; (entry = dir.readSync());) {
        if (++count > MAX_ENTRIES) throw Error("Verifier scan bound exceeded");
        if (entry.name.startsWith(".") || EXCLUDED.has(entry.name)) continue;
        const child = relative + "/" + entry.name;
        if (entry.isSymbolicLink()) throw Error("Unsafe verifier path");
        if (entry.isDirectory()) visit(child);
        else if (entry.isFile() && FILE.test(entry.name)) paths.add(child);
      }
    } finally { dir.closeSync(); }
  };
  for (const root of ROOTS) {
    try { visit(root); } catch (err) { if (err.code !== "ENOENT") throw err; }
  }
  // Also protect tracked colocated tests, including files deleted by the agent.
  const listed = spawnSync("git", ["ls-files", "-z"], {cwd:workspacePath, encoding:"utf8", timeout:5000, maxBuffer:4*1024*1024});
  if (listed.error || listed.status !== 0) throw Error("Verifier tracked inventory unavailable");
  for (const relative of listed.stdout.split("\0")) {
    if (relative && isTestName(relative) && FILE.test(relative)) paths.add(relative);
    if (paths.size > MAX_ENTRIES) throw Error("Verifier input bound exceeded");
  }
}


// Check every path segment inside the workspace; lstat on the leaf alone
// follows symbolic parent directories. This is a drift guard, not a sandbox.
function verifierInputStat(workspacePath, relative) {
  let current = workspacePath;
  const parts = relative.split("/");
  if (parts.length > 64 || parts.some(part => !part || part === "." || part === ".." || part.includes("\\") || part.includes(":"))) throw Error("Unsafe verifier input path");
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    const info = fs.lstatSync(current);
    if (info.isSymbolicLink() || (index < parts.length - 1 && !info.isDirectory())) {
      throw new Error("Unsafe verifier input path");
    }
    if (index === parts.length - 1) return info;
  }
}

function sameFile(a, b) {
  return a.isFile() && b.isFile() && a.dev === b.dev && a.ino === b.ino &&
    a.size === b.size && a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
}
function readBounded(workspacePath, relative, cap) {
  const before = verifierInputStat(workspacePath, relative);
  if (!before.isFile() || before.size > cap) throw Error("Unsafe or oversized verifier input");
  const file = path.join(workspacePath, relative);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const opened = fs.fstatSync(fd);
    if (!sameFile(before, opened)) throw Error("Verifier file changed before read");
    const bytes = Buffer.alloc(opened.size + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (!count) break;
      offset += count;
    }
    if (offset !== opened.size || !sameFile(opened, fs.fstatSync(fd)) ||
        !sameFile(opened, verifierInputStat(workspacePath, relative))) throw Error("Verifier file changed during read");
    return bytes.subarray(0, offset);
  } finally { fs.closeSync(fd); }
}
// exclude: test files the approved plan is allowed to change. Configuration files can never be excluded.
function verifierConfigSnapshot(workspacePath, { exclude = [] } = {}) {
  const paths = new Set(VERIFIER_CONFIG_FILES);
  let unsafe = false;
  try {
    const info = verifierInputStat(workspacePath, "package.json");
    if (!info.isFile() || info.size > MAX_VERIFIER_INPUT_BYTES) {
      unsafe = true;
    } else {
      const pkg = JSON.parse(readBounded(workspacePath, "package.json", MAX_VERIFIER_INPUT_BYTES).toString("utf8"));
      for (const [name, script] of Object.entries(pkg?.scripts || {})) {
        if (typeof script !== "string") continue;
        // A check named directly by a script is protected wherever it is and however it is named (src/integrationtest.js).
        for (const file of namedChecks(name, script)) paths.add(file);
        // Only local paths inside fixed script directories. This is deliberately
        // not a shell parser; ambiguous/unrecognized indirection must not be
        // advertised as fully protected by this guard.
        const matcher = /\b((?:[a-zA-Z0-9_-]+\/)*(?:scripts|tools|test|tests)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:[cm]?js|ts|sh|py))\b/g;
        for (const hit of script.matchAll(matcher)) {
          paths.add(hit[1]);
          if (paths.size > MAX_ENTRIES) throw Error("Verifier input bound exceeded");
        }
      }
    }
  } catch (error) {
    if (error?.code !== "ENOENT") unsafe = true;
  }
  try { collectInputs(workspacePath, paths); } catch { unsafe = true; }
  for (const file of exclude) if (isTestPath(file)) paths.delete(file);
  let totalBytes = 0;
  const snapshot = [];
  for (const relative of [...paths].sort()) {
    try {
      const info = verifierInputStat(workspacePath, relative);
      totalBytes += info.size;
      if (!info.isFile() || info.size > MAX_VERIFIER_INPUT_BYTES || totalBytes > MAX_TOTAL_BYTES || paths.size > MAX_ENTRIES) {
        unsafe = true;
        snapshot.push([relative, "UNSAFE"]);
      } else {
        snapshot.push([relative,
          crypto.createHash("sha256").update(readBounded(workspacePath, relative, info.size)).digest("hex")]);
      }
    } catch (error) {
      if (error?.code === "ENOENT") snapshot.push([relative, "ABSENT"]);
      else {
        unsafe = true;
        snapshot.push([relative, "UNREADABLE"]);
      }
    }
  }
  const identity = resolveGitContext(workspacePath);
  if (identity.vcs !== "git" || !identity.repositoryId || !identity.workspaceId || !/^[0-9a-f]{40,64}$/.test(identity.headCommit || "")) unsafe = true;
  const binding = { repositoryId:identity.repositoryId, workspaceId:identity.workspaceId, headCommit:identity.headCommit, branch:identity.branch };
  const digest = crypto.createHash("sha256").update(JSON.stringify([binding,snapshot])).digest("hex");
  return Object.freeze({ digest, unsafe, binding:Object.freeze(binding), inputCount:snapshot.length });
}

function isVerifierPath(relative) {
  const file = String(relative || "");
  return VERIFIER_CONFIG_FILES.includes(file.split("/").at(-1)) || SCRIPT_DIR.test(file) || isTestName(file);
}
// A test itself, as opposed to the configuration or scripts that decide how tests run.
function isTestPath(relative) {
  return isTestName(String(relative || "")) && !VERIFIER_CONFIG_FILES.includes(String(relative).split("/").at(-1));
}
// Workspace files named by approved check commands (e.g. `node check.js`).
// Changing or creating one during the Run invalidates the proof; files they
// import indirectly are not covered.
// File names a check command cites, by the same token rule the digest
// freezes: flag values and executed preloads count, an inline program and
// its data arguments do not.
function checkInputNames(command) {
  return commandInputs(parseShellCommand(command))
    .map((token) => token.startsWith("-") ? token.split("=").slice(1).join("=") : token)
    .filter((token) => token && /[./\\]/.test(token));
}
function checkInputsDigest(workspacePath, checks = []) {
  const root = path.resolve(workspacePath);
  const hash = crypto.createHash("sha256");
  // Same parser that runs the command, so a quoted path with spaces is the file that is really executed.
  const names = checks.flatMap((check) => checkInputNames(check.command));
  for (const name of [...new Set(names)].sort()) {
    const file = path.resolve(root, name);
    if (!file.startsWith(root + path.sep)) continue;
    let content = "absent";
    try {
      const stat = fs.lstatSync(file);
      content = stat.isFile() ? fs.readFileSync(file) : `${stat.mode}:${stat.isSymbolicLink() ? fs.readlinkSync(file) : ""}`;
    } catch (error) { if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error; }
    hash.update(name).update("\0").update(content).update("\0");
  }
  return hash.digest("hex");
}

module.exports = { verifierConfigSnapshot, isVerifierPath, isTestPath, checkInputsDigest, checkInputNames };
