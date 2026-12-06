"use strict";
/**
 * Flash on attention (fork addition, Paul 2026-12-07): when LearnHarness is
 * in the background and has something for Paul — an answer is ready, or the
 * study timer asks "Still there?" — the screen lights up once, briefly.
 *
 * Only LearnHarness's OWN events: macOS gives no app a reliable way to see
 * other apps' notifications (tested 2026-12-06, brain page
 * wiki/themen/learnharness-mac-integration.md). No permission is needed: the
 * flash is a click-through, never-focused window over the whole screen.
 * Switchable in the menu bar item; the choice lives in userData.
 */
const fs = require("node:fs");
const path = require("node:path");

/** What the window may ask a flash for. Anything else is ignored. */
const ATTENTION_REASONS = new Set(["turn-settled", "idle-ask"]);
/** Every open window reports the same turn; one flash per burst. */
const FLASH_COOLDOWN_MS = 4000;
const FLASH_MS = 180;
const FLASH_OPACITY = 0.5;

function shouldFlash({ reason, enabled, appFocused, now, lastAt }) {
	return enabled && !appFocused && ATTENTION_REASONS.has(reason) && now - lastAt >= FLASH_COOLDOWN_MS;
}

/** Default on: Paul asked for it. A missing or broken file means on. */
function readFlashSetting(file) {
	try {
		const value = JSON.parse(fs.readFileSync(file, "utf8"));
		return typeof value?.flash === "boolean" ? value.flash : true;
	} catch {
		return true;
	}
}

function writeFlashSetting(file, enabled) {
	try {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, `${JSON.stringify({ flash: enabled })}\n`);
	} catch (err) {
		console.error("[attention] could not save the flash setting:", err);
	}
}

/** One white veil over the display under the pointer, gone after FLASH_MS. */
function flashScreen({ BrowserWindow, screen }) {
	const { bounds } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
	const veil = new BrowserWindow({
		...bounds,
		frame: false,
		transparent: true,
		focusable: false,
		hasShadow: false,
		resizable: false,
		movable: false,
		skipTaskbar: true,
		show: false,
		webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
	});
	veil.setAlwaysOnTop(true, "screen-saver");
	veil.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
	veil.setIgnoreMouseEvents(true);
	veil.once("ready-to-show", () => {
		veil.showInactive();
		setTimeout(() => { if (!veil.isDestroyed()) veil.destroy(); }, FLASH_MS);
	});
	void veil.loadURL(`data:text/html,<body style="margin:0;background:rgba(255,255,255,${FLASH_OPACITY})"></body>`).catch(() => {
		if (!veil.isDestroyed()) veil.destroy();
	});
}

module.exports = { ATTENTION_REASONS, FLASH_COOLDOWN_MS, shouldFlash, readFlashSetting, writeFlashSetting, flashScreen };
