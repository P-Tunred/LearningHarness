#!/bin/bash
# Tests for backup-data.sh (fork addition). Uses throwaway folders only, never
# the real data/ or Google Drive. Run: integrations/mac/test-backup-data.sh
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
t="$(mktemp -d)"
trap 'rm -rf "$t"' EXIT
fails=0
check() { # check <description> <command...>
	local what="$1"; shift
	if "$@"; then echo "ok   $what"; else echo "FAIL $what"; fails=$((fails + 1)); fi
}

mkdir -p "$t/data/chats" "$t/config/learnharness" "$t/ziel"
echo '{"theme":"dark"}' >"$t/data/settings.json"
echo '{"id":"c1"}' >"$t/data/chats/c1.json"
echo 'LH_HERMES_PORT=8646' >"$t/config/learnharness/launcher.env"
for f in learnharness-2026-10-01.tar.gz learnharness-2026-10-31.tar.gz \
	learnharness-2026-11-29.tar.gz notizen.txt learnharness-kaputt.tar.gz; do
	echo alt >"$t/ziel/$f"
done

run() {
	LH_DATA_DIR="$t/data" LH_CONFIG_DIR="$t/config/learnharness" LH_BACKUP_TODAY=2026-11-30 \
		"$here/backup-data.sh" "$@"
}

out="$(LH_BACKUP_DIR="$t/ziel" run 2>&1)" || true
neu="$t/ziel/learnharness-2026-11-30.tar.gz"
check "writes today's archive" test -s "$neu"
inhalt="$(tar -tzf "$neu" 2>/dev/null || true)"
check "archive holds data/" grep -qx 'data/chats/c1.json' <<<"$inhalt"
check "archive holds the launcher config" grep -qx 'learnharness/launcher.env' <<<"$inhalt"
check "no partial file left behind" test -z "$(find "$t/ziel" -name '*.partial')"
check "deletes archives older than 30 days" test ! -e "$t/ziel/learnharness-2026-10-01.tar.gz"
check "keeps the archive from exactly 30 days ago" test -e "$t/ziel/learnharness-2026-10-31.tar.gz"
check "keeps recent archives" test -e "$t/ziel/learnharness-2026-11-29.tar.gz"
check "never touches other files" test -e "$t/ziel/notizen.txt" -a -e "$t/ziel/learnharness-kaputt.tar.gz"
check "reports what it did" grep -q '^ok: learnharness-2026-11-30.tar.gz' <<<"$out"

# A second run on the same day replaces the archive instead of adding one.
LH_BACKUP_DIR="$t/ziel" run >/dev/null 2>&1 || true
check "one archive per day" test "$(find "$t/ziel" -name 'learnharness-2026-11-30*' | wc -l)" -eq 1

# Google Drive sometimes refuses a write for a moment ("Resource deadlock
# avoided"); the copy is retried instead of losing the evening's backup.
mkdir -p "$t/bin"
cat >"$t/bin/cp" <<EOF
#!/bin/bash
if [ ! -e "$t/cp-failed-once" ]; then
	touch "$t/cp-failed-once"; echo "cp: Resource deadlock avoided" >&2; exit 1
fi
exec /bin/cp "\$@"
EOF
chmod +x "$t/bin/cp"
PATH="$t/bin:$PATH" LH_BACKUP_RETRY_WAIT=0 LH_BACKUP_DIR="$t/ziel" LH_DATA_DIR="$t/data" \
	LH_CONFIG_DIR="$t/config/learnharness" LH_BACKUP_TODAY=2026-12-01 \
	"$here/backup-data.sh" >/dev/null 2>&1 || true
check "retries a refused copy" test -s "$t/ziel/learnharness-2026-12-01.tar.gz"

# A missing Drive folder is an error, not a silent mkdir (the server creates it).
if LH_BACKUP_DIR="$t/gibt-es-nicht" run >/dev/null 2>&1; then rc=0; else rc=$?; fi
check "fails when the target folder is missing" test "$rc" -ne 0
check "does not create the missing folder" test ! -e "$t/gibt-es-nicht"

[ "$fails" -eq 0 ] && echo "all passed" || { echo "$fails failed"; exit 1; }
