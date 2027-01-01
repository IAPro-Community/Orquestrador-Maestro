"use strict";
// What "ready for production" asks of each kind of project. A gate says which proof is needed; it never judges.
// scripts: package.json scripts that prove it when the project has one. builtin: a deterministic check in gates.js.
const gate = (category, title, role, extra = {}) => Object.freeze({ category, title, role, scripts: Object.freeze([]), ...extra });

const GATES = Object.freeze({
  "engineering.build": gate("engineering", "Build", "devops", { scripts: ["build"] }),
  "engineering.lint": gate("engineering", "Lint", "architect", { scripts: ["lint"] }),
  "engineering.types": gate("engineering", "Tipagem", "architect", { scripts: ["typecheck"] }),
  "engineering.unit-tests": gate("engineering", "Testes do projeto", "qa", { scripts: ["test", "tests"] }),
  "engineering.integration-tests": gate("engineering", "Testes de integração", "qa", { scripts: ["test:integration", "test:e2e"] }),
  "engineering.dependencies": gate("engineering", "Dependências sem vulnerabilidade crítica conhecida", "security", { scripts: ["audit:dependencies"] }),
  "product.critical-journeys": gate("product", "Jornadas críticas", "product", { scripts: ["test:journeys"] }),
  "product.business-rules": gate("product", "Regras de negócio", "product", { scripts: ["test:business"] }),
  "product.edge-states": gate("product", "Estados vazios e de erro", "product", { scripts: ["test:states"] }),
  "ux.responsive": gate("ux", "Uso em telas pequenas e grandes", "ux", { scripts: ["test:ui:responsive"] }),
  "ux.accessibility": gate("ux", "Acessibilidade", "ux", { scripts: ["test:ui:a11y"] }),
  "ux.visual": gate("ux", "Validação visual em navegador real", "ux", { scripts: ["test:ui:visual"] }),
  "security.secrets": gate("security", "Nenhum segredo versionado", "security", { builtin: "secrets" }),
  "security.access-control": gate("security", "Autenticação, autorização e isolamento de dados", "security", { scripts: ["test:security"] }),
  "security.input-validation": gate("security", "Validação de entradas", "security", { scripts: ["test:input"] }),
  "operations.runbook": gate("operations", "Documentação de execução e recuperação", "devops", { builtin: "runbook" }),
  "operations.rollback": gate("operations", "Rollback testado", "devops", { scripts: ["test:rollback"] }),
  "operations.observability": gate("operations", "Observabilidade", "devops", { scripts: ["test:observability"] }),
  "operations.migrations": gate("operations", "Migrações testadas", "devops", { scripts: ["test:migrations"] }),
  "operations.package": gate("operations", "Pacote instalável", "devops", { scripts: ["test:package", "test:smoke"] })
});

// Lenses an auditor may take. They share read-only calls: a role is a question, not a process.
const ROLES = Object.freeze({
  product: "Gerente de produto: as jornadas funcionam de ponta a ponta e as regras de negócio declaradas são cumpridas, mesmo quando os testes passam?",
  architect: "Arquiteto: há falha de desenho que cause erro, perda de dados ou impeça manutenção segura?",
  frontend: "Dev frontend: a interface trata carregamento, erro, lista vazia e dados longos?",
  backend: "Dev backend: contratos, concorrência, erros e limites estão corretos?",
  ux: "UI/UX: há problema de acessibilidade, clareza de mensagem ou uso em celular?",
  security: "Segurança: há falha de autorização, isolamento, validação de entrada, exposição de segredo ou dado pessoal?",
  qa: "QA: que comportamento importante não tem teste, e qual teste passa sem provar o que afirma?",
  performance: "Performance: há custo que cresça sem limite com dados reais?",
  devops: "DevOps/SRE: dá para implantar, observar, recuperar e voltar atrás?"
});

const profile = (title, required, roles) => Object.freeze({ title, required: Object.freeze(required), roles: Object.freeze(roles) });
const CORE = ["engineering.unit-tests", "security.secrets", "operations.runbook"];
const PROFILES = Object.freeze({
  web: profile("Aplicação web", [...CORE, "engineering.build", "product.critical-journeys", "ux.responsive", "ux.accessibility", "ux.visual",
    "security.access-control", "operations.rollback"], ["product", "ux", "frontend", "security", "qa"]),
  desktop: profile("Aplicação desktop", [...CORE, "engineering.build", "product.critical-journeys", "ux.accessibility", "operations.package"], ["product", "ux", "frontend", "qa"]),
  mobile: profile("Aplicação mobile", [...CORE, "engineering.build", "product.critical-journeys", "ux.responsive", "ux.accessibility", "ux.visual"], ["product", "ux", "frontend", "security"]),
  api: profile("API ou backend", [...CORE, "product.business-rules", "security.access-control", "security.input-validation", "operations.observability", "operations.rollback"],
    ["product", "backend", "security", "performance", "devops"]),
  library: profile("Biblioteca ou SDK", [...CORE, "engineering.build", "operations.package"], ["architect", "backend", "qa"]),
  cli: profile("CLI", [...CORE, "product.critical-journeys", "operations.package"], ["product", "backend", "qa"]),
  legacy: profile("Modernização de legado", [...CORE, "engineering.build", "engineering.integration-tests", "product.business-rules", "operations.rollback"],
    ["product", "architect", "qa", "devops"]),
  audit: profile("Auditoria de produto existente", CORE, ["product", "architect", "security", "qa"])
});

function detectProfile({ frameworks = [], packageJson = {}, files = [] } = {}) {
  const deps = { ...packageJson.dependencies, ...packageJson.devDependencies };
  if (deps.expo || deps["react-native"] || files.some(file => /(?:^|\/)(?:pubspec\.yaml|AndroidManifest\.xml|Podfile)$/.test(file))) return "mobile";
  if (deps.electron || deps["@tauri-apps/api"] || files.some(file => /(?:^|\/)tauri\.conf\.json$/.test(file))) return "desktop";
  if (frameworks.some(name => name !== "express") || files.some(file => /^(?:public\/|src\/|app\/)?index\.html$/.test(file))) return "web";
  if (deps.express || deps.fastify || deps["@nestjs/core"] || deps.koa || files.some(file => /(?:^|\/)openapi\.(?:ya?ml|json)$/.test(file))) return "api";
  if (packageJson.bin) return "cli";
  return packageJson.main || packageJson.exports ? "library" : "audit";
}

module.exports = { GATES, ROLES, PROFILES, detectProfile };
