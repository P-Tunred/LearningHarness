/**
 * Open questions (fork addition, Paul 2026-11-09): which graded questions
 * stay open, how a re-ask closes one, the "worked through" rule for the
 * step he is on, and the tutor's open_questions / quiz.revisits seam.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { LOW_CONFIDENCE, matchQuestionId, questionLedger } from "../src/core/open-questions.ts";
import { digestSession, summarizeExams, workedThroughShare } from "../src/core/brain-export.ts";
import type { ChatRecord } from "../src/core/contracts/chat.ts";
import { openQuestionsText } from "../src/agent/tools/open-questions.ts";
import { examTopicPromptNote, topicMissing, topicStatusText } from "../src/core/topic-status.ts";

const GOLDEN = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "golden-data");
const TEACH = JSON.parse(fs.readFileSync(path.join(GOLDEN, "chats", "chat_mv27rrra_feff23b6.json"), "utf-8")) as ChatRecord;

/** A quiz call + its answer, in the transcript's shapes (see the golden fixture). */
function qa(
	id: string,
	answer: { correct?: boolean; confidence?: number; dontKnow?: boolean; dismissed?: boolean },
	args: { nodeId?: string; revisits?: string; type?: string; tool?: string } = {},
	text = `Question ${id}?`,
) {
	const tool = args.tool ?? "quiz";
	const callArgs = tool === "probe"
		? { question: text }
		: { type: args.type ?? "check", nodeId: args.nodeId ?? "n1", question: text, ...(args.revisits ? { revisits: args.revisits } : {}) };
	return [
		{ role: "assistant", content: [{ type: "toolCall", id, name: tool, arguments: callArgs }] },
		{ role: "toolResult", toolCallId: id, toolName: tool, isError: false, details: { kind: "quiz", tool, questionText: text, answeredAt: "2026-11-08T10:00:00.000Z", ...answer } },
	];
}

describe("questionLedger", () => {
	it("opens don't-know, wrong and right-but-unsure answers; a sure right answer stays closed", () => {
		const l = questionLedger([
			...qa("a", { dontKnow: true }),
			...qa("b", { correct: false, confidence: 80 }),
			...qa("c", { correct: true, confidence: LOW_CONFIDENCE - 1 }),
			...qa("d", { correct: true, confidence: 90 }),
			...qa("e", { correct: true }),
			...qa("f", { correct: false, dismissed: true }),
		]);
		assert.deepEqual(l.open.map((q) => [q.id, q.reason]), [["a", "dontKnow"], ["b", "incorrect"], ["c", "lowConfidence"]]);
		assert.equal(l.questions, 5, "dismissed answers do not count");
		assert.equal(l.graded, 5, "I don't know counts as not understood (Paul, 2026-12-26)");
		assert.equal(l.correct, 3);
		assert.equal(l.open[0]!.question, "Question a?");
		assert.equal(l.open[0]!.nodeId, "n1");
	});

	it("closes an open question only when the re-ask is answered right and sure", () => {
		const base = [...qa("a", { correct: false }), ...qa("b", { dontKnow: true })];
		const unsure = questionLedger([...base, ...qa("r1", { correct: true, confidence: 20 }, { revisits: "a" })]);
		assert.deepEqual(unsure.open.map((q) => [q.id, q.reason]), [["a", "lowConfidence"], ["b", "dontKnow"]], "unsure re-ask: still open, newest reason, no second entry");

		const wrong = questionLedger([...base, ...qa("r1", { correct: false }, { revisits: "b" })]);
		assert.deepEqual(wrong.open.map((q) => [q.id, q.reason]), [["a", "incorrect"], ["b", "incorrect"]]);

		const closed = questionLedger([...base, ...qa("r1", { correct: true, confidence: 70 }, { revisits: "a" })]);
		assert.deepEqual(closed.open.map((q) => q.id), ["b"]);

		const twice = questionLedger([...base, ...qa("r1", { correct: false }, { revisits: "a" }), ...qa("r2", { correct: true }, { revisits: "a" })]);
		assert.deepEqual(twice.open.map((q) => q.id), ["b"], "a later sure answer still closes it");
	});

	it("only checks count: predictions and probe questions neither grade nor open", () => {
		const l = questionLedger([
			...qa("p", { correct: false }, { type: "predict" }),
			...qa("pk", { dontKnow: true }, { type: "\"predict\"" }),
			...qa("pr", { correct: false }, { tool: "probe" }),
			...qa("c", { correct: true }),
			...qa("legacy", { correct: false }, { type: "" }),
		]);
		assert.deepEqual(l.open.map((q) => q.id), ["legacy"], "an untyped record counts as a check");
		assert.equal(l.graded, 2);
		assert.equal(l.correct, 1);
		assert.equal(l.questions, 5, "every answered question still counts as activity");
	});

	it("a re-ask may name the newest re-ask's id: it stands for the original", () => {
		const msgs = [...qa("a", { correct: false }), ...qa("r1", { correct: false }, { revisits: "a" })];
		const l = questionLedger([...msgs, ...qa("r2", { correct: true, confidence: 90 }, { revisits: "r1" })]);
		assert.deepEqual(l.open, [], "r1 resolves to a, which the sure right answer closes");
		assert.equal(l.graded, 1);
		assert.equal(l.correct, 1);
	});

	it("a mis-copied id still finds its question (Paul's 2026-11-10 cases)", () => {
		const real = "call_67441a23c7c04fa5ba75c308";
		const known = [real, "call_1320b565f18c4f4e91a0ae14", "call_4dfff26bd666461dbb2c4b65"];
		assert.equal(matchQuestionId("call_67441a23c7c04fa5ba75c30840", known), real, "two characters appended");
		assert.equal(matchQuestionId("call_67441a23c7c04fa5", known), real, "cut short");
		assert.equal(matchQuestionId(real, known), real);
		assert.equal(matchQuestionId("call_fae08172dfbb4e56bd1bd8e945d59d6f", known), null, "nothing fits");
		assert.equal(matchQuestionId("call_", known), null, "too short to mean one");
		assert.equal(matchQuestionId("call_67441a23c7c04fa5", [...known, "call_67441a23c7c04fa5ffff0000"]), null, "two fit: none");
		const l = questionLedger([...qa(real, { correct: false }), ...qa("r", { correct: true, confidence: 90 }, { revisits: "call_67441a23c7c04fa5ba75c30840" })]);
		assert.deepEqual(l.open, [], "the re-ask closes the question it meant");
	});

	it("a re-ask replaces the original for understanding too", () => {
		const fixed = questionLedger([...qa("a", { correct: false }), ...qa("b", { correct: true }), ...qa("r", { correct: true, confidence: 80 }, { revisits: "a" })]);
		assert.equal(fixed.graded, 2, "a and its re-ask count once");
		assert.equal(fixed.correct, 2, "with the latest answer");
		const again = questionLedger([...qa("a", { dontKnow: true }), ...qa("r", { correct: false }, { revisits: "a" })]);
		assert.equal(again.graded, 1, "don't know → wrong: one question, still open");
		assert.equal(again.correct, 0);
		assert.deepEqual(again.open.map((q) => [q.id, q.reason]), [["a", "incorrect"]]);
	});

	it("a re-ask of something not open is an ordinary question", () => {
		const l = questionLedger([...qa("a", { correct: true }), ...qa("r", { correct: false }, { revisits: "a" })]);
		assert.deepEqual(l.open.map((q) => q.id), ["r"]);
	});

	it("collects the plan nodes that have an answered question", () => {
		const l = questionLedger([...qa("a", { dontKnow: true }, { nodeId: "x" }), ...qa("b", { correct: true, dismissed: true }, { nodeId: "y" })]);
		assert.deepEqual([...l.answeredNodes], ["x"]);
	});

	it("on the golden session: same counts as before (no re-asks there)", () => {
		const d = digestSession(TEACH);
		const l = questionLedger(TEACH.messages);
		assert.equal(d.unsure.length, l.open.length);
		assert.ok(l.open.length > 0);
		assert.ok(l.open.every((q) => typeof q.id === "string" && q.id.length > 0));
	});
});

