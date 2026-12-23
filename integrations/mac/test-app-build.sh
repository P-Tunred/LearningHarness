#!/bin/bash
# Tests for app-build.sh (fork addition). Uses a throwaway repo and a fake
# build, never the real .next/. Run: integrations/mac/test-app-build.sh
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
t="$(mktemp -d)"
trap 'rm -rf "$t"' EXIT
fails=0
check() { # check <description> <command...>
	local what="$1"; shift
	if "$@"; then echo "ok   $what"; else echo "FAIL $what"; fails=$((fails + 1)); fi
}
builds() { wc -l <"$t/builds" | tr -d ' '; }

cd "$t" && git init -q . && mkdir -p src docs && : >builds
echo 'a' >src/a.ts; echo 'hallo' >'src/mit leerzeichen.ts'; echo 'doc' >docs/x.md
printf '.next/\nbuilds\n' >.gitignore
git add -A && git -c user.name=t -c user.email=t@example.com commit -qm x

# shellcheck source=/dev/null
. "$here/app-build.sh"
fake_ok() { mkdir -p .next && echo id >.next/BUILD_ID && echo x >>"$t/builds"; }
fake_fail() { echo x >>"$t/builds"; return 1; }
LH_BUILD_COMMAND=fake_ok

check "nothing built yet is not current" eval '! build_is_current'
ensure_build; check "first start builds" test "$(builds)" = 1
ensure_build; check "second start reuses the build" test "$(builds)" = 1
echo 'neu' >docs/x.md; ensure_build; check "a docs change does not rebuild" test "$(builds)" = 1
echo 'b' >src/a.ts; ensure_build; check "an uncommitted code change rebuilds" test "$(builds)" = 2
echo 'c' >src/neu.ts; ensure_build; check "a new, untracked file rebuilds" test "$(builds)" = 3
rm src/a.ts; ensure_build; check "a deleted file rebuilds" test "$(builds)" = 4
echo 'd' >src/neu.ts; LH_BUILD_COMMAND=fake_fail
check "a failed build is reported" eval '! ensure_build'
check "a failed build never counts as current" eval '! build_is_current'
LH_BUILD_COMMAND=fake_ok; ensure_build; check "the next start tries again" build_is_current

[ "$fails" = 0 ] && echo "all ok" || { echo "$fails failed"; exit 1; }
