"use client";

/**
 * Flash on a finished answer (fork addition, Paul 2026-12-07): when a turn
 * settles, the desktop shell may flash the screen once — only if
 * LearnHarness is in the background and the switch in the menu bar item is
 * on (electron/attention.cjs decides, with a cooldown, since every open
 * window hears the same event). Browser builds have no bridge: nothing.
 */

import { useServerEvent } from "@/components/server-events";

export function MacAttention() {
	useServerEvent("turn-settled", () => window.lh?.attention?.("turn-settled"));
	return null;
}
