import { anchorProblem, hasWords } from "@loopbacktools/client";
import type {
	Anchor,
	Approved,
	Block,
	ChangesRequested,
	EditedDiagram,
	FollowUp,
	NewNote,
	NoteReply,
} from "@loopbacktools/client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Types } from "effect";
import { editedInPlace } from "../asks.ts";
import type { Part } from "../diagram/statements.ts";
import { workingSourceOf } from "../diagram/working.ts";
import { useDraft, useDraftKey } from "../drafts.ts";
import { isBoolean, isFiniteNumber, isJsonObject, isNumber, isString } from "../guards.ts";
import type { Json } from "../json.ts";
import { useMe } from "../people.tsx";
import {
	blockNumber,
	headHolds,
	isNamed,
	onProblem,
	contentOf,
	shownAt,
	shownOn,
} from "./place.ts";
import type { NotedAsk, On, Shown, Versioned } from "./place.ts";

/**
 * What a comment on a place in a part was on, where an edit in place took that place away and the
 * comment fell to the whole part (`keptOnVersion`): words of it, lines, a spot, a moment, or a region.
 */
export type Fell = "quote" | "lines" | "spot" | "moment" | "region";

const FELL: ReadonlyArray<Fell> = ["quote", "lines", "spot", "moment", "region"];

/**
 * What a draft comment on a diagram's lines holds beside them, so they stay on what they were on as
 * the diagram's working source changes (`useCarriedNotes`): the key of the source they are counted in
 * (`sourceKey`), and where the comment was made on an arrow, a sequence's row, a gantt's task or a
 * chart's row, that part, whose statement's lines they are.
 */
export interface Held {
	readonly counted: string;
	readonly part?: Part;
}

/** A comment the person is writing on part of what an ask shows, not yet sent. `key` is this draft's own. */
export interface DraftNote {
	readonly key: string;
	readonly on: On;
	readonly text: string;
	/** What it was on before an edit in place took that away, and it fell to the whole part. */
	readonly fell?: Fell;
	/** On a diagram's lines, what keeps them on what they were on. */
	readonly held?: Held;
}

/** What the person is writing on a comment already sent, or that they resolve it. */
export interface DraftReply {
	/** The comment's note id: `n2`. */
	readonly note: string;
	readonly text: string;
	readonly resolved: boolean;
}

/**
 * Everything the person has written on an ask that takes comments and not yet sent: the version they
 * wrote it on, a comment on the whole of it (the dock's box), their new comments, and their replies.
 * A review's, and a plan's, is its draft verdict. A review's edited diagrams are not in it: they are
 * the room's working sources (`diagram/working.ts`), which a verdict is given as it goes.
 */
export interface ReviewDraft {
	readonly version: number;
	readonly comment: string;
	readonly notes: ReadonlyArray<DraftNote>;
	readonly replies: ReadonlyArray<DraftReply>;
}

/** A draft with nothing in it, on `version`. */
const emptyAt = (version: number): ReviewDraft => ({
	version,
	comment: "",
	notes: [],
	replies: [],
});

/** What a reply that carries the draft says of it (`draftedOf`). */
export interface Drafted {
	readonly version: number;
	readonly comment?: string;
	readonly notes?: ReadonlyArray<NewNote>;
	readonly replies?: ReadonlyArray<NoteReply>;
}

/**
 * What any reply that carries the draft says of it, whatever the reply is: the version it was written
 * on, the box's words, its notes and its replies, each with its words trimmed, and every part with
 * nothing in it left out (a reply goes with words or resolved, or not at all). Each kind's reply is
 * built on it, as a review's verdict is (`verdictOf`).
 */
export const draftedOf = (draft: ReviewDraft): Drafted => {
	const comment = draft.comment.trim();

	const notes = draft.notes
		.filter((note) => hasWords(note.text))
		.map((note) => ({ on: note.on, text: note.text.trim() }));

	const replies = draft.replies.flatMap((reply) => {
		const text = reply.text.trim();

		if (text === "" && !reply.resolved) {
			return [];
		}

		const kept: Types.Mutable<NoteReply> = { note: reply.note };

		if (text !== "") {
			kept.text = text;
		}

		if (reply.resolved) {
			kept.resolved = true;
		}

		return [kept];
	});

	const said: Types.Mutable<Drafted> = { version: draft.version };

	if (comment !== "") {
		said.comment = comment;
	}

	if (notes.length !== 0) {
		said.notes = notes;
	}

	if (replies.length !== 0) {
		said.replies = replies;
	}

	return said;
};

