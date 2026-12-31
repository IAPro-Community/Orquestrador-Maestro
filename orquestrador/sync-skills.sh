#!/usr/bin/env bash
set -eo pipefail

# Orquestrador Maestro - Unix skill synchronizer
# Usage: bash ~/.orquestrador/sync-skills.sh [--check|--dry-run|--apply] [--home-path PATH] [--prune] [--only PROG]
# 1.1.0: --apply preserva skills/arquivos desconhecidos por padrão (ADR-001).
# Quarentena para disabled-native/ só com --prune explícito.

MODE="check"
HOME_PATH="${HOME:-}"
PRUNE=false
ONLY_PROGRAMS=()

while [ "$#" -gt 0 ]; do
  case "$1" in
    --check)
      MODE="check"
      ;;
    --dry-run)
      MODE="dry-run"
      ;;
    --apply)
      MODE="apply"
      ;;
    --prune)
      PRUNE=true
      ;;
    --only)
      if [ "$#" -lt 2 ]; then
        echo "Error: --only requires a value." >&2
        exit 1
      fi
      IFS=',' read -r -a _only_parts <<< "$2"
      for _part in "${_only_parts[@]}"; do
        _part="$(printf '%s' "$_part" | tr '[:upper:]' '[:lower:]' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
        if [ -n "$_part" ]; then
          ONLY_PROGRAMS+=("$_part")
        fi
      done
      shift
      ;;
    --home-path)
      if [ "$#" -lt 2 ]; then
        echo "Error: --home-path requires a value." >&2
        exit 1
      fi
      HOME_PATH="$2"
      shift
      ;;
    --help|-h)
      sed -n '2,5p' "$0"
      exit 0
      ;;
    *)
      echo "Error: unknown parameter: $1" >&2
      exit 1
      ;;
  esac
  shift
done

should_sync_target() {
  local program="$1"
  if [ "${#ONLY_PROGRAMS[@]}" -eq 0 ]; then
    return 0
  fi
  for wanted in "${ONLY_PROGRAMS[@]}"; do
    if [ "$program" = "agents" ]; then
      case "$wanted" in freebuff|mimo|kimi|grok) return 0 ;; esac
    fi
    if [ "$wanted" = "$program" ]; then
      return 0
    fi
  done
  return 1
}

if [ -z "$HOME_PATH" ]; then
  echo "Error: HOME is not set. Pass --home-path PATH." >&2
  exit 1
fi

mkdir -p "$HOME_PATH"
HOME_PATH="$(CDPATH= cd -- "$HOME_PATH" && pwd -P)"
SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"

has_maestro_sync_core() {
  [ -f "$1/SKILL_INSTALL_POLICY.json" ] && [ -f "$1/bin/sync-managed-skill.js" ]
}

# Bundled files may supply the sync policy, never storage for a user's skills.
USER_CORE="$HOME_PATH/.orquestrador"
if has_maestro_sync_core "$HOME_PATH/.orquestrador"; then
  MAESTRO_ROOT="$HOME_PATH/.orquestrador"
elif has_maestro_sync_core "$HOME_PATH/.orquestrador-maestro"; then
  MAESTRO_ROOT="$HOME_PATH/.orquestrador-maestro"
  USER_CORE="$MAESTRO_ROOT"
else
  # `targets add` can create .orquestrador to store state before the user
  # installs the core. In that case, use this bundled synchronizer's files.
  MAESTRO_ROOT="$SCRIPT_DIR"
fi

