/**
 * The shared study clock with Daily (fork addition): one press of Start runs
 * both clocks, and no minute reaches Daily twice.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";
import {
	IDLE_PAUSE_MS, STALE_MS, assignSubject, beat, emptyTimerState, isDailySubject, markDaily, parseTimerState, pause, save, settle, start, startFromDaily, switchContext,
	type TimerState,
} from "../src/core/study-timer.ts";

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-daily-link-"));
process.env.LH_DATA_DIR = DATA;
const { followDaily, readTimerState, studyTimerAction, STUDY_TIMER_FILE } = await import("../src/server/study-timer.ts");
const { dailyLinkStatus, parseLinkCode } = await import("../src/server/daily-link.ts");
const { dailyLinkLine } = await import("../components/settings/daily-link-row.tsx");

const MIN = 60_000;
const T0 = new Date(2026, 10, 2, 10, 0).getTime();
const intsec = { subject: "INTSEC Klausur 2027", chatId: "c1" };
const fods = { subject: "FODS Theorie", chatId: "c2" };
const on = (ctx: typeof intsec): TimerState => ({ ...emptyTimerState(), context: ctx });

describe("shared clock, rules", () => {
	it("finds Daily's subject as a whole word only", () => {
		assert.ok(isDailySubject("INTSEC Klausur 2027", "intsec"));
		assert.ok(!isDailySubject("Worksheet", "OR"));
		assert.ok(!isDailySubject(null, "INTSEC"));
		assert.ok(isDailySubject("C++ (Praktikum)", "C++"));
	});

	it("Start in Daily keeps the open chat when it is that subject", () => {
		const s = startFromDaily(on(intsec), T0, "INTSEC", []);
		assert.deepEqual([s.running?.subject, s.running?.chatId, s.running?.daily], ["INTSEC Klausur 2027", "c1", true]);
	});

	it("a chat of another subject on screen does not take the run over until Paul opens another chat", () => {
		let s = startFromDaily(on(fods), T0, "INTSEC", ["FODS Theorie", "INTSEC Klausur 2027"]);
		assert.equal(s.running?.subject, "INTSEC Klausur 2027");
		s = switchContext(s, T0 + MIN, fods); // the window reloads the same chat
		assert.equal(s.running?.subject, "INTSEC Klausur 2027");
		s = switchContext(s, T0 + MIN, { subject: "Statistik", chatId: "c3" });
		assert.deepEqual([s.running?.subject, s.running?.daily], ["Statistik", true]);
		assert.equal(switchContext(s, T0 + 2 * MIN, fods).running?.subject, "FODS Theorie");
	});

	it("naming the open chat by hand does take it over", () => {
		const s = assignSubject(startFromDaily(on(fods), T0, "INTSEC", []), T0 + MIN, "c2", "Statistik");
		assert.deepEqual([s.running?.subject, s.running?.chatId], ["Statistik", "c2"]);
	});

	it("a shared run is not paused for lack of input, only by sleep", () => {
		let s = startFromDaily(on(intsec), T0, "INTSEC", []);
		for (let m = 1; m <= 40; m++) s = beat(s, T0 + m * MIN, T0);
		assert.ok(s.running, "still running after 40 min on paper");
		assert.ok(IDLE_PAUSE_MS < 40 * MIN);
		s = settle(s, T0 + 40 * MIN + STALE_MS);
		assert.deepEqual([s.stopped, s.pieces[0]?.end], ["asleep", T0 + 40 * MIN]);
	});

	it("only confirmed time is Daily's; one Save splits it from the rest", () => {
		let s = start(on(intsec), T0); // before the link
		for (let m = 1; m <= 5; m++) s = beat(s, T0 + m * MIN, T0 + m * MIN);
		s = pause(s, T0 + 5 * MIN);
		s = markDaily(start(s, T0 + 10 * MIN), T0 + 10 * MIN);
		s = save(beat(s, T0 + 12 * MIN, T0 + 12 * MIN), T0 + 12 * MIN);
		assert.deepEqual(s.sessions.map((x) => [x.minutes, x.daily ?? false]), [[5, false], [2, true]]);
		assert.deepEqual(parseTimerState(JSON.parse(JSON.stringify(s))), s);
	});
});

describe("Daily joins a run that is already going", () => {
	it("keeps the time before that as ours", () => {
		let s = beat(start(on(intsec), T0), T0 + 2 * MIN, T0 + 2 * MIN);
		s = beat(s, T0 + 4 * MIN, T0 + 4 * MIN);
		s = startFromDaily(s, T0 + 4 * MIN, "INTSEC", [], T0 + 3 * MIN);
		s = save(beat(s, T0 + 6 * MIN, T0 + 6 * MIN), T0 + 6 * MIN);
		assert.deepEqual(s.sessions.map((x) => [x.minutes, x.daily ?? false]), [[3, false], [3, true]]);
	});
});

describe("shared clock, stored", () => {
	const clock = (o: object) => ({ rev: 1, zustand: "laeuft" as const, fach: "INTSEC", am: T0, von: "daily" as const, bestaetigt: true, ...o });
	beforeEach(() => fs.rmSync(STUDY_TIMER_FILE, { force: true }));

	it("follows start, pause and save", () => {
		followDaily(clock({}), true, T0);
		assert.equal(readTimerState().running?.subject, "INTSEC");
		followDaily(clock({ zustand: "steht", am: T0 + 2 * MIN }), true, T0 + 2 * MIN + 500);
		assert.equal(readTimerState().pieces[0]?.end, T0 + 2 * MIN);
		followDaily(clock({ zustand: "aus", fach: null }), true, T0 + 3 * MIN);
		assert.deepEqual(readTimerState().sessions.map((s) => [s.subject, s.minutes, s.daily]), [["INTSEC", 2, true]]);
	});

	it("a repeated answer never stops a run Daily knows nothing about", () => {
		studyTimerAction({ action: "assign", chatId: null, subject: "Backen" }, T0);
		studyTimerAction({ action: "start" }, T0);
		followDaily(clock({ zustand: "steht" }), false, T0 + MIN);
		followDaily(clock({}), false, T0 + MIN);
		assert.deepEqual([readTimerState().running?.subject, readTimerState().running?.daily], ["Backen", undefined]);
	});
});

describe("the code from Daily", () => {
	it("takes address and key, refuses anything else", () => {
		assert.deepEqual(parseLinkCode(" http://100.1.2.3:4861#aaaaaaaaaaaaaaaaaa_- "), { url: "http://100.1.2.3:4861", key: "aaaaaaaaaaaaaaaaaa_-" });
		for (const bad of ["", "abc", "http://x", "ftp://x#aaaaaaaaaaaaaaaaaa", "http://u:p@x#aaaaaaaaaaaaaaaaaa", "http://x#short", "http://x#aaaaaaaaaaaaaaaaaa#y"]) assert.equal(parseLinkCode(bad), null, bad);
	});
	it("says in plain words where things stand", () => {
		assert.equal(dailyLinkLine(dailyLinkStatus()), "Nicht verbunden");
		assert.match(dailyLinkLine({ linked: true, host: "x", online: false, error: "refused" }), /neuen/);
	});
});