/**
 * The verdict the draft makes with `outcome`, or the question back: what the draft says (`draftedOf`),
 * the box's words being a verdict's comment, or a question back's question, and the diagrams edited
 * on the review (`diagrams`, each as it was left, in a list of its own). An approval closes the review,
 * every comment done with it. A question back names the version only with notes, replies or diagrams,
 * which are on it, as the contract has it. Only a review's dock passes diagrams; every other kind's
 * reply carries none.
 */
export function verdictOf(
	draft: ReviewDraft,
	outcome: "approved",
	diagrams?: ReadonlyArray<EditedDiagram>,
): Approved;
export function verdictOf(
	draft: ReviewDraft,
	outcome: "changes_requested",
	diagrams?: ReadonlyArray<EditedDiagram>,
): ChangesRequested;
export function verdictOf(
	draft: ReviewDraft,
	outcome: "follow_up",
	diagrams?: ReadonlyArray<EditedDiagram>,
): FollowUp;
export function verdictOf(
	draft: ReviewDraft,
	outcome: "approved" | "changes_requested" | "follow_up",
	diagrams: ReadonlyArray<EditedDiagram> = [],
): Approved | ChangesRequested | FollowUp {
	const said = draftedOf(draft);

	if (outcome === "follow_up") {
		return askedOf(said, draft.comment, diagrams);
	}

	const edited = diagrams.length === 0 ? {} : { diagrams: [...diagrams] };

	return outcome === "approved" ? { outcome, ...said, ...edited } : { outcome, ...said, ...edited };
}

/**
 * A question back carrying what is drafted (`draftedOf`), on any ask that takes comments: `question`,
 * trimmed, as its question where it has words, its notes and its replies, a review's edited diagrams
 * in a list of their own, and the version only with notes, replies or diagrams, which are on it, as
 * the contract has it.
 */
export const askedOf = (
	{ version, notes, replies }: Drafted,
	question: string,
	diagrams: ReadonlyArray<EditedDiagram> = [],
): FollowUp => {
	const words = question.trim();
	const asked: Types.Mutable<FollowUp> = { outcome: "follow_up" };

	if (words !== "") {
		asked.question = words;
	}

	if (notes !== undefined || replies !== undefined || diagrams.length > 0) {
		asked.version = version;
	}

	if (notes !== undefined) {
		asked.notes = notes;
	}

	if (replies !== undefined) {
		asked.replies = replies;
	}

	if (diagrams.length > 0) {
		asked.diagrams = [...diagrams];
	}

	return asked;
};

/** A diagram's working source on the version shown, by block: `undefined` where no one edits it. */
type Edited = (block: number) => string | undefined;

const noEdits: Edited = () => undefined;

/** Whether a block is as it was, to the letter: the same part, with the same things in the same places. */
const unchanged = (before: Block | undefined, now: Block): boolean =>
	before !== undefined && JSON.stringify(before) === JSON.stringify(now);

/**
 * Where a draft comment sits on the new version, as the person meant it, or `undefined` where the new
 * version can't hold it.
 *
 * - A quote is found by what it says, wherever it has moved to: in the part it was on while that
 *   part still holds it, else in the first part that does.
 * - A place in a part (lines, a spot, a moment, an image's region, a diagram's node) holds where the
 *   part is as it was in `before`, the content the comment was written on: in its place, or wherever
 *   that same part has moved to. The new version may still number those lines, or have that spot,
 *   with other things there. A diagram's node also holds while the diagram in its place still names
 *   it. Where `before` isn't known, the place can't be checked, and doesn't hold.
 * - A comment on a whole part follows that part where it only moved, and otherwise holds while the
 *   part in its place is still the same kind of part.
 *
 * A diagram's lines are counted, and the boxes it names taken, in its working source where people
 * edit it (`edited`, by block), as the server counts them in the reply's edited source.
 */
