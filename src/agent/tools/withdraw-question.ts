import { Type } from "typebox";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { invalidInputResult, serverExecute } from "../tool-execute.ts";
import { matchQuestionId, questionLedger, WITHDRAW_TOOL } from "../../core/open-questions.ts";
import type { PlanToolContext } from "./plan.ts";

/**
 * withdraw_question (fork addition, Paul 2026-12-26) — SERVER-SIDE: takes a
 * check whose question or key was wrong out of the count. Before, a
 * verdict could never be taken back: the tutor said "my key was wrong" and
 * the answer still counted against him. Its RESULT is the record
 * (details.withdrawn); src/core/open-questions.ts reads it.
 */

const withdrawInput = Type.Object({
	id: Type.Optional(
		Type.String({
			description:
				"The id of the question to withdraw: its tool call id, or its id from open_questions. " +
				"Omit it for the question answered last.",
		}),
	),
	reason: Type.String({ description: "REQUIRED. What was wrong with the question or its answer key, in one sentence." }),
});

/** How many recent questions a failed call lists. */
const RECENT = 5;

export function withdrawQuestionTool(ctx: Pick<PlanToolContext, "chatId" | "chatStore">): AgentTool<typeof withdrawInput> {
	const run = serverExecute(WITHDRAW_TOOL, withdrawInput, async (input) => input);
	return {
		name: WITHDRAW_TOOL,
		label: WITHDRAW_TOOL,
		description:
			"Withdraw an answered check question that was itself at fault: a wrong answer key, more than one right option in a single " +
			"choice, contradictory or missing information. It then counts nowhere — not as right, not as wrong, not as open. " +
			"Not for a fair question the learner got wrong.",
		parameters: withdrawInput,
		execute: async (toolCallId, input, signal) => {
			const { checks, withdrawn } = questionLedger(ctx.chatStore.getChat(ctx.chatId)?.messages ?? []);
			const live = checks.filter((c) => !withdrawn.has(c.id));
			const given = input.id?.trim();
			const id = given ? matchQuestionId(given, live.map((c) => c.id)) : live.at(-1)?.id;
			const target = live.find((c) => c.id === id);
			if (!target) {
				return invalidInputResult(WITHDRAW_TOOL, [
					live.length === 0
						? "This session has no answered check question to withdraw."
						: `No answered check question has this id. The latest: ${live.slice(-RECENT).map((c) => `${c.id} — ${c.question.slice(0, 80)}`).join(" | ")}`,
				]);
			}
			return run(toolCallId, { withdrawn: target.id, question: target.question, reason: input.reason } as never, signal);
		},
	};
}
