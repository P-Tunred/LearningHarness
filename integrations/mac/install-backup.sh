#!/bin/bash
# Schedules backup-data.sh every evening at 21:15 with launchd (fork addition).
# If the Mac sleeps at that time, launchd runs it after waking up.
# Run once in Terminal:  ~/LearningHarness/integrations/mac/install-backup.sh
# Remove again:          launchctl bootout gui/$(id -u)/local.learnharness.backup
#                        rm ~/Library/LaunchAgents/local.learnharness.backup.plist
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LABEL=local.learnharness.backup
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/learnharness-backup.log"
SCRIPT="$REPO/integrations/mac/backup-data.sh"

xml() { sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g' <<<"$1"; }

chmod +x "$SCRIPT"
mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$(xml "$SCRIPT")</string></array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>21</integer><key>Minute</key><integer>15</integer></dict>
  <key>StandardOutPath</key><string>$(xml "$LOG")</string>
  <key>StandardErrorPath</key><string>$(xml "$LOG")</string>
</dict>
</plist>
EOF
plutil -lint -s "$PLIST"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Eingerichtet: jeden Abend 21:15. Jetzt einmal ausführen:"
echo "  launchctl kickstart gui/$(id -u)/$LABEL && sleep 5 && tail -2 $LOG"
