"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { discoverReuseCandidates } = require("./reuse-discovery");
/**
 * Root-level build markers are signals, never proof that an application is
 * implemented or that its tests run. Deliberately no recursive filesystem
 * walk, process execution, dependency installation, or code generation.
 */
const BUILD_MARKERS = Object.freeze([
  ["pom.xml", "Java", "Maven"],
  ["build.gradle", "Java/Kotlin", "Gradle"],
  ["build.gradle.kts", "Java/Kotlin", "Gradle"],
  ["pyproject.toml", "Python", "pyproject"],
  ["requirements.txt", "Python", "pip"],
  ["go.mod", "Go", "Go Modules"],
  ["Cargo.toml", "Rust", "Cargo"],
  ["composer.json", "PHP", "Composer"],
  ["Gemfile", "Ruby", "Bundler"]
]);

function isRegularFile(file) {
  try {
    const info = fs.lstatSync(file);
    return info.isFile() && !info.isSymbolicLink();
  } catch {
    return false;
  }
}

// Read at most maxChars without following an escape outside the project root.
function readProjectText(workspacePath, relative, maxChars) {
  try {
    const root = fs.realpathSync(path.resolve(workspacePath));
    const target = fs.realpathSync(path.resolve(workspacePath, relative));
    const rel = path.relative(root, target);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return null;
    const info = fs.lstatSync(target);
    if (!info.isFile()) return null;
    const limit = Math.max(1, Math.min(maxChars * 4, info.size));
    const fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const fstat = fs.fstatSync(fd);
      if (!fstat.isFile()) return null;
      const buffer = Buffer.alloc(limit);
      let length = 0;
      while (length < limit) {
        const read = fs.readSync(fd, buffer, length, limit - length, null);
        if (!read) break;
        length += read;
      }
      return buffer.subarray(0, length).toString("utf8").slice(0, maxChars);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}


/**
 * Monta um snapshot de contexto do projeto sem perguntar nada ao usuário.
 * Usa o context-brief existente + leitura direta de artefatos DEV/.
 */
function gatherPreflight(workspacePath, intent, options = {}) {
  const facts = {
    projectName: path.basename(workspacePath),
    stack: null,
    dependencies: {},
    devState: null,
    hasAuth: false,
    hasDatabase: false,
    hasPayments: false,
    hasTests: false,
    framework: null,
    existingRoutes: [],
    fileCount: 0,
    // Additional additive provenance fields. Legacy consumers keep stack,
    // hasTests, framework and dependencies unchanged for Node projects.
    stackSourcePath: null,
    projectNameSourcePath: null,
    buildSignals: [],
    reuseDiscovery: null
  };

  // 1. Package.json analysis
  const pkgText = readProjectText(workspacePath, "package.json", 1024 * 1024);
  if (pkgText !== null) {
    try {
      const pkg = JSON.parse(pkgText);
      if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) throw new Error("package.json must be an object");
      const dependencies = (value) => value && typeof value === "object" && !Array.isArray(value) ? value : {};
      facts.projectName = typeof pkg.name === "string" && pkg.name ? pkg.name : facts.projectName;
      facts.projectNameSourcePath = typeof pkg.name === "string" && pkg.name ? "package.json" : null;
      facts.dependencies = { ...dependencies(pkg.dependencies), ...dependencies(pkg.devDependencies) };
      facts.stack = detectStack(facts.dependencies);
      facts.stackSourcePath = "package.json";
      facts.framework = detectFramework(facts.dependencies);
      facts.hasAuth = hasAuthDep(facts.dependencies);
      facts.hasDatabase = hasDatabaseDep(facts.dependencies);
      facts.hasPayments = hasPaymentDep(facts.dependencies);
      facts.hasTests = Boolean(pkg.scripts?.test && pkg.scripts.test !== 'echo "Error: no test specified" && exit 1');
    } catch { /* corrupt package.json */ }
  }

  // 2. Stack signals outside the npm ecosystem. These only inspect
  // root-level, non-symlinked build manifests and cannot claim test success.
  const markers = BUILD_MARKERS
    .filter(([file]) => isRegularFile(path.join(workspacePath, file)))
    .map(([file, stack, tool]) => Object.freeze({ path: file, stack, tool }));
  facts.buildSignals = Object.freeze([
    ...(facts.stackSourcePath ? [{ path: "package.json", stack: facts.stack, tool: "npm" }] : []),
    ...markers
  ]);
  if (!facts.stack && markers.length === 1) {
    facts.stack = markers[0].stack;
    facts.stackSourcePath = markers[0].path;
  }
  // A multi-stack repository must report all concrete signals rather
  // than guessing one dominant stack from file names alone.

  // 3. DEV state (HANDOFF, CONTEXT, SPECS/ACTIVE)
  for (const devFile of ["DEV/HANDOFF.md", "DEV/CONTEXT.md", "DEV/SPECS/ACTIVE.md"]) {
    const content = readProjectText(workspacePath, devFile, 2000);
    if (content !== null) {
      facts.devState = facts.devState || {};
      facts.devState[devFile] = content;
    }
  }

  // 3. AGENTS.md
  const agentsContent = readProjectText(workspacePath, "AGENTS.md", 1500);
  if (agentsContent !== null) {
    facts.agentsContract = agentsContent;
  }

  // 4. Context brief (if available)
  const briefScript = path.join(__dirname, "..", "..", "orquestrador", "bin", "context-brief.js");
  if (fs.existsSync(briefScript)) {
    try {
      const briefMaxChars = Number.isInteger(options.briefMaxChars) ? Math.max(1000, Math.min(64000, options.briefMaxChars)) : 8000;
      const result = execFileSync("node", [briefScript, "brief", "--project-path", workspacePath, "--task", intent, "--json", "--max-chars", String(briefMaxChars)], { encoding: "utf8", timeout: 10000, maxBuffer: 1024 * 1024 });
      facts.contextBrief = JSON.parse(result);
    } catch { /* context-brief unavailable or failed */ }
  }

  // Advisory, bounded source paths only; not proof that the component fits.
  facts.reuseDiscovery = discoverReuseCandidates(workspacePath, intent);

  return Object.freeze(facts);
}

function detectStack(deps) {
  if (deps.next) return "Next.js";
  if (deps.nuxt) return "Nuxt";
  if (deps.react) return "React";
  if (deps.svelte || deps["@sveltejs/kit"]) return "SvelteKit";
  if (deps.express) return "Express";
  if (deps.fastify) return "Fastify";
  return "Node.js";
}

function detectFramework(deps) {
  if (deps.next) return "nextjs";
  if (deps.vite) return "vite";
  if (deps.nuxt) return "nuxt";
  return null;
}

function hasAuthDep(deps) {
  return Boolean(deps["@supabase/supabase-js"] || deps["next-auth"] || deps.passport || deps["@clerk/nextjs"] || deps["@auth/core"]);
}

function hasDatabaseDep(deps) {
  return Boolean(deps.prisma || deps["@prisma/client"] || deps.drizzle || deps.knex || deps.sequelize || deps["@supabase/supabase-js"]);
}

function hasPaymentDep(deps) {
  return Boolean(deps.stripe || deps["@stripe/stripe-js"] || deps.abacatepay);
}

module.exports = { gatherPreflight, readProjectText };
