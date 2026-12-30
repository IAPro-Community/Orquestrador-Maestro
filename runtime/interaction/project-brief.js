"use strict";
// Deterministic discovery. No project code, package scripts or model calls.
const fs = require("node:fs");
const path = require("node:path");
const { git } = require("./session-scope");
const { isSensitivePath } = require("../git/monitor");
const { inferCommands, inferProjectCommands } = require("../verification/engine");
const { sameRealPath } = require("../path-identity");

const sources = [
  ["TypeScript", /\.(?:[mc]?ts|tsx)$/i], ["JavaScript", /\.(?:[mc]?js|jsx)$/i],
  ["Python", /\.py$/i], ["Go", /\.go$/i], ["Rust", /\.rs$/i],
  ["Java", /\.java$/i], ["C#", /\.cs$/i], ["PHP", /\.php$/i], ["Ruby", /\.rb$/i]
];
const ignore = file => isSensitivePath(file) || /^(?:\.orquestrador|DEV|node_modules)\//.test(file);

function inspectProject(root, task = "") {
  try {
    if (!sameRealPath(root, git(root, "rev-parse", "--show-toplevel").trim())) return null;
    const names = new Set(git(root, "ls-files", "--cached", "--others", "--exclude-standard", "-z")
      .split("\0").filter(file => file && !ignore(file)));
    const languages = sources.filter(([, pattern]) => [...names].some(file => pattern.test(file))).map(([language]) => language);
    const manifest = path.join(root, "package.json");
    let pkg, invalidManifest = false;
    if (names.has("package.json")) {
      try {
        const stat = fs.lstatSync(manifest);
        if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw Error();
        const parsed = JSON.parse(fs.readFileSync(manifest, "utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw Error();
        pkg = parsed;
      } catch { invalidManifest = true; }
    }
    const npmChecks = inferCommands(pkg).map(check => check.command);
    const checks = npmChecks.length > 0 ? npmChecks : inferProjectCommands(root).map(check => check.command);
    const targets = [...new Set([...task.matchAll(/(?:^|\s)@([A-Za-z0-9_][A-Za-z0-9_./-]{0,239})/g)]
      .map(match => match[1]).filter(file => !ignore(file) && !file.split("/").includes("..")))].slice(0, 12);
    const deps = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
    const frameworks = ["react", "vue", "next", "express", "svelte", "@angular/core"]
      .filter(name => deps(pkg?.dependencies)[name] || deps(pkg?.devDependencies)[name]);
    return { languages, frameworks, checks, invalidManifest, hasInstructions: names.has("AGENTS.md"),
      workspaces: Boolean(pkg?.workspaces || names.has("pnpm-workspace.yaml")),
      targets: targets.map(file => ({ file, listed: names.has(file) })) };
  } catch { return null; }
}

function describeProject(info) {
  if (!info) return "Abra a raiz Git para inspecionar o projeto.";
  const stack = [...info.languages, ...info.frameworks, ...(info.workspaces ? ["monorepo"] : [])];
  const checks = [...(info.invalidManifest ? ["package.json indisponível"] : []), ...info.checks].join(", ") || "nenhuma verificação detectada";
  return ["Projeto", stack.join(", ") || "linguagem não identificada", checks,
    ...info.targets.map(target => target.file + (target.listed ? " encontrado" : " não listado"))].join(" · ");
}

module.exports = { inspectProject, describeProject, ignore };