resolve_home_relative() {
  local rel="$1"
  rel="${rel//\\//}"
  if [[ "$rel" == .orquestrador/* ]]; then
    rel="${rel#\.orquestrador/}"
    printf '%s/%s\n' "${2:-$MAESTRO_ROOT}" "$rel"
    return 0
  fi
  printf '%s/%s\n' "$HOME_PATH" "$rel"
}

POLICY_PATH="$MAESTRO_ROOT/SKILL_INSTALL_POLICY.json"
COMMUNITY_LIBRARY="$(resolve_home_relative ".orquestrador/skill-library/community-skills")"
CODEX_LIBRARY="$(resolve_home_relative ".orquestrador/skill-library/codex-skills")"
DISABLED_NATIVE_ROOT="$(resolve_home_relative ".orquestrador/skill-library/disabled-native" "$USER_CORE")"

# No hardcoded fallback TARGET_SPECS: when node is unavailable or policy is
# missing, fall back to a minimal safe set (orquestrador-maestro only) instead
# of duplicating the full policy. This prevents drift between the JSON policy
# and shell copies.
if [ -f "$POLICY_PATH" ] && command -v node >/dev/null 2>&1; then
  PARSED_TARGET_SPECS=()
  while IFS= read -r entry; do
    case "$entry" in
      LIB\|*)
        value="${entry#LIB|}"
        if [ -z "${COMMUNITY_LIBRARY_SET:-}" ]; then
          COMMUNITY_LIBRARY="$(resolve_home_relative "$value")"
          COMMUNITY_LIBRARY_SET=true
        elif [ -z "${CODEX_LIBRARY_SET:-}" ]; then
          CODEX_LIBRARY="$(resolve_home_relative "$value")"
          CODEX_LIBRARY_SET=true
        else
          DISABLED_NATIVE_ROOT="$(resolve_home_relative "$value" "$USER_CORE")"
        fi
        ;;
      TARGET\|*)
        PARSED_TARGET_SPECS+=("${entry#TARGET|}")
        ;;
    esac
  done < <(
    node -e '
      const fs = require("fs");
      const policy = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      if (policy.libraryRoots) {
        console.log("LIB|" + policy.libraryRoots.community);
        console.log("LIB|" + policy.libraryRoots.codex);
        console.log("LIB|" + policy.libraryRoots.disabledNative);
      }
      for (const [program, entry] of Object.entries(policy.nativeRoots || {})) {
        const allow = Array.isArray(entry.allowDirectories) ? entry.allowDirectories.join(",") : "";
        console.log(["TARGET", program, entry.path || "", String(entry.maxDirectories || 0), allow].join("|"));
      }
    ' "$POLICY_PATH"
  )
  if [ "${#PARSED_TARGET_SPECS[@]}" -gt 0 ]; then
    TARGET_SPECS=("${PARSED_TARGET_SPECS[@]}")
  fi
fi

# Minimal safe fallback when policy/node unavailable: sync only orquestrador-maestro.
if [ "${#TARGET_SPECS[@]}" -eq 0 ]; then
  echo "Warning: SKILL_INSTALL_POLICY.json unavailable or node missing — syncing orquestrador-maestro only." >&2
  TARGET_SPECS=(
    "codex|.codex/skills|64|orquestrador-maestro"
    "opencode|.opencode/skills|64|orquestrador-maestro"
    "agents|.agents/skills|64|orquestrador-maestro"
    "claude|.claude/skills|64|orquestrador-maestro"
    "cursor|.cursor/skills|64|orquestrador-maestro"
    "gemini|.gemini/skills|64|orquestrador-maestro"
    "windsurf|.windsurf/skills|64|orquestrador-maestro"
    "antigravity|.antigravity-skills/skills|64|orquestrador-maestro"
  )
fi

# npm ships codex/skills once, without the installed library mirror.
if [ ! -d "$CODEX_LIBRARY" ] &&
   [ -f "$SCRIPT_DIR/../skill-library/PUBLIC_SKILLS_MANIFEST.json" ] &&
   [ -f "$SCRIPT_DIR/../codex/skills/orquestrador-maestro/SKILL.md" ]; then
  CODEX_LIBRARY="$(CDPATH= cd -- "$SCRIPT_DIR/../codex/skills" && pwd -P)"
fi

CANONICAL_SOURCES=(
  "$MAESTRO_ROOT/skills"
  "$COMMUNITY_LIBRARY"
  "$CODEX_LIBRARY"
  "$HOME_PATH/.global-skills"
  "$HOME_PATH/.codex/skills"
)

CODEX_MANAGED_SOURCES=(
  "$CODEX_LIBRARY"
  "$HOME_PATH/.codex/skills"
)

filter_existing_dirs_into() {
  local __resultvar="$1"
  shift
  local result=()
  local path
  for path in "$@"; do
    [ -d "$path" ] && result+=("$path")
  done
  eval "$__resultvar=(\"\${result[@]}\")"
}

filter_existing_dirs_into CANONICAL_SOURCES "${CANONICAL_SOURCES[@]}"
filter_existing_dirs_into CODEX_MANAGED_SOURCES "${CODEX_MANAGED_SOURCES[@]}"

MANIFEST="$MAESTRO_ROOT/SKILLS_MANIFEST.json"
if [ -f "$MANIFEST" ] && command -v node >/dev/null 2>&1; then
  MUST_HAVE=()
  while IFS= read -r skill_name; do
    [ -n "$skill_name" ] && MUST_HAVE+=("$skill_name")
  done < <(node -e 'const fs=require("fs"); const manifest=JSON.parse(fs.readFileSync(process.argv[1],"utf8")); for (const [name, entry] of Object.entries(manifest.skills || {}).sort()) { if (entry.mirrorEverywhere) console.log(name); }' "$MANIFEST")
else
  MUST_HAVE=(
    "skill-saas-factory"
    "skill-saas-security-scan"
    "skill-ai-orchestration"
    "skill-multiagent-orchestration"
    "skill-quality-gate"
    "skill-repo-health"
    "skill-preflight"
    "skill-systematic-debugging"
    "skill-verification-before-completion"
    "skill-webapp-testing"
    "skill-release-engineering"
    "skill-adr"
    "skill-research-and-synthesis"
    "skill-frontend-excellence"
  )
fi

is_allowed_item() {
  local needle="$1"
  shift
  local item
  for item in "$@"; do
    [ "$needle" = "$item" ] && return 0
  done
  return 1
}

# A skill can be both mandatory and allowed. Schedule its canonical source
# once per target so the generated report has one rollback entry per skill.
if ! is_allowed_item "orquestrador-maestro" "${MUST_HAVE[@]}"; then
  MUST_HAVE=("orquestrador-maestro" "${MUST_HAVE[@]}")
fi

get_skill_source() {
  local name="$1"
  local root candidate
  for root in "${CANONICAL_SOURCES[@]}"; do
    candidate="$root/$name"
    if [ -f "$candidate/SKILL.md" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

get_dir_source() {
  local name="$1"
  local root candidate
  for root in "${CODEX_MANAGED_SOURCES[@]}" "${CANONICAL_SOURCES[@]}"; do
    candidate="$root/$name"
    if [ -d "$candidate" ]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

SYNC_RESULTS=()
get_applied_action() {
  local wanted_program="$1" wanted_skill="$2" row result_program result_skill result_action
  for row in "${SYNC_RESULTS[@]}"; do
    IFS='|' read -r result_program result_skill result_action <<< "$row"
    if [ "$result_program" = "$wanted_program" ] && [ "$result_skill" = "$wanted_skill" ]; then
      printf '%s\n' "$result_action"
      return 0
    fi
  done
  return 1
}

if [ "$MODE" = "apply" ]; then
  SYNC_OPERATIONS=()
  for entry in "${TARGET_SPECS[@]}"; do
    IFS='|' read -r program relative_root _max_dirs allow_csv <<EOF
$entry
EOF
    should_sync_target "$program" || continue
    target_root="$(resolve_home_relative "$relative_root")"
    for skill in "${MUST_HAVE[@]}"; do
      src="$(get_skill_source "$skill" || true)"
      [ -n "$src" ] || continue
      SYNC_OPERATIONS+=("$program" "$skill" "$src" "$target_root/$skill" "$target_root")
    done
    if [ -n "$allow_csv" ]; then
      IFS=',' read -r -a batch_allow_items <<< "$allow_csv"
      for name in "${batch_allow_items[@]}"; do
        [ -n "$name" ] || continue
        is_allowed_item "$name" "${MUST_HAVE[@]}" && continue
        if [ "$program" = "codex" ]; then
          src="$(get_dir_source "$name" || true)"
        else
          src="$(get_skill_source "$name" || true)"
        fi
        [ -n "$src" ] || continue
        SYNC_OPERATIONS+=("$program" "$name" "$src" "$target_root/$name" "$target_root")
      done
    fi
  done
  if [ "${#SYNC_OPERATIONS[@]}" -gt 0 ]; then
    SYNC_BATCH_OUTPUT="$(printf '%s\0' "${SYNC_OPERATIONS[@]}" | node "$MAESTRO_ROOT/bin/sync-managed-skill.js" apply-batch --nul)" || {
      echo "Error: managed native skill synchronization failed; previous snapshots remain in the update backup." >&2
      exit 1
    }
    while IFS= read -r row; do
      [ -n "$row" ] && SYNC_RESULTS+=("$row")
    done <<< "$SYNC_BATCH_OUTPUT"
  fi
fi

skill_different() {
  local src="$1"
  local dest="$2"
  if [ ! -d "$dest" ]; then
    return 0
  fi
  if diff -qr "$src" "$dest" >/dev/null 2>&1; then
    return 1
  fi
  return 0
}

path_under_root() {
  local path="$1"
  local root="$2"
  local resolved_path resolved_root

  mkdir -p "$(dirname "$path")"
  resolved_path="$(CDPATH= cd -- "$(dirname "$path")" && pwd -P)/$(basename "$path")"
  resolved_root="$(CDPATH= cd -- "$root" && pwd -P)"

  case "$resolved_path" in
    "$resolved_root"|"$resolved_root"/*)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

move_native_extra() {
  local src="$1"
  local target_root="$2"
  local disabled_root="$3"
  local program="$4"
  local stamp="$5"
  local leaf destination suffix

  if ! path_under_root "$src" "$target_root"; then
    echo "Refusing to move native skill outside target root: $src" >&2
    return 1
  fi

  mkdir -p "$disabled_root/$program/$stamp"
  leaf="$(basename "$src")"
  destination="$disabled_root/$program/$stamp/$leaf"
  suffix=1
  while [ -e "$destination" ]; do
    destination="$disabled_root/$program/$stamp/${leaf}-${suffix}"
    suffix=$((suffix + 1))
  done

  if ! path_under_root "$destination" "$disabled_root"; then
    echo "Refusing to move native skill outside disabled root: $destination" >&2
    return 1
  fi

  if [ -L "$src" ]; then
    # Never move a link into quarantine: record its target and remove only the link.
    destination="$destination.link.txt"
    printf '%s -> %s\n' "$src" "$(readlink "$src")" > "$destination"
    rm "$src"
  else
    mv "$src" "$destination"
  fi
  printf '%s\n' "$destination"
}

stamp="$(date +%Y%m%d-%H%M%S)"

printf 'Program\tType\tItem\tAction\tTarget\tDetail\n'

for entry in "${TARGET_SPECS[@]}"; do
  IFS='|' read -r program relative_root _max_dirs allow_csv <<EOF
$entry
EOF

  if ! should_sync_target "$program"; then
    continue
  fi

  target_root="$(resolve_home_relative "$relative_root")"
  target_exists=false
  [ -d "$target_root" ] && target_exists=true

  for skill in "${MUST_HAVE[@]}"; do
    src="$(get_skill_source "$skill" || true)"
    dest="$target_root/$skill"
    action="ok"

    if [ -z "$src" ]; then
      action="missing-source"
    elif [ "$target_exists" = false ]; then
      action="missing-target"
    elif [ ! -f "$dest/SKILL.md" ]; then
      action="copy"
    elif skill_different "$src" "$dest"; then
      action="update"
    fi

    if [ "$MODE" = "apply" ] && [ -n "$src" ] && [[ "$action" =~ ^(missing-target|copy|update)$ ]]; then
      action="$(get_applied_action "$program" "$skill" || true)"
      if [ -z "$action" ]; then echo "Error: sync plan did not include $program/$skill." >&2; exit 1; fi
      target_exists=true
    fi

    printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$program" "canonical" "$skill" "$action" "$target_root" ""
  done

  if [ -n "$allow_csv" ]; then
    IFS=',' read -r -a allow_items <<< "$allow_csv"
    for name in "${allow_items[@]}"; do
      [ -z "$name" ] && continue
      is_allowed_item "$name" "${MUST_HAVE[@]}" && continue
      if [ "$program" = "codex" ]; then
        src="$(get_dir_source "$name" || true)"
      else
        src="$(get_skill_source "$name" || true)"
      fi
      dest="$target_root/$name"
      action="ok"

      if [ -z "$src" ]; then
        action="missing-source"
      elif [ "$target_exists" = false ]; then
        action="missing-target"
      elif [ ! -d "$dest" ]; then
        action="copy"
      elif skill_different "$src" "$dest"; then
        action="update"
      fi

      if [ "$MODE" = "apply" ] && [ -n "$src" ] && [[ "$action" =~ ^(missing-target|copy|update)$ ]]; then
        action="$(get_applied_action "$program" "$name" || true)"
        if [ -z "$action" ]; then echo "Error: sync plan did not include $program/$name." >&2; exit 1; fi
        target_exists=true
      fi

      printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$program" "native-compatibility" "$name" "$action" "$target_root" ""
    done
  else
    allow_items=()
  fi

  if [ -d "$target_root" ]; then
    while IFS= read -r native_dir; do
      [ -z "$native_dir" ] && continue
      native_name="$(basename "$native_dir")"
      if is_allowed_item "$native_name" "${MUST_HAVE[@]}" "${allow_items[@]:-}"; then
        continue
      fi

      action="extra-native"
      detail="preserved (use --prune to offload)"
      if [ "$MODE" = "apply" ] && [ "$PRUNE" = true ]; then
        detail="$(move_native_extra "$native_dir" "$target_root" "$DISABLED_NATIVE_ROOT" "$program" "$stamp")"
        action="offloaded"
      fi

      printf '%s\t%s\t%s\t%s\t%s\t%s\n' "$program" "native-prune" "$native_name" "$action" "$target_root" "$detail"
    done < <(find "$target_root" -mindepth 1 -maxdepth 1 -type d | sort)
  fi
done
