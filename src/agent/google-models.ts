import type { Api, Model, Provider } from "@earendil-works/pi-ai";

/**
 * Google's current Gemini models (fork addition, Paul 2026-12-26). pi-ai
 * 1.4.0 ends at 3.8 Flash and Gemini 4 Argon; since then Google released
 * Hydrogen, Neon and Carbon and closed Argon to new projects (its requests
 * run as Carbon). Values: https://aistudio.google.com/docs/models and
 * /pricing, read 2026-12-26 — USD per 1M tokens. A model the installed
 * catalog brings along itself always wins, so this list retires silently.
 *
 * Free of charge with a key from Google AI Studio: Hydrogen and 3.8 Flash
 * (Google may then use the content to improve its products).
 */
const RELEASED: ReadonlyArray<{ id: string; name: string; input: number; output: number; cacheRead: number }> = [
	{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", input: 1.5, output: 7.5, cacheRead: 0.075 },
	{ id: "gemini-4-neon", name: "Gemini 4 Neon", input: 3, output: 15, cacheRead: 0.15 },
	{ id: "gemini-4-carbon", name: "Gemini 4 Carbon", input: 4, output: 20, cacheRead: 0.2 },
];

/** Closed to new projects — listing it would only offer an error. */
const CLOSED: ReadonlySet<string> = new Set(["gemini-4-argon"]);

/** The catalog entry the new ones share everything else with (same API,
 *  same thinking levels: low, medium, high; thinking cannot be off). */
const TEMPLATE_ID = "gemini-3.8-flash";

function withCurrent<T extends Model<Api>>(models: readonly T[]): T[] {
	const template = models.find((m) => m.id === TEMPLATE_ID);
	const known = new Set(models.map((m) => m.id));
	const added = template
		? RELEASED.filter((r) => !known.has(r.id)).map(({ id, name, input, output, cacheRead }) => ({
				...template,
				id,
				name,
				cost: { input, output, cacheRead, cacheWrite: 0 },
			}))
		: [];
	return [...models.filter((m) => !CLOSED.has(m.id)), ...added];
}

/** pi-ai's Google provider with the current models. */
export function withCurrentGeminiModels(provider: Provider): Provider {
	return {
		...provider,
		getModels: () => withCurrent(provider.getModels()),
		...(provider.getAllModels ? { getAllModels: () => withCurrent(provider.getAllModels!() as Model<Api>[]) as ReturnType<NonNullable<Provider["getAllModels"]>> } : {}),
	};
}
