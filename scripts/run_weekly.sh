#!/bin/bash
set -euo pipefail

export PATH="/Users/honghaiz/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export HOME="${HOME:-/Users/honghaiz}"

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

# Parse wrapper flags while forwarding remaining flags to Node updaters
MODE="all"
NET_WAIT=1
IS_DRY_RUN=0
NODE_ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --no-net-wait)
      NET_WAIT=0
      shift
      ;;
    --only)
      if [ $# -lt 2 ]; then
        echo "Missing value for --only (expected: businesses, events, movies, or pickleball)" >&2
        exit 1
      fi
      MODE="$2"
      if [ "$MODE" != "businesses" ] && [ "$MODE" != "events" ] && [ "$MODE" != "movies" ] && [ "$MODE" != "pickleball" ]; then
        echo "Invalid --only value: $MODE (expected: businesses, events, movies, or pickleball)" >&2
        exit 1
      fi
      shift 2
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

# Hold sleep-prevention assertion on AC power while this job runs (released on PID exit)
if [ -x /usr/bin/caffeinate ]; then
  /usr/bin/caffeinate -i -s -m -w "$$" >/dev/null 2>&1 &
fi

# Rotate launchd logs to last 500 lines and prune files older than 84 days
for lf in "$LOG_DIR/launchd.out.log" "$LOG_DIR/launchd.err.log"; do
  if [ -f "$lf" ] && [ "$(wc -l < "$lf" | tr -d ' ')" -gt 500 ]; then
    tail -n 500 "$lf" > "$lf.tmp" && mv "$lf.tmp" "$lf"
  fi
done
find "$LOG_DIR" -maxdepth 1 \( -name '20*.log' -o -name 'proposal-*.json' -o -name 'events-proposal-*.json' -o -name 'movies-proposal-*.json' \) -mtime +84 -delete 2>/dev/null || true
find "$BACKUP_DIR" -maxdepth 1 \( -name 'asian_businesses.*.js' -o -name 'seattle_events.*.js' -o -name 'movies.*.js' \) -mtime +84 -delete 2>/dev/null || true

log_line "=== Starting weekly update (mode=$MODE, dry_run=$IS_DRY_RUN) ==="

# Wait up to 60s for network reachability (handles wake-from-sleep Wi-Fi delay)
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
    notify "hello_web update failed" "Network unreachable after wake; see logs/$TODAY.log"
    exit 1
  fi
fi

# Resolve executable Antigravity CLI (agy) binary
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
  log_line "ERROR: Antigravity CLI (agy) not installed or not executable. Install with: curl -fsSL https://antigravity.google/cli/install.sh | bash && ~/.local/bin/agy"
  notify "hello_web update failed" "Antigravity CLI (agy) not installed"
  exit 1
fi
export AGY_BIN

COMBINED_SUMMARY=""
HAS_REVIEW=0
HAS_FAIL=0

run_job() {
  local label="$1"
  local script_path="$2"
  local out_tmp
  out_tmp="$(mktemp)"

  set +e
  node "$script_path" ${NODE_ARGS[@]+"${NODE_ARGS[@]}"} 2>&1 | tee "$out_tmp" | tee -a "$LOG_FILE"
  local rc="${PIPESTATUS[0]}"
  set -e

  local summary
  summary="$(grep -E '^SUMMARY_NOTIFICATION=' "$out_tmp" | tail -n 1 | sed 's/^SUMMARY_NOTIFICATION=//' || true)"
  rm -f "$out_tmp"

  if [ "$rc" -eq 3 ]; then
    notify "hello_web sign-in needed" "Run 'agy' in Terminal to re-authenticate"
    log_line "=== Authentication required (exit 3 in $label) ==="
    exit 3
  elif [ "$rc" -eq 2 ]; then
    HAS_REVIEW=1
  elif [ "$rc" -ne 0 ]; then
    HAS_FAIL=1
    summary="failed (exit $rc)"
  fi

  local piece="$label: ${summary:-done}"
  if [ -z "$COMBINED_SUMMARY" ]; then
    COMBINED_SUMMARY="$piece"
  else
    COMBINED_SUMMARY="$COMBINED_SUMMARY | $piece"
  fi
}

if [ "$MODE" = "all" ] || [ "$MODE" = "businesses" ]; then
  run_job "Businesses" "$ROOT/scripts/weekly_update.mjs"
fi

if [ "$MODE" = "all" ] || [ "$MODE" = "events" ]; then
  run_job "Events" "$ROOT/scripts/update_events.mjs"
fi

if [ "$MODE" = "all" ] || [ "$MODE" = "movies" ]; then
  run_job "Movies" "$ROOT/scripts/update_movies.mjs"
fi

if [ "$MODE" = "all" ] || [ "$MODE" = "pickleball" ]; then
  run_job "Pickleball" "$ROOT/scripts/update_pickleball.mjs"
fi

if [ "$HAS_FAIL" -ne 0 ]; then
  notify "hello_web update failed" "${COMBINED_SUMMARY:-See logs/$TODAY.log}"
  log_line "=== Failed ($COMBINED_SUMMARY) ==="
  exit 1
elif [ "$HAS_REVIEW" -ne 0 ]; then
  notify "hello_web review needed" "${COMBINED_SUMMARY:-Review proposal in logs/}"
  log_line "=== Review needed ($COMBINED_SUMMARY) ==="
  exit 2
else
  if [ "$IS_DRY_RUN" -eq 0 ]; then
    if git -C "$ROOT" remote get-url origin >/dev/null 2>&1; then
      if GIT_TERMINAL_PROMPT=0 GIT_SSH_COMMAND="ssh -o BatchMode=yes" git -C "$ROOT" push origin main >> "$LOG_FILE" 2>&1; then
        log_line "Pushed latest commits to origin/main."
      else
        log_line "WARN: git push origin main failed (local commit is safe; will retry next run)."
      fi
    fi
    notify "hello_web weekly update" "${COMBINED_SUMMARY:-Update complete}"
  fi
  log_line "=== Completed (exit 0) ==="
  exit 0
fi
