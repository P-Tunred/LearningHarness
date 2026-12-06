/**
 * Mac integration (fork addition, Paul 2026-12-07): the study timer sees
 * input in every app, a menu bar item mirrors the timer, and the screen
 * flashes briefly when LearnHarness wants attention while in the
 * background. The pure halves are tested here; Electron is not loaded.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runInNewContext } from "node:vm";
import { IDLE_ASK_MS, IDLE_PAUSE_MS, beat, emptyTimerState, latestActivity, settle, start } from "../src/core/study-timer.ts";

const require = createRequire(import.meta.url);
const { sanitizeTrayState, trayTitle, trayMenuTemplate } = require("../electron/tray.cjs");
const { FLASH_COOLDOWN_MS, readFlashSetting, shouldFlash, writeFlashSetting } = require("../electron/attention.cjs");

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 7, 9, 0, 0);

describe("Mac-wide activity for the study timer", () => {
	it("counts input in any app: the newer of window input and Mac input wins", () => {
		assert.equal(latestActivity(T0 - 10 * MIN, T0, 30), T0 - 30_000);
		assert.equal(latestActivity(T0 - 5_000, T0, 600), T0 - 5_000, "window input newer than the Mac's");
	});

	it("keeps the window's own input when the Mac reports nothing usable", () => {
		for (const idle of [undefined, null, Number.NaN, -1, "12", Infinity]) {
			assert.equal(latestActivity(T0 - 10 * MIN, T0, idle), T0 - 10 * MIN, String(idle));
		}
	});

	it("never moves activity into the future", () => {
		assert.equal(latestActivity(T0 - MIN, T0, 0), T0);
	});

	it("reading a PDF in another app for 25 min keeps the timer running", () => {
		let state = start(emptyTimerState(), T0);
		const windowInput = T0; // last click inside LearnHarness
		for (let t = T0 + 30_000; t <= T0 + 25 * MIN; t += 30_000) {
			// Scrolling in Preview: the Mac saw input 4 s ago every beat.
			state = beat(state, t, latestActivity(windowInput, t, 4));
		}
		assert.ok(state.running, "still running after 25 min of reading elsewhere");
		assert.ok(T0 + 25 * MIN - state.running.activeAt < IDLE_ASK_MS, "no idle question");
	});

	it("a truly idle Mac still pauses at the last input", () => {
		let state = start(emptyTimerState(), T0);
		for (let t = T0 + 30_000; t <= T0 + IDLE_PAUSE_MS + MIN; t += 30_000) {
			state = beat(state, t, latestActivity(T0, t, (t - T0) / 1000));
		}
		state = settle(state, T0 + IDLE_PAUSE_MS + MIN);
		assert.equal(state.running, null);
		assert.equal(state.stopped, "idle");
	});
});

describe("menu bar item", () => {
	const running = { running: true, subject: "INTSEC", sessionMs: 42 * MIN + 10_000, todayMs: 70 * MIN, bySubject: [{ subject: "INTSEC", ms: 42 * MIN }, { subject: "FODS Theorie", ms: 28 * MIN }], canSave: true };

	it("accepts only a well-formed state from the window and caps its size", () => {
		assert.equal(sanitizeTrayState(null, T0), null);
		assert.equal(sanitizeTrayState({ running: "yes" }, T0), null);
		assert.equal(sanitizeTrayState({ ...running, sessionMs: -1 }, T0), null);
		const long = sanitizeTrayState({ ...running, subject: "x".repeat(500), bySubject: Array.from({ length: 50 }, () => ({ subject: "a", ms: 1 })) }, T0);
		assert.equal(long.subject.length, 120);
		assert.equal(long.bySubject.length, 12);
		assert.equal(sanitizeTrayState({ ...running, bySubject: [{ subject: 5, ms: 1 }] }, T0).bySubject.length, 0);
		assert.equal(sanitizeTrayState(running, T0).receivedAt, T0);
	});

	it("shows subject and the live session clock while running", () => {
		const state = sanitizeTrayState(running, T0);
		assert.equal(trayTitle(state, T0), "INTSEC 42:10");
		assert.equal(trayTitle(state, T0 + 65_000), "INTSEC 43:15", "ticks on between window updates");
		assert.equal(trayTitle(sanitizeTrayState({ ...running, sessionMs: 75 * MIN }, T0), T0), "INTSEC 1:15:00");
	});

	it("marks a paused session, stays icon-only before the first start, and shortens long subjects", () => {
		const paused = sanitizeTrayState({ ...running, running: false }, T0);
		assert.equal(trayTitle(paused, T0 + 10 * MIN), "INTSEC ⏸︎ 42:10", "a paused clock does not tick");
		assert.equal(trayTitle(sanitizeTrayState({ ...running, running: false, sessionMs: 0 }, T0), T0), "");
		assert.equal(trayTitle(null, T0), "");
		assert.equal(trayTitle(sanitizeTrayState({ ...running, subject: "Grundlagen der Datenbanksysteme" }, T0), T0), "Grundlagen der… 42:10");
		assert.equal(trayTitle(sanitizeTrayState({ ...running, subject: null }, T0), T0), "No subject 42:10");
	});

	it("offers Pause/Resume/Start, Save only when there is something to save, and the flash switch", () => {
		const labels = (template: Array<{ label?: string; enabled?: boolean; type?: string; checked?: boolean }>) => template.flatMap((i) => (i.label ? [i.label] : []));
		const opts = { flashEnabled: true, hasWindow: true };
		const runningMenu = trayMenuTemplate(sanitizeTrayState(running, T0), T0, opts, {});
		assert.ok(labels(runningMenu).includes("Pause"));
		assert.ok(labels(runningMenu).some((l) => l.startsWith("Today 1 h 10")), "today's total");
		assert.ok(labels(runningMenu).some((l) => l.includes("FODS Theorie 28 min")), "per subject");
		assert.equal(runningMenu.find((i: { label?: string }) => i.label === "Save session").enabled, true);
		const flash = runningMenu.find((i: { label?: string }) => i.label === "Flash when LearnHarness needs you");
		assert.equal(flash.type, "checkbox");
		assert.equal(flash.checked, true);

		const pausedMenu = trayMenuTemplate(sanitizeTrayState({ ...running, running: false, canSave: false }, T0), T0, opts, {});
		assert.ok(labels(pausedMenu).includes("Resume"));
		assert.equal(pausedMenu.find((i: { label?: string }) => i.label === "Save session").enabled, false);

		const fresh = trayMenuTemplate(sanitizeTrayState({ ...running, running: false, sessionMs: 0, canSave: false }, T0), T0, opts, {});
		assert.ok(labels(fresh).includes("Start"));
	});

	it("without a window it only offers to open LearnHarness (the timer needs the window)", () => {
		const menu = trayMenuTemplate(null, T0, { flashEnabled: false, hasWindow: false }, {});
		const labels = menu.filter((i: { label?: string }) => i.label).map((i: { label: string }) => i.label);
		assert.ok(labels.includes("Open LearnHarness"));
		assert.ok(!labels.includes("Start") && !labels.includes("Pause") && !labels.includes("Save session"));
	});

	it("menu actions call the given handlers", () => {
		const calls: string[] = [];
		const actions = { toggle: () => calls.push("toggle"), save: () => calls.push("save"), open: () => calls.push("open"), setFlash: (on: boolean) => calls.push(`flash:${on}`) };
		const menu = trayMenuTemplate(sanitizeTrayState(running, T0), T0, { flashEnabled: true, hasWindow: true }, actions);
		const click = (label: string, extra?: object) => menu.find((i: { label?: string }) => i.label === label).click(extra ?? {});
		click("Pause"); click("Save session"); click("Open LearnHarness"); click("Flash when LearnHarness needs you", { checked: false });
		assert.deepEqual(calls, ["toggle", "save", "open", "flash:false"]);
	});
});

describe("flash when LearnHarness needs attention", () => {
	const base = { reason: "turn-settled", enabled: true, appFocused: false, now: T0, lastAt: 0 };

	it("flashes for its own events while LearnHarness is in the background", () => {
		assert.equal(shouldFlash(base), true);
		assert.equal(shouldFlash({ ...base, reason: "idle-ask" }), true);
	});

	it("stays quiet when switched off, when LearnHarness is in front, for unknown reasons, and right after a flash", () => {
		assert.equal(shouldFlash({ ...base, enabled: false }), false);
		assert.equal(shouldFlash({ ...base, appFocused: true }), false);
		assert.equal(shouldFlash({ ...base, reason: "anything" }), false);
		assert.equal(shouldFlash({ ...base, lastAt: T0 - FLASH_COOLDOWN_MS + 1 }), false, "several windows report the same turn");
		assert.equal(shouldFlash({ ...base, lastAt: T0 - FLASH_COOLDOWN_MS }), true);
	});

	it("remembers the switch, defaults to on, and survives a broken file", () => {
		const dir = mkdtempSync(path.join(tmpdir(), "lh-flash-"));
		const file = path.join(dir, "mac-integration.json");
		assert.equal(readFlashSetting(file), true, "no file yet");
		writeFlashSetting(file, false);
		assert.equal(readFlashSetting(file), false);
		assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { flash: false });
		writeFileSync(file, "{broken");
		assert.equal(readFlashSetting(file), true);
	});
});

describe("preload bridge for the Mac integration", () => {
	it("uses exactly the three narrow channels and unsubscribes cleanly", async () => {
		let bridge!: {
			systemIdleSeconds: () => Promise<unknown>;
			studyTimer: { publish: (s: unknown) => void; onAction: (cb: (a: string) => void) => () => void };
			attention: (reason: string) => void;
		};
		const handlers = new Map<string, (event: unknown, value: string) => void>();
		const sent: unknown[][] = [];
		const invoked: string[] = [];
		runInNewContext(readFileSync(new URL("../electron/preload.cjs", import.meta.url), "utf8"), {
			process: { platform: "darwin", argv: [] },
			require: () => ({
				contextBridge: { exposeInMainWorld: (_: string, value: typeof bridge) => { bridge = value; } },
				webUtils: {},
				ipcRenderer: {
					on: (channel: string, listener: (event: unknown, value: string) => void) => handlers.set(channel, listener),
					removeListener: (channel: string, listener: unknown) => { if (handlers.get(channel) === listener) handlers.delete(channel); },
					send: (...args: unknown[]) => { sent.push(args); },
					invoke: async (channel: string) => { invoked.push(channel); return 7; },
				},
			}),
		});
		assert.equal(await bridge.systemIdleSeconds(), 7);
		assert.deepEqual(invoked, ["lh:system-idle"]);
		bridge.studyTimer.publish({ running: true });
		bridge.attention("idle-ask");
		assert.deepEqual(sent, [["lh:study-timer:state", { running: true }], ["lh:attention", "idle-ask"]]);
		const seen: string[] = [];
		const off = bridge.studyTimer.onAction((a) => seen.push(a));
		handlers.get("lh:study-timer:action")!({}, "toggle");
		assert.deepEqual(seen, ["toggle"]);
		off();
		assert.equal(handlers.has("lh:study-timer:action"), false);
	});
});