describe("worked through: the step he is on", () => {
	it("counts fully once a question on it was answered", () => {
		const [exam] = summarizeExams(
			[{ exam: "Test", date: "2026-12-01", focuses: [{ title: "T", weight: null, chatId: TEACH.id }] }],
			[TEACH],
		);
		const expected = Math.round(workedThroughShare(TEACH.tree!, TEACH.messages) * 10_000) / 10_000;
		assert.equal(exam!.focuses[0]!.progress, expected);
	});

	const planChat = (messages: unknown[], nodes = ["n1", "n2", "n3"]) => ({
		tree: { nodes: nodes.map((id) => ({ id, title: id })), edges: [] } as never,
		messages,
	});
	const share = (messages: unknown[], nodes?: string[]) => {
		const c = planChat(messages, nodes);
		return Math.round(workedThroughShare(c.tree, c.messages) * 100);
	};

	it("counts a step once when the tutor comes back to it", () => {
		const back = [...qa("a", { correct: true }, { nodeId: "n1" }), ...qa("b", { correct: true }, { nodeId: "n2" }), ...qa("c", { correct: true }, { nodeId: "n1" })];
		assert.equal(share(back), 67, "two of three steps — n1 is not counted twice");
	});

	it("never says 100 % while a step was never asked", () => {
		const nodes = ["n1", "n2", "n3"];
		const chat = [...qa("a", { correct: true }, { nodeId: "n1" }), ...qa("b", { correct: true }, { nodeId: "n2" }), ...qa("c", { correct: true }, { nodeId: "n1" }), ...qa("d", { correct: true }, { nodeId: "n2" })];
		assert.equal(share(chat, nodes), 67);
	});

	it("a prediction alone is half a step until the tutor moves on", () => {
		const predicted = qa("p", { correct: true }, { nodeId: "n1", type: "predict" });
		assert.equal(share(predicted), 17, "guessed at, not taught yet");
		assert.equal(share([...predicted, ...qa("c", { correct: false }, { nodeId: "n1" })]), 33, "a check answered: the step counts");
		assert.equal(share([...predicted, ...qa("p2", { correct: true }, { nodeId: "n2", type: "predict" })]), 50, "moved on: n1 full, n2 half");
	});

	it("only ever rises while he learns (golden session, message by message)", () => {
		let last = 0;
		for (let i = 1; i <= TEACH.messages.length; i++) {
			const now = workedThroughShare(TEACH.tree!, TEACH.messages.slice(0, i));
			assert.ok(now >= last, `fell from ${last} to ${now} at message ${i}`);
			last = now;
		}
		assert.ok(last > 0);
	});

	it("reaches 100 % when the last step's question is answered", () => {
		const chat = {
			...TEACH,
			id: "chat_full",
			tree: { nodes: [{ id: "n1", title: "One" }, { id: "n2", title: "Two" }], edges: [{ from: "n1", to: "n2" }] },
			messages: [{ role: "user", content: "hi" }, ...qa("a", { correct: true }, { nodeId: "n1" }), ...qa("b", { correct: true }, { nodeId: "n2" })],
		} as unknown as ChatRecord;
		const [exam] = summarizeExams([{ exam: "Test", date: "2026-12-01", focuses: [{ title: "T", weight: null, chatId: chat.id }] }], [chat]);
		assert.equal(exam!.focuses[0]!.progress, 1);
	});
});