const heldAt = (
	on: Anchor,
	block: number,
	content: ReadonlyArray<Block>,
	before: ReadonlyArray<Block> | undefined,
	edited: Edited,
): Anchor | undefined => {
	const fits = (number: number): boolean => {
		const now = content[number - 1];

		return (
			now !== undefined && anchorProblem(now, { ...on, block: number }, edited(number)) === null
		);
	};

	const at = (number: number): Anchor | undefined =>
		fits(number) ? (number === block ? on : { ...on, block: number }) : undefined;

	const { quote, lines, point, time, region } = on;

	if (quote !== undefined) {
		if (fits(block)) {
			return on;
		}

		const found = content.findIndex((_, index) => fits(index + 1));

		return found === -1 ? undefined : at(found + 1);
	}

	const was = before?.[block - 1];
	const here = content[block - 1];

	// The part as it was, wherever it is now: in its place first.
	if (here !== undefined && unchanged(was, here)) {
		return at(block);
	}

	const moved = content.findIndex((each) => unchanged(was, each));

	if (moved !== -1) {
		return at(moved + 1);
	}

	if (region !== undefined && here?.type === "diagram") {
		return at(block);
	}

	if (lines === undefined && point === undefined && time === undefined && region === undefined) {
		return before === undefined || was?.type === here?.type ? at(block) : undefined;
	}

	return undefined;
};

/**
 * Where a draft comment sits on an ask's new version, or `undefined` where the new version can't hold
 * it. One on the agent's message always does, as a thread only grows; one on a part named by a word
 * (the title, the summary) does while what it is on is there, one on the whole of it while it reads
 * as it did in `before` (`headHolds`).
 */
const heldOn = (
	note: DraftNote,
	ask: Versioned,
	before: Shown | undefined,
	edited: Edited,
): On | undefined => {
	const { on } = note;
	const shown = shownOn(on);

	if (shown === undefined || !isNumber(shown.block)) {
		return onProblem(ask, on) === null && headHolds(on, before, ask.prompt) ? on : undefined;
	}

	return heldAt(
		shown,
		shown.block,
		contentOf(ask.prompt),
		before === undefined ? undefined : contentOf(before),
		edited,
	);
};

/** What a comment on a place in a part was on (`Fell`); `undefined` for one on the whole part. */
const fellFrom = ({ quote, lines, point, time, region }: Anchor): Fell | undefined => {
	if (quote !== undefined) {
		return "quote";
	}

	if (lines !== undefined) {
		return "lines";
	}

	if (point !== undefined) {
		return "spot";
	}

	return time !== undefined ? "moment" : region !== undefined ? "region" : undefined;
};

/**
 * Where an edit in place leaves a comment whose place in a part it took away: on the whole of the
 * part, while the part is still there, as a field with words or a block in its place, and marked
 * with what it was on (`fell`), for its card to say so. One whose part is gone is let go.
 */
const fallen = (note: DraftNote, ask: Versioned): DraftNote | undefined => {
	const shown = shownOn(note.on);

	if (shown === undefined) {
		return undefined;
	}

	const whole: Anchor = { block: shown.block };

	if (onProblem(ask, whole) !== null) {
		return undefined;
	}

	const fell = fellFrom(shown);

	return fell === undefined ? { ...note, on: whole } : { ...note, on: whole, fell };
};

/**
 * The draft as a new version can hold it: its version moved on, each note moved to where it sits on
 * the new content, and each the new content can't hold as the person meant it dropped (`heldOn`).
 * `before` is what the version the draft was written on showed, all of it, which the agent's turn that
 * replaced it keeps. The comment and the replies are kept: they are on the ask and its comments, which
 * every version has.
 *
 * An ask edited in place (`editedInPlace`), whose versions arrive as the person writes, never loses a
 * word of the draft to one: a comment whose place the edit took away falls to the whole of its part
 * (`fallen`), one on a whole part stays on it however the part reads now, and only one whose part is
 * gone is dropped.
 *
 * `edited` gives a diagram's working source on the new version, by block, where people edit it: a
 * comment's lines are counted there, as the source the person sees.
 */
export const keptOnVersion = (
	draft: ReviewDraft,
	ask: Versioned,
	before?: Shown,
	edited: Edited = noEdits,
): ReviewDraft => ({
	...draft,
	version: ask.version,
	notes: draft.notes.flatMap((note) => {
		const on = heldOn(note, ask, before, edited);

		if (on !== undefined) {
			return [on === note.on ? note : { ...note, on }];
		}

		const fell = editedInPlace(ask) ? fallen(note, ask) : undefined;

		return fell === undefined ? [] : [fell];
	}),
});

