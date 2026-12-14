#!/bin/bash
# Installs (or with "remove", uninstalls) the launchd job that runs
# devmode-keepalive.sh at login and every 6 hours.
LABEL="com.lichesstv.devmode-keepalive"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
SCRIPT="$(cd "$(dirname "$0")" && pwd)/devmode-keepalive.sh"

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
if [ "$1" = "remove" ]; then
  rm -f "$PLIST"
  echo "Removed the Developer Mode keep-alive job."
  exit 0
fi

chmod +x "$SCRIPT"
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$SCRIPT</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(dirname "$(command -v node)"):/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>21600</integer>
</dict>
</plist>
PLIST
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed: Developer Mode is renewed at login and every 6 hours."
echo "Log: $HOME/Library/Logs/lichesstv-devmode.log"
