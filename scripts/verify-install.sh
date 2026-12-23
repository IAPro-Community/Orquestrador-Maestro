#!/usr/bin/env bash
set -eo pipefail

# Orquestrador Maestro - Unix install verification
# Usage: bash scripts/verify-install.sh [--home-path PATH] [--skip-tool-profiles] [--core-only] [--strict] [--verbose-paths]
# 1.1.0: --strict also asserts full MUST_HAVE mirror + MANAGED_FILES + policy v2 (loss detection, issues #38/#39).

HOME_PATH="${HOME:-}"
SKIP_TOOL_PROFILES=false
CORE_ONLY=false
STRICT=false
VERBOSE_PATHS=false
ISSUES=()
PROFILE_SCOPE_ACTIVE=false
PROFILE_ROOTS=()

should_check_profile_path() {
  local candidate="$1" root
  if [ "$PROFILE_SCOPE_ACTIVE" = false ]; then return 0; fi
  case "$candidate" in "$ORQUESTRADOR"/*) return 0 ;; esac
  for root in "${PROFILE_ROOTS[@]+"${PROFILE_ROOTS[@]}"}"; do
    case "$candidate" in "$HOME_PATH/$root"|"$HOME_PATH/$root"/*) return 0 ;; esac
  done
  return 1
}

if [ "$(id -u)" -eq 0 ] && [ -n "${SUDO_USER:-}" ] && [ -z "${ORQUESTRADOR_ALLOW_ROOT_INSTALL:-}" ]; then
  echo "Warning: verification is running as root via sudo and may inspect /var/root." >&2
  echo "Run it again as the normal user or pass --home-path explicitly." >&2
fi

count_args() {
  echo "$#"
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --home-path)
      if [ "$#" -lt 2 ]; then
        echo "Error: --home-path requires a value." >&2
        exit 1
      fi
      HOME_PATH="$2"
      shift
      ;;
    --skip-tool-profiles)
      SKIP_TOOL_PROFILES=true
      ;;
    --core-only)
      CORE_ONLY=true
      ;;
    --strict)
      STRICT=true
      ;;
    --verbose-paths)
      VERBOSE_PATHS=true
      ;;
    --help|-h)
      sed -n '2,4p' "$0"
      exit 0
      ;;
    *)
      echo "Error: unknown parameter: $1" >&2
      exit 1
      ;;
  esac
  shift
done

if [ -z "$HOME_PATH" ]; then
  echo "Error: HOME is not set. Pass --home-path PATH." >&2
  exit 1
fi

HOME_PATH="$(CDPATH= cd -- "$HOME_PATH" && pwd -P)"
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd -P)"

add_issue() {
  ISSUES+=("$1")
}

assert_path() {
  local path="$1"
  local label="$2"
  should_check_profile_path "$path" || return 0
  if [ ! -e "$path" ]; then
    add_issue "$label missing: $path"
  fi
}

assert_file_contains() {
  local path="$1"
  local pattern="$2"
  local label="$3"
  should_check_profile_path "$path" || return 0
  if [ ! -f "$path" ]; then return 0; fi
  if ! grep -Eq "$pattern" "$path"; then
    add_issue "$label does not include expected content: $path"
  fi
}

assert_file_line_count_at_most() {
  local path="$1"
  local max_lines="$2"
  local label="$3"
  local line_count
  should_check_profile_path "$path" || return 0
  if [ ! -f "$path" ]; then return 0; fi
  line_count="$(wc -l < "$path" | tr -d ' ')"
  if [ "${line_count:-0}" -gt "$max_lines" ]; then
    add_issue "$label is too large for a compact hook router ($line_count lines > $max_lines): $path"
  fi
}

assert_file_not_contains() {
  local path="$1"
  local pattern="$2"
  local label="$3"
  should_check_profile_path "$path" || return 0
  if [ ! -f "$path" ]; then return 0; fi
  if grep -Eqi "$pattern" "$path"; then
    add_issue "$label still contains a legacy hook catalog marker: $path"
  fi
}

count_dirs() {
  local path="$1"
  if [ ! -d "$path" ]; then echo 0; return 0; fi
  find "$path" -maxdepth 1 -type d ! -path "$path" | wc -l | tr -d ' '
}

# Budget applies to directories Maestro installed; other tools' skills are not ours to remove.
count_managed_dirs() {
  local path="$1"
  if [ -f "$path/.orquestrador-managed-skills.json" ] && command -v node >/dev/null 2>&1; then
    node -e '
      const fs = require("fs"), p = require("path"), root = process.argv[1];
      const state = JSON.parse(fs.readFileSync(p.join(root, ".orquestrador-managed-skills.json"), "utf8"));
      console.log(Object.keys(state.skills).filter((name) => fs.existsSync(p.join(root, name))).length);
    ' "$path" 2>/dev/null && return 0
  fi
  count_dirs "$path"
}

count_files() {
  local path="$1"
  if [ ! -d "$path" ]; then echo 0; return 0; fi
  find "$path" -maxdepth 1 -type f | wc -l | tr -d ' '
}

ORQUESTRADOR="$HOME_PATH/.orquestrador"
LEGACY_ORQUESTRADOR="$HOME_PATH/.orquestrador-maestro"
if [ ! -d "$ORQUESTRADOR" ] && [ -d "$LEGACY_ORQUESTRADOR" ]; then
  ORQUESTRADOR="$LEGACY_ORQUESTRADOR"
fi
MAESTRO_REFERENCE="$(basename "$ORQUESTRADOR")"
if [ -d "$LEGACY_ORQUESTRADOR" ]; then
  add_issue "Legacy Orquestrador directory remains: $LEGACY_ORQUESTRADOR. Run orquestrador-maestro update to consolidate it into .orquestrador."
fi
CODEX="$HOME_PATH/.codex"
INSTALL_POLICY="$ORQUESTRADOR/SKILL_INSTALL_POLICY.json"
NATIVE_ROOT_SPECS=(
  "codex|$HOME_PATH/.codex/skills|64"
  "opencode|$HOME_PATH/.opencode/skills|64"
  "agents|$HOME_PATH/.agents/skills|64"
  "claude|$HOME_PATH/.claude/skills|64"
  "cursor|$HOME_PATH/.cursor/skills|64"
  "gemini|$HOME_PATH/.gemini/skills|64"
  "windsurf|$HOME_PATH/.windsurf/skills|64"
  "antigravity|$HOME_PATH/.antigravity-skills/skills|64"
)

if [ -f "$INSTALL_POLICY" ] && command -v node >/dev/null 2>&1; then
  NATIVE_ROOT_SPECS=()
  while IFS='|' read -r program rel_path max_dirs; do
    [ -z "$program" ] && continue
    rel_path="${rel_path//\\//}"
    NATIVE_ROOT_SPECS+=("$program|$HOME_PATH/$rel_path|$max_dirs")
  done < <(
    node -e '
      const fs = require("fs");
      const policy = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      for (const [program, entry] of Object.entries(policy.nativeRoots || {})) {
        console.log([program, entry.path || "", String(entry.maxDirectories || 0)].join("|"));
      }
    ' "$INSTALL_POLICY"
  )
fi

if [ "$STRICT" = true ]; then
  if ! command -v node >/dev/null 2>&1 || ! node "$SCRIPT_DIR/managed-files.js" inspect "$ORQUESTRADOR" >/dev/null 2>&1; then
    add_issue "Strict: managed core files are missing or modified, or MANAGED_FILES.json is unsupported; review the update report and run update."
  fi
fi

assert_path "$ORQUESTRADOR/rules.md" "Orquestrador rules"
assert_path "$ORQUESTRADOR/maestro.md" "Orquestrador maestro"
assert_path "$ORQUESTRADOR/PERSISTENCE.md" "Orquestrador persistence contract"
assert_path "$ORQUESTRADOR/PROJECT_DEV_HIERARCHY.md" "Project DEV hierarchy"
assert_path "$ORQUESTRADOR/bin/init-project-dev.sh" "Project DEV Unix initializer"
assert_path "$ORQUESTRADOR/bin/init-project-dev.ps1" "Project DEV Windows initializer"
assert_path "$ORQUESTRADOR/bin/compact-worklog.sh" "Project DEV Unix worklog compactor"
assert_path "$ORQUESTRADOR/bin/compact-worklog.ps1" "Project DEV Windows worklog compactor"
assert_path "$ORQUESTRADOR/bin/check-dev-gates.sh" "Project DEV Unix gate checker"
assert_path "$ORQUESTRADOR/bin/check-dev-gates.ps1" "Project DEV Windows gate checker"
assert_path "$ORQUESTRADOR/bin/dev-context-tools.js" "Project DEV context helper"
assert_path "$ORQUESTRADOR/sync-skills.sh" "Unix skill synchronizer"
assert_path "$ORQUESTRADOR/sync-skills.ps1" "Windows skill synchronizer"
assert_path "$ORQUESTRADOR/SKILLS_INDEX.md" "Orquestrador skills index"
assert_path "$ORQUESTRADOR/SKILLS_ROUTER.json" "Orquestrador skills router"
assert_path "$ORQUESTRADOR/SKILL_INSTALL_POLICY.json" "Orquestrador skill install policy"
assert_path "$ORQUESTRADOR/SKILLS_DISCOVERY.json" "Orquestrador local skills inventory"
assert_path "$ORQUESTRADOR/MANAGED_FILES.json" "Orquestrador managed files manifest (1.1.0+)"
assert_path "$ORQUESTRADOR/skills" "Orquestrador canonical skills"
assert_path "$ORQUESTRADOR/skills/skill-open-code-review/SKILL.md" "Deprecated alias skill-open-code-review (1.1.0 compat)"
assert_path "$ORQUESTRADOR/skills/skill-open-code-delegate/SKILL.md" "Deprecated alias skill-open-code-delegate (1.1.0 compat)"
assert_path "$HOME_PATH/AGENTS.md" "Global AGENTS.md"

# 1.1.0: policy must be v2 (aliases + 64 dirs). Pre-1.1.0 installs warn to update.
if [ -f "$INSTALL_POLICY" ] && command -v node >/dev/null 2>&1; then
  policy_version="$(node -e 'try{console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).version||0)}catch{console.log(0)}' "$INSTALL_POLICY")"
  if [ "${policy_version:-0}" != "2" ]; then
    add_issue "Orquestrador skill install policy is not v2 (found v${policy_version:-unknown}); run 'orquestrador-maestro update' to install the latest release: $INSTALL_POLICY"
  fi
fi

assert_file_contains "$HOME_PATH/AGENTS.md" "DEV/" "Global AGENTS.md"
assert_file_contains "$HOME_PATH/AGENTS.md" "DEV/WORKLOG\\.md" "Global AGENTS.md"
assert_file_contains "$ORQUESTRADOR/rules.md" "DEV/WORKLOG\\.md" "Orquestrador rules"
assert_file_contains "$ORQUESTRADOR/maestro.md" "PERSISTENCE\\.md" "Orquestrador maestro"
assert_file_contains "$ORQUESTRADOR/PROJECT_DEV_HIERARCHY.md" "DEV/WORKLOG\\.md" "Project DEV hierarchy"

# 1.1.0: the Codex CLI, IDE extension and ChatGPT desktop app all read
# $CODEX_HOME (default ~/.codex). If it is set elsewhere, those clients never
# see the skills installed here — a silent, total loss for Codex users.
# This is an environment check, so it applies even with --core-only.
if [ "$CORE_ONLY" = false ] || [ "$STRICT" = true ]; then
  if command -v node >/dev/null 2>&1; then
    CODEX_HOME_DIVERGENT="$(node -e 'const m=require(process.argv[1]);process.stdout.write(m.resolveCodexHome().divergent?"1":"0");' "$REPO_ROOT/orquestrador/lib/codex-home.js" 2>/dev/null || echo 0)"
    if [ "$CODEX_HOME_DIVERGENT" = "1" ]; then
      add_issue "CODEX_HOME diverges from the directory Maestro installs into (~/.codex). Codex CLI/IDE/ChatGPT desktop app read CODEX_HOME and will NOT see these skills. Set CODEX_HOME identically everywhere or unset it."
    fi
  fi
fi

if [ "$CORE_ONLY" = false ]; then
  assert_path "$CODEX/skills" "Codex skills"
  assert_path "$CODEX/agents" "Codex agents"
  assert_path "$CODEX/prompts" "Codex prompts"

  for spec in "${NATIVE_ROOT_SPECS[@]+"${NATIVE_ROOT_SPECS[@]}"}"; do
    IFS='|' read -r program root_path max_dirs <<EOF
$spec
EOF
    assert_path "$root_path" "Native skill root $program"
    dir_count="$(count_managed_dirs "$root_path")"
    if [ "${dir_count:-0}" -gt "${max_dirs:-0}" ]; then
      add_issue "Native skill root $program is oversized for low-token operation ($dir_count managed directories > $max_dirs): $root_path"
    fi
  done
  assert_path "$HOME_PATH/.agents/skills/orquestrador-maestro/SKILL.md" "Freebuff shared Maestro skill"
  if [ "$STRICT" = true ] && [ -f "$ORQUESTRADOR/SKILLS_MANIFEST.json" ] && command -v node >/dev/null 2>&1; then
    # --strict: every MUST_HAVE skill must exist in every native root (loss detection).
    while IFS='|' read -r skill_name; do
      [ -z "$skill_name" ] && continue
      for spec in "${NATIVE_ROOT_SPECS[@]+"${NATIVE_ROOT_SPECS[@]}"}"; do
        IFS='|' read -r program root_path _max <<EOF
$spec
EOF
        if [ ! -f "$root_path/$skill_name/SKILL.md" ]; then
          add_issue "Strict: skill $skill_name missing in native root $program: $root_path/$skill_name/SKILL.md (re-run sync --apply)"
        fi
      done
    done < <(node -e 'const fs=require("fs"); const m=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); const out=new Set(["orquestrador-maestro","skill-open-code-review","skill-open-code-delegate"]); for (const [n,e] of Object.entries(m.skills||{})) if(e.mirrorEverywhere) out.add(n); for (const n of [...out].sort()) console.log(n+"|");' "$ORQUESTRADOR/SKILLS_MANIFEST.json")
  fi
fi

if [ "$CORE_ONLY" = false ] && [ "$SKIP_TOOL_PROFILES" = false ]; then
  if [ -f "$ORQUESTRADOR/INSTALL_PROFILES.json" ]; then
    if ! profile_roots_output="$(node "$(dirname "${BASH_SOURCE[0]}")/install-profile-state.js" roots "$ORQUESTRADOR")"; then
      echo "Install verification failed: invalid install profile metadata." >&2
      exit 1
    fi
    while IFS= read -r profile_root; do
      if [ -n "$profile_root" ]; then PROFILE_ROOTS+=("$profile_root"); fi
    done <<< "$profile_roots_output"
    PROFILE_SCOPE_ACTIVE=true
  fi
  assert_path "$HOME_PATH/.codex/AGENTS.md" "Codex AGENTS profile"
  assert_path "$HOME_PATH/.config/opencode/AGENTS.md" "OpenCode global AGENTS profile"
  assert_path "$HOME_PATH/.config/opencode/opencode.json" "OpenCode global config"
  assert_path "$HOME_PATH/.opencode/default-skill.json" "OpenCode default skill profile"
  assert_path "$HOME_PATH/.opencode/hooks.md" "OpenCode hooks profile"
  assert_path "$HOME_PATH/.claude/CLAUDE.md" "Claude global memory"
  assert_path "$HOME_PATH/.claude/hooks.md" "Claude hooks profile"
  assert_path "$HOME_PATH/.cursor/AGENTS.md" "Cursor AGENTS profile"
  assert_path "$HOME_PATH/.cursor/rules/orquestrador-maestro.mdc" "Cursor Orquestrador rule"
  assert_path "$HOME_PATH/.cursor/commands/maestro.md" "Cursor Maestro command"
  assert_path "$HOME_PATH/.cursor/hooks.md" "Cursor hooks profile"
  assert_path "$HOME_PATH/.gemini/GEMINI.md" "Gemini global context"
  assert_path "$HOME_PATH/.gemini/hooks.md" "Gemini hooks profile"
  assert_path "$HOME_PATH/.codeium/windsurf/memories/global_rules.md" "Windsurf global rules"
  assert_path "$HOME_PATH/.windsurf/hooks.md" "Windsurf hooks profile"
  assert_path "$HOME_PATH/.mimo/AGENTS.md" "MiMo Code global AGENTS profile"
  assert_path "$HOME_PATH/.kimi-code/AGENTS.md" "Kimi Code global AGENTS profile"
  assert_path "$HOME_PATH/.kimi-code/config.toml" "Kimi Code global config"
  assert_path "$HOME_PATH/.grok/config.toml" "Grok global config"
  assert_path "$HOME_PATH/antigravity-rules.json" "Antigravity global rules"
  assert_path "$HOME_PATH/.antigravity/antigravity.json" "Antigravity integration config"
  assert_path "$HOME_PATH/.antigravity/settings.json" "Antigravity settings"
  assert_path "$HOME_PATH/.ai-standards/core/rules.md" "Antigravity AI standards rules"
  assert_path "$HOME_PATH/.ai-standards/core/workflow.md" "Antigravity AI standards workflow"

  assert_file_contains "$HOME_PATH/.codex/AGENTS.md" "AGENTS.md" "Codex AGENTS profile"
  assert_file_contains "$HOME_PATH/.config/opencode/AGENTS.md" "AGENTS.md" "OpenCode global AGENTS profile"
  assert_file_contains "$HOME_PATH/.claude/CLAUDE.md" "AGENTS.md" "Claude global memory"
  assert_file_contains "$HOME_PATH/.cursor/AGENTS.md" "AGENTS.md" "Cursor AGENTS profile"
  assert_file_contains "$HOME_PATH/.cursor/rules/orquestrador-maestro.mdc" "AGENTS.md" "Cursor Orquestrador rule"
  assert_file_contains "$HOME_PATH/.cursor/commands/maestro.md" "DEV/HANDOFF\\.md" "Cursor Maestro command"
  assert_file_contains "$HOME_PATH/.gemini/GEMINI.md" "AGENTS.md" "Gemini global context"
  assert_file_contains "$HOME_PATH/.codeium/windsurf/memories/global_rules.md" "AGENTS.md" "Windsurf global rules"
  assert_file_contains "$HOME_PATH/.mimo/AGENTS.md" "AGENTS.md" "MiMo Code global AGENTS profile"
  assert_file_contains "$HOME_PATH/.kimi-code/AGENTS.md" "AGENTS.md" "Kimi Code global AGENTS profile"
  assert_file_contains "$HOME_PATH/.kimi-code/config.toml" "extra_skill_dirs" "Kimi Code global config"
  assert_file_contains "$HOME_PATH/.grok/config.toml" "\\.agents/skills" "Grok global config"
  assert_file_contains "$HOME_PATH/antigravity-rules.json" "\\.ai-standards" "Antigravity global rules"
  assert_file_contains "$HOME_PATH/.antigravity/antigravity.json" "\\.orquestrador" "Antigravity integration config"
  assert_file_contains "$HOME_PATH/.ai-standards/core/rules.md" "DEV/WORKLOG\\.md" "Antigravity AI standards rules"

  HOOK_CHECKS=(
    "$ORQUESTRADOR/hooks.md|80|Orquestrador hooks profile"
    "$HOME_PATH/.opencode/hooks.md|30|OpenCode hooks profile"
    "$HOME_PATH/.claude/hooks.md|20|Claude hooks profile"
    "$HOME_PATH/.cursor/hooks.md|20|Cursor hooks profile"
    "$HOME_PATH/.gemini/hooks.md|20|Gemini hooks profile"
    "$HOME_PATH/.windsurf/hooks.md|20|Windsurf hooks profile"
  )

  for hook_check in "${HOOK_CHECKS[@]}"; do
    IFS='|' read -r hook_path hook_max hook_label <<< "$hook_check"
    assert_file_contains "$hook_path" "route explain --compact" "$hook_label"
    assert_file_line_count_at_most "$hook_path" "$hook_max" "$hook_label"
    assert_file_not_contains "$hook_path" "(GLOBAL SKILLS HOOKS|Complete Skill Reference with Descriptions)" "$hook_label"
  done

  OPENCODE_CONFIG="$HOME_PATH/.config/opencode/opencode.json"
  if should_check_profile_path "$OPENCODE_CONFIG" && [ -f "$OPENCODE_CONFIG" ]; then
    if ! node -e 'const c=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8")); const a=c.instructions; if(!Array.isArray(a)||!a.includes("~/AGENTS.md")||a.some(x=>typeof x==="string"&&/^~\/\.orquestrador(?:-maestro)?\/(?:SKILLS_ROUTER\.json|SKILLS_INDEX\.md)$/.test(x)))process.exit(1)' "$OPENCODE_CONFIG"; then
      add_issue "OpenCode global config must use the compact contract without eager catalogs: $OPENCODE_CONFIG"
    fi
  fi
fi

if [ "$(count_args "${ISSUES[@]+"${ISSUES[@]}"}")" -gt 0 ]; then
  echo "Install verification failed:"
  for issue in "${ISSUES[@]+"${ISSUES[@]}"}"; do
    echo "  - $issue"
  done
  exit 1
fi

if [ "$CORE_ONLY" = true ] || [ "$SKIP_TOOL_PROFILES" = true ]; then
  TOOL_PROFILES_CHECKED=false
else
  TOOL_PROFILES_CHECKED=true
fi

echo "Install verification passed."
if [ "$VERBOSE_PATHS" = true ]; then
  echo "HomePath: $HOME_PATH"
else
  echo "HomePath: [redacted]"
fi
echo "OrquestradorSkills: $(count_dirs "$ORQUESTRADOR/skills")"
echo "CodexSkills: $(count_dirs "$CODEX/skills")"
echo "CodexAgents: $(count_files "$CODEX/agents")"
echo "CodexPrompts: $(count_files "$CODEX/prompts")"
echo "AgentSkills: $(count_dirs "$HOME_PATH/.agents/skills")"
echo "ClaudeSkills: $(count_dirs "$HOME_PATH/.claude/skills")"
echo "OpenCodeSkills: $(count_dirs "$HOME_PATH/.opencode/skills")"
echo "CursorSkills: $(count_dirs "$HOME_PATH/.cursor/skills")"
echo "GeminiSkills: $(count_dirs "$HOME_PATH/.gemini/skills")"
echo "WindsurfSkills: $(count_dirs "$HOME_PATH/.windsurf/skills")"
echo "AntigravitySkills: $(count_dirs "$HOME_PATH/.antigravity-skills/skills")"
echo "ToolProfilesChecked: $TOOL_PROFILES_CHECKED"
if [ "$PROFILE_SCOPE_ACTIVE" = true ]; then
  echo "ToolProfileScope: recorded installation (${#PROFILE_ROOTS[@]} profiles)"
else
  echo "ToolProfileScope: all supported profiles (legacy installation or skipped)"
fi
echo "CoreOnly: $CORE_ONLY"