/** Whether a JSON value is a whole number, as a part's numbers are. */
const whole = (value: Json | undefined): value is number =>
	isNumber(value) && Number.isInteger(value);

/** A diagram's part as a draft kept it (the room's `Target` shape), or `undefined` for one this page can't read. */
const keptPart = (kept: Json | undefined): Part | undefined => {
	if (!isJsonObject(kept)) {
		return undefined;
	}

	const { kind, id, from, to, nth, row, column } = kept;

	switch (kind) {
		case "arrow":
			return isString(from) && isString(to) && whole(nth) ? { kind, from, to, nth } : undefined;
		case "row":
			return whole(nth) ? { kind, nth } : undefined;
		case "task":
			return isString(id) ? { kind, id } : undefined;
		case "cell":
			return whole(row) && isString(column) ? { kind, row, column } : undefined;
		default:
			return undefined;
	}
};

/** What a draft kept a comment's lines held by (`Held`), or `undefined` where it kept nothing it can read. */
const keptHeld = (kept: Json | undefined): Held | undefined => {
	if (!isJsonObject(kept) || !isString(kept.counted)) {
		return undefined;
	}

	const part = keptPart(kept.part);

	return part === undefined ? { counted: kept.counted } : { counted: kept.counted, part };
};

/** Whether a JSON value is an array, of JSON as all of it is. */
const isList = (value: Json | undefined): value is ReadonlyArray<Json> => Array.isArray(value);

/** An anchor on a message of the agent's as a draft kept it, or `undefined` for one this page can't read. */
const keptTurn = (turn: Json, quote: Json | undefined): On | undefined => {
	if (!isNumber(turn) || !Number.isInteger(turn) || turn < 1) {
		return undefined;
	}

	return quote === undefined ? { turn } : isString(quote) ? { turn, quote } : undefined;
};

/** An anchor as a draft kept it, or `undefined` for one this page can't read. */
const keptAnchor = (kept: Json | undefined): On | undefined => {
	if (!isJsonObject(kept)) {
		return undefined;
	}

	if (kept.turn !== undefined) {
		return keptTurn(kept.turn, kept.quote);
	}

	if (
		!isNamed(kept.block) &&
		(!isNumber(kept.block) || !Number.isInteger(kept.block) || kept.block < 1)
	) {
		return undefined;
	}

	const { quote, lines, region, point, time } = kept;

	if (quote !== undefined && !isString(quote)) {
		return undefined;
	}

	if (region !== undefined && !isString(region)) {
		return undefined;
	}

	if (time !== undefined && !isFiniteNumber(time)) {
		return undefined;
	}

	if (
		lines !== undefined &&
		!(
			isJsonObject(lines) &&
			isFiniteNumber(lines.start) &&
			isFiniteNumber(lines.end) &&
			(lines.side === undefined || lines.side === "old" || lines.side === "new")
		)
	) {
		return undefined;
	}

	if (
		point !== undefined &&
		!(isJsonObject(point) && isFiniteNumber(point.x) && isFiniteNumber(point.y))
	) {
		return undefined;
	}

	// SAFETY: `kept` holds an anchor's block, and its quote, region, time, lines and point where it
	// has them, each checked above as an anchor holds it, but for a lines' file, which this page only
	// ever keeps as a string.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- building the anchor from its checked fields would drop any other field it was kept with, which this keeps
	return kept as Anchor;
};

/**
 * A draft as it was kept, read as leniently as another version of this page may have left it: what
 * can't be read is left out, as is a comment with nothing written in it, a composer left open and
 * empty.
 */
const keptReview =
	(version: number) =>
	(kept: Json): ReviewDraft => {
		if (!isJsonObject(kept)) {
			return emptyAt(version);
		}

		const notes = (isList(kept.notes) ? kept.notes : []).flatMap((note): Array<DraftNote> => {
			if (!isJsonObject(note) || !isString(note.key) || !isString(note.text)) {
				return [];
			}

			const on = keptAnchor(note.on);
			const fell = FELL.find((each) => each === note.fell);
			const held = keptHeld(note.held);

			if (on === undefined || !hasWords(note.text)) {
				return [];
			}

			const kept: Types.Mutable<DraftNote> = { key: note.key, on, text: note.text };

			if (fell !== undefined) {
				kept.fell = fell;
			}

			if (held !== undefined) {
				kept.held = held;
			}

			return [kept];
		});

		const replies = (isList(kept.replies) ? kept.replies : []).flatMap((reply): Array<DraftReply> =>
			isJsonObject(reply) &&
			isString(reply.note) &&
			isString(reply.text) &&
			isBoolean(reply.resolved)
				? [{ note: reply.note, text: reply.text, resolved: reply.resolved }]
				: [],
		);

		return {
			version: isNumber(kept.version) && Number.isInteger(kept.version) ? kept.version : version,
			comment: isString(kept.comment) ? kept.comment : "",
			notes,
			replies,
		};
	};

