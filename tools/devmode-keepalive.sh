#!/bin/bash
# Keeps the LG TV's Developer Mode session from running out, so the
# Lichess TV app is not removed. It reads the session token from the TV
# (device "tv" in ares) and asks LG's developer site to restart the
# session timer, the same as pressing "Extend" in the Developer Mode app.
#
# Run by a launchd job every 6 hours (see tools/install-keepalive.sh).
# The TV must be on and on the same network; otherwise it tries again later.

NODE_BIN="$(dirname "$(command -v node 2>/dev/null || echo /Users/aloutndoye/.nvm/versions/node/v26.13.0/bin/node)")"
export PATH="$NODE_BIN:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
LOG="$HOME/Library/Logs/lichesstv-devmode.log"
SITE="https://developer.lge.com/secure"
now() { date '+%Y-%m-%d %H:%M'; }

TOKEN=$(ares-novacom --device tv --run "cat /var/luna/preferences/devmode_enabled" 2>/dev/null \
  | grep -v '^\[Info\]' | tr -d '[:space:]')
if [ ${#TOKEN} -lt 20 ]; then
  echo "$(now)  TV not reachable (off or not on the network); will try again later" >> "$LOG"
  exit 0
fi

RESET=$(curl -s -m 30 -G --data-urlencode "sessionToken=$TOKEN" "$SITE/ResetDevModeSession.dev")
CHECK=$(curl -s -m 30 -G --data-urlencode "sessionToken=$TOKEN" "$SITE/CheckDevModeSession.dev")
RESULT=$(printf '%s' "$RESET" | grep -o '"result":"[a-z]*"' | cut -d'"' -f4)
LEFT=$(printf '%s' "$CHECK" | grep -o '"errorMsg":"[^"]*"' | cut -d'"' -f4)
echo "$(now)  renew: ${RESULT:-no answer}   time left: ${LEFT:-unknown}" >> "$LOG"
