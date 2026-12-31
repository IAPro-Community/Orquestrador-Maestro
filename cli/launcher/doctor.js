"use strict";
// Diagnostics for `maestro-cli doctor`: every check says what is wrong and what to do. Optional pieces (OMP, Nexus,
// extra harnesses) warn; only a broken Maestro itself fails.
const fs = require("node:fs");
const path = require("node:path");
const launcher = require("./index");
const { resolveMaestroRoot, maestroHome } = require("../../runtime/config/maestro-paths");

const HARNESSES = [["claude", ["--version"]], ["codex", ["--version"]], ["opencode", ["--version"]], ["agy", ["--version"]]];
const first = text => String(text).trim().split("\n")[0].slice(0, 80);

function doctor({ env = process.env, exec = launcher.run, cwd = process.cwd() } = {}) {
  const checks = [];
  const add = (id, status, message, action) => checks.push({ id, status, message, ...(action ? { action } : {}) });

  const isolated = require("../../runtime/verification/session-command").isolationTool();
  add("session-checks", isolated ? "ok" : "warn", isolated
    ? "Testes das sessões em cópia com escrita isolada e sem rede externa (bubblewrap)"
    : "Sem isolamento adicional dos testes da sessão", isolated ? undefined : "Só execute scripts locais de projetos de confiança. No Linux, confira o suporte a bubblewrap e namespaces.");
  const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
  nodeMajor > 20 || (nodeMajor === 20 && nodeMinor >= 19) ? add("node", "ok", "Node " + process.versions.node) : add("node", "fail", "Node " + process.versions.node + " (precisa ≥ 20.19)", "Instale Node 20.19 ou mais novo.");
  const git = exec("git", ["--version"]);
  git.ok ? add("git", "ok", first(git.stdout)) : add("git", "fail", "git não encontrado", "Instale o Git: o Maestro isola cada tarefa em uma worktree.");

  const stateRoot = resolveMaestroRoot({ home: maestroHome(env) });
  // Read-only diagnosis: never creates the directory, it only checks that it (or its parent) is writable.
  try {
    const target = fs.existsSync(stateRoot) ? stateRoot : path.dirname(stateRoot);
    fs.accessSync(target, fs.constants.W_OK);
    add("state", "ok", "Estado do Maestro: " + stateRoot + (fs.existsSync(stateRoot) ? "" : " (será criado)"));
  } catch { add("state", "fail", "Sem escrita em " + stateRoot, "Defina MAESTRO_HOME para um diretório gravável."); }

  let activeProfile = null;
  try {
    const profiles = require("../../runtime/interaction/profiles");
    const active = profiles.getActive({ root: stateRoot });
    if (!fs.existsSync(path.join(stateRoot, "interaction-state.json"))) {
      add("profile", "ok", "Perfil: será escolhido automaticamente na primeira abertura do `maestro-cli` (pelo que estiver instalado)");
    } else {
      activeProfile = profiles.getProfile(active.profile, { root: stateRoot });
      add("profile", "ok", "Perfil ativo: " + active.profile + " · modo " + active.mode);
    }
    const broken = profiles.listProfiles({ root: stateRoot }).filter(p => p.invalid);
    if (broken.length) add("profiles-invalid", "warn", "Perfis inválidos: " + broken.map(p => p.id).join(", "), "Corrija ou remova os arquivos em " + path.join(stateRoot, "profiles"));
  } catch (error) { add("profile", "fail", "Perfil ativo inválido (" + (error.code || "erro") + ")", "Use /maestro → Modelos ou apague " + path.join(stateRoot, "interaction-state.json")); }

  const omp = launcher.detectOmp({ env, exec });
  if (omp.compatible) add("omp", "ok", "OMP " + omp.version + " (" + omp.kind + ")");
  else {
    const seen = omp.tried.filter(entry => entry.found).map(entry => entry.kind + " " + entry.version).join(", ");
    add("omp", "warn", seen ? "OMP encontrado mas incompatível: " + seen + " (compatível: ≥ " + launcher.compat.omp.min + ", < " + launcher.compat.omp.below + ")" : "OMP não encontrado",
      "Execute `maestro-cli install` (instalação isolada, sem tocar no OMP global). Sem OMP, `maestro-cli` usa a sessão interativa clássica.");
  }
  fs.existsSync(launcher.extensionFile) ? add("extension", "ok", "Extensão Maestro presente") : add("extension", "fail", "Extensão ausente: " + launcher.extensionFile, "Reinstale o pacote do Maestro.");

  const dir = launcher.dataDir(env);
  if (launcher.ownsHost(dir)) {
    const bun = launcher.bunBinary(dir);
    const version = bun && exec(bun, ["--version"]);
    version?.ok && launcher.satisfies(version.stdout, { min: launcher.compat.bun.min }) ? add("bun", "ok", "Bun " + first(version.stdout) + " (instalação isolada)")
      : add("bun", "warn", "Bun da instalação isolada ausente ou < " + launcher.compat.bun.min, "Execute `maestro-cli update`.");
  } else {
    const bun = exec("bun", ["--version"]);
    bun.ok && !launcher.satisfies(bun.stdout, { min: launcher.compat.bun.min }) ? add("bun", "warn", "Bun global " + first(bun.stdout) + " é < " + launcher.compat.bun.min + " (OMP " + launcher.compat.omp.tested + " não roda com ele)", "A instalação isolada traz o Bun correto: `maestro-cli install`.") : null;
  }

  const installed = [];
  const present = new Set();
  for (const [name, args] of HARNESSES) {
    const result = exec(name, args);
    if (result.ok) present.add(name);
    result.ok ? installed.push(name + " " + first(result.stdout || result.stderr)) : add("harness-" + name, "warn", name + " não encontrado", "Opcional: instale o CLI oficial do " + name + " para usá-lo em perfis.");
  }
  const roles = activeProfile ? [["planejador", activeProfile.planner], ["implementador", activeProfile.executor], ["revisor", activeProfile.reviewer]].filter(([, spec]) => spec) : [];
  const missing = [...new Set(roles.map(([, spec]) => spec.provider).filter(provider => !present.has(provider)))];
  if (missing.length) add("profile-harnesses", "fail", "O perfil ativo usa " + missing.join(" e ") + ", que não está instalado",
    "Escolha outro perfil com /maestro → Modelos, ou apague " + path.join(stateRoot, "interaction-state.json") + " para o Maestro configurar um automaticamente.");
  if (installed.length) add("harnesses", "ok", "Harnesses: " + installed.join(" · "));
  else add("harnesses", "fail", "Nenhum harness oficial encontrado", "Instale ao menos um: claude, codex, opencode ou agy.");

  const nexusBin = env.MAESTRO_NEXUS_BIN || "nexus";
  const nexus = exec(nexusBin, ["version"]);
  if (nexus.ok) {
    const accounts = exec(nexusBin, ["accounts", "list", "--json"], { timeout: 30000 });
    let known = null, count = null;
    try { known = JSON.parse(accounts.stdout); count = known.length; } catch { /* unreadable */ }
    add("nexus", "ok", "Nexus presente" + (count === null ? " (contas ilegíveis)" : " · " + count + " contas conhecidas"));
    // The active profile's own accounts: a missing login or exhausted quota is the commonest first-run failure.
    // If the listing itself is unreadable, do not report every configured account as missing.
    for (const [role, spec] of roles) {
      if (!spec.account || spec.account.endsWith(":balance")) continue;
      if (known === null) break;
      const [provider, profile] = spec.account.split(":");
      const entry = known.find(item => item.provider_id === provider && item.profile_id === profile);
      if (!entry) add("account-" + role, "fail", "Conta do " + role + " (" + spec.account + ") não existe no Nexus", "Veja as contas com /maestro → Conta e ajuste o perfil.");
      else if (entry.authenticated !== true) add("account-" + role, "fail", "Conta do " + role + " (" + spec.account + ") sem login", "Faça login: nexus accounts login " + provider + " " + profile);
      else if (entry.eligibility?.eligible !== true && entry.eligibility?.reason !== "UNKNOWN_QUOTA") add("account-" + role, "warn", "Conta do " + role + " (" + spec.account + ") indisponível agora (" + String(entry.eligibility?.reason || "sem capacidade").slice(0, 40) + ")", "Aguarde a cota renovar ou escolha outro perfil com /maestro → Modelos.");
    }
  } else add("nexus", "warn", "Nexus não encontrado", "Opcional: com o Nexus, perfis podem usar várias contas (`conta: provider:perfil`).");

  // The folder `maestro-cli` would open: tasks need a Git root; tests make results verifiable.
  const top = exec("git", ["rev-parse", "--show-toplevel"], { cwd });
  if (!top.ok) add("project", "warn", "Esta pasta não é um projeto Git", "Entre na pasta do seu projeto (cd …) antes de rodar `maestro-cli`.");
  else {
    let scripts = {};
    try { scripts = JSON.parse(fs.readFileSync(path.join(top.stdout.trim(), "package.json"), "utf8")).scripts || {}; } catch { /* no package.json */ }
    const checks = ["lint", "typecheck", "test", "tests", "build"].filter(name => typeof scripts[name] === "string");
    checks.length ? add("project", "ok", "Projeto: " + top.stdout.trim() + " · verificações: " + checks.map(name => "npm run " + name).join(", "))
      : add("project", "warn", "Projeto sem testes (" + top.stdout.trim() + "): o resultado não será verificado automaticamente", "Funciona mesmo assim: você revisa o diff antes de aplicar. Para verificação automática, adicione um script \"test\" no package.json.");
  }

  if (process.platform !== "linux") add("platform", "warn", process.platform + ": suporte não homologado (homologado apenas em Linux)", "Os testes automatizados cobrem o runtime; a TUI real só foi verificada em Linux.");
  return { ok: !checks.some(check => check.status === "fail"), checks };
}

function format(report) {
  const mark = { ok: "✔", warn: "!", fail: "✖" };
  return report.checks.map(check => mark[check.status] + " " + check.message + (check.action ? "\n    → " + check.action : "")).join("\n") +
    "\n\n" + (report.ok ? "Maestro pronto para uso." : "Corrija os itens ✖ antes de usar.");
}

module.exports = { doctor, format };
