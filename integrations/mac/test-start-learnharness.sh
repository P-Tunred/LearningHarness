#!/bin/bash
# End-to-end test of start-learnharness.sh (fork addition) with a throwaway
# HOME and repo, a fake Next and a fake window. Never touches the real app,
# its data or port 3000. Run: integrations/mac/test-start-learnharness.sh
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
t="$(mktemp -d)"
trap 'rm -rf "$t"' EXIT
fails=0
check() { # check <description> <command...>
	local what="$1"; shift
	if "$@"; then echo "ok   $what"; else echo "FAIL $what"; fails=$((fails + 1)); fi
}
port=$((20000 + RANDOM % 20000))
node_dir="$(dirname "$(command -v node)")"

mkdir -p "$t/home/.config/learnharness" "$t/bin" "$t/repo/integrations/mac" "$t/repo/src" \
	"$t/repo/node_modules/next/dist/bin" "$t/repo/node_modules/.bin" "$t/repo/data"
cp "$here/start-learnharness.sh" "$here/app-build.sh" "$t/repo/integrations/mac/"
echo a >"$t/repo/src/a.ts"; echo dev >"$t/repo/next-env.d.ts"; echo '{}' >"$t/repo/package-lock.json"
printf 'node_modules/\n.next/\ndata/\n' >"$t/repo/.gitignore"
printf '#!/bin/bash\necho "$*" >>"%s/notes"\n' "$t" >"$t/bin/osascript"
cat >"$t/repo/node_modules/next/dist/bin/next" <<'JS'
const fs = require("node:fs"), [, , mode, ...args] = process.argv, T = process.env.T;
fs.appendFileSync(`${T}/next.log`, `${[mode, ...args].join(" ")} data=${process.env.LH_DATA_DIR ?? "-"} auth=${process.env.LH_AUTH_FILE ?? "-"}\n`);
if (mode === "build") {
	if (fs.existsSync(`${T}/build-fails`)) process.exit(1);
	fs.mkdirSync(".next", { recursive: true });
	fs.writeFileSync(".next/BUILD_ID", "id");
	fs.writeFileSync("next-env.d.ts", "build"); // the real build rewrites it too
} else {
	const [host, port] = [args[args.indexOf("-H") + 1], args[args.indexOf("-p") + 1]];
	setTimeout(() => require("node:http").createServer((_, r) => r.end("ok")).listen(Number(port), host), 700);
	if (fs.existsSync(`${T}/server-dies`)) setTimeout(() => process.exit(1), 2500);
}
JS
cat >"$t/repo/node_modules/.bin/electron" <<'SH'
#!/bin/bash
echo "url=$LH_DEV_URL answer=$(curl -s -m 2 "$LH_DEV_URL")" >>"$T/window.log"
if [ -e "$T/server-dies" ]; then exec sleep 20; fi
SH
chmod +x "$t/bin/osascript" "$t/repo/node_modules/.bin/electron"
(cd "$t/repo" && git init -q . && mkdir -p .git && shasum package-lock.json | cut -d' ' -f1 >.git/learnharness-deps.sha &&
	git add -A && git -c user.name=t -c user.email=t@example.com commit -qm x)
cat >"$t/home/.config/learnharness/launcher.env" <<ENV
LH_REPO="$t/repo"
LH_PATH="$t/bin:$node_dir:/usr/bin:/bin:/usr/sbin:/sbin"
LH_APP_PORT=$port
ENV

launch() { : >"$t/next.log"; : >"$t/window.log"; : >"$t/notes"; HOME="$t/home" T="$t" bash "$t/repo/integrations/mac/start-learnharness.sh"; }
port_free() { ! nc -z 127.0.0.1 "$port" 2>/dev/null; }

launch
check "first start builds, then serves the built version" test "$(cut -d' ' -f1 "$t/next.log" | tr '\n' ' ')" = "build start "
check "says that building takes a moment" grep -q "Minuten" "$t/notes"
check "server listens on this Mac only" grep -q -- "^start -H 127.0.0.1 -p $port " "$t/next.log"
check "server uses the repo's own data and key file" grep -q "^start .*data=$t/repo/data auth=$t/repo/auth.json$" "$t/next.log"
check "window opens only once the server answers" grep -qx "url=http://localhost:$port answer=ok" "$t/window.log"
check "closing the window stops the server" port_free
check "building leaves no changed files behind" test -z "$(git -C "$t/repo" status --porcelain)"
launch
check "second start does not build again" test "$(cut -d' ' -f1 "$t/next.log" | tr '\n' ' ')" = "start "
echo b >"$t/repo/src/a.ts"; touch "$t/build-fails"; launch
check "a failed build falls back to development mode" test "$(cut -d' ' -f1 "$t/next.log" | tr '\n' ' ')" = "build dev "
check "the fallback also listens on this Mac only" grep -q -- "^dev -H 127.0.0.1 -p $port " "$t/next.log"
check "the fallback still opens the window" grep -q "answer=ok" "$t/window.log"
rm "$t/build-fails"; touch "$t/server-dies"; s=$SECONDS; launch
check "a crashed server ends the app instead of leaving a dead window" test $((SECONDS - s)) -lt 15
check "and says so" grep -q "beendet" "$t/notes"
rm "$t/server-dies"
node -e 'require("node:http").createServer((_,r)=>r.end("fremd")).listen(+process.argv[1],"127.0.0.1")' "$port" & other=$!
for _ in $(seq 30); do port_free || break; sleep 0.1; done
launch
check "a port used by another program is reported" grep -q "Port $port" "$t/notes"
check "and no window opens on the other program" test ! -s "$t/window.log"
check "and the other program keeps running" kill -0 "$other"
kill "$other"

[ "$fails" = 0 ] && echo "all ok" || { echo "$fails failed"; tail -20 "$t/home/Library/Logs/LearnHarness-launcher.log"; exit 1; }
