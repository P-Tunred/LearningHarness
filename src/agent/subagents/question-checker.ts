import { parseSecondLook, SECOND_LOOK_SYSTEM, secondLookObjection, secondLookPrompt, type CheckableQuestion } from "../../core/question-check.ts";
import type { PiEngine } from "../models.ts";
import { runSubagent } from "./pi-run.ts";

/**
 * The question checker (fork addition, Paul 2026-12-26): one model call
 * without tools that solves a question blind (src/core/question-check.ts).
 *
 * It FAILS OPEN: no model, a timeout, an error or an unreadable answer let
 * the question pass — a lesson never waits on it for long and never stops
 * because of it.
 */

/** Longer than this and the question goes out unchecked (typical: 2–3 s). */
export const QUESTION_CHECK_TIMEOUT_MS = 12_000;

/** Objections per turn. After that the tutor's word stands: it has seen
 *  the doubt and still means it — and the learner is waiting. */
export const MAX_OBJECTIONS_PER_TURN = 2;

/** Asks for a second look: the objection's text, or null to pose it. */
export type QuestionCheck = (question: CheckableQuestion, signal?: AbortSignal) => Promise<string | null>;

/** One turn's checker. `engine` is read per question, so a settings change
 *  lands at once; undefined = no model configured, nothing is checked. */
export function questionChecker(engine: () => PiEngine | undefined, timeoutMs = QUESTION_CHECK_TIMEOUT_MS): QuestionCheck {
	let objections = 0;
	return async (question, signal) => {
		if (objections >= MAX_OBJECTIONS_PER_TURN) return null;
		const timeout = AbortSignal.timeout(timeoutMs);
		try {
			const model = engine();
			if (!model) return null;
			const { text } = await runSubagent([], {
				role: "questionChecker",
				engine: model,
				systemPrompt: SECOND_LOOK_SYSTEM,
				prompt: secondLookPrompt(question),
				maxTurns: 1,
				abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
			});
			const look = parseSecondLook(text, question.options.length);
			if (!look) {
				console.warn("[question-check] unreadable answer — question passes");
				return null;
			}
			const objection = secondLookObjection(question, look);
			if (objection) objections++;
			return objection;
		} catch (err) {
			if (signal?.aborted) throw err;
			console.warn(`[question-check] ${timeout.aborted ? `no answer within ${timeoutMs} ms` : "failed"} — question passes:`, err instanceof Error ? err.message : err);
			return null;
		}
	};
}
