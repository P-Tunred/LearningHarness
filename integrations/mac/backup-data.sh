#!/bin/bash
# Backs up LearnHarness' own data every evening to Google Drive (fork addition).
# Until 2026-11-30 data/ (chats, graph, subjects, study timer) existed only on
# this Mac's disk. Each run writes one archive per day,
#   My Drive/Backups/LearnHarness/learnharness-YYYY-MM-DD.tar.gz
# with data/ and ~/.config/learnharness, and removes archives of this name that
# are older than 30 days (they go to the Drive trash). Nothing else in the
# folder is touched. The server's nightly backup reports the newest archive to
# the Fehlermelder, which warns on Telegram after 3 days without one.
#
# Set up once with integrations/mac/install-backup.sh (launchd, 21:15).
# Overrides, mainly for tests: LH_DATA_DIR, LH_CONFIG_DIR, LH_BACKUP_DIR,
# LH_BACKUP_TODAY (YYYY-MM-DD), LH_BACKUP_KEEP_DAYS, LH_BACKUP_RETRY_WAIT (s).
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DATA="${LH_DATA_DIR:-$REPO/data}"
CONFIG="${LH_CONFIG_DIR:-$HOME/.config/learnharness}"
KEEP_DAYS="${LH_BACKUP_KEEP_DAYS:-30}"
TODAY="${LH_BACKUP_TODAY:-$(date +%F)}"
NAME="learnharness-$TODAY.tar.gz"

target() {
	if [ -n "${LH_BACKUP_DIR:-}" ]; then
		printf '%s\n' "$LH_BACKUP_DIR"
		return
	fi
	local d
	for d in "$HOME"/Library/CloudStorage/GoogleDrive-*/"My Drive"/Backups/LearnHarness; do
		[ -d "$d" ] && { printf '%s\n' "$d"; return; }
	done
	printf '%s\n' "$HOME/Library/CloudStorage/GoogleDrive-…/My Drive/Backups/LearnHarness"
}

ZIEL="$(target)"
# The server creates this folder through the Drive API; creating it here as well
# could leave two "Backups" folders in Drive. So: missing folder = error.
if [ ! -d "$ZIEL" ]; then
	echo "$(date '+%F %T') error: Drive folder missing: $ZIEL (is Google Drive running?)" >&2
	exit 1
fi
[ -d "$DATA" ] || { echo "$(date '+%F %T') error: no data folder: $DATA" >&2; exit 1; }

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
sources=(-C "$(dirname "$DATA")" "$(basename "$DATA")")
[ -d "$CONFIG" ] && sources+=(-C "$(dirname "$CONFIG")" "$(basename "$CONFIG")")
tar -czf "$tmp/$NAME" "${sources[@]}"
tar -tzf "$tmp/$NAME" >/dev/null # readable before it replaces anything

# Google Drive sometimes refuses a write for a moment ("Resource deadlock
# avoided", seen 2026-11-30 right after the folder appeared), so retry.
partial="$ZIEL/.$NAME.partial"
for try in 1 2 3; do
	if cp "$tmp/$NAME" "$partial" 2>"$tmp/cp.err" && cmp -s "$tmp/$NAME" "$partial"; then
		mv -f "$partial" "$ZIEL/$NAME"
		break
	fi
	rm -f "$partial"
	echo "$(date '+%F %T') try $try: copy failed: $(cat "$tmp/cp.err")" >&2
	[ "$try" -eq 3 ] && { echo "$(date '+%F %T') error: giving up" >&2; exit 1; }
	sleep "${LH_BACKUP_RETRY_WAIT:-30}"
done

cutoff="$(date -j -v-"$KEEP_DAYS"d -f %F "$TODAY" +%F)"
removed=0
for f in "$ZIEL"/learnharness-????-??-??.tar.gz; do
	[ -e "$f" ] || continue
	day="$(basename "$f" .tar.gz)"
	day="${day#learnharness-}"
	if [[ "$day" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ && "$day" < "$cutoff" ]]; then
		rm -f "$f"
		removed=$((removed + 1))
	fi
done

echo "ok: $NAME, $(du -k "$ZIEL/$NAME" | cut -f1) KB, $removed older than $cutoff removed ($(date '+%F %T'))"
