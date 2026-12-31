"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { gitExec, resolveGitContext } = require("../../orquestrador/lib/git-context");

const STACK_CAPABILITY_MAP = Object.freeze({
  react: ["frontend"],
  next: ["frontend"],
  vue: ["frontend"],
  nuxt: ["frontend"],
  angular: ["frontend"],
  svelte: ["frontend"],
  astro: ["frontend"],
  node: ["engineering", "api-design"],
  nestjs: ["engineering", "api-design"],
  express: ["engineering", "api-design"],
  go: ["engineering"],
  java: ["engineering"],
  gradle: ["engineering"],
  maven: ["engineering"],
  dotnet: ["engineering"],
  python: ["engineering"],
  php: ["engineering"],
  ruby: ["engineering"],
  rust: ["engineering"],
  prisma: ["database"],
  docker: ["containers"],
  kubernetes: ["kubernetes"],
  "github-actions": ["ci"],
  "gitlab-ci": ["ci"]
});

const FILE_CAPABILITY_RULES = Object.freeze([
  { pattern: /(?:^|\/)(?:src\/)?(?:components|pages|app|views|ui)(?:\/|$)|\.(?:tsx|jsx|vue|svelte)$/iu, capabilities: ["frontend"] },
  { pattern: /(?:^|\/)(?:test|tests|__tests__|e2e|spec)(?:\/|$)|\.(?:test|spec)\.[^.]+$/iu, capabilities: ["testing"] },
  { pattern: /(?:migration|migrations|schema|prisma|\.sql$)/iu, capabilities: ["database"] },
  { pattern: /(?:^|\/)\.github\/workflows\/|(?:^|\/)\.gitlab-ci\.ya?ml$/iu, capabilities: ["ci"] },
  { pattern: /(?:^|\/)(?:Dockerfile|docker-compose[^/]*\.ya?ml)$/iu, capabilities: ["containers"] },
  { pattern: /(?:^|\/)(?:k8s|kubernetes|helm|charts)(?:\/|$)/iu, capabilities: ["kubernetes"] },
  { pattern: /(?:^|\/)(?:README|docs?)(?:\.|\/|$)|\.md$/iu, capabilities: ["documentation"] },
  { pattern: /(?:^|\/)(?:package\.json|tsconfig[^/]*\.json|nx\.json|turbo\.json|pom\.xml|build\.gradle[^/]*|go\.mod|pyproject\.toml)$/iu, capabilities: ["build-tooling"] }
]);

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function readJson(filePath, root) {
  try {
    const link = fs.lstatSync(filePath);
    if (!link.isFile() || link.isSymbolicLink() || link.size > 1024 * 1024) return null;
    const rootReal = fs.realpathSync(path.resolve(root));
    const target = fs.realpathSync(filePath);
    const relative = path.relative(rootReal, target);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
    const info = fs.statSync(target);
    if (!info.isFile() || info.size > 1024 * 1024) return null;
    return JSON.parse(fs.readFileSync(target, "utf8"));
  } catch {
    return null;
  }
}

function resolveChangedFiles(workspacePath) {
  const git = resolveGitContext(workspacePath);
  if (git.vcs !== "git") return Object.freeze([]);
  const MAX_CHANGED_FILES = 500;
  const lines = (value) => String(value || "").split(/\r?\n/gu).map((item) => item.trim()).filter(Boolean).slice(0, MAX_CHANGED_FILES);
  const tracked = lines(gitExec(["diff", "--name-only", "HEAD"], git.projectRoot)
    || gitExec(["diff", "--name-only"], git.projectRoot)
    || "");
  const untracked = lines(gitExec(["ls-files", "--others", "--exclude-standard"], git.projectRoot) || "");
  return Object.freeze(unique([...tracked, ...untracked]).slice(0, MAX_CHANGED_FILES).sort());
}

