/**
 * The shared study clock with Daily (fork addition, Paul 2026-12-26: "the
 * learn button runs on the daily and the learn harness at the same time;
 * it shouldn't count twice").
 *
 * Start, Pause and Save here do the same in Daily and the other way round.
 * Daily's server (electron/gemeinsameUhr.cjs over there) keeps the last
 * click; this module waits for the next one with a long poll and sends its
 * own. The time counts in Daily: pieces that Daily confirmed carry `daily`
 * and never leave as sessions in the brain export.
 *
 * Not linked, or Daily unreachable: everything works as before, and saved
 * sessions reach Daily through the brain.
 *
 * The code Paul pastes once is `<address>#<key>`. The key can do nothing in
 * Daily but move this clock.
 */
import fs from "node:fs";
import path from "node:path";
import { PATHS } from "../../config.ts";

const LINK_FILE = path.join(PATHS.data, "daily-link.json");
/** A little longer than Daily lets a question wait. */
const POLL_TIMEOUT_MS = 35_000;
const SEND_TIMEOUT_MS = 8_000;
const RETRY_MS = 10_000;

/** Daily's words, as its server sends them. */
export interface DailyClock {
	rev: number;
	zustand: "laeuft" | "steht" | "aus" | null;
	fach: string | null;
	am: number;
	von: "daily" | "harness" | null;
	bestaetigt: boolean;
}
export type DailyClick = { zustand: "laeuft"; fach: string; am: number } | { zustand: "steht" | "aus"; am: number };
export interface DailyLinkConfig { url: string; key: string }
export interface DailyLinkStatus { linked: boolean; host: string | null; online: boolean; error: "refused" | "unreachable" | null }
interface Hooks {
	follow: (clock: DailyClock | null, fresh?: boolean) => void;
	running: () => { fach: string; am: number } | null;
}

interface LinkRuntime {
	hooks: Hooks | null;
	looping: boolean;
	/** The last click Daily has not heard yet. Until it has, its older view
	 *  must not undo what Paul just did here. */
	pending: DailyClick | null;
	sending: Promise<void> | null;
	online: boolean;
	error: DailyLinkStatus["error"];
	stop: AbortController | null;
}
const g = globalThis as typeof globalThis & { __lhDailyLink?: LinkRuntime };
const runtime = (): LinkRuntime => (g.__lhDailyLink ??= { hooks: null, looping: false, pending: null, sending: null, online: false, error: null, stop: null });

/** `http://host:port#key` → config, or null. */
export function parseLinkCode(code: string): DailyLinkConfig | null {
	const [address, key, ...rest] = code.trim().split("#");
	if (!address || !key || rest.length || !/^[A-Za-z0-9_-]{16,200}$/.test(key)) return null;
	try {
		const url = new URL(address);
		if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) return null;
		return { url: url.origin, key };
	} catch {
		return null;
	}
}

function readConfig(): DailyLinkConfig | null {
	try {
		const c = JSON.parse(fs.readFileSync(LINK_FILE, "utf-8")) as Partial<DailyLinkConfig>;
		return typeof c.url === "string" && typeof c.key === "string" ? parseLinkCode(`${c.url}#${c.key}`) : null;
	} catch {
		return null; // not linked
	}
}

export const dailyLinked = (): boolean => readConfig() !== null;

export function dailyLinkStatus(): DailyLinkStatus {
	const c = readConfig();
	const rt = runtime();
	return { linked: !!c, host: c ? new URL(c.url).host : null, online: !!c && rt.online, error: c ? rt.error : null };
}

/** Link (or, with null, unlink) and start over. */
export function setDailyLink(config: DailyLinkConfig | null): void {
	if (config) {
		fs.mkdirSync(path.dirname(LINK_FILE), { recursive: true });
		const tmp = `${LINK_FILE}.${process.pid}.tmp`;
		fs.writeFileSync(tmp, `${JSON.stringify(config)}\n`, { encoding: "utf-8", mode: 0o600 });
		fs.renameSync(tmp, LINK_FILE);
	} else fs.rmSync(LINK_FILE, { force: true });
	const rt = runtime();
	Object.assign(rt, { pending: null, online: false, error: null });
	rt.stop?.abort();
	if (rt.hooks) ensureDailyLink(rt.hooks);
}

async function call(c: DailyLinkConfig, rev: number, click: DailyClick | null, signal: AbortSignal): Promise<DailyClock> {
	const res = await fetch(`${c.url}/api/lernuhr/harness${click ? "" : `?rev=${rev}`}`, {
		method: click ? "POST" : "GET",
		headers: { Authorization: `Bearer ${c.key}`, ...(click ? { "Content-Type": "application/json" } : {}) },
		...(click ? { body: JSON.stringify(click) } : {}),
		cache: "no-store",
		redirect: "error",
		signal,
	});
	if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
	const v = (await res.json()) as DailyClock;
	if (typeof v?.rev !== "number") throw new Error("unexpected answer");
	return v;
}

function failed(err: unknown): void {
	const rt = runtime();
	rt.online = false;
	rt.error = (err as { status?: number })?.status === 401 ? "refused" : "unreachable";
}

/** Send the last click. A newer one replaces it while it is on its way. */
async function flush(): Promise<void> {
	const rt = runtime();
	const c = readConfig();
	while (c && rt.pending) {
		const click = rt.pending;
		await call(c, 0, click, AbortSignal.timeout(SEND_TIMEOUT_MS));
		if (rt.pending === click) rt.pending = null;
	}
}

/** A click here. Returns at once; the poll loop repeats it if it fails. */
export function tellDaily(click: DailyClick): void {
	const rt = runtime();
	if (!dailyLinked()) return;
	rt.pending = click;
	rt.sending ??= flush().catch(failed).finally(() => { rt.sending = null; });
}

/** Start the loop once per server process; does nothing while not linked. */
export function ensureDailyLink(hooks: Hooks): void {
	const rt = runtime();
	rt.hooks = hooks;
	if (rt.looping || !dailyLinked()) return;
	rt.looping = true;
	void loop().finally(() => { runtime().looping = false; });
}

const sleep = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms).unref?.(); });

async function loop(): Promise<void> {
	const rt = runtime();
	let rev = 0;
	for (let c = readConfig(); c; c = readConfig()) {
		rt.stop = new AbortController();
		try {
			rt.hooks?.follow(null); // heartbeat, and notices a slept-through night first
			await rt.sending;
			await flush();
			const clock = await call(c, rev, null, AbortSignal.any([rt.stop.signal, AbortSignal.timeout(POLL_TIMEOUT_MS)]));
			rt.online = true;
			rt.error = null;
			const fresh = clock.rev !== rev;
			rev = clock.rev;
			if (rt.pending) continue; // clicked meanwhile: this answer is older
			const mine = clock.zustand === null ? rt.hooks?.running() : null;
			if (mine) tellDaily({ zustand: "laeuft", ...mine });
			else rt.hooks?.follow(clock, fresh);
		} catch (err) {
			if (rt.stop.signal.aborted) { rev = 0; continue; }
			failed(err);
			await sleep(RETRY_MS);
		}
	}
}