describe("tutor seam", () => {
	const messages = [...qa("a", { correct: false }), ...qa("b", { correct: true, confidence: 10 })];
	const ctx = { chatId: "c1", chatStore: { getChat: () => ({ messages }) } } as never;

	it("open_questions lists id, text and why", () => {
		const out = JSON.parse(openQuestionsText(messages)) as { count: number; openQuestions: Array<{ id: string; why: string; nodeId?: string }> };
		assert.equal(out.count, 2);
		assert.deepEqual(out.openQuestions.map((q) => q.id), ["a", "b"]);
		assert.equal(out.openQuestions[0]!.why, "answered wrong");
		assert.equal(out.openQuestions[1]!.why, "answered right but unsure (confidence 10)");
		assert.equal(out.openQuestions[0]!.nodeId, "n1");
	});

	it("quiz.revisits never makes the quiz fail; an id naming no open question just asks a new check", async () => {
		const { teachQuizToolFor } = await import("../src/agent/tools.ts");
		const guesses = [...qa("pr", { correct: false }, { tool: "probe" }), ...qa("pd", { dontKnow: true }, { type: "predict" })];
		const record = { messages: guesses, tree: { nodes: [{ id: "n1", title: "One" }], edges: [] } };
		const quiz = teachQuizToolFor({ chatId: "c1", chatStore: { getChat: () => record } as never });
		const base = { type: "check", nodeId: "n1", question: "Q?", options: [{ label: "A", value: "a" }, { label: "B", value: "b" }], explanation: "Because.", correctAnswer: "a" };
		for (const revisits of ["", "  ", "pr", "pd", "zzz", "call_fae08172dfbb4e56bd1bd8e945d59d6f"]) {
			const res = await quiz.execute("t1", { ...base, revisits } as never);
			assert.equal((res as { terminate?: boolean }).terminate, true, `revisits ${JSON.stringify(revisits)} poses the question`);
		}
		const l = questionLedger([...guesses, ...qa("n", { correct: false }, { revisits: "pr" })]);
		assert.deepEqual(l.open.map((q) => q.id), ["n"], "it counts as a new check of its own");
	});
});

describe("topic status for the tutor", () => {
	const base = { exam: "FODS", topic: "PCA", workedThrough: 0.95, understood: 0.71, done: 0.6745, openQuestions: 4, finished: false };

	it("names what is missing in numbers", () => {
		const out = JSON.parse(topicStatusText(base)) as { finished: boolean; done: string; missing: string[] };
		assert.equal(out.finished, false);
		assert.equal(out.done, "67 %");
		assert.equal(out.missing.length, 3);
		assert.match(out.missing[0]!, /must reach 90 %/);
		assert.match(out.missing[2]!, /4 open questions/);
		assert.deepEqual(topicMissing({ ...base, done: 0.93, understood: 0.95, openQuestions: 0, finished: true }), []);
		assert.match(topicStatusText(null), /not a topic of an exam plan/);
	});

	it("the prompt note is stable text: topic, rule, and when to call topic_status", () => {
		const note = examTopicPromptNote("FODS", "PCA");
		assert.equal(note, examTopicPromptNote("FODS", "PCA"));
		assert.match(note, /"PCA" of the learner's exam plan "FODS"/);
		assert.match(note, /call topic_status/);
		assert.doesNotMatch(note, /\d+ open/, "no live numbers in the prompt");
	});

	it("topic_status is registered only in exam topic chats", async () => {
		const { createTeacherTools } = await import("../src/agent/tools.ts");
		const ctx = { chatId: "c1", chatStore: { getChat: () => ({ messages: [] }) }, jobStore: {}, spawn: () => {} } as never;
		assert.equal("topic_status" in createTeacherTools(ctx), false);
		assert.equal("topic_status" in createTeacherTools({ ...(ctx as object), topicStatus: () => base } as never), true);
	});
});
