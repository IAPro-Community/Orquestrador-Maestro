"use strict";

// 1.1.0 (SEC-03): deterministic deny policy for shell commands spawned by
// the runtime. Prompt-level bans in SKILL.md are advisory; these rules are
// enforced in code before spawn (see runtime/verification/engine.js).
// Rule definitions live in orquestrador/POLICY_DENY.json; this module embeds
// the same patterns so enforcement works from any installed root.
// Parity is checked by tests/policy-enforcer.test.js.

const { parseShellCommand } = require("../verification/command-line");

// Git by name or path, followed by any global options ("git -C dir push", "/usr/bin/git push", "git.exe push").
const GIT_WORD = String.raw`(?:[^\s"'\\]|\\["']|\\(?!["'])|"[^"\n]*"|'[^'\n]*')+`;
const GIT_START = String.raw`(^|[\s;&|/\\"'(\x60])git(?:\.exe)?["']?(?:\s+(?:(?:-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env|--super-prefix|--attr-source)\s+${GIT_WORD}|-(?!(?:c|-git-dir|-work-tree|-namespace|-exec-path|-config-env|-super-prefix|-attr-source)\s)${GIT_WORD}))*\s+`;

const DENY_RULES = Object.freeze([
  Object.freeze({
    id: "deny:git-push",
    description: "Forbid git push from automated verification/execution.",
    pattern: new RegExp(GIT_START + "[\"']?push(?![\\w-])", "i")
  }),
  Object.freeze({
    id: "deny:git-commit",
    description: "Forbid git commit from automated verification/execution.",
    pattern: new RegExp(GIT_START + "[\"']?commit(?![\\w-])", "i")
  }),
  Object.freeze({
    id: "deny:yolo-full-auto",
    description: "Forbid unattended full-auto flags in high-risk operations.",
    pattern: /(--yolo|--full-auto)\b/i
  }),
  Object.freeze({
    id: "deny:destructive-rm",
    description: "Forbid recursive removal of filesystem roots, home, or with --no-preserve-root.",
    pattern: /(^|[\s;&|])rm\s+(-[a-zA-Z]*r[a-zA-Z]*f?|-[a-zA-Z]*f[a-zA-Z]*r?|--recursive|--force)\s+[^\n]*?(--no-preserve-root|(\/|~|\$HOME|%USERPROFILE%|\$env:USER_?PROFILE))(?=$|[\s;&|/])/i
  }),
  Object.freeze({
    id: "deny:secret-in-command",
    description: "Forbid service-role credentials or bearer tokens inline in spawned commands.",
    pattern: /((service_role|service-role).{0,64}(eyJ[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9-_]{8,})|(Bearer\s+eyJ[A-Za-z0-9_-]{8,})|(sk-[A-Za-z0-9_-]{20,}))/i
  }),
  Object.freeze({
    id: "deny:pipe-to-shell",
    description: "Forbid curl/wget piped directly into a shell.",
    pattern: /\b(curl|wget)\b[^\n|]*\|\s*\/?(bin\/(ba)?sh|(ba)?sh|pwsh|powershell|zsh|dash)\b/i
  })
]);

function isDeniedCommand(command) {
  const text = typeof command === "string" ? command : String(command ?? "");
  // To a shell, pu"sh" and "/" are the same words without the quotes.
  const unquoted = text.replace(/(["'])([^\s"']*)\1/g, "$2");
  for (const rule of DENY_RULES) {
    if (rule.pattern.test(text) || rule.pattern.test(unquoted)) {
      return Object.freeze({ denied: true, rule: rule.id, description: rule.description });
    }
  }
  // The runtime starts the command with these arguments: whatever the quoting, they say which subcommand runs.
  const [program, ...args] = parseShellCommand(text);
  return program ? deniedGitSubcommand(program, args) : null;
}

// Git also accepts shortened long options ("--op") and grouped short ones ("-lO<program>").
const RUNS_PROGRAM = /^(?:-O|--op|--ext|--textc)/;
const GREP_RUNS_PROGRAM = /^-(?!-).*O/;
// Global options that take the next argument as their value.
const GIT_VALUE_OPTION = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env", "--super-prefix", "--attr-source"]);
const GIT_READ = new Set(["log", "show", "shortlog", "blame", "rev-list", "diff", "grep"]);

// Separate arguments may hold spaces ("-C", "my project"), which the text rules cannot tell apart.
function deniedGitSubcommand(command, args) {
  if (!/^git(?:\.exe)?$/i.test(String(command).split(/[\\/]/).pop())) return null;
  let index = 0;
  while (index < args.length && args[index].startsWith("-")) index += GIT_VALUE_OPTION.has(args[index]) ? 2 : 1;
  const rule = DENY_RULES.find((entry) => entry.id === "deny:git-" + String(args[index]).toLowerCase());
  return rule ? Object.freeze({ denied: true, rule: rule.id, description: rule.description }) : null;
}

// Same policy for a program started directly with separate arguments. `git log --grep="manual git commit"` only
// searches for that text; nothing after a read-only subcommand is a command. Options that make Git run another
// program, or anything before the subcommand, keep the full rule set. Credentials are refused in every case.
function isDeniedArgv(command, args = []) {
  const text = [command, ...args].join(" ");
  const denial = isDeniedCommand(text) || deniedGitSubcommand(command, args);
  // "-C dir" only chooses the folder; any other option before the subcommand may make Git run something.
  let start = 0;
  while (args[start] === "-C") start += 2;
  const subcommand = args[start];
  const read = /^git(?:\.exe)?$/i.test(command) && GIT_READ.has(subcommand) &&
    !args.slice(start).some((arg) => RUNS_PROGRAM.test(arg) || (subcommand === "grep" && GREP_RUNS_PROGRAM.test(arg)));
  if (!denial || !read) return denial;
  const secret = DENY_RULES.find((rule) => rule.id === "deny:secret-in-command");
  return secret.pattern.test(text) ? Object.freeze({ denied: true, rule: secret.id, description: secret.description }) : null;
}

module.exports = { DENY_RULES, isDeniedCommand, isDeniedArgv };