/** Whether a draft note is on a block, rather than a part named by a word (the title) or an answer. */
const onBlock = (note: Pick<DraftNote, "on">): boolean => blockNumber(note.on) !== undefined;

/**
 * A key for a new draft note, after those the draft has: `d1`, `d2`; or, on anything but a block, `p1`,
 * `p2`, as those are kept apart (`useReviewDraft`), where a page that doesn't know them numbers without
 * them.
 */
const nextKey = (notes: ReadonlyArray<DraftNote>, on: On): string => {
	const prefix = onBlock({ on }) ? "d" : "p";

	const numbers = notes.map(({ key }) =>
		key.startsWith(prefix) ? Number(/^\d+$/.exec(key.slice(1))?.[0] ?? 0) : 0,
	);

	return `${prefix}${Math.max(0, ...numbers) + 1}`;
};

/** The draft with `note`'s reply set to `reply`, or left out once it says nothing and resolves nothing. */
const withReply = (draft: ReviewDraft, reply: DraftReply): ReviewDraft => {
	const replies = draft.replies.some((each) => each.note === reply.note)
		? draft.replies.map((each) => (each.note === reply.note ? reply : each))
		: [...draft.replies, reply];

	return {
		...draft,
		replies: replies.filter((each) => each.text !== "" || each.resolved),
	};
};

/** The draft as it is `now`, without what of it was `sent`: what was written since, or changed, stays. */
const lessDraft = (now: ReviewDraft, sent: ReviewDraft): ReviewDraft => ({
	version: now.version,
	comment: now.comment === sent.comment ? "" : now.comment,
	notes: now.notes.filter(
		({ key, text }) => !sent.notes.some((each) => each.key === key && each.text === text),
	),
	replies: now.replies.filter(
		({ note, text, resolved }) =>
			!sent.replies.some(
				(each) => each.note === note && each.text === text && each.resolved === resolved,
			),
	),
});

/** An ask's draft, and the moves that change it (`useReviewDraft`). */
export interface ReviewDrafting {
	readonly draft: ReviewDraft;
	readonly add: (on: On, held?: Held) => string;
	readonly write: (key: string, text: string) => void;
	readonly drop: (key: string) => void;
	readonly place: (key: string, on: On, held?: Held) => void;
	/** Each note as `carry` leaves it, the draft kept only where one changed: its lines carried with its part. */
	readonly carry: (carry: (note: DraftNote) => DraftNote) => void;
	readonly reply: (note: string, text: string) => void;
	readonly resolve: (note: string) => void;
	readonly comment: (text: string) => void;
	readonly clear: () => void;
	readonly dropped: ReadonlyArray<DraftNote>;
}

/**
 * What the person is writing on an ask that takes comments, kept in this browser (as its draft's part
 * `review`, the name a review's has always been kept by) until it is sent: a reload, or the agent's
 * next turn, loses none of it. When the agent sends a new version, the draft moves to it, less the
 * comments the new version can't hold (`keptOnVersion`).
 *
 * Its comments on anything but a block are kept as a part of their own (`reviewParts`): a page from
 * before they could be made reads the draft without them, and saves it whole, so kept within it they
 * would be lost at its next key.
 *
 * `add` starts a comment on a part of what the ask shows and gives its key, with what holds its lines
 * on a diagram (`Held`); `write` and `drop` change and remove it, and `place` moves it, as a pick of
 * lines runs on; `carry` moves any, as a diagram's source changes under them. `reply` writes on a comment already
 * sent, `resolve` resolves it or takes that back, and `comment` is the dock's box. `clear` lets go of
 * what was sent, once it has gone: what was written meanwhile stays. Several changes in one event build on each other. `dropped` is
 * what the moves to this version took away, for the person to be told, with their words: on an ask
 * edited in place, every move this visit.
 */
