/**
 * Study timer (fork addition) — PURE: the measured learning time behind
 * the floating timer, which subject it belongs to, and how it adds up per
 * day. No IO; src/server/study-timer.ts stores the state and serves it.
 *
 * Why (Paul, 2026-10-31): the export estimates learning time from the gaps
 * between his messages, which misses reading, thinking and note-taking.
 * The timer measures; the estimate stays the fallback where it did not run.
 *
 * MODEL
 * Time is booked as PIECES: one subject, one chat (or none), a start and an
 * end. The running piece is stored on every heartbeat, so a crash loses at
 * most one beat. Switching chats while running closes the piece and opens
 * a new one at the same instant — nothing is booked twice or to the wrong
 * subject.
 *
 * SUBJECT (first match wins)
 *  0. Paul assigned this chat a subject by hand.
 *  1. The chat is a focus session of a Klausur-Auftrag → the exam's name;
 *     its time also belongs to that focus (the piece keeps the chatId).
 *  2. The chat sits in a folder → the top-level folder's name.
 *  3. Otherwise no subject; the timer says so and a click assigns one.
 *
 * NEVER BOOKED
 *  - Sleep, quit, crash: no heartbeat for STALE_MS → the piece ends at the
 *    last heartbeat and the timer stays paused (no question on waking).
 *  - Idle: no input or scrolling for IDLE_ASK_MS → the timer asks; with no
 *    answer IDLE_PAUSE_MS after the last input it pauses and the piece ends
 *    at that last input, so the idle stretch is not booked.
 *
 * SAVING (Paul, 2026-10-31: "Pause is good, but I must be able to save")
 * Pause is a break; Save ends the study session: the timer pauses and the
 * unsaved pieces become SAVED SESSIONS, one per day and subject. Those go
 * out with the export and Daily books them as its own study sessions, so
 * Paul never has to switch to Daily's timer. Time without a subject stays
 * unsaved until it has one. Unsaved time from an earlier day is saved by
 * itself on the next read, so a forgotten Save loses nothing.
 */

import { examFolderName } from "./exam-plan.ts";
import type { SourceOrganization } from "./source-organization.ts";

/** The timer asks "Still there?" after this long without input. */
export const IDLE_ASK_MS = 15 * 60 * 1000;
/** …and pauses (booking up to the last input) this long after it. */
export const IDLE_PAUSE_MS = 20 * 60 * 1000;
/** The window beats this often while the timer runs. */
export const BEAT_MS = 30 * 1000;
/** No beat for this long = the machine slept or the app quit. Chromium
 *  throttles hidden windows to about one timer per minute, so this must
 *  stay well above a minute. */
export const STALE_MS = 3 * 60 * 1000;
/**
 * The last input anywhere on the Mac (fork addition, Paul 2026-12-07):
 * reading a PDF in Preview or a page in the browser is learning too, but
 * the window only hears its own input. The desktop shell reports how long
 * the whole machine has had no input; the newer of the two counts. Without
 * a usable report (browser build, error) the window's own input stands.
 */
export function latestActivity(windowActiveAt: number, now: number, systemIdleSeconds: unknown): number {
	if (typeof systemIdleSeconds !== "number" || !Number.isFinite(systemIdleSeconds) || systemIdleSeconds < 0) return windowActiveAt;
	return Math.min(now, Math.max(windowActiveAt, now - systemIdleSeconds * 1000));
}

/** Closed pieces kept (oldest dropped first) — years of normal use. */
const MAX_PIECES = 20_000;
/** Pieces shorter than this are noise (a switch right after a start). */
const MIN_PIECE_MS = 1000;
/** Export key for time without a subject (Daily reads German keys). */
export const NO_SUBJECT = "Ohne Fach";
/** Saved sessions kept (oldest dropped first). */
const MAX_SESSIONS = 5000;

export interface TimerContext {
	/** null = no subject yet. */
	subject: string | null;
	/** The chat the time was spent in (focus attribution), or null. */
	chatId: string | null;
}

export interface TimerPiece extends TimerContext {
	start: number;
	end: number;
	/** When this piece went into a saved session; absent = not saved yet. */
	savedAt?: number;
	/** Daily's own clock ran for this time too, so Daily already counts it. */
	daily?: true;
}

