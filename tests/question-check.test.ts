/**
 * The second look at a question and the withdrawal of a faulty one (fork
 * addition, Paul 2026-12-26). The questions are the real faults found in
 * his transcripts.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage } from "@earendil-works/pi-ai";
import { parseSecondLook, SECOND_LOOK_MARK, secondLookObjection, secondLookPrompt, type OptionVerdict } from "../src/core/question-check.ts";
import { MAX_OBJECTIONS_PER_TURN, questionChecker } from "../src/agent/subagents/question-checker.ts";
import { withdrawQuestionTool } from "../src/agent/tools/withdraw-question.ts";
import { probeQuizToolFor, teachQuizToolFor } from "../src/agent/tools.ts";
import { questionLedger } from "../src/core/open-questions.ts";
import type { PiEngine } from "../src/agent/models.ts";

/** A model that answers with the given texts, in order. */
function fauxEngine(replies: Array<{ text: string }>): PiEngine {
	const faux = createFauxCore({});
	faux.setResponses(replies.map((r) => fauxAssistantMessage(r.text)));
	return { model: faux.getModel(), level: "off", streamFn: faux.streamSimple } as unknown as PiEngine;
}

/** 2026-12-25, topic 02: all four pairs are right, one was keyed. */
const FOUR_RIGHT = {
	question: "Which pair (mechanism → property) is correct?",
	options: [
		{ label: "The stream to the cloud is encrypted — Confidentiality", value: "a" },
		{ label: "Only the owner, not a guest, may delete recordings — Authorisation", value: "b" },
		{ label: "Recordings are backed up daily to a second data centre — Availability", value: "c" },
		{ label: "Every opening is logged with time and account — Non-repudiation", value: "d" },
	],
	explanation: "A log records who did what and when.",
	correctAnswer: "d",
};
/** 2026-11-12: the explanation argues for Lasso, the key said "both". */
const WRONG_LETTER = {
	question: "Which regression method can set a coefficient exactly to $0$?",
	options: [{ label: "Lasso (L1)", value: "a" }, { label: "Ridge (L2)", value: "b" }, { label: "Neither", value: "c" }, { label: "Both", value: "d" }],
	explanation: "The Lasso penalty can push coefficients exactly to zero.",
	correctAnswer: "d",
};
const look = (...options: OptionVerdict[]) => ({ options, problem: "" });
const reply = (...v: OptionVerdict[]) => JSON.stringify({ options: Object.fromEntries(v.map((x, i) => [i + 1, x])), problem: "" });

