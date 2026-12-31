#!/usr/bin/env bash
set -eo pipefail

# Orquestrador Maestro - Unix installer engine
# Usage: bash scripts/install.sh [--home-path PATH] [--force] [--skip-skill-sync] [--skip-extra-skills] [--skip-community-skills] [--install-tool-profiles] [--only ID] [--dry-run] [--list-targets] [--uninstall] [--all-targets] [--non-interactive]

HOME_PATH="${HOME:-}"
FORCE=false
SKIP_SKILL_SYNC=false
SKIP_EXTRA_SKILLS=false
SKIP_COMMUNITY_SKILLS=false
INSTALL_TOOL_PROFILES=false
ONLY_COMPONENTS=()
DRY_RUN=false
LIST_TARGETS=false
UNINSTALL=false
NON_INTERACTIVE=false
ALL_TARGETS=false
VERBOSE_PATHS=false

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
    --force)
      FORCE=true
      ;;
    --skip-skill-sync)
      SKIP_SKILL_SYNC=true
      ;;
    --skip-extra-skills)
      SKIP_EXTRA_SKILLS=true
      ;;
    --skip-community-skills)
      SKIP_COMMUNITY_SKILLS=true
      ;;
    --install-tool-profiles)
      INSTALL_TOOL_PROFILES=true
      ;;
    --only)
      if [ "$#" -lt 2 ]; then
        echo "Error: --only requires a value." >&2
        exit 1
      fi
      IFS=',' read -r -a only_parts <<< "$2"
      for only_part in "${only_parts[@]}"; do
        only_part="$(printf '%s' "$only_part" | tr '[:upper:]' '[:lower:]' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
        if [ -n "$only_part" ]; then
          ONLY_COMPONENTS+=("$only_part")
        fi
      done
      shift
      ;;
    --dry-run)
      DRY_RUN=true
      ;;
    --list-targets)
      LIST_TARGETS=true
      ;;
    --uninstall)
      UNINSTALL=true
      ;;
    --non-interactive)
      NON_INTERACTIVE=true
      ;;
    --all-targets)
      ALL_TARGETS=true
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

if [ "$(id -u)" -eq 0 ] && [ "${ORQUESTRADOR_ALLOW_ROOT_INSTALL:-}" != "1" ] && [ "$DRY_RUN" = false ] && [ "$LIST_TARGETS" = false ]; then
  echo "Error: run the installer as a normal user, without sudo/root (or set ORQUESTRADOR_ALLOW_ROOT_INSTALL=1 explicitly)." >&2
  exit 1
fi

if [ -z "$HOME_PATH" ]; then
  echo "Error: HOME is not set. Pass --home-path PATH." >&2
  exit 1
fi

if [ "$HOME_PATH" != "${HOME_PATH%$'\n'*}" ]; then
  echo "Error: --home-path must not contain newlines." >&2
  exit 1
fi

if printf '%s' "$HOME_PATH" | grep -Eq '^[A-Za-z]:[\\/]'; then
  if command -v cygpath >/dev/null 2>&1; then
    HOME_PATH="$(cygpath -u "$HOME_PATH")"
  else
    echo "Error: Windows-style --home-path requires Git Bash/MSYS with cygpath, or use a Unix-style path." >&2
    exit 1
  fi
fi

if [ -d "$HOME_PATH" ]; then
  HOME_PATH="$(CDPATH= cd -- "$HOME_PATH" && pwd -P)"
else
  if [ "$DRY_RUN" = true ] || [ "$LIST_TARGETS" = true ]; then
    HOME_PARENT="$(dirname "$HOME_PATH")"
    HOME_LEAF="$(basename "$HOME_PATH")"
    if [ -d "$HOME_PARENT" ]; then
      HOME_PATH="$(CDPATH= cd -- "$HOME_PARENT" && pwd -P)/$HOME_LEAF"
    fi
  else
    mkdir -p "$HOME_PATH"
    HOME_PATH="$(CDPATH= cd -- "$HOME_PATH" && pwd -P)"
  fi
fi

if [ "$HOME_PATH" = "/" ]; then
  echo "Error: refusing to install into filesystem root." >&2
  exit 1
fi

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
REPO_ROOT="$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd -P)"
SOURCE_ORQUESTRADOR="$REPO_ROOT/orquestrador"
SOURCE_AGENTS="$REPO_ROOT/home/AGENTS.md"
SOURCE_CODEX="$REPO_ROOT/codex"
SOURCE_COMMUNITY_SKILLS="$REPO_ROOT/skill-library/community-skills"
SOURCE_TOOL_PROFILES="$REPO_ROOT/tool-profiles"

CANONICAL_ORQUESTRADOR_NAME=".orquestrador"
LEGACY_ORQUESTRADOR_NAME=".orquestrador-maestro"
TARGET_ORQUESTRADOR="$HOME_PATH/$CANONICAL_ORQUESTRADOR_NAME"
TARGET_ORQUESTRADOR_NAME="$CANONICAL_ORQUESTRADOR_NAME"
LEGACY_ORQUESTRADOR="$HOME_PATH/$LEGACY_ORQUESTRADOR_NAME"
TARGET_SKILL_LIBRARY="$TARGET_ORQUESTRADOR/skill-library"
TARGET_AGENTS="$HOME_PATH/AGENTS.md"
BACKUP_ROOT="$HOME_PATH/.orquestrador-public-backups"
STAMP="$(date +"%Y%m%d-%H%M%S")"
BACKUP_DIR="$BACKUP_ROOT/$STAMP-$$-$RANDOM"
BACKUP_DIR_CREATED=false
USER_NAME="$(basename "$HOME_PATH")"

TARGETS=()
FILE_TARGETS=()
BACKED_UP_DESTINATIONS=()

count_args() {
  echo "$#"
}

selected_component() {
  local wanted candidate
  if [ -z "${ONLY_COMPONENTS[*]-}" ]; then
    return 0
  fi
  for wanted in "${ONLY_COMPONENTS[@]}"; do
    if [ "$wanted" = "all" ]; then
      return 0
    fi
    for candidate in "$@"; do
      if [ "$wanted" = "$candidate" ]; then
        return 0
      fi
    done
  done
  return 1
}

validate_only_components() {
  local component
  local allowed=" all core orquestrador global-agents skills community-skills codex agents freebuff claude opencode cursor gemini windsurf antigravity mimo kimi grok tool-profiles codex-skills codex-agents codex-prompts prompts "
  for component in "${ONLY_COMPONENTS[@]}"; do
    case "$allowed" in
      *" $component "*) ;;
      *)
        echo "Error: unknown component for --only: $component" >&2
        echo "Supported values:${allowed}" >&2
        exit 1
        ;;
    esac
  done
}