/** One saved study session: one subject on one local day. */
export interface SavedSession {
	/** Stable id — Daily books each id once. */
	id: string;
	subject: string;
	day: string;
	minutes: number;
	start: number;
	end: number;
	savedAt: number;
	/** Counted by Daily's own clock: never exported as a session (no double). */
	daily?: true;
}

export interface RunningPiece extends TimerContext {
	start: number;
	/** Last heartbeat from the window. */
	beatAt: number;
	/** Last input or scrolling in the window. */
	activeAt: number;
	/** Shared with Daily's clock (src/server/daily-link.ts). */
	daily?: true;
	/** Daily started this run while this chat was on screen. The chat keeps
	 *  its own subject, so it does not take the run over until Paul opens
	 *  another one. */
	heldFor?: string;
}

export interface TimerState {
	version: 1;
	pieces: TimerPiece[];
	running: RunningPiece | null;
	/** The context the timer shows while paused (what Start would book). */
	context: TimerContext;
	/** chatId → subject Paul chose by hand. */
	chatSubjects: Record<string, string>;
	/** Why the last run ended on its own, until the next start. */
	stopped?: "idle" | "asleep" | null;
	sessions: SavedSession[];
}

export const emptyTimerState = (): TimerState => ({
	version: 1,
	pieces: [],
	running: null,
	context: { subject: null, chatId: null },
	chatSubjects: {},
	stopped: null,
	sessions: [],
});

// ─── Subject ────────────────────────────────────────────────────────────────

/** What the timer needs to know about where a chat belongs. */
export interface SubjectSources {
	/** chatId → exam name, for focus sessions of Klausur-Aufträge. */
	examByChat: ReadonlyMap<string, string>;
	organization?: SourceOrganization;
	chatSubjects: Readonly<Record<string, string>>;
}

/** Name of the top-level folder a chat sits in, or null at the root. */
export function topFolderName(organization: SourceOrganization | undefined, chatId: string): string | null {
	if (!organization) return null;
	const seen = new Set<string>();
	let folderId = organization.placements[chatId]?.folderId ?? null;
	let top: string | null = null;
	while (folderId && !seen.has(folderId)) {
		seen.add(folderId);
		const folder = organization.folders.find((f) => f.id === folderId);
		if (!folder) break;
		top = folder.name;
		folderId = folder.parentId;
	}
	return top?.trim() || null;
}

export function subjectForChat(chatId: string | null, src: SubjectSources): string | null {
	if (!chatId) return null;
	const own = src.chatSubjects[chatId]?.trim();
	if (own) return own;
	return src.examByChat.get(chatId) ?? topFolderName(src.organization, chatId);
}

/** Subjects to offer in the picker: exams, top-level folders, hand-picked
 *  ones. An exam's own folder ("FODS Theorie Klausur") is not offered — its
 *  sessions already count for the exam. */
export function subjectChoices(src: SubjectSources): string[] {
	const names = new Set<string>();
	const examFolders = new Set<string>();
	for (const exam of src.examByChat.values()) {
		names.add(exam);
		examFolders.add(examFolderName({ exam }));
	}
	for (const f of src.organization?.folders ?? []) {
		const name = f.name.trim();
		if (!f.parentId && name && !examFolders.has(name)) names.add(name);
	}
	for (const s of Object.values(src.chatSubjects)) if (s.trim()) names.add(s.trim());
	return [...names].sort((a, b) => a.localeCompare(b));
}

// ─── Transitions (all pure: state in, new state out) ───────────────────────

function close(state: TimerState, at: number): TimerState {
	const r = state.running;
	if (!r) return state;
	const end = Math.max(r.start, at);
	const pieces = end - r.start >= MIN_PIECE_MS
		? [...state.pieces, { subject: r.subject, chatId: r.chatId, start: r.start, end, ...(r.daily ? { daily: true as const } : {}) }].slice(-MAX_PIECES)
		: state.pieces;
	return { ...state, pieces, running: null, context: { subject: r.subject, chatId: r.chatId } };
}

/**
 * Bring the state up to `now`: a missed heartbeat means sleep/quit/crash,
 * a long stretch without input means idle. Either ends the piece at the
 * last moment that was really learning. Runs before every other action.
 */