export const useReviewDraft = (ask: NotedAsk): ReviewDrafting => {
	const { version } = ask;
	const me = useMe();

	const [kept, keepBlocks, changeBlocks] = useDraft(
		useDraftKey(ask, "review"),
		keptReview(version),
		emptyAt(version),
	);

	const [parts, keepParts, changeParts] = useDraft(
		useDraftKey(ask, "reviewParts"),
		keptReview(version),
		emptyAt(version),
	);

	// The same draft while nothing it is made of changes: what is drawn from it is placed once for it.
	const draft = useMemo((): ReviewDraft => {
		const here = (part: ReviewDraft) =>
			part.version === ask.version
				? part
				: keptOnVersion(part, ask, shownAt(ask, part.version), (block) =>
						workingSourceOf(ask, block, me),
					);

		const blocks = here(kept);

		return { ...blocks, notes: [...blocks.notes, ...here(parts).notes] };
	}, [ask, kept, me, parts]);

	const keep = (next: ReviewDraft) => {
		keepBlocks({ ...next, notes: next.notes.filter(onBlock) });
		keepParts({ ...emptyAt(next.version), notes: next.notes.filter((note) => !onBlock(note)) });
	};

	// What the move to this version couldn't hold, the draft as it was then: kept for the visit, as an
	// ask edited in place moves on without being drawn afresh, and the move is kept in the browser at
	// once, so the next version's adds to it.
	const moving = kept.version !== version || parts.version !== version;
	const [droppedBefore, keepDropped] = useState<ReadonlyArray<DraftNote>>([]);

	const droppedNow = moving
		? [...kept.notes, ...parts.notes].filter(
				(note) =>
					!draft.notes.some((each) => each.key === note.key) &&
					!droppedBefore.some((each) => each.key === note.key),
			)
		: [];

	const dropped = droppedNow.length === 0 ? droppedBefore : [...droppedBefore, ...droppedNow];

	if (droppedNow.length > 0) {
		keepDropped(dropped);
	}

	// The draft as the latest change left it, so several changes in one event build on each other.
	const latest = useRef(draft);
	useLayoutEffect(() => {
		latest.current = draft;
	});
	// No dependency list: it runs after every render, for one that brings a new version.
	useEffect(() => {
		// A draft kept on an earlier version is kept as the new version holds it.
		if (moving) {
			keep(draft);
		}
	}, undefined);

	const change = (next: (was: ReviewDraft) => ReviewDraft) => {
		latest.current = next(latest.current);
		keep(latest.current);
	};

	return {
		draft,
		add: (on, held) => {
			const key = nextKey(latest.current.notes, on);

			const note: DraftNote =
				held === undefined ? { key, on, text: "" } : { key, on, text: "", held };

			change((was) => ({ ...was, notes: [...was.notes, note] }));

			return key;
		},
		write: (key, text) =>
			change((was) => ({
				...was,
				notes: was.notes.map((note) => (note.key === key ? { ...note, text } : note)),
			})),
		drop: (key) =>
			change((was) => ({ ...was, notes: was.notes.filter((note) => note.key !== key) })),
		place: (key, on, held) =>
			change((was) => ({
				...was,
				notes: was.notes.map((note) => {
					if (note.key !== key) {
						return note;
					}

					const { held: _was, ...rest } = note;

					return held === undefined ? { ...rest, on } : { ...rest, on, held };
				}),
			})),
		carry: (carry) => {
			const was = latest.current;
			const notes = was.notes.map(carry);

			if (notes.some((note, at) => note !== was.notes[at])) {
				change(() => ({ ...was, notes }));
			}
		},
		reply: (note, text) =>
			change((was) =>
				withReply(was, {
					note,
					text,
					resolved: was.replies.find((each) => each.note === note)?.resolved ?? false,
				}),
			),
		resolve: (note) =>
			change((was) => {
				const reply = was.replies.find((each) => each.note === note);

				return withReply(was, {
					note,
					text: reply?.text ?? "",
					resolved: reply?.resolved !== true,
				});
			}),
		comment: (text) => change((was) => ({ ...was, comment: text })),
		clear: () => {
			changeBlocks((now) => lessDraft(now, kept));
			changeParts((now) => lessDraft(now, parts));
		},
		dropped,
	};
};
