#!/bin/bash
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

ROOT="/Users/honghaiz/my_apps/hello_web"
LOCK_DIR="$ROOT/.weekly_update.lock"
LOG_DIR="$ROOT/logs"
BACKUP_DIR="$ROOT/data/backups"
TODAY="$(date +%F)"
LOG_FILE="$LOG_DIR/$TODAY.log"

mkdir -p "$LOG_DIR" "$BACKUP_DIR"
cd "$ROOT"

notify() {
  local title="$1"
  local msg="$2"
  /usr/bin/osascript - "$msg" "$title" <<'APPLESCRIPT' >/dev/null 2>&1 || true
on run argv
  display notification (item 1 of argv) with title (item 2 of argv)
end run
APPLESCRIPT
}

log_line() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$1" | tee -a "$LOG_FILE"
}

# Parse wrapper flags while forwarding everything else to weekly_update.mjs
NET_WAIT=1
IS_DRY_RUN=0
NODE_ARGS=()
for arg in "$@"; do
  if [ "$arg" = "--no-net-wait" ]; then
    NET_WAIT=0
  else
    if [ "$arg" = "--dry-run" ]; then
      IS_DRY_RUN=1
    fi
    NODE_ARGS+=("$arg")
  fi
done

# Acquire atomic mkdir lock with stale-PID recovery
acquire_lock() {
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    echo "$$" > "$LOCK_DIR/pid"
    return 0
  fi

  local old_pid=""
  if [ -f "$LOCK_DIR/pid" ]; then
    old_pid="$(cat "$LOCK_DIR/pid" 2>/dev/null || true)"
  fi

  if [ -n "$old_pid" ] && kill -0 "$old_pid" 2>/dev/null; then
    log_line "Another weekly update (PID $old_pid) is already running; exiting."
    exit 0
  fi

  # Stale lock from a crashed run
  rm -rf "$LOCK_DIR"
  if mkdir "$LOCK_DIR" 2>/dev/null; then
    echo "$$" > "$LOCK_DIR/pid"
    return 0
  fi

  log_line "Failed to acquire lock directory $LOCK_DIR."
  exit 1
}

cleanup() {
  rm -rf "$LOCK_DIR"
}

acquire_lock
trap cleanup EXIT

# Rotate launchd logs to last 500 lines and prune files older than 84 days
for lf in "$LOG_DIR/launchd.out.log" "$LOG_DIR/launchd.err.log"; do
  if [ -f "$lf" ] && [ "$(wc -l < "$lf" | tr -d ' ')" -gt 500 ]; then
    tail -n 500 "$lf" > "$lf.tmp" && mv "$lf.tmp" "$lf"
  fi
done
find "$LOG_DIR" -maxdepth 1 \( -name '20*.log' -o -name 'proposal-*.json' \) -mtime +84 -delete 2>/dev/null || true
find "$BACKUP_DIR" -maxdepth 1 -name 'asian_businesses.*.js' -mtime +84 -delete 2>/dev/null || true

log_line "=== Starting weekly update (dry_run=$IS_DRY_RUN) ==="

# Wait up to 60s for network reachability (handles wake-from-sleep Wi-Fi delay)
if [ "$NET_WAIT" -eq 1 ]; then
  net_ok=0
  for _ in $(seq 1 12); do
    if curl -sI --max-time 5 https://generativelanguage.googleapis.com >/dev/null 2>&1; then
      net_ok=1
      break
    fi
    sleep 5
  done
  if [ "$net_ok" -ne 1 ]; then
    log_line "ERROR: Gemini API unreachable after 60s."
    notify "hello_web update failed" "Network unreachable after wake; see logs/$TODAY.log"
    exit 1
  fi
fi

# Read Gemini API key from Keychain unless provided via env
if [ -z "${GEMINI_API_KEY:-}" ]; then
  set +e
  KEYCHAIN_VAL="$(/usr/bin/security find-generic-password -a "$USER" -s "hello-web-gemini" -w 2>/dev/null)"
  KEYCHAIN_RC=$?
  set -e

  if [ "$KEYCHAIN_RC" -ne 0 ] || [ -z "$KEYCHAIN_VAL" ]; then
    if [ "$KEYCHAIN_RC" -eq 36 ]; then
      log_line "ERROR: macOS Keychain is locked (exit 36); cannot read hello-web-gemini."
      notify "hello_web update failed" "Keychain is locked; unlock Mac and retry"
    elif [ "$KEYCHAIN_RC" -eq 44 ]; then
      log_line "ERROR: Keychain item 'hello-web-gemini' not found (exit 44)."
      notify "hello_web update failed" "API key not found in Keychain (hello-web-gemini)"
    else
      log_line "ERROR: Failed to read 'hello-web-gemini' from Keychain (exit $KEYCHAIN_RC)."
      notify "hello_web update failed" "Keychain error $KEYCHAIN_RC; see logs/$TODAY.log"
    fi
    exit 1
  fi
  export GEMINI_API_KEY="$KEYCHAIN_VAL"
  unset KEYCHAIN_VAL
fi

RUN_OUT_TMP="$(mktemp)"
set +e
node "$ROOT/scripts/weekly_update.mjs" ${NODE_ARGS[@]+"${NODE_ARGS[@]}"} 2>&1 | tee "$RUN_OUT_TMP" | tee -a "$LOG_FILE"
NODE_RC="${PIPESTATUS[0]}"
set -e

SUMMARY="$(grep -E '^SUMMARY_NOTIFICATION=' "$RUN_OUT_TMP" | tail -n 1 | sed 's/^SUMMARY_NOTIFICATION=//' || true)"
rm -f "$RUN_OUT_TMP"

if [ "$NODE_RC" -eq 0 ]; then
  if [ "$IS_DRY_RUN" -eq 0 ]; then
    notify "hello_web weekly update" "${SUMMARY:-Update complete}"
  fi
  log_line "=== Completed (exit 0) ==="
  exit 0
elif [ "$NODE_RC" -eq 2 ]; then
  notify "hello_web review needed" "${SUMMARY:-Review proposal in logs/}"
  log_line "=== Review needed (exit 2) ==="
  exit 2
else
  notify "hello_web update failed" "Exit $NODE_RC — see logs/$TODAY.log"
  log_line "=== Failed (exit $NODE_RC) ==="
  exit "$NODE_RC"
fi
