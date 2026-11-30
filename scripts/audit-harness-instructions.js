#!/usr/bin/env node
"use strict";

// Deterministic historical footprint audit. Reads Git blobs, never loads a
// provider, installs a package or touches the user's home directory.
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const DEFAULT_REFS = ["v0.3.5", "v0.5.0", "v1.1.1", "v1.2.0-rc.3", "HEAD"];
const ENTRYPOINTS = [
  "home/AGENTS.md", "tool-profiles/codex/AGENTS.md",
  "tool-profiles/claude/CLAUDE.md", "tool-profiles/gemini/GEMINI.md",
  "tool-profiles/opencode-global/AGENTS.md", "tool-profiles/cursor/AGENTS.md"
];

function git(args) {
  const result = spawnSync("git", args, { cwd: root, encoding: null, maxBuffer: 8 * 1024 * 1024, timeout: 15000, shell: false });
  if (result.error || result.status !== 0) throw new Error("Git evidence unavailable: " + args[0]);
  return result.stdout;
}

function resolveRef(ref) {
  if (typeof ref !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/u.test(ref) || ref.includes("..")) throw new TypeError("Invalid Git ref");
  const sha = git(["rev-parse", "--verify", ref + "^{commit}"]).toString("utf8").trim();
  if (!/^[0-9a-f]{40}$/u.test(sha)) throw new Error("Expected commit SHA");
  return sha;
}

function instructionSource(reference) {
  if (reference === "~/AGENTS.md") return "home/AGENTS.md";
  if (typeof reference !== "string") return null;
  for (const [prefix, target] of [["~/.orquestrador/", "orquestrador/"], ["~/.opencode/", "tool-profiles/opencode/"]]) {
    if (reference.startsWith(prefix)) {
      const leaf = reference.slice(prefix.length);
      if (/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u.test(leaf) && !leaf.includes("..")) return target + leaf;
    }
  }
  return null;
}

function summarizeInstructions(config, readBlob) {
  if (!Array.isArray(config?.instructions)) throw new Error("Missing explicit instructions array");
  const seen = new Set();
  const files = config.instructions.map(reference => {
    const source = instructionSource(reference);
    if (!source || seen.has(source)) throw new Error("Unresolved or duplicate instruction reference: " + String(reference));
    seen.add(source);
    const content = readBlob(source);
    if (!Buffer.isBuffer(content)) throw new Error("Missing instruction blob: " + source);
    return { reference, source, bytes: content.length };
  });
  return { references: files.length, bytes: files.reduce((total, file) => total + file.bytes, 0), files };
}

function auditRef(ref) {
  const sha = resolveRef(ref);
  const readBlob = file => git(["show", sha + ":" + file]);
  const config = JSON.parse(readBlob("tool-profiles/opencode-global/opencode.json").toString("utf8"));
  return {
    ref, sha,
    entrypointBytes: Object.fromEntries(ENTRYPOINTS.map(file => [file, readBlob(file).length])),
    openCodeExplicitInstructions: summarizeInstructions(config, readBlob)
  };
}

function main(refs = process.argv.slice(2)) {
  const rows = (refs.length ? refs : DEFAULT_REFS).map(auditRef);
  const candidate = rows.at(-1);
  return {
    schemaVersion: 1, evidenceType: "git-blob-bytes", providerUsageMeasured: false,
    scope: "Explicit OpenCode instruction references and shipped entrypoint bytes; excludes implicit discovery, runtime prompts, skills, user overrides, rendering and provider cache.",
    rows,
    comparison: rows.slice(0, -1).map(baseline => ({
      baseline: baseline.ref, candidate: candidate.ref,
      deltaBytes: baseline.openCodeExplicitInstructions.bytes - candidate.openCodeExplicitInstructions.bytes,
      reductionFraction: baseline.openCodeExplicitInstructions.bytes > 0
        ? 1 - candidate.openCodeExplicitInstructions.bytes / baseline.openCodeExplicitInstructions.bytes : null
    }))
  };
}

if (require.main === module) {
  try { console.log(JSON.stringify(main(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { instructionSource, summarizeInstructions, auditRef, main };
