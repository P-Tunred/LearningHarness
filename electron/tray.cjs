"use strict";
/**
 * Menu bar item (fork addition, Paul 2026-12-07): the study timer's subject
 * and session clock in the macOS menu bar, with Start/Pause, Save and the
 * flash switch in its menu.
 *
 * The window stays the timer's owner: it beats, it knows the chat on screen.
 * It pushes a small snapshot here whenever its view changes (at least every
 * beat, 30 s); between pushes the clock ticks on locally. Menu actions go
 * back to the window, which runs them exactly like its own buttons. With no
 * window open the timer cannot run (no beats), so the menu then only offers
 * to open LearnHarness.
 *
 * The pure helpers (sanitize, title, menu template) are exported for tests;
 * createStudyTray takes Electron's classes as arguments.
 */

const MAX_SUBJECT = 120;
const MAX_BY_SUBJECT = 12;
/** Longer subjects are shortened in the menu bar (the menu shows them whole). */
const TITLE_SUBJECT = 16;
const PAUSED = "⏸︎"; // ⏸ as a text glyph, not an emoji
const TICK_MS = 1000;

const isMs = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isSubject = (v) => v === null || typeof v === "string";

/** Only a well-formed snapshot from the window is used; strings and lists are capped. */
function sanitizeTrayState(raw, receivedAt) {
	if (!raw || typeof raw !== "object") return null;
	const { running, subject, sessionMs, todayMs, bySubject, canSave } = raw;
	if (typeof running !== "boolean" || typeof canSave !== "boolean" || !isSubject(subject) || !isMs(sessionMs) || !isMs(todayMs) || !Array.isArray(bySubject)) return null;
	return {
		running,
		subject: subject === null ? null : subject.slice(0, MAX_SUBJECT),
		sessionMs,
		todayMs,
		bySubject: bySubject
			.filter((e) => e && typeof e === "object" && isSubject(e.subject) && isMs(e.ms))
			.slice(0, MAX_BY_SUBJECT)
			.map((e) => ({ subject: e.subject === null ? null : e.subject.slice(0, MAX_SUBJECT), ms: e.ms })),
		canSave,
		receivedAt,
	};
}

/** "42:10", "1:15:00" — the session clock. */
function clock(ms) {
	const total = Math.floor(ms / 1000);
	const h = Math.floor(total / 3600);
	const m = Math.floor((total % 3600) / 60);
	const s = total % 60;
	const mmss = `${String(m).padStart(h > 0 ? 2 : 1, "0")}:${String(s).padStart(2, "0")}`;
	return h > 0 ? `${h}:${mmss}` : mmss;
}

/** "42 min", "1 h 05" — like the window's timer. */
function duration(ms) {
	const minutes = Math.round(ms / 60_000);
	return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

const subjectLabel = (subject) => subject ?? "No subject";
const shorten = (text) => (text.length > TITLE_SUBJECT ? `${text.slice(0, TITLE_SUBJECT - 1).trimEnd()}…` : text);
const since = (state, now) => (state.running ? Math.max(0, now - state.receivedAt) : 0);

/** The text beside the icon. Empty = icon only (nothing started yet). */
function trayTitle(state, now) {
	if (!state) return "";
	const session = state.sessionMs + since(state, now);
	if (!state.running && session === 0) return "";
	const subject = shorten(subjectLabel(state.subject));
	return state.running ? `${subject} ${clock(session)}` : `${subject} ${PAUSED} ${clock(session)}`;
}

/** The menu behind the item, as a Menu.buildFromTemplate template. */
function trayMenuTemplate(state, now, { flashEnabled, hasWindow }, actions) {
	const call = (name, ...args) => () => actions[name]?.(...args);
	const flashItem = {
		label: "Flash when LearnHarness needs you",
		type: "checkbox",
		checked: flashEnabled,
		click: (item) => actions.setFlash?.(!!item.checked),
	};
	const open = { label: "Open LearnHarness", click: call("open") };
	if (!hasWindow || !state) {
		return [{ label: "Study timer: window closed", enabled: false }, { type: "separator" }, open, flashItem];
	}
	const session = state.sessionMs + since(state, now);
	const today = state.todayMs + since(state, now);
	const perSubject = state.bySubject.filter((e) => e.ms >= 60_000).map((e) => `${subjectLabel(e.subject)} ${duration(e.ms)}`);
	return [
		{ label: `${subjectLabel(state.subject)} · ${state.running ? "running" : session > 0 ? "paused" : "not started"}`, enabled: false },
		{ label: `Today ${duration(today)}${perSubject.length ? ` (${perSubject.join(", ")})` : ""}`, enabled: false },
		{ type: "separator" },
		{ label: state.running ? "Pause" : session > 0 ? "Resume" : "Start", click: call("toggle") },
		{ label: "Save session", enabled: state.canSave, click: call("save") },
		{ type: "separator" },
		open,
		flashItem,
	];
}

/**
 * The live item. deps: { Tray, Menu, nativeImage, iconPath, actions,
 * isFlashEnabled(), hasWindow() }. Returns { update(raw), clear(), refresh(), destroy() }.
 */
function createStudyTray({ Tray, Menu, nativeImage, iconPath, actions, isFlashEnabled, hasWindow }) {
	const icon = nativeImage.createFromPath(iconPath);
	icon.setTemplateImage(true);
	const tray = new Tray(icon);
	tray.setToolTip("LearnHarness study timer");
	let state = null;
	let ticker = null;

	const renderTitle = () => tray.setTitle(trayTitle(state, Date.now()), { fontType: "monospacedDigit" });
	const renderMenu = () => tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate(state, Date.now(), { flashEnabled: isFlashEnabled(), hasWindow: hasWindow() }, actions)));
	const render = () => {
		renderTitle();
		renderMenu();
		// Tick only while the clock runs: no timer at all while paused.
		if (state?.running && !ticker) ticker = setInterval(renderTitle, TICK_MS);
		if (!state?.running && ticker) { clearInterval(ticker); ticker = null; }
	};
	render();

	return {
		update(raw) {
			const next = sanitizeTrayState(raw, Date.now());
			if (!next) return;
			state = next;
			render();
		},
		clear() { state = null; render(); },
		refresh: render,
		destroy() { if (ticker) clearInterval(ticker); tray.destroy(); },
	};
}

module.exports = { sanitizeTrayState, trayTitle, trayMenuTemplate, createStudyTray };