export function settle(state: TimerState, now: number): TimerState {
	const r = state.running;
	if (!r) return state;
	const idleEnd = r.activeAt + IDLE_PAUSE_MS;
	const staleEnd = r.beatAt + STALE_MS;
	// Shared with Daily (Paul, 2026-12-26): learning on paper touches no key.
	// Daily stops both clocks when the Mac locks, so idle never does.
	if (r.daily) return now < staleEnd ? state : { ...close(state, r.beatAt), stopped: "asleep" };
	if (now < idleEnd && now < staleEnd) return state;
	// Whichever came first decides; idle never books past the last input.
	if (idleEnd <= staleEnd) return { ...close(state, Math.min(r.activeAt, r.beatAt)), stopped: "idle" };
	// Asleep: book up to the last beat — unless the timer was already asking
	// "Still there?" then, in which case that unanswered stretch is idle too.
	const end = r.beatAt - r.activeAt >= IDLE_ASK_MS ? r.activeAt : r.beatAt;
	return { ...close(state, end), stopped: "asleep" };
}

export function start(state: TimerState, now: number, ctx: TimerContext = state.context): TimerState {
	const s = settle(state, now);
	if (s.running) return s;
	return { ...s, context: ctx, stopped: null, running: { ...ctx, start: now, beatAt: now, activeAt: now } };
}

export function pause(state: TimerState, now: number): TimerState {
	const s = settle(state, now);
	return s.running ? { ...close(s, now), stopped: null } : s;
}

/** A heartbeat from the window, with the time of the last input. A late
 *  beat (sleep) settles first; otherwise the reported input counts before
 *  the idle check, so coming back at 19 min is not paused at 20. */
export function beat(state: TimerState, now: number, activeAt: number): TimerState {
	const r = state.running;
	if (!r) return state;
	if (now >= r.beatAt + STALE_MS) return settle(state, now);
	const active = Math.min(now, Math.max(r.activeAt, activeAt));
	return settle({ ...state, running: { ...r, beatAt: now, activeAt: active } }, now);
}

/**
 * The window shows another chat (or none). Running: the old piece ends and
 * a new one starts now in the new context — only when the context really
 * changed. Paused: the shown context follows, so Start books correctly.
 * `chatId === null` (graph, settings) keeps the current context.
 */
export function switchContext(state: TimerState, now: number, ctx: TimerContext): TimerState {
	const s = settle(state, now);
	if (ctx.chatId === null) return s;
	if (s.running?.heldFor === ctx.chatId) return s;
	const current = s.running ?? s.context;
	if (current.chatId === ctx.chatId && current.subject === ctx.subject) return s;
	if (!s.running) return { ...s, context: ctx };
	const { activeAt, daily } = s.running;
	const next = close(s, now);
	return { ...next, context: ctx, running: { ...ctx, start: now, beatAt: now, activeAt: Math.max(activeAt, now), ...(daily ? { daily } : {}) } };
}

