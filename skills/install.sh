#!/usr/bin/env bash
#
# Install the Quint skill for a coding agent.
#
# Usage:
#   skills/install.sh <agent> [--user] [--overwrite]
#
#   <agent>     One of: claude | cursor | codex | gemini
#   --user      Install for your user (home dir) instead of the current project
#   --overwrite Replace an already-installed skill of the same name
#
# Example:
#   curl -fsSL https://raw.githubusercontent.com/quint-co/quint/main/skills/install.sh | bash -s -- cursor
set -euo pipefail

REPO_URL="https://github.com/quint-co/quint.git"

# --- pretty output -----------------------------------------------------------
if [ -t 1 ]; then
  BOLD=$'\033[1m'; DIM=$'\033[2m'; RED=$'\033[31m'; GREEN=$'\033[32m'; RESET=$'\033[0m'
else
  BOLD=''; DIM=''; RED=''; GREEN=''; RESET=''
fi
info() { printf '%s\n' "$*"; }
ok()   { printf '%s%s%s\n' "$GREEN" "$*" "$RESET"; }
die()  { printf '%serror:%s %s\n' "$RED" "$RESET" "$*" >&2; exit 1; }

usage() {
  cat <<'EOF'
Usage: skills/install.sh <agent> [--user] [--overwrite]
  <agent>      claude | cursor | codex | gemini
  --user       install into your home dir instead of the current project
  --overwrite  replace an already-installed skill of the same name
EOF
}

# --- parse args --------------------------------------------------------------
AGENT=""; SCOPE="project"; OVERWRITE=0
for arg in "$@"; do
  case "$arg" in
    --user)      SCOPE="user" ;;
    --overwrite) OVERWRITE=1 ;;
    -h|--help)   usage; exit 0 ;;
    claude|cursor|codex|gemini) AGENT="$arg" ;;
    *) die "unknown argument: $arg (run with --help)" ;;
  esac
done
[ -n "$AGENT" ] || { usage; die "missing <agent>"; }

# --- resolve the target skills directory -------------------------------------
case "$AGENT" in
  claude) sub=".claude/skills" ;;
  cursor) sub=".cursor/skills" ;;
  codex)  sub=".codex/skills"  ;;
  gemini) sub=".gemini/skills" ;;
esac
if [ "$SCOPE" = "user" ]; then
  DEST="$HOME/$sub"   # e.g. ~/.claude/skills
else
  DEST="$PWD/$sub"
fi

# --- fetch the skill folder -------------------------------------------------
command -v git >/dev/null 2>&1 || die "git is required to install the skill"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
info "${DIM}Fetching the Quint skill...${RESET}"
git clone --quiet --depth 1 "$REPO_URL" "$TMP/quint"
SRC="$TMP/quint/skills/quint"
[ -f "$SRC/SKILL.md" ] || die "Quint skill missing from clone"

# --- install -----------------------------------------------------------------
info "Installing the Quint skill into ${BOLD}$DEST${RESET} (${SCOPE} scope)"
mkdir -p "$DEST"
target="$DEST/quint"
if [ -e "$target" ] && [ "$OVERWRITE" -ne 1 ]; then
  info "  ${DIM}skip${RESET}       quint (already exists — use --overwrite to replace)"
else
  rm -rf "$target"
  cp -R "$SRC" "$target"
  ok "  installed  quint"
fi

info ""
ok "Done. Restart $AGENT (or reload the workspace) so it picks up the skill."
info "${DIM}Review the skill before use. It can run code.${RESET}"
