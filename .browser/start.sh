#!/bin/bash
# Launch Chrome with CDP for browser automation
# Uses persistent profile in .browser/data for session persistence

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
USER_DATA_DIR="$SCRIPT_DIR/data"
CDP_PORT="${CDP_PORT:-9920}"
UI_PORT="${UI_PORT:-6373}"
# CDP ports of externally-managed browsers to reuse (e.g. PortOS on 5556).
# Space- or comma-separated; keep in sync with browserConfig.sharedCdpPorts.
# Set but empty means there are none.
SHARED_CDP_PORTS="${SHARED_CDP_PORTS-5556}"
# Set to 0 to launch without opening the app in a tab.
OPEN_APP_TAB="${OPEN_APP_TAB:-1}"
APP_URL="http://localhost:${UI_PORT}"

# Wait up to ~60s for the UI dev server to come up.
wait_for_ui() {
  for ((i = 0; i < 60; i++)); do
    curl -sf -o /dev/null --max-time 2 "$APP_URL" && return 0
    sleep 1
  done
  return 1
}

# If a shared CDP browser (e.g. PortOS's) is already running, don't launch our
# own — the SparseTree server auto-connects to it. Just open the app tab in the
# default browser once the UI is up, then exit so this pm2 process stays
# cleanly stopped (autorestart is off for sparsetree-browser).
for port in ${SHARED_CDP_PORTS//,/ }; do
  if curl -sf -o /dev/null --max-time 1 "http://localhost:${port}/json/version"; then
    echo "Shared CDP browser found on port ${port}; skipping own Chrome launch."
    if [ "$OPEN_APP_TAB" != 0 ]; then
      # Linux can have an unrelated "open" command, so choose by platform.
      if [ "$(uname)" = Darwin ]; then opener=open; else opener=xdg-open; fi
      if ! command -v "$opener" >/dev/null; then
        echo "$opener not found; open $APP_URL yourself."
      elif wait_for_ui; then
        "$opener" "$APP_URL"
      fi
    fi
    # PM2 counts a process that exits within its default min_uptime as an
    # unstable restart, even when autorestart is disabled. Keep this
    # intentional handoff alive briefly so its clean exit is not reported as a
    # crash loop.
    sleep 2
    exit 0
  fi
done

# Find the browser only now: reusing a shared one needs no local install.
if [ -n "${CHROME:-}" ]; then
  chrome_candidates=("$CHROME")
  chrome_error="CHROME is not an executable: $CHROME"
else
  chrome_candidates=("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    google-chrome google-chrome-stable chromium chromium-browser)
  chrome_error="No Chrome or Chromium found. Install one, or set CHROME to its executable."
fi
CHROME=""
for candidate in "${chrome_candidates[@]}"; do
  resolved="$(command -v "$candidate")"
  if [ -x "$resolved" ] && [ ! -d "$resolved" ]; then
    CHROME="$resolved"
    break
  fi
done
if [ -z "$CHROME" ]; then
  echo "$chrome_error" >&2
  exit 1
fi

# Create data directory if it doesn't exist
mkdir -p "$USER_DATA_DIR"

echo "Starting Chrome with CDP on port $CDP_PORT..."
echo "Profile directory: $USER_DATA_DIR"

# Once the UI dev server is reachable, open the app in a tab so the user
# doesn't have to hunt for the URL. Runs in the background and reuses the
# Chrome instance launched below (same --user-data-dir = new tab, not a new
# window).
if [ "$OPEN_APP_TAB" != 0 ]; then
  (
    if wait_for_ui; then
      echo "UI is up — opening $APP_URL"
      "$CHROME" --user-data-dir="$USER_DATA_DIR" "$APP_URL" >/dev/null 2>&1
    else
      echo "Timed out waiting for UI at $APP_URL; not opening app tab."
    fi
  ) &
fi

exec "$CHROME" \
  --remote-debugging-port="$CDP_PORT" \
  --user-data-dir="$USER_DATA_DIR" \
  --no-first-run \
  --no-default-browser-check \
  --disable-background-timer-throttling \
  --disable-backgrounding-occluded-windows \
  --disable-renderer-backgrounding \
  "$@"
