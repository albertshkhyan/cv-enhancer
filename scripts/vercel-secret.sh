#!/usr/bin/env bash
# Store CV Enhancer's environment variables in Vercel (Production) without exposing them.
#
#   scripts/vercel-secret.sh ANTHROPIC_API_KEY AUTH_GOOGLE_SECRET ...
#
# Run it yourself in a terminal (macOS Terminal or your editor's terminal), not through an AI assistant.
# - Input is read with `read -s`: nothing is echoed, and nothing goes into shell history.
# - The value reaches the Vercel CLI only on standard input, through the `printf` builtin, so it never appears in a
#   command line, the process list, a file or a log.
# - Secrets are stored as type Secret (write-only in Vercel). The script never reads a value back, and it never reads
#   the clipboard; paste with Cmd+V yourself.
# - It prints only success or failure. A status file without the value is written to $CVX_STATUS_DIR
#   (default ~/.cache/cv-enhancer-secrets) so a waiting assistant can continue.
set -uo pipefail
set +x

PROJECT="${VERCEL_PROJECT:-cv-enhancer}"
STATUS_DIR="${CVX_STATUS_DIR:-$HOME/.cache/cv-enhancer-secrets}"

# Only these names are accepted, so a typo can't create a stray variable and nothing gets a VITE_ prefix,
# which would put it in the browser bundle.
kind_of() {
  case "$1" in
    ANTHROPIC_API_KEY|AUTH_GOOGLE_SECRET|REDIS_URL) echo secret ;;
    AUTH_GOOGLE_ID|OWNER_EMAIL|OWNER_GOOGLE_SUB) echo config ;;
    *) echo none ;;
  esac
}

# A light format check, so an obvious paste mistake fails here and not at sign-in. Never prints the value.
looks_right() {
  case "$1" in
    ANTHROPIC_API_KEY) [[ $2 == sk-ant-* ]] ;;
    AUTH_GOOGLE_ID) [[ $2 == *.apps.googleusercontent.com ]] ;;
    AUTH_GOOGLE_SECRET) [[ ${#2} -ge 20 ]] ;;
    REDIS_URL) [[ $2 == redis://* || $2 == rediss://* ]] ;;
    OWNER_EMAIL) [[ $2 =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] ;;
    OWNER_GOOGLE_SUB) [[ $2 =~ ^[0-9]{6,64}$ ]] ;;
  esac
}

value=''
cleanup() { value=''; unset value; stty echo 2>/dev/null; }
trap cleanup EXIT
trap 'echo; echo "✗ Cancelled."; exit 130' INT TERM

if [[ $# -eq 0 ]]; then
  echo "Usage: $0 NAME [NAME...]"
  echo "Names: ANTHROPIC_API_KEY AUTH_GOOGLE_SECRET REDIS_URL AUTH_GOOGLE_ID OWNER_EMAIL OWNER_GOOGLE_SUB"
  exit 2
fi
if [[ ! -t 0 || ! -t 1 ]]; then
  echo "✗ Run this in an interactive terminal yourself. It refuses piped input, so a value can't be passed in by a tool."
  exit 2
fi
for name in "$@"; do
  if [[ $(kind_of "$name") == none ]]; then echo "✗ Unknown name: $name"; exit 2; fi
done
if ! command -v vercel >/dev/null; then echo "✗ The Vercel CLI is not installed (npm i -g vercel)."; exit 1; fi
if ! vercel whoami >/dev/null 2>&1; then echo "✗ Not signed in to Vercel. Run: vercel login"; exit 1; fi

mkdir -p "$STATUS_DIR" && chmod 700 "$STATUS_DIR"
failed=0
for name in "$@"; do
  kind=$(kind_of "$name")
  value=''
  IFS= read -rs -p "🔐 Enter $name (input hidden): " value
  echo
  # Pasted values often carry a trailing newline or spaces.
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  if [[ -z $value ]]; then
    echo "✗ $name: empty, skipped."
    echo "fail empty $(date -u +%FT%TZ)" >"$STATUS_DIR/$name"; failed=1; continue
  fi
  if ! looks_right "$name" "$value"; then
    echo "✗ $name: that doesn't look like a valid value (not stored). Run again to retry."
    echo "fail format $(date -u +%FT%TZ)" >"$STATUS_DIR/$name"; value=''; failed=1; continue
  fi
  out=$(printf '%s' "$value" | vercel env add "$name" --environment production --project "$PROJECT" \
    --type "$kind" --force --yes 2>&1)
  rc=$?
  if [[ $rc -eq 0 ]]; then
    echo "✓ $name stored in Vercel ($PROJECT, Production, $kind)."
    echo "ok $kind $(date -u +%FT%TZ)" >"$STATUS_DIR/$name"
  else
    # Show Vercel's error, with the value masked in case it ever echoes it.
    echo "✗ $name: Vercel refused it:"
    printf '%s\n' "${out//"$value"/[hidden]}" | grep -iE 'error|not found|denied|exist|invalid' | head -3
    echo "fail vercel $(date -u +%FT%TZ)" >"$STATUS_DIR/$name"; failed=1
  fi
  value=''
done
exit $failed