function detectStack(workspacePath) {
  const root = resolveGitContext(workspacePath).projectRoot;
  const stacks = new Set();
  const marker = (relative, kind) => {
    try {
      const info = fs.lstatSync(path.join(root, relative));
      return kind === "dir"
        ? info.isDirectory() && !info.isSymbolicLink()
        : info.isFile() && !info.isSymbolicLink();
    } catch {
      return false;
    }
  };
  const existsFile = (relative) => marker(relative, "file");
  const existsDir = (relative) => marker(relative, "dir");

  const packageJson = readJson(path.join(root, "package.json"), root);
  if (packageJson) {
    stacks.add("node");
    const deps = {
      ...(packageJson.dependencies && typeof packageJson.dependencies === "object" && !Array.isArray(packageJson.dependencies) ? packageJson.dependencies : {}),
      ...(packageJson.devDependencies && typeof packageJson.devDependencies === "object" && !Array.isArray(packageJson.devDependencies) ? packageJson.devDependencies : {})
    };
    if (deps.react || deps["react-dom"]) stacks.add("react");
    if (deps.next) stacks.add("next");
    if (deps.vue) stacks.add("vue");
    if (deps.nuxt) stacks.add("nuxt");
    if (deps["@angular/core"]) stacks.add("angular");
    if (deps.svelte || deps["@sveltejs/kit"]) stacks.add("svelte");
    if (deps.astro) stacks.add("astro");
    if (deps["@nestjs/core"]) stacks.add("nestjs");
    if (deps.express) stacks.add("express");
    if (deps.prisma || deps["@prisma/client"]) stacks.add("prisma");
  }

  if (existsFile("go.mod") || existsFile("go.work")) stacks.add("go");
  if (existsFile("pom.xml")) { stacks.add("java"); stacks.add("maven"); }
  if (existsFile("build.gradle") || existsFile("build.gradle.kts") || existsFile("settings.gradle") || existsFile("settings.gradle.kts")) {
    stacks.add("java");
    stacks.add("gradle");
  }
  let rootEntries = [];
  try { rootEntries = fs.readdirSync(root, { withFileTypes: true }); } catch { /* absent or unreadable workspace */ }
  if (rootEntries.some((entry) => entry.isFile() && /\.(?:sln|csproj)$/iu.test(entry.name))) stacks.add("dotnet");
  if (existsFile("pyproject.toml") || existsFile("requirements.txt") || existsFile("Pipfile")) stacks.add("python");
  if (existsFile("composer.json")) stacks.add("php");
  if (existsFile("Gemfile")) stacks.add("ruby");
  if (existsFile("Cargo.toml")) stacks.add("rust");
  if (existsFile("Dockerfile") || existsFile("docker-compose.yml") || existsFile("docker-compose.yaml") || existsFile("compose.yml") || existsFile("compose.yaml")) stacks.add("docker");
  if (existsDir(".github/workflows")) stacks.add("github-actions");
  if (existsFile(".gitlab-ci.yml") || existsFile(".gitlab-ci.yaml")) stacks.add("gitlab-ci");
  if (["k8s", "kubernetes", "helm", "charts"].some(existsDir)) stacks.add("kubernetes");

  return Object.freeze([...stacks].sort());
}

function capabilitiesFromStack(stack = []) {
  const values = Array.isArray(stack) ? stack : [];
  return Object.freeze(unique(
    values.flatMap((item) => STACK_CAPABILITY_MAP[String(item).toLocaleLowerCase("en-US")] || [])
  ).sort());
}

function capabilitiesFromFiles(files = []) {
  const capabilities = [];
  for (const file of Array.isArray(files) ? files : []) {
    for (const rule of FILE_CAPABILITY_RULES) {
      if (rule.pattern.test(String(file))) capabilities.push(...rule.capabilities);
    }
  }
  return Object.freeze(unique(capabilities).sort());
}

function verifiedMemorySkillHints(memory, gitContext, intent) {
  if (!memory || typeof memory.search !== "function" || !gitContext?.repositoryId || !intent) {
    return Object.freeze([]);
  }
  try {
    const observations = memory.search(gitContext.repositoryId, {
      verified: true,
      search: intent,
      branch: gitContext.branch || undefined
    }).slice(0, 20);
    const hints = [];
    for (const observation of Array.isArray(observations) ? observations : []) {
      for (const tag of Array.isArray(observation?.tags) ? observation.tags : []) {
        const normalized = String(tag).trim();
        if (/^skill-[a-z0-9-]+$/u.test(normalized)) hints.push(normalized);
        const prefixed = normalized.match(/^skill:(skill-[a-z0-9-]+)$/u);
        if (prefixed) hints.push(prefixed[1]);
      }
    }
    return Object.freeze(unique(hints).sort());
  } catch {
    return Object.freeze([]);
  }
}

function collectRoutingSignals(workspacePath, { intent, memory, includeWorkspaceChanges = true } = {}) {
  const gitContext = resolveGitContext(workspacePath);
  const changedFiles = includeWorkspaceChanges ? resolveChangedFiles(gitContext.projectRoot) : Object.freeze([]);
  const stack = detectStack(gitContext.projectRoot);
  return Object.freeze({
    gitContext: Object.freeze({
      repositoryId: gitContext.repositoryId,
      branch: gitContext.branch,
      vcs: gitContext.vcs
    }),
    changedFiles,
    stack,
    stackCapabilities: capabilitiesFromStack(stack),
    scopeCapabilities: capabilitiesFromFiles(changedFiles),
    memorySkillHints: verifiedMemorySkillHints(memory, gitContext, intent)
  });
}

module.exports = {
  FILE_CAPABILITY_RULES,
  STACK_CAPABILITY_MAP,
  capabilitiesFromFiles,
  capabilitiesFromStack,
  collectRoutingSignals,
  detectStack,
  resolveChangedFiles,
  verifiedMemorySkillHints
};
