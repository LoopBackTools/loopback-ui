import { anchorProblem, headProblem, turnProblem } from "@loopbacktools/client";
import type { Anchor, Block, ReviewAsk, ReviewPrompt, TurnAnchor } from "@loopbacktools/client";
import { isNumber } from "../guards.ts";

/** What a comment is on: a part of what the review shows, or one of the agent's messages in its thread. */
export type On = Anchor | TurnAnchor;

/** Whether a comment is on one of the agent's messages. */
export const isSaid = (on: On): on is TurnAnchor => "turn" in on;

/** What a comment is on in what the review shows; `undefined` for one on a message. */
export const shownOn = (on: On): Anchor | undefined => (isSaid(on) ? undefined : on);

/** The number of the block a comment is on; `undefined` for one on the title, the summary or a message. */
export const blockNumber = (on: On): number | undefined =>
	!isSaid(on) && isNumber(on.block) ? on.block : undefined;

/** The block a comment is on, of `content`; `undefined` for one on anything else. */
export const blockAt = (content: ReadonlyArray<Block>, on: On): Block | undefined => {
	const number = blockNumber(on);

	return number === undefined ? undefined : content[number - 1];
};

/**
 * Where on the page a comment is drawn, as the part drawn there is marked (`data-block`): a block by its
 * number, `title`, `summary`, or one of the agent's messages by its turn (`turn-3`).
 */
export const placeKey = (on: On): string => (isSaid(on) ? `turn-${on.turn}` : `${on.block}`);

/** Where a comment's part comes as the review reads: title, summary, blocks in order, then its thread. */
export const placeOrder = (on: On): number =>
	isSaid(on)
		? Number.MAX_SAFE_INTEGER / 2 + on.turn
		: on.block === "title"
			? -1
			: on.block === "summary"
				? 0
				: on.block;

/** Why a comment can't be on a part of the review as it stands, or null when it can. */
export const onProblem = (
	{ prompt, thread }: Pick<ReviewAsk, "prompt" | "thread">,
	on: On,
): string | null => {
	if (isSaid(on)) {
		return turnProblem(thread, on);
	}

	if (on.block === "title" || on.block === "summary") {
		return headProblem(prompt, on.block, on);
	}

	const block = prompt.content[on.block - 1];

	return block === undefined ? `This review has no block ${on.block}.` : anchorProblem(block, on);
};

/**
 * Whether a comment made on an earlier version still holds on the title or the summary as it reads now:
 * one on the whole of either while it reads as it did then (`was`), as a comment on a part's lines holds
 * only while the part is as it was. Where what it read then isn't known, it can't be checked, and
 * doesn't hold. One on words of either moves with them, and one on a block or a message is another's
 * to place, so either holds here.
 */
export const headHolds = (
	on: On,
	was: Pick<ReviewPrompt, "title" | "summary"> | undefined,
	now: Pick<ReviewPrompt, "title" | "summary">,
): boolean => {
	if (isSaid(on) || on.quote !== undefined || (on.block !== "title" && on.block !== "summary")) {
		return true;
	}

	return was !== undefined && was[on.block] === now[on.block];
};