is_text_file() {
  local file="$1"
  local leaf ext
  leaf="$(basename "$file")"
  ext="${leaf##*.}"

  # Binary guard for extensionless files: control bytes (incl. NUL) mean binary.
  # (Files with known text extensions keep extension-based classification;
  # a NUL pre-check via command substitution is unreliable because the shell
  # strips NUL bytes from $(...) expansions, yielding an empty pattern.)

  if [ "$leaf" = ".gitignore" ]; then return 0; fi
  if [ "$ext" = "$leaf" ]; then
    # Extensionless files: only treat as text when they look like text.
    # Use grep without LC_ALL=C so UTF-8 multi-byte (ç, ã, é) is not flagged as binary.
    if head -c 8000 "$file" 2>/dev/null | grep -qP "[^\x00-\x08\x0B\x0C\x0E-\x1F\x7F]" 2>/dev/null; then
      return 1
    fi
    return 0
  fi

  case "$ext" in
    md|mdc|txt|json|jsonl|toml|yaml|yml|ps1|cmd|sh|js|jsx|ts|tsx|mjs|cjs|py|rb|go|rs|java|kt|swift|c|h|cpp|hpp|cs|html|css|scss|svg|xsd|xml|csv|patch|template|rules|ini|cfg|conf|sql)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

