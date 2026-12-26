/**
 * The shared study clock with Daily (fork addition).
 *   GET  → { linked, host, online, error }
 *   POST → { code: "<address>#<key>" } links, { code: null } unlinks.
 * The key is never sent back. See src/server/daily-link.ts.
 */
import { dailyLinkStatus, parseLinkCode, setDailyLink } from "@/src/server";

export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export function GET() {
	return Response.json(dailyLinkStatus(), { headers: NO_STORE });
}

export async function POST(request: Request) {
	const body = (await request.json().catch(() => ({}))) as { code?: unknown };
	const config = typeof body.code === "string" ? parseLinkCode(body.code) : null;
	if (body.code !== null && !config) return Response.json({ error: "Das ist kein Code aus Daily." }, { status: 400, headers: NO_STORE });
	try {
		setDailyLink(config);
		return Response.json(dailyLinkStatus(), { headers: NO_STORE });
	} catch (err) {
		console.error("[daily-link] saving failed:", err);
		return Response.json({ error: "Der Code ließ sich nicht speichern." }, { status: 500, headers: NO_STORE });
	}
}
