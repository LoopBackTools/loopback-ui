import {
	anchorProblem,
	headProblem,
	isHeadField,
	promptAt,
	turnProblem,
} from "@loopbacktools/client";
import type {
	Anchor,
	Block,
	Entry,
	HeadField,
	Notable,
	QuestionAsk,
	ReviewAsk,
	TurnAnchor,
	UpdateAsk,
} from "@loopbacktools/client";
import { isNumber, isString } from "../guards.ts";
import type { Json } from "../json.ts";

/**
 * An ask the person comments on the parts of: a review, and a plan, which is one; an update; and a
 * question, though not a permission prompt, which takes no comment.
 */
export type NotedAsk = ReviewAsk | UpdateAsk | QuestionAsk;

/** What a comment is on: a part of what the ask shows, or one of the agent's messages in its thread. */
export type On = Anchor | TurnAnchor;

/**
 * An ask as its comments read it: its kind and what it shows (`Notable`), the version it is at, and
 * its thread.
 */
export type Versioned = Notable & {
	readonly version: number;
	readonly thread: ReadonlyArray<Entry>;
};

/** What an ask shows at a version, as its kind's prompt holds it. */
export type Shown = Versioned["prompt"];

/**
 * The words of each field an ask shows beside its blocks (`HeadField`): a prompt holds only its own
 * kind's, a review's title and summary, an update's title and body, a question's context.
 */
type Fields = { readonly [Field in HeadField]?: string | undefined };

/** The words of a field of what an ask shows, at a version (`Fields`); none for a field it hasn't. */
export const fieldWords = (shown: Fields, field: HeadField): string | undefined => shown[field];

/** The blocks an ask shows, at a version: a question shows none a comment is on. */
export const contentOf = (shown: Shown | NotedAsk["prompt"]): ReadonlyArray<Block> =>
	"content" in shown ? (shown.content ?? []) : [];

/**
 * What an ask showed at `version`, the whole of it: what it shows now, at the version it is at, or
 * what the move that replaced that version kept (`promptAt`). `undefined` for a version it never had.
 */
export const shownAt = (ask: NotedAsk, version: number): Shown | undefined => {
	switch (ask.kind) {
		case "review":
			return promptAt(ask, version);
		case "update":
			return promptAt(ask, version);
		case "question":
			return promptAt(ask, version);
	}
};

/**
 * Where each field comes as an ask reads, before its blocks: its title, then its summary, its body or
 * its context, whichever its kind has. Every field the contract names has its place here, or this
 * doesn't compile.
 */
const FIELDS = { title: -1, summary: 0, body: 0, context: 0 } as const satisfies Record<
	HeadField,
	number
>;

/** Whether a value, as a draft kept it, names a field of what an ask shows (`HeadField`). */
export const isNamed = (value: Json | undefined): value is HeadField =>
	isString(value) && Object.hasOwn(FIELDS, value);

/** Whether a comment is on one of the agent's messages. */
export const isSaid = (on: On): on is TurnAnchor => "turn" in on;

/** What a comment is on in what the ask shows; `undefined` for one on a message. */
export const shownOn = (on: On): Anchor | undefined => (isSaid(on) ? undefined : on);

/** The number of the block a comment is on; `undefined` for one on a field or a message. */
export const blockNumber = (on: On): number | undefined =>
	!isSaid(on) && isNumber(on.block) ? on.block : undefined;

/** The block a comment is on, of `content`; `undefined` for one on anything else. */
export const blockAt = (content: ReadonlyArray<Block>, on: On): Block | undefined => {
	const number = blockNumber(on);

	return number === undefined ? undefined : content[number - 1];
};

/**
 * Where on the page a comment is drawn, as the part drawn there is marked (`data-block`): a block by its
 * number, a field by its name (`title`, `body`), or one of the agent's messages by its turn (`turn-3`).
 */
export const placeKey = (on: On): string => (isSaid(on) ? `turn-${on.turn}` : `${on.block}`);

/** Where a comment's part comes as the ask reads: its fields (`FIELDS`), blocks in order, then its thread. */
export const placeOrder = (on: On): number => {
	if (isSaid(on)) {
		return Number.MAX_SAFE_INTEGER / 2 + on.turn;
	}

	return isHeadField(on.block) ? FIELDS[on.block] : on.block;
};

/**
 * Why a comment can't be on a part of what an ask shows as it stands, or null when it can: as the
 * contract checks a note, a field by what the ask's kind shows there, a block it has, or one of the
 * agent's messages. `edited` is the working source of the diagram the comment is on, where people
 * edit it: its lines are the ones counted, and the boxes it adds are taken, as the server takes them
 * from the reply's edited source (spec §5.2).
 */
export const onProblem = (ask: Versioned, on: On, edited?: string): string | null => {
	if (isSaid(on)) {
		return turnProblem(ask.thread, on);
	}

	if (isHeadField(on.block)) {
		return headProblem(ask, on.block, on);
	}

	const block = contentOf(ask.prompt)[on.block - 1];

	return block === undefined
		? `This ${ask.kind} has no block ${on.block}.`
		: anchorProblem(block, on, edited);
};

/**
 * Whether a comment made on an earlier version still holds on a field as it reads now: one on the
 * whole of it while it reads as it did then (`was`), as a comment on a part's lines holds only while
 * the part is as it was. Where what it read then isn't known, it can't be checked, and doesn't hold.
 * One on words of it moves with them, and one on a block or a message is another's to place, so
 * either holds here.
 */
export const headHolds = (on: On, was: Fields | undefined, now: Fields): boolean => {
	if (isSaid(on) || on.quote !== undefined || !isHeadField(on.block)) {
		return true;
	}

	return was !== undefined && fieldWords(was, on.block) === fieldWords(now, on.block);
};
