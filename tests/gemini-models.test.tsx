/**
 * Gemini in the picker (fork addition, Paul 2026-12-26): Google's current
 * models are in the catalog, a request reaches Google's API in the right
 * shape, and the picker shows Gemini before a key exists.
 */
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Api, Model } from "@earendil-works/pi-ai";
import { GeminiSetupRow } from "../components/settings/model-menu.tsx";
import { piEngineForSpec, piModels } from "../src/agent/models.ts";
import { runSubagent } from "../src/agent/subagents/pi-run.ts";

const google = () => piModels().getModels("google");

describe("Google's current models", () => {
	it("Hydrogen, Neon and Carbon are there with their price; Argon is closed to new projects", () => {
		const ids = google().map((m) => m.id);
		for (const id of ["gemini-4-hydrogen", "gemini-4-neon", "gemini-4-carbon", "gemini-3.8-flash"]) assert.ok(ids.includes(id), id);
		assert.ok(!ids.includes("gemini-4-argon"));
		assert.equal(new Set(ids).size, ids.length, "no model twice");
		const hydrogen = piModels().getModel("google", "gemini-4-hydrogen")!;
		assert.deepEqual([hydrogen.cost.input, hydrogen.cost.output], [1.5, 7.5]);
		assert.ok(hydrogen.input.includes("image"));
	});

	it("a session with thinking off runs Gemini on its lowest level (it cannot be off)", () => {
		assert.equal(piEngineForSpec({ provider: "google", id: "gemini-4-hydrogen", thinkingLevel: "off" }).level, "low");
	});

	it("asks Google's API for the model, streaming, with the key as a header", async () => {
		const seen: { url: string; key: unknown; body: { generationConfig?: { thinkingConfig?: { thinkingLevel?: string } } } }[] = [];
		const server = http.createServer((req, res) => {
			let raw = "";
			req.on("data", (c) => (raw += c));
			req.on("end", () => {
				seen.push({ url: req.url ?? "", key: req.headers["x-goog-api-key"], body: JSON.parse(raw) });
				res.writeHead(200, { "content-type": "text/event-stream" });
				res.end(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "Hallo Paul" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 7 } })}\n\n`);
			});
		});
		await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
		const before = process.env.GEMINI_API_KEY;
		process.env.GEMINI_API_KEY = "test-key";
		try {
			const engine = piEngineForSpec({ provider: "google", id: "gemini-4-hydrogen", thinkingLevel: "low" });
			const model = { ...engine.model, baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1beta` } as Model<Api>;
			const { text } = await runSubagent([], { role: "researcher", engine: { ...engine, model }, systemPrompt: "Kurz.", prompt: "Hallo", maxTurns: 1 });
			assert.equal(text, "Hallo Paul");
		} finally {
			if (before === undefined) delete process.env.GEMINI_API_KEY;
			else process.env.GEMINI_API_KEY = before;
			server.close();
		}
		assert.match(seen[0]!.url, /\/v1beta\/models\/gemini-4-hydrogen:streamGenerateContent/);
		assert.equal(seen[0]!.key, "test-key");
		assert.equal(seen[0]!.body.generationConfig?.thinkingConfig?.thinkingLevel, "LOW");
	});
});

describe("Gemini in the picker before a key exists", () => {
	const row = (keyPresent: boolean) => renderToStaticMarkup(<GeminiSetupRow providers={[{ id: "google", envVar: "GEMINI_API_KEY", keyPresent }]} onOpen={() => {}} />);

	it("shows what is missing, and disappears once the key is there", () => {
		assert.match(row(false), /Gemini 4 Hydrogen/);
		assert.match(row(false), /free key/);
		assert.equal(row(true), "");
		assert.equal(renderToStaticMarkup(<GeminiSetupRow providers={undefined} onOpen={() => {}} />), "", "nothing while the catalog loads");
	});
});
