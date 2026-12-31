#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const rootDir = path.resolve(__dirname, "..");
let exitCode = 0;

const trackedResult = spawnSync("git", ["ls-files", "-z"], {
  cwd: rootDir,
  encoding: "utf8",
  shell: false
});
if (trackedResult.status !== 0) {
  console.error("verify:pr: git ls-files failed");
  process.exit(1);
}
const trackedFiles = trackedResult.stdout.split("\0").filter(Boolean);
const textExtensions = /\.(js|ts|json|sh|ps1|md|yml|yaml|txt|cfg|ini|toml|env)$/iu;

function trackedRegularTextFiles() {
  return trackedFiles.filter(rel => {
    if (!textExtensions.test(rel) || rel.startsWith("node_modules/") || rel.startsWith(".git/")) return false;
    const full = path.join(rootDir, rel);
    try {
      const stat = fs.lstatSync(full);
      return stat.isFile() && !stat.isSymbolicLink();
    } catch {
      return false;
    }
  });
}

function runCheck(label, fn) {
  try {
    fn();
    console.log(`  ✓ ${label}`);
  } catch (err) {
    console.error(`  ✗ ${label}: ${err.message}`);
    exitCode = 1;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

console.log("verify:pr — running checks...\n");

console.log("1. npm test");
const testResult = spawnSync(process.execPath, ["scripts/run-tests.js"], {
  cwd: rootDir,
  stdio: "inherit",
  shell: false
});
if (testResult.status !== 0) {
  console.error("  ✗ npm test failed");
  exitCode = 1;
} else {
  console.log("  ✓ npm test passed");
}

console.log("\n2. npm pack --dry-run");
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const packResult = spawnSync(npmCommand, ["pack", "--dry-run", "--json"], {
  cwd: rootDir,
  stdio: "pipe",
  maxBuffer: 50 * 1024 * 1024,
  shell: process.platform === "win32"
});
if (packResult.status !== 0) {
  const detail = packResult.error?.message || packResult.stderr?.toString().trim();
  console.error(`  ✗ npm pack --dry-run failed${detail ? `: ${detail}` : ""}`);
  exitCode = 1;
} else {
  runCheck("npm pack excludes private runtime roots and old tarballs", () => {
    const report = JSON.parse(packResult.stdout.toString());
    assert(Array.isArray(report) && report.length === 1 && Array.isArray(report[0].files), "Invalid npm pack report");
    const forbidden = report[0].files.map(file => file.path).filter(p =>
      /(?:^|\/)(?:DEV|\.omx|\.local|\.superpowers|node_modules|\.evidence)(?:\/|$)/i.test(p) ||
      /^docs\/(?:product-review|evidence|superpowers)\//i.test(p) || /\.tgz$/i.test(p));
    assert(forbidden.length === 0, "Forbidden package entries: " + forbidden.join(", "));
    console.log("  ✓ npm pack --dry-run passed");
  });
}

console.log("\n3. JSON validity in orquestrador/");
runCheck("All JSON files in orquestrador/ are valid", () => {
  const jsonDir = path.join(rootDir, "orquestrador");
  if (!fs.existsSync(jsonDir)) return;
  const entries = fs.readdirSync(jsonDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && entry.name.endsWith(".json")) {
      const filePath = path.join(jsonDir, entry.name);
      const content = fs.readFileSync(filePath, "utf8");
      try { JSON.parse(content); } catch (e) {
        throw new Error(`Invalid JSON: ${entry.name} — ${e.message}`);
      }
    }
  }
});

console.log("\n4. No secrets in tracked files");
runCheck("No obvious secrets in tracked files", () => {
  const secretPatterns = [
    /ghp_[A-Za-z0-9_]{20,}/,
    /github_pat_[A-Za-z0-9_]{20,}/,
    /sk-proj-[A-Za-z0-9_-]{48,}/,
    /sk-[A-Za-z0-9]{32,}/,
    /AKIA[0-9A-Z]{16}/,
    /xox[baprs]-[A-Za-z0-9-]{20,}/,
    /-----BEGIN\s+(RSA\s+)?PRIVATE\s+KEY-----/,
    /postgres(ql)?:\/\/[^:]+:[^@]+@/,
    /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./
  ];
  for (const rel of trackedRegularTextFiles()) {
    const full = path.join(rootDir, rel);
    const stat = fs.statSync(full);
    if (stat.size > 1_000_000) continue;
    const content = fs.readFileSync(full, "utf8");
    for (const pattern of secretPatterns) {
      if (pattern.test(content)) {
        throw new Error(`Possible secret in ${rel}`);
      }
    }
  }
});

console.log("\n5. No concrete user paths in source");
runCheck("No concrete Windows/Unix home paths in tracked source", () => {
  const userPathPatterns = [
    /C:\\Users\\(?!<username>|alice|bob|admin|user)[A-Za-z0-9._-]+\\/,
    /C\/Users\/(?!<username>|alice|bob|admin|user)[A-Za-z0-9._-]+\//,
    /\/home\/(?!<user>|alice|bob|admin|user)[A-Za-z0-9._-]+\//,
    /\/Users\/(?!<username>|alice|bob|admin|user)[A-Za-z0-9._-]+\//
  ];
  for (const rel of trackedRegularTextFiles()) {
    const full = path.join(rootDir, rel);
    const stat = fs.statSync(full);
    if (stat.size > 1_000_000) continue;
    const content = fs.readFileSync(full, "utf8");
    for (const pattern of userPathPatterns) {
      if (pattern.test(content)) {
        throw new Error(`Concrete user path in ${rel}`);
      }
    }
  }
});

console.log("\n6. tool-registry completeness");
runCheck("All registry tools have required fields", () => {
  const { TOOL_DEFINITIONS, listSupportedTools } = require(path.join(rootDir, "orquestrador", "lib", "tool-registry.js"));
  const tools = listSupportedTools();
  assert(tools.length > 0, "No tools in registry");
  for (const toolId of tools) {
    const def = TOOL_DEFINITIONS[toolId];
    assert(def, `Missing definition for ${toolId}`);
    assert(def.displayName, `${toolId} missing displayName`);
    assert(Array.isArray(def.configPaths), `${toolId} configPaths not array`);
    assert(Array.isArray(def.skillTargets), `${toolId} skillTargets not array`);
  }
});

console.log("\n7. canonical smoke gate");
const smokeResult = spawnSync(process.execPath, ["scripts/test-smoke.js"], {
  cwd: rootDir,
  stdio: "inherit",
  shell: false
});
if (smokeResult.status !== 0) {
  console.error("  ✗ smoke gate failed");
  exitCode = 1;
} else {
  console.log("  ✓ smoke gate passed");
}

console.log("\n8. install-state integrity");
runCheck("install-state module exports", () => {
  const state = require(path.join(rootDir, "orquestrador", "lib", "install-state.js"));
  assert(typeof state.validateState === "function", "validateState not a function");
  assert(typeof state.readState === "function", "readState not a function");
  assert(typeof state.writeState === "function", "writeState not a function");
  assert(typeof state.isTargetEnabled === "function", "isTargetEnabled not a function");
  const defaultState = state.getDefaultState();
  assert(defaultState.schemaVersion === 1, "wrong schemaVersion");
  assert(typeof defaultState.targets === "object", "targets not object");
  assert(state.validateState(defaultState) === true, "validateState should return true for default state");
  assert(state.isTargetEnabled(defaultState, "codex") === false, "isTargetEnabled should return false for missing target");
  assert(typeof state.isTargetEnabled(defaultState, "codex") === "boolean", "isTargetEnabled must return boolean");
});

console.log("\n9. No private roots tracked");
runCheck("No .omx, .local, .superpowers, docs/superpowers or DEV in git tracked files", () => {
  const result = spawnSync("git", ["ls-files", ".omx", ".local", ".superpowers", "docs/superpowers", "DEV"], {
    cwd: rootDir,
    encoding: "utf8",
    shell: false
  });
  assert(result.status === 0, "git ls-files failed for private roots");
  const tracked = result.stdout.trim();
  if (tracked) {
    throw new Error(`Private roots tracked: ${tracked}`);
  }
});

console.log("\n10. Git path validation (Windows-incompatible paths)");
runCheck("No Windows-incompatible paths in tracked files", () => {
  const lsResult = spawnSync("git", ["ls-tree", "-rz", "--name-only", "HEAD"], {
    cwd: rootDir,
    encoding: "utf8",
    shell: false
  });
  if (lsResult.status !== 0) {
    throw new Error("git ls-tree failed");
  }
  const allPaths = lsResult.stdout.split("\0").filter(Boolean);
  const invalid = require("./validate-git-paths").validatePaths(allPaths).map(item => item.path + ": " + item.reason);
  if (invalid.length > 0) {
    throw new Error(`Invalid paths found:\n${invalid.join("\n")}`);
  }
});

console.log("\n11. Release ancestry");
const currentBranchResult = spawnSync("git", ["branch", "--show-current"], {
  cwd: rootDir,
  encoding: "utf8",
  shell: false
});
const currentBranch = currentBranchResult.status === 0 ? currentBranchResult.stdout.trim() : "";
// main is the canonical line; v1 and release/* are kept only for historical validation.
const isLegacyLine = currentBranch === "v1" || currentBranch.startsWith("release/");
const ancestryBase = process.env.VERIFY_BASE_REF || (isLegacyLine ? "origin/v1" : "origin/main");
runCheck(`HEAD is descendant of ${ancestryBase}`, () => {
  const mergeBase = spawnSync("git", ["merge-base", "--is-ancestor", ancestryBase, "HEAD"], {
    cwd: rootDir,
    encoding: "utf8",
    shell: false
  });
  if (mergeBase.status !== 0) {
    throw new Error(`HEAD is not a descendant of ${ancestryBase} — rebase first`);
  }
});

console.log("\n12. Memory Bridge contract");
const memoryContract = spawnSync(process.execPath, ["scripts/check-memory-contract.js"], {
  cwd: rootDir,
  stdio: "pipe",
  shell: false
});
if (memoryContract.status !== 0) {
  const detail = memoryContract.error?.message
    || memoryContract.stderr?.toString().trim()
    || memoryContract.stdout?.toString().trim();
  console.error(`  ✗ memory contract gate failed${detail ? `: ${detail}` : ""}`);
  exitCode = 1;
} else {
  console.log("  ✓ memory contract gate passed");
}

console.log(`\n${"=".repeat(40)}`);
if (exitCode === 0) {
  console.log("verify:pr: ALL CHECKS PASSED");
} else {
  console.log("verify:pr: SOME CHECKS FAILED");
}
process.exit(exitCode);