// ─── Shared with Daily ──────────────────────────────────────────────────────

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether a subject here is Daily's subject: its name as a whole word
 *  ("INTSEC Klausur 2027" is Daily's "INTSEC"). Daily matches the same way. */
export function isDailySubject(subject: string | null, daily: string): boolean {
	return !!subject && new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(daily)}($|[^\\p{L}\\p{N}])`, "iu").test(subject);
}

/** Start was pressed in Daily. The chat on screen keeps the time if it is the
 *  same subject; otherwise the last used matching subject, or Daily's name. */
export function startFromDaily(state: TimerState, now: number, daily: string, choices: readonly string[], since = now): TimerState {
	const s = settle(state, now);
	if (s.running && isDailySubject(s.running.subject, daily)) return markDaily(s, since);
	const shown = s.running ?? s.context;
	const open = s.running ? close(s, now) : s;
	const beatAt = { start: now, beatAt: now, activeAt: now, daily: true as const };
	if (isDailySubject(shown.subject, daily)) return { ...open, stopped: null, running: { subject: shown.subject, chatId: shown.chatId, ...beatAt } };
	const used = [...s.pieces].reverse().find((p) => isDailySubject(p.subject, daily))?.subject;
	const subject = used ?? choices.find((c) => isDailySubject(c, daily)) ?? daily;
	return { ...open, stopped: null, running: { subject, chatId: null, ...beatAt, ...(shown.chatId ? { heldFor: shown.chatId } : {}) } };
}

/** Two clocks never start in the same millisecond. */
const SAME_START_MS = 5_000;

/** Daily confirmed that its clock runs since `since`: that time is Daily's.
 *  What ran here before that stays ours and goes out as a session. */
export function markDaily(state: TimerState, since: number): TimerState {
	const mine = (p: { start: number; daily?: true; savedAt?: number }) => !p.daily && p.savedAt === undefined && p.start >= since - SAME_START_MS;
	const r = state.running;
	if ((!r || r.daily) && !state.pieces.some(mine)) return state;
	const pieces = state.pieces.map((p) => (mine(p) ? { ...p, daily: true as const } : p));
	if (!r || r.daily) return { ...state, pieces };
	if (r.start >= since - SAME_START_MS) return { ...state, pieces, running: { ...r, daily: true } };
	const split = close({ ...state, pieces }, since);
	return { ...split, context: state.context, running: { ...r, start: since, beatAt: Math.max(r.beatAt, since), activeAt: Math.max(r.activeAt, since), daily: true } };
}

/**
 * Paul picks a subject for a chat by hand. Remembered for that chat; the
 * running piece and the unsaved pieces of the same chat are relabelled (the
 * same learning, just named now). Saved time stays as it was saved.
 */
export function assignSubject(state: TimerState, now: number, chatId: string | null, subject: string | null): TimerState {
	const settled = settle(state, now);
	const name = subject?.trim() || null;
	// Naming the chat on screen while Daily's run is held for another subject:
	// that is Paul saying what he learns now.
	const s = settled.running && chatId && settled.running.heldFor === chatId
		? switchContext({ ...settled, running: { ...settled.running, heldFor: undefined } }, now, { chatId, subject: name })
		: settled;
	const chatSubjects = { ...s.chatSubjects };
	if (chatId) {
		if (name) chatSubjects[chatId] = name;
		else delete chatSubjects[chatId];
	}
	const relabel = <T extends TimerContext>(c: T): T => (c.chatId === chatId ? { ...c, subject: name } : c);
	return {
		...s,
		chatSubjects,
		context: relabel(s.context),
		running: s.running ? relabel(s.running) : null,
		pieces: s.pieces.map((p) => (p.savedAt === undefined ? relabel(p) : p)),
	};
}

/** Turn the unsaved pieces that pass `pick` (and have a subject) into saved
 *  sessions, one per local day and subject. Too short to round to a minute:
 *  marked saved, no session. */
function book(state: TimerState, now: number, pick: (p: TimerPiece) => boolean): TimerState {
	const groups = new Map<string, { subject: string; day: string; ms: number; start: number; end: number; daily: boolean }>();
	let touched = false;
	const pieces = state.pieces.map((p) => {
		if (p.savedAt !== undefined || p.subject === null || !pick(p)) return p;
		touched = true;
		for (const [day, from, to] of segments(p)) {
			const key = `${day}|${p.subject}|${p.daily ? "daily" : ""}`;
			const g = groups.get(key) ?? { subject: p.subject, day, ms: 0, start: from, end: to, daily: !!p.daily };
			groups.set(key, { ...g, ms: g.ms + (to - from), start: Math.min(g.start, from), end: Math.max(g.end, to) });
		}
		return { ...p, savedAt: now };
	});
	if (!touched) return state;
	const fresh: SavedSession[] = [];
	for (const g of groups.values()) {
		const minutes = Math.round(g.ms / 60_000);
		if (minutes < 1) continue;
		fresh.push({ id: `${now.toString(36)}-${fresh.length}`, subject: g.subject, day: g.day, minutes, start: g.start, end: g.end, savedAt: now, ...(g.daily ? { daily: true as const } : {}) });
	}
	return { ...state, pieces, sessions: [...state.sessions, ...fresh].slice(-MAX_SESSIONS) };
}

/** Save: end the study session — pause, then save every unsaved piece that
 *  has a subject. */
export function save(state: TimerState, now: number): TimerState {
	return book(pause(state, now), now, () => true);
}

/** Unsaved time from before today is saved by itself (a forgotten Save). */
export function saveEarlierDays(state: TimerState, now: number): TimerState {
	const today = startOfDay(now);
	return book(state, now, (p) => p.end <= today);
}

/** Unsaved time, the running piece included, in ms: with and without a subject. */
export function unsavedMs(state: TimerState, now: number): { withSubject: number; withoutSubject: number } {
	let withSubject = 0;
	let withoutSubject = 0;
	for (const p of allPieces(state, now)) {
		if (p.savedAt !== undefined) continue;
		if (p.subject) withSubject += p.end - p.start;
		else withoutSubject += p.end - p.start;
	}
	return { withSubject, withoutSubject };
}

// ─── Reading it back ────────────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");
const dayOf = (ms: number) => {
	const d = new Date(ms);
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
/** Next local midnight after `ms`. */
const nextMidnight = (ms: number) => {
	const d = new Date(ms);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
};
const startOfDay = (ms: number) => {
	const d = new Date(ms);
	return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** A piece cut at local midnights: [day, from, to][]. */
function segments(piece: Pick<TimerPiece, "start" | "end">): Array<[string, number, number]> {
	const out: Array<[string, number, number]> = [];
	let from = piece.start;
	while (from < piece.end) {
		const to = Math.min(piece.end, nextMidnight(from));
		out.push([dayOf(from), from, to]);
		from = to;
	}
	return out;
}

/** All pieces, the running one up to `now` included. */
export function allPieces(state: TimerState, now: number): TimerPiece[] {
	const r = state.running;
	return r ? [...state.pieces, { subject: r.subject, chatId: r.chatId, start: r.start, end: Math.max(r.start, now), ...(r.daily ? { daily: true as const } : {}) }] : state.pieces;
}

/** Split a piece at local midnights: [day, ms][]. */
export function splitByDay(piece: Pick<TimerPiece, "start" | "end">): Array<[string, number]> {
	return segments(piece).map(([day, from, to]) => [day, to - from]);
}

/** Milliseconds per local day, for the pieces that pass `keep`. */
export function msByDay(pieces: readonly TimerPiece[], keep: (p: TimerPiece) => boolean = () => true): Map<string, number> {
	const out = new Map<string, number>();
	for (const p of pieces) {
		if (!keep(p)) continue;
		for (const [day, ms] of splitByDay(p)) out.set(day, (out.get(day) ?? 0) + ms);
	}
	return out;
}

/** chatId → (day → ms): what the export merges into its estimates. */
export function msByChatDay(pieces: readonly TimerPiece[]): Map<string, Map<string, number>> {
	const out = new Map<string, Map<string, number>>();
	for (const p of pieces) {
		if (!p.chatId) continue;
		const days = out.get(p.chatId) ?? new Map<string, number>();
		for (const [day, ms] of splitByDay(p)) days.set(day, (days.get(day) ?? 0) + ms);
		out.set(p.chatId, days);
	}
	return out;
}

/** day → subject → ms, for days on or after `since`. */
export function msBySubjectDay(pieces: readonly TimerPiece[], since: string): Map<string, Map<string, number>> {
	const out = new Map<string, Map<string, number>>();
	for (const p of pieces) {
		const subject = p.subject ?? NO_SUBJECT;
		for (const [day, ms] of splitByDay(p)) {
			if (day < since) continue;
			const subjects = out.get(day) ?? new Map<string, number>();
			subjects.set(subject, (subjects.get(subject) ?? 0) + ms);
			out.set(day, subjects);
		}
	}
	return out;
}

/** What the floating timer shows: today's measured time in the shown subject. */
export function todayForSubject(state: TimerState, now: number, subject: string | null): number {
	const today = dayOf(now);
	return msByDay(allPieces(state, now), (p) => p.subject === subject).get(today) ?? 0;
}

/** Two pieces this close together (and same subject) show as one block. */
const BLOCK_JOIN_MS = 60_000;

/** What the expanded timer box shows (fork addition, Paul 2026-11-04). */
export interface TimerSummary {
	/** The study session not saved yet (all subjects, running piece included), ms. */
	sessionMs: number;
	/** When that session's first unsaved piece began; null = no session yet. */
	sessionStart: number | null;
	/** Everything measured today, all subjects. */
	todayTotalMs: number;
	/** Today per subject (null = no subject), largest first. */
	todayBySubject: Array<{ subject: string | null; ms: number }>;
	/** Today's learning blocks in time order: when Paul actually learned. */
	todayBlocks: Array<{ subject: string | null; start: number; end: number; saved: boolean }>;
	/** Sessions saved for today, newest save first. */
	savedToday: Array<{ subject: string; minutes: number; start: number; end: number; savedAt: number }>;
}

/** Session, today and saved sessions for the timer box. Pure. */
export function timerSummary(state: TimerState, now: number): TimerSummary {
	const today = dayOf(now);
	const pieces = allPieces(state, now);
	let sessionMs = 0;
	let sessionStart: number | null = null;
	const bySubject = new Map<string | null, number>();
	const segs: Array<{ subject: string | null; start: number; end: number; saved: boolean }> = [];
	for (const p of pieces) {
		if (p.savedAt === undefined) {
			sessionMs += p.end - p.start;
			sessionStart = sessionStart === null ? p.start : Math.min(sessionStart, p.start);
		}
		for (const [day, from, to] of segments(p)) {
			if (day !== today || to <= from) continue;
			bySubject.set(p.subject, (bySubject.get(p.subject) ?? 0) + (to - from));
			segs.push({ subject: p.subject, start: from, end: to, saved: p.savedAt !== undefined });
		}
	}
	segs.sort((a, b) => a.start - b.start);
	const todayBlocks: TimerSummary["todayBlocks"] = [];
	for (const seg of segs) {
		const last = todayBlocks[todayBlocks.length - 1];
		if (last && last.subject === seg.subject && last.saved === seg.saved && seg.start - last.end <= BLOCK_JOIN_MS) {
			last.end = Math.max(last.end, seg.end);
		} else {
			todayBlocks.push({ ...seg });
		}
	}
	return {
		sessionMs,
		sessionStart,
		todayTotalMs: [...bySubject.values()].reduce((a, b) => a + b, 0),
		todayBySubject: [...bySubject.entries()].map(([subject, ms]) => ({ subject, ms })).sort((a, b) => b.ms - a.ms),
		todayBlocks: todayBlocks.filter((b) => b.end - b.start >= MIN_PIECE_MS),
		savedToday: state.sessions
			.filter((x) => x.day === today)
			.map(({ subject, minutes, start, end, savedAt }) => ({ subject, minutes, start, end, savedAt }))
			.sort((a, b) => b.savedAt - a.savedAt),
	};
}

/** Validate a stored state; anything malformed falls back to empty pieces. */
export function parseTimerState(raw: unknown): TimerState {
	const base = emptyTimerState();
	const r = raw as Partial<TimerState> | null;
	if (!r || r.version !== 1) return base;
	const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
	const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
	const ctx = (v: unknown): TimerContext => {
		const c = (v ?? {}) as Partial<TimerContext>;
		return { subject: str(c.subject), chatId: str(c.chatId) };
	};
	const pieces = Array.isArray(r.pieces)
		? r.pieces.flatMap((p): TimerPiece[] => {
				const start = num(p?.start);
				const end = num(p?.end);
				if (start === null || end === null || end <= start) return [];
				const savedAt = num(p.savedAt);
				return [{ ...ctx(p), start, end, ...(savedAt === null ? {} : { savedAt }), ...(p.daily === true ? { daily: true as const } : {}) }];
			})
		: [];
	const sessions = Array.isArray(r.sessions)
		? r.sessions.flatMap((x): SavedSession[] => {
				const id = str(x?.id);
				const subject = str(x?.subject);
				const minutes = num(x?.minutes);
				const start = num(x?.start);
				const end = num(x?.end);
				const day = typeof x?.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.day) ? x.day : null;
				if (!id || !subject || minutes === null || start === null || end === null || !day) return [];
				return [{ id, subject: subject.trim(), day, minutes: Math.round(minutes), start, end, savedAt: num(x.savedAt) ?? end, ...(x.daily === true ? { daily: true as const } : {}) }];
			})
		: [];
	let running: RunningPiece | null = null;
	const rr = r.running as Partial<RunningPiece> | null | undefined;
	const rs = num(rr?.start);
	if (rr && rs !== null) running = { ...ctx(rr), start: rs, beatAt: num(rr.beatAt) ?? rs, activeAt: num(rr.activeAt) ?? rs, ...(rr.daily === true ? { daily: true as const } : {}), ...(str(rr.heldFor) ? { heldFor: str(rr.heldFor)! } : {}) };
	const chatSubjects: Record<string, string> = {};
	if (r.chatSubjects && typeof r.chatSubjects === "object") {
		for (const [k, v] of Object.entries(r.chatSubjects)) if (str(v)) chatSubjects[k] = (v as string).trim();
	}
	return {
		version: 1,
		pieces,
		running,
		context: ctx(r.context),
		chatSubjects,
		stopped: r.stopped === "idle" || r.stopped === "asleep" ? r.stopped : null,
		sessions,
	};
}
