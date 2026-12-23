#!/bin/bash
set -euo pipefail

export PATH="/Users/honghaiz/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export HOME="${HOME:-/Users/honghaiz}"

ROOT="/Users/honghaiz/my_apps/hello_web"
LOCK_DIR="$ROOT/.daily_stocks.lock"
LOG_DIR="$ROOT/logs"
BACKUP_DIR="$ROOT/data/backups"
TODAY="$(date +%F)"
LOG_FILE="$LOG_DIR/stocks-$TODAY.log"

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

NET_WAIT=1
IS_DRY_RUN=0
NODE_ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --no-net-wait)
      NET_WAIT=0
      shift
      ;;
    --dry-run)
      IS_DRY_RUN=1
      NODE_ARGS+=("$1")
      shift
      ;;
    *)
      NODE_ARGS+=("$1")
      shift
      ;;
  esac
done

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
    log_line "Another daily stocks update (PID $old_pid) is already running; exiting."
    exit 0
  fi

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

# Hold sleep-prevention assertion on AC power while this job runs (released on PID exit)
if [ -x /usr/bin/caffeinate ]; then
  /usr/bin/caffeinate -i -s -m -w "$$" >/dev/null 2>&1 &
fi

# Rotate launchd logs to last 500 lines and prune dated logs/backups older than 84 days
for lf in "$LOG_DIR/launchd-stocks.out.log" "$LOG_DIR/launchd-stocks.err.log"; do
  if [ -f "$lf" ] && [ "$(wc -l < "$lf" | tr -d ' ')" -gt 500 ]; then
    tail -n 500 "$lf" > "$lf.tmp" && mv "$lf.tmp" "$lf"
  fi
done
find "$LOG_DIR" -maxdepth 1 \( -name 'stocks-20*.log' -o -name 'stocks-proposal-*.json' \) -mtime +84 -delete 2>/dev/null || true
find "$BACKUP_DIR" -maxdepth 1 -name 'stock_market.*.js' -mtime +84 -delete 2>/dev/null || true

log_line "=== Starting daily stock market update (dry_run=$IS_DRY_RUN) ==="

if [ "$NET_WAIT" -eq 1 ]; then
  net_ok=0
  for _ in $(seq 1 12); do
    if curl -sI --max-time 5 https://antigravity.google >/dev/null 2>&1; then
      net_ok=1
      break
    fi
    sleep 5
  done
  if [ "$net_ok" -ne 1 ]; then
    log_line "ERROR: Network unreachable (antigravity.google) after 60s."
    notify "hello_web stock update failed" "Network unreachable after wake; see logs/stocks-$TODAY.log"
    exit 1
  fi
fi

if [ -z "${AGY_BIN:-}" ]; then
  if [ -x "/Users/honghaiz/.local/bin/agy" ]; then
    AGY_BIN="/Users/honghaiz/.local/bin/agy"
  else
    CANDIDATE="$(command -v agy 2>/dev/null || true)"
    if [ -n "$CANDIDATE" ] && [ -x "$CANDIDATE" ]; then
      AGY_BIN="$CANDIDATE"
    fi
  fi
fi

if [ -z "${AGY_BIN:-}" ] || [ ! -x "$AGY_BIN" ]; then
  log_line "ERROR: Antigravity CLI (agy) not installed or not executable."
  notify "hello_web stock update failed" "Antigravity CLI (agy) not installed"
  exit 1
fi
export AGY_BIN

OUT_TMP="$(mktemp)"
set +e
node "$ROOT/scripts/update_stocks.mjs" ${NODE_ARGS[@]+"${NODE_ARGS[@]}"} 2>&1 | tee "$OUT_TMP" | tee -a "$LOG_FILE"
NODE_RC="${PIPESTATUS[0]}"
set -e

SUMMARY="$(grep -E '^SUMMARY_NOTIFICATION=' "$OUT_TMP" | tail -n 1 | sed 's/^SUMMARY_NOTIFICATION=//' || true)"
rm -f "$OUT_TMP"

if [ "$NODE_RC" -eq 0 ]; then
  if [ "$IS_DRY_RUN" -eq 0 ]; then
    if git -C "$ROOT" remote get-url origin >/dev/null 2>&1; then
      if GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -o BatchMode=yes" git -C "$ROOT" push origin main >> "$LOG_FILE" 2>&1; then
        log_line "Pushed latest commits to origin/main."
      else
        log_line "WARN: git push origin main failed (local commit is safe; will retry next run)."
      fi
    fi
    notify "hello_web stock market" "${SUMMARY:-Daily report updated}"
  fi
  log_line "=== Completed (exit 0) ==="
  exit 0
elif [ "$NODE_RC" -eq 2 ]; then
  notify "hello_web stock review needed" "${SUMMARY:-Review logs/stocks-proposal-*.json}"
  log_line "=== Review needed (exit 2) ==="
  exit 2
elif [ "$NODE_RC" -eq 3 ]; then
  notify "hello_web sign-in needed" "Run 'agy' in Terminal to re-authenticate"
  log_line "=== Authentication required (exit 3) ==="
  exit 3
else
  notify "hello_web stock update failed" "Exit $NODE_RC — see logs/stocks-$TODAY.log"
  log_line "=== Failed (exit $NODE_RC) ==="
  exit "$NODE_RC"
fi
