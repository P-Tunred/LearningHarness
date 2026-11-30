#!/usr/bin/env bash
# Runs a Python script with the Python of your Hermes installation.
# Usage:  ./run-with-hermes.sh <script.py> [args…]
# Override the interpreter with HERMES_PYTHON=/path/to/python if needed.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[ $# -ge 1 ] || { echo "usage: $0 <script.py> [args…]" >&2; exit 2; }

has_hermes() { [ -n "$1" ] && "$1" -c "import hermes_cli.proxy.server" >/dev/null 2>&1; }

py="${HERMES_PYTHON:-}"
if ! has_hermes "$py"; then
	py=""
	# The `hermes` command's own interpreter (pip/uv installs put it in the shebang).
	if hermes_bin="$(command -v hermes 2>/dev/null)"; then
		shebang="$(head -n1 "$hermes_bin" | sed -n 's/^#!\s*//p' | awk '{print $1}')"
		if has_hermes "$shebang"; then py="$shebang"; fi
	fi
fi
if [ -z "$py" ]; then
	for candidate in "$HOME/.hermes/hermes-agent/.venv/bin/python" "$HOME/.hermes/hermes-agent/venv/bin/python" python3; do
		if has_hermes "$candidate"; then py="$candidate"; break; fi
	done
fi
# Newer Hermes (on the server since the update of 2026-11-27): `hermes` is a launcher
# script, not a Python entry point, and its dependencies live in a generated
# environment whose path changes with every update. Hermes publishes how to start
# its runtime (`hermes --print-runtime-command`); reuse that bootstrap and run the
# script inside it instead of guessing paths.
RUN_IN_HERMES_RUNTIME='
import json, os, sys
cmd = json.loads(sys.argv[1])
script, args = sys.argv[2], sys.argv[3:]
entry = "runpy.run_module("
if len(cmd) < 3 or cmd[-2] != "-c" or entry not in cmd[-1]:
    sys.exit("run-with-hermes: unknown output of hermes --print-runtime-command")
boot = cmd[-1][: cmd[-1].index(entry)]
code = boot + "sys.argv[:] = %r; runpy.run_path(%r, run_name=\"__main__\")" % ([script, *args], script)
os.execv(cmd[0], [*cmd[:-1], code])
'
if [ -z "$py" ] && [ -n "${hermes_bin:-}" ] && command -v python3 >/dev/null \
	&& runtime="$("$hermes_bin" --print-runtime-command 2>/dev/null)"; then
	script="$1"; shift
	exec python3 -c "$RUN_IN_HERMES_RUNTIME" "$runtime" "$here/$script" "$@"
fi
if [ -z "$py" ]; then
	echo "Could not find the Python of your Hermes installation." >&2
	echo "Set it explicitly, e.g.: HERMES_PYTHON=/path/to/hermes/venv/bin/python $0" >&2
	exit 1
fi
script="$1"; shift
exec "$py" "$here/$script" "$@"