describe("second look: the verdict", () => {
	it("objects when a single choice has several right options", () => {
		const text = secondLookObjection(FOUR_RIGHT, look("right", "right", "right", "right"))!;
		assert.ok(text.startsWith(SECOND_LOOK_MARK));
		assert.match(text, /Confidentiality".*Authorisation".*Availability/);
		assert.doesNotMatch(text, /Non-repudiation"/, "the keyed option is not the problem");
	});

	it("objects when the key names a wrong option", () => {
		assert.match(secondLookObjection(WRONG_LETTER, look("right", "wrong", "wrong", "wrong"))!, /your key marks "Both".*"Lasso \(L1\)" right as well/);
	});

	it("lets it pass when it agrees, or only has doubts", () => {
		assert.equal(secondLookObjection(WRONG_LETTER, look("wrong", "wrong", "wrong", "right")), null);
		assert.equal(secondLookObjection(FOUR_RIGHT, look("debatable", "wrong", "debatable", "right")), null, "a course convention is the tutor's to know");
		assert.equal(secondLookObjection(FOUR_RIGHT, look("wrong", "wrong", "wrong", "debatable")), null);
	});

	it("reads the key as grading does: arrays, labels, JSON strings", () => {
		const multi = { ...FOUR_RIGHT, multiSelect: true };
		const all = look("right", "wrong", "wrong", "right");
		assert.equal(secondLookObjection({ ...multi, correctAnswer: ["a", "d"] }, all), null);
		assert.equal(secondLookObjection({ ...multi, correctAnswer: '["a", "d"]' }, all), null);
		assert.match(secondLookObjection({ ...multi, correctAnswer: ["d"] }, all)!, /leaves out/);
	});

	it("never shows the checking model the key or the explanation", () => {
		const prompt = secondLookPrompt(FOUR_RIGHT);
		assert.match(prompt, /^Exactly ONE/);
		assert.match(prompt, /4\. Every opening is logged/);
		assert.doesNotMatch(prompt, /records who did what/);
		assert.match(secondLookPrompt({ ...FOUR_RIGHT, multiSelect: true }), /^The learner must select ALL/);
	});

	it("an unusable answer is no verdict", () => {
		assert.deepEqual(parseSecondLook('Sure:\n```json\n{"options":{"1":"right","2":"wrong"},"problem":" x "}\n```', 2), { options: ["right", "wrong"], problem: "x" });
		for (const bad of ["", "no idea", "{", '{"options":{"1":"right"}}', '{"options":{"1":"right","2":"maybe"}}', '{"options":null}']) {
			assert.equal(parseSecondLook(bad, 2), null, bad);
		}
	});
});

describe("second look: before the question is posed", () => {
	const ctx = { chatId: "c1", chatStore: { getChat: () => ({ messages: [], tree: { nodes: [{ id: "n1", title: "One" }], edges: [] } }) } as never };
	const call = { type: "check", nodeId: "n1", ...FOUR_RIGHT } as never;
	const result = async (tool: { execute: (...a: never[]) => Promise<unknown> }) =>
		(await tool.execute("t1" as never, call)) as { isError?: boolean; terminate?: boolean; content: Array<{ text: string }> };

	it("a faulty question goes back to the tutor, a clean one is posed", async () => {
		const bad = await result(teachQuizToolFor({ ...ctx, checkQuestion: questionChecker(() => fauxEngine([{ text: reply("right", "right", "right", "right") }])) }) as never);
		assert.equal(bad.isError, true);
		assert.match(bad.content[0]!.text, /Independent check:/);
		const good = await result(teachQuizToolFor({ ...ctx, checkQuestion: questionChecker(() => fauxEngine([{ text: reply("wrong", "wrong", "wrong", "right") }])) }) as never);
		assert.equal(good.terminate, true);
		const probe = await result(probeQuizToolFor(async () => "Independent check: no") as never);
		assert.equal(probe.isError, true, "the probe's questions are checked too");
	});

	it("fails open: no model, an error, nonsense or a timeout never block a lesson", async () => {
		const never = { ...fauxEngine([]), streamFn: (() => { throw new Error("down"); }) as never };
		assert.equal(await questionChecker(() => undefined)(FOUR_RIGHT), null);
		assert.equal(await questionChecker(() => never)(FOUR_RIGHT), null);
		assert.equal(await questionChecker(() => fauxEngine([{ text: "hm" }]))(FOUR_RIGHT), null);
		assert.equal(await questionChecker(() => { throw new Error("no such model"); })(FOUR_RIGHT), null);
	});

	it(`objects at most ${MAX_OBJECTIONS_PER_TURN} times per turn`, async () => {
		const check = questionChecker(() => fauxEngine([{ text: reply("right", "right", "right", "right") }]));
		for (let i = 0; i < MAX_OBJECTIONS_PER_TURN; i++) assert.ok(await check(FOUR_RIGHT));
		assert.equal(await check(FOUR_RIGHT), null, "then the tutor's word stands");
	});
});

describe("withdraw_question", () => {
	const answered = (id: string, correct: boolean, extra: object = {}) => [
		{ role: "assistant", content: [{ type: "toolCall", id, name: "quiz", arguments: { type: "check", nodeId: "n1", ...extra } }] },
		{ role: "toolResult", toolCallId: id, toolName: "quiz", isError: false, details: { kind: "quiz", questionText: `Q ${id}`, correct } },
	];
	const withdraw = async (messages: unknown[], input: object) => {
		const tool = withdrawQuestionTool({ chatId: "c", chatStore: { getChat: () => ({ messages }) } as never });
		const res = (await tool.execute("w1", { reason: "Two options were right.", ...input } as never)) as { isError?: boolean; details: unknown; content: Array<{ text: string }> };
		return { res, after: [...messages, { role: "toolResult", toolCallId: "w1", toolName: "withdraw_question", isError: res.isError === true, details: res.details }] };
	};

	it("takes the last answered check out of every count, the step keeps its credit", async () => {
		const messages = [...answered("a", true), ...answered("b", false)];
		assert.deepEqual([questionLedger(messages).graded, questionLedger(messages).open.length], [2, 1]);
		const l = questionLedger((await withdraw(messages, {})).after);
		assert.deepEqual([l.graded, l.correct, l.open.length], [1, 1, 0]);
		assert.ok(l.checkedNodes.has("n1"));
	});

	it("names a question by id, also a mis-copied one; an unknown id is an error with the choices", async () => {
		const id = "call_67441a23c7c04fa5ba75c308";
		const messages = [...answered(id, false), ...answered("b", true)];
		assert.equal(questionLedger((await withdraw(messages, { id: `${id}40` })).after).open.length, 0);
		const { res, after } = await withdraw(messages, { id: "nope" });
		assert.equal(res.isError, true);
		assert.match(res.content[0]!.text, new RegExp(id));
		assert.equal(questionLedger(after).graded, 2, "a failed call withdraws nothing");
	});

	it("a withdrawn re-ask gives the original its earlier result back", async () => {
		const messages = [...answered("a", false), ...answered("r", true, { revisits: "a" })];
		assert.equal(questionLedger(messages).open.length, 0);
		assert.deepEqual(questionLedger((await withdraw(messages, { id: "r" })).after).open.map((q) => q.id), ["a"]);
	});
});
