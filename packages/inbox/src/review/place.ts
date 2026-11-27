import { anchorProblem, headProblem, promptAt, turnProblem } from "@loopbacktools/client";
import type { Anchor, Block, Entry, ReviewAsk, TurnAnchor } from "@loopbacktools/client";
import { isNumber, isString } from "../guards.ts";
import type { Json } from "../json.ts";

/**
 * An ask the person comments on the parts of: a review, and a plan, which is one. What each shows
 * that a comment can be on is read by `shownOf`.
 */
export type NotedAsk = ReviewAsk;

/** What a comment is on: a part of what the ask shows, or one of the agent's messages in its thread. */
export type On = Anchor | TurnAnchor;

/**
 * The parts of what an ask shows that a comment names by a word, with their words, as a comment on
 * one is checked against them (`headProblem`): its title and its summary.
 */
export type Head = Parameters<typeof headProblem>[0];

/** A part of what an ask shows that a comment names by a word, as the contract names it: `title`, `summary`. */
export type Named = Exclude<Anchor["block"], number>;

/**
 * What an ask shows that a comment can be on, laid out as a review's prompt is: its parts named by a
 * word (`Head`), and its blocks.
 */
export type Shown = Head & { readonly content: ReadonlyArray<Block> };

/** An ask as its comments read it: the version it is at, what that shows (`Shown`), and its thread. */
export interface Versioned {
	readonly version: number;
	readonly prompt: Shown;
	readonly thread: ReadonlyArray<Entry>;
}

/** What an ask shows, as its comments read it: a review's prompt, as it is. */
export const shownOf = (ask: NotedAsk): Shown => ask.prompt;

/**
 * What an ask showed at `version`, as its comments read it: what it shows now, at the version it is
 * at, or what the move that replaced that version kept (`promptAt`). `undefined` for a version it
 * never had.
 */
export const shownAt = (ask: NotedAsk, version: number): Shown | undefined =>
	promptAt(ask, version);

/** An ask as its comments read it (`Versioned`). */
export const versionedOf = (ask: NotedAsk): Versioned => ({
	version: ask.version,
	prompt: shownOf(ask),
	thread: ask.thread,
});

/**
 * Where each part named by a word comes as an ask reads, before its blocks: the title, then the
 * summary. Every part the contract names has its place here, or this doesn't compile.
 */
const NAMED = { title: -1, summary: 0 } as const satisfies Record<Named, number>;

/** Whether a value, as a draft kept it, names a part by a word (`Named`). */
export const isNamed = (value: Json | undefined): value is Named =>
	isString(value) && Object.hasOwn(NAMED, value);

/** Whether a comment is on one of the agent's messages. */
export const isSaid = (on: On): on is TurnAnchor => "turn" in on;

/** What a comment is on in what the ask shows; `undefined` for one on a message. */
export const shownOn = (on: On): Anchor | undefined => (isSaid(on) ? undefined : on);

/** The number of the block a comment is on; `undefined` for one on a part named by a word or a message. */
export const blockNumber = (on: On): number | undefined =>
	!isSaid(on) && isNumber(on.block) ? on.block : undefined;

/** The block a comment is on, of `content`; `undefined` for one on anything else. */
export const blockAt = (content: ReadonlyArray<Block>, on: On): Block | undefined => {
	const number = blockNumber(on);

	return number === undefined ? undefined : content[number - 1];
};

/**
 * Where on the page a comment is drawn, as the part drawn there is marked (`data-block`): a block by its
 * number, a part named by a word by its name (`title`, `summary`), or one of the agent's messages by
 * its turn (`turn-3`).
 */
export const placeKey = (on: On): string => (isSaid(on) ? `turn-${on.turn}` : `${on.block}`);

/**
 * Where a comment's part comes as the ask reads: the parts named by a word (`NAMED`), blocks in order,
 * then its thread.
 */
export const placeOrder = (on: On): number => {
	if (isSaid(on)) {
		return Number.MAX_SAFE_INTEGER / 2 + on.turn;
	}

	return isNumber(on.block) ? on.block : NAMED[on.block];
};

/** Why a comment can't be on a part of what an ask shows as it stands, or null when it can. */
export const onProblem = (
	{ prompt, thread }: Pick<Versioned, "prompt" | "thread">,
	on: On,
): string | null => {
	if (isSaid(on)) {
		return turnProblem(thread, on);
	}

	if (!isNumber(on.block)) {
		return headProblem(prompt, on.block, on);
	}

	const block = prompt.content[on.block - 1];

	return block === undefined ? `This review has no block ${on.block}.` : anchorProblem(block, on);
};

/**
 * Whether a comment made on an earlier version still holds on a part named by a word (the title, the
 * summary) as it reads now: one on the whole of it while it reads as it did then (`was`), as a comment
 * on a part's lines holds only while the part is as it was. Where what it read then isn't known, it
 * can't be checked, and doesn't hold. One on words of it moves with them, and one on a block or a
 * message is another's to place, so either holds here.
 */
export const headHolds = (on: On, was: Head | undefined, now: Head): boolean => {
	if (isSaid(on) || on.quote !== undefined || isNumber(on.block)) {
		return true;
	}

	return was !== undefined && was[on.block] === now[on.block];
};