escape_sed_replacement() {
  # BSD sed does not accept GNU's semicolon-delimited label syntax.
  # Escape literal replacement characters in Bash (including newlines).
  # printf -v avoids command substitution stripping trailing newlines.
  local value="$1" output_name="$2" escaped="" char i
  for ((i=0; i<${#value}; i++)); do
    char="${value:i:1}"
    case "$char" in
      '\'|'&'|'|'|$'\n') escaped="$escaped\\$char" ;;
      *) escaped="$escaped$char" ;;
    esac
  done
  printf -v "$output_name" '%s' "$escaped"
}

# These paths are resolved once before copying. Avoid four sed processes
# per text file; only the actual placeholder substitution uses sed.
escape_sed_replacement "$HOME_PATH" HOME_FOR_TEXT
escape_sed_replacement "$USER_NAME" USER_FOR_TEXT
escape_sed_replacement "$TARGET_ORQUESTRADOR" MAESTRO_FOR_TEXT
escape_sed_replacement "~/$TARGET_ORQUESTRADOR_NAME" MAESTRO_TILDE_FOR_TEXT

copy_with_placeholders() {
  local src="$1"
  local dest="$2"
  local dest_dir

  dest_dir="$(dirname "$dest")"
  mkdir -p "$dest_dir"

  if ! is_text_file "$src"; then
    cp "$src" "$dest"
    return
  fi

  sed -e "s|{{USER_HOME}}/\.orquestrador|$MAESTRO_FOR_TEXT|g" \
    -e "s|{{USER_HOME}}|$HOME_FOR_TEXT|g" \
    -e "s|~/\.orquestrador|$MAESTRO_TILDE_FOR_TEXT|g" \
    -e "s|{{USER_NAME}}|$USER_FOR_TEXT|g" \
    -e "s|{{USER_FULL_NAME}}|$USER_FOR_TEXT|g" \
    "$src" > "$dest"
}

copy_tree_with_placeholders() {
  local src_dir="$1"
  local dest_dir="$2"
  local src_file relative dest_file

  [ -d "$src_dir" ] || return 0

  while IFS= read -r -d '' src_file; do
    relative="${src_file#$src_dir/}"
    dest_file="$dest_dir/$relative"
    copy_with_placeholders "$src_file" "$dest_file"
  done < <(find "$src_dir" -type f -print0)
}

# Same mirror as copy_tree_with_placeholders, but a settings file that already
# exists in the destination is merged instead of replaced: user-owned keys stay,
# template keys win, and the pre-merge file is copied to the install backup.
copy_tree_preserving() {
  local src_dir="$1"
  local dest_dir="$2"
  local backup_dir="${3:-}"
  local src_file relative dest_file staged

  [ -d "$src_dir" ] || return 0

  while IFS= read -r -d '' src_file; do
    relative="${src_file#$src_dir/}"
    dest_file="$dest_dir/$relative"
    if [[ "$src_file" == *.json || "$src_file" == *.toml ]] && { [ -f "$dest_file" ] || [ -L "$dest_file" ]; }; then
      (umask 077; mkdir -p "$(dirname "$dest_file")")
      staged="$(mktemp "${TMPDIR:-/tmp}/maestro-profile-XXXXXX")" || { echo "Error: cannot stage profile file: $dest_file" >&2; exit 1; }
      copy_with_placeholders "$src_file" "$staged"
      if ! node "$REPO_ROOT/scripts/install-profile-file.js" install "$staged" "$dest_file" \
        "$backup_dir/$(dirname "$relative")"; then
        rm -f "$staged"
        echo "Error: failed to merge managed profile file: $dest_file" >&2
        exit 1
      fi
      rm -f "$staged"
      continue
    fi
    copy_with_placeholders "$src_file" "$dest_file"
  done < <(find "$src_dir" -type f -print0)
}

path_under_root() {
  local path="$1"
  local root="$2"
  local resolved_path resolved_root

  if [ ! -d "$(dirname "$path")" ]; then
    return 1
  fi
  resolved_path="$(CDPATH= cd -- "$(dirname "$path")" && pwd -P)/$(basename "$path")"
  resolved_root="$(CDPATH= cd -- "$root" && pwd -P)"

  case "$resolved_path" in
    "$resolved_root")
      return 0
      ;;
    "$resolved_root"/*)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

backup_path() {
  local path="$1"
  local label="$2"
  local seen

  [ -e "$path" ] || return 0

  # Only refuse when the top path itself is a symlink: replacing it would
  # write through the link. A symlink *inside* the tree (for example, a skill
  # symlinked to a repository checkout) is preserved verbatim by cp -R, and
  # the swap below replaces the whole directory without following links.
  if [ -L "$path" ]; then
    echo "Error: refusing to replace a symbolic link: $path" >&2
    return 1
  fi

  for seen in "${BACKED_UP_DESTINATIONS[@]+"${BACKED_UP_DESTINATIONS[@]}"}"; do
    if [ "$seen" = "$path" ]; then
      return 0
    fi
  done

  ensure_backup_dir
  cp -R "$path" "$BACKUP_DIR/$label"
  BACKED_UP_DESTINATIONS+=("$path")
}

ensure_backup_dir() {
  if [ "$BACKUP_DIR_CREATED" = true ]; then
    return 0
  fi

  if [ -L "$BACKUP_ROOT" ]; then echo "Refusing symbolic backup root" >&2; return 1; fi
  (umask 077; mkdir -p "$BACKUP_ROOT")
  chmod 700 "$BACKUP_ROOT"
  local attempt candidate
  for ((attempt = 0; attempt < 10; attempt++)); do
    candidate="$BACKUP_ROOT/$STAMP-$$-$RANDOM"
    if (umask 077; mkdir "$candidate") 2>/dev/null; then
      BACKUP_DIR="$candidate"
      BACKUP_DIR_CREATED=true
      return 0
    fi
  done

  echo "Error: could not create a unique backup directory under $BACKUP_ROOT" >&2
  return 1
}

restore_missing_tree() {
  local source_dir="$1"
  local destination_dir="$2"
  local source_file relative destination_file

  [ -d "$source_dir" ] || return 0
  while IFS= read -r -d '' source_file; do
    relative="${source_file#"$source_dir"/}"
    destination_file="$destination_dir/$relative"
    if [ ! -e "$destination_file" ]; then
      mkdir -p "$(dirname "$destination_file")"
      cp -p "$source_file" "$destination_file"
    fi
  done < <(find "$source_dir" -type f -print0)
}

restore_merged_config() {
  local destination_file="$1"
  shift
  local source_files=("$@")

  node "$REPO_ROOT/scripts/update-migrations.js" merge "$destination_file" "${source_files[@]}"
}

backup_mapped_directory() {
  local src_dir="$1"
  local dest_dir="$2"
  local label="$3"
  local src_file relative existing_file backup_file

  [ -d "$src_dir" ] || return 0
  [ -d "$dest_dir" ] || return 0

  while IFS= read -r -d '' src_file; do
    relative="${src_file#$src_dir/}"
    existing_file="$dest_dir/$relative"
    if [ -f "$existing_file" ] || [ -L "$existing_file" ]; then
      ensure_backup_dir
      backup_file="$BACKUP_DIR/$label/$relative"
      mkdir -p "$(dirname "$backup_file")"
      cp -p "$existing_file" "$backup_file"
    fi
  done < <(find "$src_dir" -type f -print0)
}

add_target() {
  local src="$1"
  local dest="$2"
  local label="$3"
  local component="${4:-}"
  local managed_tool="${5:-}"
  if [ -d "$src" ]; then
    TARGETS+=("$src|$dest|$label|$component|directory|$managed_tool")
  fi
}

add_file_target() {
  local src="$1"
  local dest="$2"
  local label="$3"
  local component="${4:-}"
  if [ -f "$src" ]; then
    FILE_TARGETS+=("$src|$dest|$label|$component|file")
  fi
}

print_target_row() {
  local mode="$1"
  local label="$2"
  local component="$3"
  local kind="$4"
  local dest="$5"
  local src="${6:-}"
  local exists=false
  if [ -e "$dest" ]; then
    exists=true
  fi
  if [ "$VERBOSE_PATHS" = true ]; then
    printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$mode" "$label" "$component" "$kind" "$exists" "$src" "$dest"
  else
    printf '%s\t%s\t%s\t%s\t%s\n' "$mode" "$label" "$component" "$kind" "$exists"
  fi
}

list_install_plan() {
  local mode="$1"
  local entry src dest label component kind
  if [ "$VERBOSE_PATHS" = true ]; then
    printf 'Mode\tTarget\tComponent\tKind\tExists\tSource\tDestination\n'
  else
    printf 'Mode\tTarget\tComponent\tKind\tExists\n'
  fi
  if [ "$INCLUDE_CORE" = true ]; then
    print_target_row "$mode" "$TARGET_ORQUESTRADOR_NAME" "core" "directory" "$TARGET_ORQUESTRADOR" "$SOURCE_ORQUESTRADOR"
    print_target_row "$mode" "$LEGACY_ORQUESTRADOR_NAME (legacy migration)" "core-migration" "directory" "$LEGACY_ORQUESTRADOR" "$SOURCE_ORQUESTRADOR"
    print_target_row "$mode" "AGENTS.md" "core" "file" "$TARGET_AGENTS" "$SOURCE_AGENTS"
  fi
  for entry in "${TARGETS[@]+"${TARGETS[@]}"}"; do
    IFS='|' read -r src dest label component kind _managed_tool <<EOF
$entry
EOF
    print_target_row "$mode" "$label" "$component" "$kind" "$dest" "$src"
  done
  for entry in "${FILE_TARGETS[@]+"${FILE_TARGETS[@]}"}"; do
    IFS='|' read -r src dest label component kind <<EOF
$entry
EOF
    print_target_row "$mode" "$label" "$component" "$kind" "$dest" "$src"
  done
}

remove_empty_parents_under_root() {
  local path="$1"
  local root="$2"
  local current root_resolved
  [ -d "$path" ] || return 0
  current="$(CDPATH= cd -- "$path" && pwd -P)"
  root_resolved="$(CDPATH= cd -- "$root" && pwd -P)"
  while [ -d "$current" ] && [ "$current" != "$root_resolved" ]; do
    case "$current" in
      "$root_resolved"/*) ;;
      *) break ;;
    esac
    if find "$current" -mindepth 1 -maxdepth 1 -print -quit | grep -q .; then
      break
    fi
    rmdir "$current"
    current="$(dirname "$current")"
  done
}

matches_installed_template() {
  local source="$1" installed="$2" rendered result=0
  [ -f "$installed" ] && [ ! -L "$installed" ] || return 1
  rendered="$(mktemp "${TMPDIR:-/tmp}/maestro-uninstall-XXXXXX")" || return 1
  copy_with_placeholders "$source" "$rendered" && cmp -s "$rendered" "$installed" || result=1
  rm -f "$rendered"
  return "$result"
}

uninstall_mapped_directory() {
  local src_dir="$1"
  local dest_dir="$2"
  local tool="${3:-}"
  local src_file relative dest_file check=1
  # The library inside the core belongs to Maestro; everywhere else the user may have edited or written the file.
  case "$dest_dir" in "$TARGET_SKILL_LIBRARY"/*) check=0 ;; esac
  [ -d "$dest_dir" ] || return 0
  if ! path_under_root "$dest_dir" "$HOME_PATH"; then
    echo "Error: refusing to uninstall target outside home: $dest_dir" >&2
    exit 1
  fi
  while IFS= read -r -d '' src_file; do
    relative="${src_file#$src_dir/}"
    dest_file="$dest_dir/$relative"
    if [ -f "$dest_file" ]; then
      if [ "$check" = 1 ] && ! matches_installed_template "$src_file" "$dest_file"; then
        echo "Preserved customized file: ~/${dest_file#"$HOME_PATH"/}"
        continue
      fi
      rm -f "$dest_file"
      remove_empty_parents_under_root "$(dirname "$dest_file")" "$dest_dir"
    fi
  done < <(find "$src_dir" -type f -print0)
  if [ -n "$tool" ] && [ -f "$dest_dir/.maestro-managed" ] && [ ! -L "$dest_dir/.maestro-managed" ] &&
     printf 'managed by orquestrador-maestro\ntool: %s\n' "$tool" | cmp -s - "$dest_dir/.maestro-managed"; then
    rm -f "$dest_dir/.maestro-managed"
  fi
  remove_empty_parents_under_root "$dest_dir" "$HOME_PATH"
}

sync_mirror_selected() {
  local program="$1"
  local wanted
  if [ -z "${ONLY_COMPONENTS[*]-}" ]; then
    return 0
  fi
  for wanted in "${ONLY_COMPONENTS[@]}"; do
    if [ "$wanted" = "all" ]; then
      return 0
    fi
    if [ "$wanted" = "$program" ]; then
      return 0
    fi
    if [ "$program" = "agents" ] && [ "$wanted" = "freebuff" ]; then
      return 0
    fi
  done
  return 1
}

get_managed_mirror_names() {
  local manifest="$SOURCE_ORQUESTRADOR/SKILLS_MANIFEST.json"
  local policy="$SOURCE_ORQUESTRADOR/SKILL_INSTALL_POLICY.json"
  if command -v node >/dev/null 2>&1 && { [ -f "$manifest" ] || [ -f "$policy" ]; }; then
    if node -e '
      const fs = require("fs");
      const names = new Set(["orquestrador-maestro"]);
      try {
        const manifest = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
        for (const [key, value] of Object.entries(manifest.skills || {})) {
          if (value && value.mirrorEverywhere) names.add(key);
        }
      } catch {}
      try {
        const policy = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
        for (const entry of Object.values(policy.nativeRoots || {})) {
          for (const dir of (entry.allowDirectories || [])) names.add(dir);
        }
      } catch {}
      console.log([...names].sort().join("\n"));
    ' "$manifest" "$policy" 2>/dev/null; then
      return 0
    fi
  fi
  printf '%s\n' \
    ".system" "ask-claude" "ask-gemini" "autopilot" "cancel" "code-review" \
    "deep-interview" "doctor" "orquestrador-maestro" "plan" "ralplan" "ralph" \
    "security-review" "skill-adr" "skill-ai-orchestration" "skill-frontend-excellence" \
    "skill-multiagent-orchestration" "skill-preflight" "skill-quality-gate" \
    "skill-release-engineering" "skill-repo-health" "skill-research-and-synthesis" \
    "skill-saas-factory" "skill-saas-security-scan" "skill-systematic-debugging" \
    "skill-verification-before-completion" "skill-webapp-testing" "team" \
    "ultrawork" "web-clone" "worker"
}

# One line per managed skill found in a mirror: "remove|name" or "keep|name". A skill the user customized or Maestro did
# not install stays where it is. Without an answer, nothing is removed.
plan_synced_mirrors() {
  local rel="$1" name kept
  local present=()
  while IFS= read -r name; do
    if [ -n "$name" ] && [ -d "$HOME_PATH/$rel/$name" ]; then
      present+=("$name")
    fi
  done < <(get_managed_mirror_names)
  [ "${#present[@]}" -gt 0 ] || return 0
  if ! kept="$(node "$REPO_ROOT/scripts/install-profile-state.js" keep-mirrors "$HOME_PATH/$rel" "$REPO_ROOT" "${present[@]}")"; then
    echo "Warning: could not check the skills in ~/$rel; they were preserved." >&2
    return 0
  fi
  for name in "${present[@]}"; do
    if printf '%s\n' "$kept" | grep -Fqx -- "$name"; then
      printf 'keep|%s\n' "$name"
    else
      printf 'remove|%s\n' "$name"
    fi
  done
}

uninstall_synced_mirror_dir() {
  local dest_dir="$1"
  local label="$2"
  [ -d "$dest_dir" ] || return 0
  if ! path_under_root "$dest_dir" "$HOME_PATH"; then
    echo "Error: refusing to uninstall synced mirror outside home: $dest_dir" >&2
    exit 1
  fi
  backup_path "$dest_dir" "$label"
  rm -rf "$dest_dir"
}

# Identical content alone does not prove that Maestro installed a file: without the core, only indexed skills are removed.
MAESTRO_CORE_PRESENT=0
for _core in "$TARGET_ORQUESTRADOR" "$LEGACY_ORQUESTRADOR"; do
  # An empty folder with this name is not an installation.
  if [ -f "$_core/rules.md" ] || [ -f "$_core/SKILLS_INDEX.md" ] || [ -f "$_core/SKILLS_MANIFEST.json" ]; then
    MAESTRO_CORE_PRESENT=1
  fi
done
export MAESTRO_CORE_PRESENT

SYNC_MIRROR_SPECS=(
  "codex|.codex/skills|.codex__skills"
  "opencode|.opencode/skills|.opencode__skills"
  "agents|.agents/skills|.agents__skills"
  "claude|.claude/skills|.claude__skills"
  "cursor|.cursor/skills|.cursor__skills"
  "gemini|.gemini/skills|.gemini__skills"
  "windsurf|.windsurf/skills|.windsurf__skills"
  "antigravity|.antigravity-skills/skills|.antigravity-skills__skills"
)

validate_only_components
if [ "$UNINSTALL" = true ]; then
  if selected_component core orquestrador global-agents; then
    INCLUDE_CORE=true
  else
    INCLUDE_CORE=false
  fi
else
  INCLUDE_CORE=true
fi

if [ ! -d "$SOURCE_ORQUESTRADOR" ]; then
  echo "Error: missing generated snapshot: $SOURCE_ORQUESTRADOR" >&2
  exit 1
fi
if [ ! -f "$SOURCE_AGENTS" ]; then
  echo "Error: missing home AGENTS template: $SOURCE_AGENTS" >&2
  exit 1
fi

if { [ -e "$TARGET_ORQUESTRADOR" ] || [ -e "$LEGACY_ORQUESTRADOR" ]; } && [ "$FORCE" = false ] && [ "$DRY_RUN" = false ] && [ "$LIST_TARGETS" = false ] && [ "$UNINSTALL" = false ]; then
  echo "Error: an Orquestrador core directory already exists. Re-run with --force to back it up and consolidate the installation at $TARGET_ORQUESTRADOR." >&2
  exit 1
fi
if [ -e "$TARGET_AGENTS" ] && [ "$FORCE" = false ] && [ "$DRY_RUN" = false ] && [ "$LIST_TARGETS" = false ] && [ "$UNINSTALL" = false ]; then
  echo "Error: target already exists: $TARGET_AGENTS. Re-run with --force to overwrite after backup." >&2
  exit 1
fi

if [ "$SKIP_EXTRA_SKILLS" = false ]; then
  if [ "$SKIP_COMMUNITY_SKILLS" = false ]; then
    if selected_component skills community-skills codex agents freebuff claude opencode cursor gemini windsurf antigravity mimo kimi grok; then
      add_target "$SOURCE_COMMUNITY_SKILLS" "$TARGET_SKILL_LIBRARY/community-skills" ".orquestrador__skill-library__community-skills" "community-skills"
    fi
  fi

  if selected_component codex codex-skills skills; then
    add_target "$SOURCE_CODEX/skills" "$TARGET_SKILL_LIBRARY/codex-skills" ".orquestrador__skill-library__codex-skills" "codex"
  fi
  if selected_component codex codex-agents agents; then
    add_target "$SOURCE_CODEX/agents" "$HOME_PATH/.codex/agents" ".codex__agents" "codex"
  fi
  if selected_component codex codex-prompts prompts; then
    add_target "$SOURCE_CODEX/prompts" "$HOME_PATH/.codex/prompts" ".codex__prompts" "codex"
  fi
fi

INSTALLED_PROFILES=()
SKIPPED_PROFILES=()
if [ "$INSTALL_TOOL_PROFILES" = true ]; then
  PREVIOUS_INSTALL_PROFILES=""
  if [ -f "$TARGET_ORQUESTRADOR/INSTALL_PROFILES.json" ] && command -v node >/dev/null 2>&1; then
    PREVIOUS_INSTALL_PROFILES="$(node -e '
      const fs = require("node:fs");
      try {
        const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
        if (Array.isArray(data.profiles)) process.stdout.write("\n" + data.profiles.join("\n") + "\n");
      } catch {}
    ' "$TARGET_ORQUESTRADOR/INSTALL_PROFILES.json" 2>/dev/null || true)"
  fi

  profile_previously_installed() {
    # Command substitution strips the final newline. Restore the delimiter
    # so an exact match also works for the last (or only) recorded profile.
    case "$PREVIOUS_INSTALL_PROFILES"$'\n' in
      *$'\n'"$1"$'\n'*) return 0 ;;
      *) return 1 ;;
    esac
  }

  tool_is_present() {
    local tool_cmd="$1"
    local tool_config_dir="$2"
    if [ -n "$tool_cmd" ] && command -v "$tool_cmd" >/dev/null 2>&1; then
      return 0
    fi
    if [ -n "$tool_config_dir" ] && [ -d "$HOME_PATH/$tool_config_dir" ]; then
      if [ -f "$HOME_PATH/$tool_config_dir/.maestro-managed" ]; then
        return 1
      fi
      return 0
    fi
    return 1
  }

  tool_should_install() {
    local profile_id="$1"
    local tool_cmd="$2"
    local tool_config_dir="$3"
    if [ "$ALL_TARGETS" = true ]; then
      return 0
    fi
    if profile_previously_installed "$profile_id"; then
      return 0
    fi
    if [ "$NON_INTERACTIVE" = true ]; then
      tool_is_present "$tool_cmd" "$tool_config_dir"
      return $?
    fi
    return 0
  }

  TOOL_PROFILES=(
    "codex|.codex|.codex__profile|codex|codex"
    "opencode|.opencode|.opencode|opencode|opencode"
    "opencode-global|.config/opencode|.config__opencode|opencode|opencode"
    "claude|.claude|.claude|claude|claude"
    "cursor|.cursor|.cursor|cursor|"
    "gemini|.gemini|.gemini|gemini|gemini"
    "windsurf|.windsurf|.windsurf|windsurf|"
    "windsurf-global|.codeium/windsurf/memories|.codeium__windsurf__memories|windsurf|"
    "antigravity|.antigravity|.antigravity|antigravity|"
    "ai-standards|.ai-standards|.ai-standards|antigravity|"
    "mimo|.mimo|.mimo|mimo|mimo"
    "kimi|.kimi-code|.kimi-code|kimi|kimi"
    "grok|.grok|.grok|grok|grok"
  )
  for entry in "${TOOL_PROFILES[@]}"; do
    IFS='|' read -r src_sub dest_sub label component tool_cmd <<< "$entry"
    if selected_component tool-profiles "$component"; then
      if tool_should_install "$src_sub" "$tool_cmd" "$dest_sub"; then
        if [ ! -d "$SOURCE_TOOL_PROFILES/$src_sub" ]; then
          echo "Error: missing tool profile source: $src_sub" >&2
          exit 1
        fi
        add_target "$SOURCE_TOOL_PROFILES/$src_sub" "$HOME_PATH/$dest_sub" "$label" "$component" "$component"
        INSTALLED_PROFILES+=("$src_sub")
      else
        SKIPPED_PROFILES+=("$src_sub")
      fi
    fi
  done

  if selected_component tool-profiles antigravity; then
    if tool_should_install "antigravity-home" "" ".antigravity"; then
      if [ ! -f "$SOURCE_TOOL_PROFILES/antigravity-home/antigravity-rules.json" ]; then
        echo "Error: missing tool profile source: antigravity-home" >&2
        exit 1
      fi
      add_file_target "$SOURCE_TOOL_PROFILES/antigravity-home/antigravity-rules.json" "$HOME_PATH/antigravity-rules.json" "antigravity-rules.json" "antigravity"
      INSTALLED_PROFILES+=("antigravity-home")
    else
      SKIPPED_PROFILES+=("antigravity-home")
    fi
  fi
fi

if [ "$LIST_TARGETS" = true ] || [ "$DRY_RUN" = true ]; then
  if [ "$UNINSTALL" = true ]; then
    list_install_plan "uninstall-plan"
  elif [ "$DRY_RUN" = true ]; then
    list_install_plan "dry-run"
  else
    list_install_plan "list"
  fi
  if [ "$DRY_RUN" = true ] && [ "$UNINSTALL" = false ]; then
    echo "Planned post-copy steps (not executed in dry-run):"
    echo "- Would record installed tool profiles: $TARGET_ORQUESTRADOR_NAME/INSTALL_PROFILES.json"
    if [ "$VERBOSE_PATHS" = true ]; then
      echo "- Would create logs directory: $TARGET_ORQUESTRADOR/logs"
    else
      echo "- Would create logs directory: $TARGET_ORQUESTRADOR_NAME/logs"
    fi
    echo "- Would chmod +x: sync-skills.sh and bin scripts (if present)"
    if [ "$SKIP_SKILL_SYNC" = true ]; then
      echo "- Would skip skill sync (--skip-skill-sync specified)."
    else
      sync_detail="sync-skills.sh --apply --home-path <home>"
      if [ "${#ONLY_COMPONENTS[@]}" -gt 0 ]; then
        sync_detail="$sync_detail --only $(IFS=','; echo "${ONLY_COMPONENTS[*]}")"
      fi
      echo "- Would run skill sync: $sync_detail"
    fi
    if [ -f "$REPO_ROOT/scripts/discover-skills.js" ]; then
      echo "- Would run skill discovery: node scripts/discover-skills.js -> $TARGET_ORQUESTRADOR_NAME/SKILLS_DISCOVERY.json"
    fi
  fi
  if [ "$DRY_RUN" = true ] && [ "$UNINSTALL" = true ]; then
    for spec in "${SYNC_MIRROR_SPECS[@]}"; do
      IFS='|' read -r program rel prefix <<< "$spec"
      if ! sync_mirror_selected "$program"; then
        continue
      fi
      while IFS='|' read -r decision managed_name; do
        display="${prefix}__${managed_name}"
        if [ "$VERBOSE_PATHS" = true ]; then
          display="$HOME_PATH/$rel/$managed_name"
        fi
        if [ "$decision" = remove ]; then
          echo "- Would remove synced mirror: $display"
        else
          echo "- Would keep skill not managed by Maestro or customized: $display"
        fi
      done < <(plan_synced_mirrors "$rel")
    done
  fi
  exit 0
fi

if [ "$UNINSTALL" = true ]; then
  if [ "$INCLUDE_CORE" = true ]; then
    backup_path "$TARGET_ORQUESTRADOR" "$TARGET_ORQUESTRADOR_NAME"
    backup_path "$LEGACY_ORQUESTRADOR" "$LEGACY_ORQUESTRADOR_NAME"
    backup_path "$TARGET_AGENTS" "AGENTS.md"
  fi

  for entry in "${TARGETS[@]+"${TARGETS[@]}"}"; do
    IFS='|' read -r src dest label _component _kind _managed_tool <<EOF
$entry
EOF
    backup_mapped_directory "$src" "$dest" "$label"
  done

  for entry in "${FILE_TARGETS[@]+"${FILE_TARGETS[@]}"}"; do
    IFS='|' read -r _src dest label _component _kind <<EOF
$entry
EOF
    backup_path "$dest" "$label"
  done

  if [ "$INCLUDE_CORE" = true ] && [ -d "$TARGET_ORQUESTRADOR" ]; then
    if ! path_under_root "$TARGET_ORQUESTRADOR" "$HOME_PATH"; then
      echo "Error: refusing to remove target outside home: $TARGET_ORQUESTRADOR" >&2
      exit 1
    fi
    rm -rf "$TARGET_ORQUESTRADOR"
  fi
  if [ "$INCLUDE_CORE" = true ] && [ -e "$LEGACY_ORQUESTRADOR" ]; then
    if ! path_under_root "$LEGACY_ORQUESTRADOR" "$HOME_PATH"; then
      echo "Error: refusing to remove legacy target outside home: $LEGACY_ORQUESTRADOR" >&2
      exit 1
    fi
    rm -rf "$LEGACY_ORQUESTRADOR"
  fi
  if [ "$INCLUDE_CORE" = true ] && [ -f "$TARGET_AGENTS" ]; then
    if ! path_under_root "$TARGET_AGENTS" "$HOME_PATH"; then
      echo "Error: refusing to remove target outside home: $TARGET_AGENTS" >&2
      exit 1
    fi
    if [ "$MAESTRO_CORE_PRESENT" = 1 ] && matches_installed_template "$SOURCE_AGENTS" "$TARGET_AGENTS"; then
      rm -f "$TARGET_AGENTS"
    else
      echo "Preserved AGENTS.md: it differs from the installed file or Maestro is not installed here."
    fi
  fi

  for entry in "${TARGETS[@]+"${TARGETS[@]}"}"; do
    IFS='|' read -r src dest _label _component _kind _managed_tool <<EOF
$entry
EOF
    uninstall_mapped_directory "$src" "$dest" "$_managed_tool"
  done

  for entry in "${FILE_TARGETS[@]+"${FILE_TARGETS[@]}"}"; do
    IFS='|' read -r _src dest _label _component _kind <<EOF
$entry
EOF
    if [ -f "$dest" ]; then
      if ! path_under_root "$dest" "$HOME_PATH"; then
        echo "Error: refusing to remove target outside home: $dest" >&2
        exit 1
      fi
      if matches_installed_template "$_src" "$dest"; then
        rm -f "$dest"
      else
        echo "Preserved customized tool configuration."
      fi
    fi
  done

  for spec in "${SYNC_MIRROR_SPECS[@]}"; do
    IFS='|' read -r program rel prefix <<< "$spec"
    if ! sync_mirror_selected "$program"; then
      continue
    fi
    while IFS='|' read -r decision managed_name; do
      if [ "$decision" = remove ]; then
        uninstall_synced_mirror_dir "$HOME_PATH/$rel/$managed_name" "${prefix}__${managed_name}"
      else
        echo "Preserved skill not managed by Maestro or customized: ~/$rel/$managed_name"
      fi
    done < <(plan_synced_mirrors "$rel")
  done

  for spec in "${SYNC_MIRROR_SPECS[@]}"; do
    IFS='|' read -r program rel prefix <<< "$spec"
    if ! sync_mirror_selected "$program"; then
      continue
    fi
    mirror_root="$HOME_PATH/$rel"
    if [ -d "$mirror_root" ]; then
      if [ "$BACKUP_DIR_CREATED" = true ] && [ -f "$mirror_root/.orquestrador-managed-skills.json" ]; then
        node "$REPO_ROOT/scripts/install-profile-state.js" retire-mirror "$mirror_root" "$BACKUP_DIR" "$prefix"
      fi
      remove_empty_parents_under_root "$mirror_root" "$HOME_PATH"
    fi
  done

  echo "Uninstall complete."
  if [ "$VERBOSE_PATHS" = true ]; then
    echo "HomePath: $HOME_PATH"
  else
    echo "HomePath: [redacted]"
  fi
  echo "UninstalledCore: $INCLUDE_CORE"
  if [ -d "$BACKUP_DIR" ]; then
    if [ "$VERBOSE_PATHS" = true ]; then
      echo "Backup: $BACKUP_DIR"
    else
      echo "Backup: [created]"
    fi
  fi
  echo "ExtraTargets: $(count_args "${TARGETS[@]+"${TARGETS[@]}"}")"
  echo "FileTargets: $(count_args "${FILE_TARGETS[@]+"${FILE_TARGETS[@]}"}")"
  exit 0
fi

backup_path "$TARGET_ORQUESTRADOR" "$TARGET_ORQUESTRADOR_NAME"
backup_path "$LEGACY_ORQUESTRADOR" "$LEGACY_ORQUESTRADOR_NAME"
backup_path "$TARGET_AGENTS" "AGENTS.md"

for entry in "${TARGETS[@]+"${TARGETS[@]}"}"; do
  IFS='|' read -r src dest label _component _kind _managed_tool <<EOF
$entry
EOF
  backup_mapped_directory "$src" "$dest" "$label"
done

for entry in "${FILE_TARGETS[@]+"${FILE_TARGETS[@]}"}"; do
  IFS='|' read -r _src dest label _component _kind <<EOF
$entry
EOF
  backup_path "$dest" "$label"
done

STAGED_ORQUESTRADOR="$TARGET_ORQUESTRADOR.install-$STAMP-$$"
PREVIOUS_ORQUESTRADOR="$TARGET_ORQUESTRADOR.previous-$STAMP-$$"

cleanup_install_swap() {
  rm -rf "$STAGED_ORQUESTRADOR" 2>/dev/null || true
}
trap cleanup_install_swap EXIT

for swap_path in "$STAGED_ORQUESTRADOR" "$PREVIOUS_ORQUESTRADOR"; do
  if ! path_under_root "$swap_path" "$HOME_PATH"; then
    echo "Error: refusing install staging outside home: $swap_path" >&2
    exit 1
  fi
  rm -rf "$swap_path"
done

copy_tree_with_placeholders "$SOURCE_ORQUESTRADOR" "$STAGED_ORQUESTRADOR"
mkdir -p "$STAGED_ORQUESTRADOR/logs"

node - "$STAGED_ORQUESTRADOR/SKILLS_MANIFEST.json" <<'NODE'
const fs = require("node:fs");
const manifestPath = process.argv[2];
if (!fs.existsSync(manifestPath)) throw new Error("staged Maestro bundle is missing SKILLS_MANIFEST.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
if (manifest.version !== 3) throw new Error(`staged Maestro manifest must be V3; received ${manifest.version}`);
const entries = Object.entries(manifest.skills || {});
if (entries.length === 0) throw new Error("staged Maestro manifest has no canonical skills");
for (const [id, entry] of entries) {
  if (entry.schemaVersion !== 2 || typeof entry.contractVersion !== "string" || !entry.contractVersion) {
    throw new Error(`staged Maestro skill ${id} is not native Skill Contract V2`);
  }
}
NODE

restore_missing_tree "$BACKUP_DIR/$TARGET_ORQUESTRADOR_NAME/memory" "$STAGED_ORQUESTRADOR/memory"
restore_missing_tree "$BACKUP_DIR/$LEGACY_ORQUESTRADOR_NAME/memory" "$STAGED_ORQUESTRADOR/memory"
restore_merged_config "$STAGED_ORQUESTRADOR/config.json" \
  "$BACKUP_DIR/$LEGACY_ORQUESTRADOR_NAME/maestro-config.json" \
  "$BACKUP_DIR/$LEGACY_ORQUESTRADOR_NAME/config.json" \
  "$BACKUP_DIR/$TARGET_ORQUESTRADOR_NAME/maestro-config.json" \
  "$BACKUP_DIR/$TARGET_ORQUESTRADOR_NAME/config.json"

# Preserve unmanaged user files across the swap; their content is carried over and stays active.
# The first upgrade never deletes those files; source tombstones are recorded for future runs.
# snapshot records the MANAGED_FILES.json ownership baseline for the next upgrade.
# Stage user-owned files without modifying the active installation.
# The report and upstream copies live next to, never inside, the rollback core.
if [ -d "$TARGET_ORQUESTRADOR" ]; then
  if ! path_under_root "$TARGET_ORQUESTRADOR" "$HOME_PATH"; then
    echo "Error: refusing to read target outside home: $TARGET_ORQUESTRADOR" >&2
    exit 1
  fi
  node "$REPO_ROOT/scripts/managed-files.js" preserve "$TARGET_ORQUESTRADOR" "$STAGED_ORQUESTRADOR" "$BACKUP_DIR/update-artifacts"
fi
if [ -d "$BACKUP_DIR/$LEGACY_ORQUESTRADOR_NAME" ]; then
  node "$REPO_ROOT/scripts/update-migrations.js" restore-interaction "$STAGED_ORQUESTRADOR" "$BACKUP_DIR/$LEGACY_ORQUESTRADOR_NAME"
fi

if [ -d "$TARGET_ORQUESTRADOR" ]; then
  if ! path_under_root "$TARGET_ORQUESTRADOR" "$HOME_PATH"; then
    echo "Error: refusing to replace target outside home: $TARGET_ORQUESTRADOR" >&2
    exit 1
  fi
  mv "$TARGET_ORQUESTRADOR" "$PREVIOUS_ORQUESTRADOR"
fi

if ! mv "$STAGED_ORQUESTRADOR" "$TARGET_ORQUESTRADOR"; then
  if [ -d "$PREVIOUS_ORQUESTRADOR" ] && [ ! -e "$TARGET_ORQUESTRADOR" ]; then
    mv "$PREVIOUS_ORQUESTRADOR" "$TARGET_ORQUESTRADOR" || true
  fi
  echo "Error: failed to publish staged Maestro bundle; previous install restored when possible." >&2
  exit 1
fi

rm -rf "$PREVIOUS_ORQUESTRADOR"
if [ -e "$LEGACY_ORQUESTRADOR" ]; then
  if ! path_under_root "$LEGACY_ORQUESTRADOR" "$HOME_PATH"; then
    echo "Error: refusing to remove legacy target outside home: $LEGACY_ORQUESTRADOR" >&2
    exit 1
  fi
  node "$REPO_ROOT/scripts/update-migrations.js" remove-legacy "$LEGACY_ORQUESTRADOR"
fi
trap - EXIT

copy_with_placeholders "$SOURCE_AGENTS" "$TARGET_AGENTS"

for entry in "${TARGETS[@]+"${TARGETS[@]}"}"; do
  IFS='|' read -r src dest label _component _kind managed_tool <<EOF
$entry
EOF
  if [ -n "$managed_tool" ]; then
    # Existing tool settings need preservation even before the first marker.
    copy_tree_preserving "$src" "$dest" "${BACKUP_DIR:-}/$label"
  else
    copy_tree_with_placeholders "$src" "$dest"
  fi
  if [ -n "$managed_tool" ] && [ ! -e "$dest/.maestro-managed" ] && [ ! -L "$dest/.maestro-managed" ]; then
      # Mark the tool profile with the canonical ownership marker so both
      # reinstalls (copy_tree_preserving) and `targets` CLI recognize it.
      mkdir -p "$dest"
      printf 'managed by orquestrador-maestro\ntool: %s\n' "$managed_tool" > "$dest/.maestro-managed"
  fi
done

for entry in "${FILE_TARGETS[@]+"${FILE_TARGETS[@]}"}"; do
  IFS='|' read -r src dest _label _component _kind <<EOF
$entry
EOF
  if [ -f "$dest" ] || [ -L "$dest" ]; then
    staged="$(mktemp "${TMPDIR:-/tmp}/maestro-profile-XXXXXX")"
    copy_with_placeholders "$src" "$staged"
    node "$REPO_ROOT/scripts/install-profile-file.js" install "$staged" "$dest" || { rm -f "$staged"; exit 1; }
    rm -f "$staged"
  else
    copy_with_placeholders "$src" "$dest"
  fi
done

chmod +x \
  "$TARGET_ORQUESTRADOR/sync-skills.sh" \
  "$TARGET_ORQUESTRADOR/bin/init-project-dev.sh" \
  "$TARGET_ORQUESTRADOR/bin/compact-worklog.sh" \
  "$TARGET_ORQUESTRADOR/bin/check-dev-gates.sh" 2>/dev/null || true

# Record only source-owned files, never enumerate the user's destination tree;
# the v3 manifest feeds future tombstone pruning + verify/doctor diff.
if command -v node >/dev/null 2>&1; then
  node "$REPO_ROOT/scripts/managed-files.js" snapshot "$SOURCE_ORQUESTRADOR" "$TARGET_ORQUESTRADOR" "$BACKUP_DIR/update-artifacts"
fi

if [ "$SKIP_SKILL_SYNC" = false ]; then
  SYNC_SCRIPT="$TARGET_ORQUESTRADOR/sync-skills.sh"
  if [ -f "$SYNC_SCRIPT" ]; then
    SYNC_ARGS=("--apply" "--home-path" "$HOME_PATH")
    if [ "${#ONLY_COMPONENTS[@]}" -gt 0 ]; then
      SYNC_ARGS+=("--only" "$(IFS=','; echo "${ONLY_COMPONENTS[*]}")")
    fi
    previous_core="$BACKUP_DIR/$TARGET_ORQUESTRADOR_NAME"
    if [ ! -d "$previous_core" ]; then previous_core="$BACKUP_DIR/$LEGACY_ORQUESTRADOR_NAME"; fi
    if [ -d "$BACKUP_DIR" ]; then
      ORQUESTRADOR_UPDATE_ARTIFACTS="$BACKUP_DIR/update-artifacts/native-skills" \
      ORQUESTRADOR_PREVIOUS_ROOT="$previous_core" \
        bash "$SYNC_SCRIPT" "${SYNC_ARGS[@]}"
    else
      bash "$SYNC_SCRIPT" "${SYNC_ARGS[@]}"
    fi
  fi
fi

# 1.1.0 (#39): native roots + shared maestro skill must exist even when sync is
# skipped or narrowed by --only. Sync remains the full mirror; this is the
# fail-closed minimum so `verify` never reports a fresh install as missing.
ensure_native_minimum() {
  local roots="codex:.codex/skills agents:.agents/skills opencode:.opencode/skills claude:.claude/skills cursor:.cursor/skills gemini:.gemini/skills windsurf:.windsurf/skills antigravity:.antigravity-skills/skills"
  local pair rel root src_maestro dest_maestro
  local maestro_sources=(
    "$TARGET_SKILL_LIBRARY/codex-skills/orquestrador-maestro"
    "$TARGET_ORQUESTRADOR/skill-library/codex-skills/orquestrador-maestro"
    "$SOURCE_CODEX/skills/orquestrador-maestro"
  )
  for pair in $roots; do
    rel="${pair#*:}"
    root="$HOME_PATH/$rel"
    mkdir -p "$root"
    dest_maestro="$root/orquestrador-maestro"
    if [ ! -f "$dest_maestro/SKILL.md" ]; then
      for src_maestro in "${maestro_sources[@]}"; do
        if [ -f "$src_maestro/SKILL.md" ]; then
          mkdir -p "$dest_maestro"
          cp -R "$src_maestro"/. "$dest_maestro"/
          break
        fi
      done
    fi
  done
}
ensure_native_minimum

DISCOVERY_SCRIPT="$REPO_ROOT/scripts/discover-skills.js"
if [ -f "$DISCOVERY_SCRIPT" ]; then
  node "$DISCOVERY_SCRIPT" \
    --home-path "$HOME_PATH" \
    --maestro-root "$TARGET_ORQUESTRADOR" \
    --output "$TARGET_ORQUESTRADOR/SKILLS_DISCOVERY.json"
fi

node "$REPO_ROOT/scripts/install-profile-state.js" write "$TARGET_ORQUESTRADOR" "${INSTALLED_PROFILES[@]+"${INSTALLED_PROFILES[@]}"}"

echo "Installation complete."
if [ "$VERBOSE_PATHS" = true ]; then
  echo "HomePath: $HOME_PATH"
  echo "InstalledOrquestrador: $TARGET_ORQUESTRADOR"
  echo "InstalledAgents: $TARGET_AGENTS"
else
  echo "HomePath: [redacted]"
  echo "InstalledOrquestrador: $TARGET_ORQUESTRADOR_NAME"
  echo "InstalledAgents: AGENTS.md"
fi
if [ -d "$BACKUP_DIR" ]; then
  if [ "$VERBOSE_PATHS" = true ]; then
    echo "Backup: $BACKUP_DIR"
  else
    echo "Backup: [created]"
  fi
fi
echo "SkillSync: $([ "$SKIP_SKILL_SYNC" = false ] && echo true || echo false)"
echo "ToolProfilesRequested: $INSTALL_TOOL_PROFILES"
echo "ToolProfiles: $([ "${#INSTALLED_PROFILES[@]}" -gt 0 ] && echo true || echo false)"
echo "ToolProfilesInstalled: ${#INSTALLED_PROFILES[@]}"
echo "InstalledProfiles: ${INSTALLED_PROFILES[*]:-none}"
echo "SkippedProfiles (not detected): ${SKIPPED_PROFILES[*]:-none}"
if [ "${#SKIPPED_PROFILES[@]}" -gt 0 ]; then
  echo "Use --all-targets to install every supported tool profile."
fi
echo "ExtraSkillTargets: $(count_args "${TARGETS[@]+"${TARGETS[@]}"}")"
