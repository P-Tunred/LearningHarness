"use client";
/** Settings → Second Brain → Lernuhr mit Daily (fork addition): one field for
 *  the code from Daily. The code is never shown again. */
import { useCallback, useEffect, useState } from "react";
import { CommitInput, SettingsRow } from "./controls.tsx";

interface LinkStatus { linked: boolean; host: string | null; online: boolean; error: "refused" | "unreachable" | null }

/** Exported for tests. */
export function dailyLinkLine(s: LinkStatus | null): string {
	if (!s) return "Status wird geladen…";
	if (!s.linked) return "Nicht verbunden";
	if (s.error === "refused") return "Daily lehnt den Code ab. Erzeuge dort einen neuen.";
	if (s.online) return "Verbunden, beide Uhren laufen zusammen";
	return s.error ? "Daily ist gerade nicht erreichbar" : "Verbinde…";
}

const POLL_MS = 3_000;

export function DailyLinkRow() {
	const [status, setStatus] = useState<LinkStatus | null>(null);
	const [error, setError] = useState<string | null>(null);
	const send = useCallback(async (code: string | null) => {
		try {
			const res = await fetch("/api/daily-link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
			const body = (await res.json()) as LinkStatus & { error?: string };
			if (!res.ok) return setError(body.error ?? "Das hat nicht geklappt.");
			setError(null);
			setStatus(body);
		} catch {
			setError("Das hat nicht geklappt.");
		}
	}, []);
	useEffect(() => {
		let alive = true;
		const load = () => fetch("/api/daily-link", { cache: "no-store" })
			.then((r) => (r.ok ? r.json() : null))
			.then((s: LinkStatus | null) => { if (alive && s) setStatus(s); })
			.catch(() => { /* the next round tries again */ });
		void load();
		const timer = setInterval(load, POLL_MS);
		return () => { alive = false; clearInterval(timer); };
	}, []);
	return (
		<SettingsRow
			label="Lernuhr mit Daily"
			hint="Start, Pause und Save gelten in beiden Apps, gezählt wird einmal. Den Code gibt es in Daily unter Lernen, Fächer und Ziele."
			testid="row-daily-link"
		>
			<span className="flex flex-col items-end gap-1.5">
				{!status?.linked || status.error === "refused" ? (
					<CommitInput wide value="" placeholder="Code aus Daily" ariaLabel="code from Daily" testid="input-daily-link" onCommit={async (v) => { if (v) await send(v); }} />
				) : (
					<button type="button" onClick={() => void send(null)} className="rounded-lg px-2.5 py-1.5 font-ui text-xs text-foreground transition-colors hover:bg-accent">Trennen</button>
				)}
				<span role="status" className="max-w-96 text-right font-ui text-xs text-muted-foreground" data-testid="daily-link-status">{error ?? dailyLinkLine(status)}</span>
			</span>
		</SettingsRow>
	);
}
