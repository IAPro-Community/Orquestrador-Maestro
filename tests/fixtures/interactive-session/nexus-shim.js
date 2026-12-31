// Synthetic Nexus: account listing/explain plus "<provider>:<profile> -- <native args>" delegation.
"use strict";
const { spawn } = require("node:child_process");
const args = process.argv.slice(2);
const accounts = [
  { provider_id: "claude", profile_id: "work", authenticated: true, account: "person@example.invalid", eligibility: { eligible: true } },
  { provider_id: "claude", profile_id: "spare", authenticated: true, eligibility: { eligible: true } },
  { provider_id: "claude", profile_id: "empty", authenticated: true, eligibility: { eligible: false, reason: "EXHAUSTED" } },
  { provider_id: "codex", profile_id: "lab", authenticated: true, eligibility: { eligible: true } }
];
const codexHome = require("node:path").join(process.env.HOME, "codex-home-lab");
if (args[0] === "version") { console.log("IAPro Nexus 1.4.0 (linux/amd64)"); process.exit(0); }
if (args.join(" ") === "accounts list --json") { console.log(JSON.stringify(accounts)); process.exit(0); }
if (args[0] === "explain") { console.log(JSON.stringify({ selected_profile: { provider: args[1], name: "spare" } })); process.exit(0); }
if (args[0] === "inspect" && args[1] === "codex") {
  console.log(JSON.stringify({ profile: { provider: "codex", name: args[2], account_scope: { account_id: "secret-account-id" } },
    home_path: codexHome, isolation_vars: { CODEX_HOME: codexHome } }));
  process.exit(0);
}
const match = /^([a-z]+):([A-Za-z0-9._-]+)$/.exec(args[0] || "");
if (match && args[1] === "--") {
  console.error("⚡ [nexus] Using profile: " + args[0] + " (person@example.invalid; smart quota)"); // real Nexus prints identity on stderr
  const child = spawn(match[1], args.slice(2), { stdio: "inherit", env: { ...process.env, SHIM_NEXUS_PROFILE: args[0], ...(match[1] === "codex" ? { CODEX_HOME: codexHome } : {}) } });
  child.on("exit", code => process.exit(code ?? 1));
} else process.exit(64);
