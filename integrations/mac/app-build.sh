#!/bin/bash
# Decides whether LearnHarness must be rebuilt before it starts (fork addition).
# Sourced by start-learnharness.sh; run from the repo root.
#
# Why a build at all: `next dev` translates every page and API route the first
# time it is used (up to 17 s per click, measured 2026-12-23) and holds about
# 1 GB of memory. The built version does neither.

BUILD_STAMP=".next/learnharness-build.sha"
# Everything the built app is made of. Docs, tests and integrations/ are left
# out on purpose: changing them must not cost a rebuild.
BUILD_INPUTS="app components lib public skills src config.ts next.config.ts postcss.config.mjs proxy.ts tsconfig.json package.json package-lock.json"

# Fingerprint of the files as they are on disk, committed or not.
build_fingerprint() {
	# shellcheck disable=SC2086
	git ls-files -z -co --exclude-standard -- $BUILD_INPUTS | sort -z |
		while IFS= read -r -d '' f; do [ -f "$f" ] && printf '%s\0' "$f"; done |
		xargs -0 shasum | shasum | cut -d' ' -f1
}

build_is_current() {
	[ -s .next/BUILD_ID ] && [ "$(cat "$BUILD_STAMP" 2>/dev/null)" = "$(build_fingerprint)" ]
}

# Builds when needed. Returns non-zero when there is no usable build, so the
# caller can fall back to the development mode.
ensure_build() {
	build_is_current && return 0
	local sum
	sum="$(build_fingerprint)"
	rm -f "$BUILD_STAMP" # a half-finished build never counts as current
	"${LH_BUILD_COMMAND:-build_app}" || return 1
	[ -s .next/BUILD_ID ] || return 1
	echo "$sum" >"$BUILD_STAMP"
}

# LH_LOCAL_BUILD: see next.config.ts. taskpolicy keeps the Mac usable meanwhile.
# The build rewrites the tracked next-env.d.ts; put it back so git stays clean.
build_app() {
	local kept status
	kept="$(mktemp)"
	cp next-env.d.ts "$kept" 2>/dev/null
	LH_LOCAL_BUILD=1 NEXT_TELEMETRY_DISABLED=1 \
		taskpolicy -c utility node node_modules/next/dist/bin/next build
	status=$?
	[ -s "$kept" ] && cat "$kept" >next-env.d.ts
	rm -f "$kept"
	return "$status"
}
