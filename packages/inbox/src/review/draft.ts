import { anchorProblem, hasWords } from "@loopbacktools/client";
import type { Anchor, Approved, Block, ChangesRequested, ReviewAsk } from "@loopbacktools/client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { draftKey, useDraft } from "../drafts.ts";
import type { Json, JsonObject } from "../json.ts";
import { contentAt } from "./rounds.ts";
import type { Mutable } from "../mutable.ts";

/** A comment the person is writing on part of a review, not yet sent. `key` is this draft's own. */
export interface DraftNote {
	readonly key: string;
	readonly on: Anchor;
	readonly text: string;
}

/** What the person is writing on a comment already sent, or that they resolve it. */
export interface DraftReply {
	/** The comment's note id: `n2`. */
	readonly note: string;
	readonly text: string;
	readonly resolved: boolean;
}

/**
 * Everything the person has written on a review and not yet sent: the version they wrote it on, a
 * comment on the whole review (the dock's box), their new comments, and their replies.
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

/**
 * The verdict the draft makes with `outcome`: its comment, its notes and, asking for changes, its
 * replies, each with its words trimmed, and every part with nothing in it left out (a reply goes
 * with words or resolved, or not at all). An approval carries no replies: it closes the review, and
 * every comment with it.
 */
export function verdictOf(draft: ReviewDraft, outcome: "approved"): Approved;
export function verdictOf(draft: ReviewDraft, outcome: "changes_requested"): ChangesRequested;
export function verdictOf(
	draft: ReviewDraft,
	outcome: "approved" | "changes_requested",
): Approved | ChangesRequested;
export function verdictOf(
	draft: ReviewDraft,
	outcome: "approved" | "changes_requested",
): Approved | ChangesRequested {
	const comment = draft.comment.trim();

	const notes = draft.notes
		.filter((note) => hasWords(note.text))
		.map((note) => ({ on: note.on, text: note.text.trim() }));

	const said: Mutable<Pick<Approved, "version" | "comment" | "notes">> = { version: draft.version };

	if (comment !== "") {
		said.comment = comment;
	}

	if (notes.length !== 0) {
		said.notes = notes;
	}

	if (outcome === "approved") {
		return { outcome, ...said };
	}

	const replies = draft.replies.flatMap((reply) => {
		const text = reply.text.trim();

		if (text === "" && !reply.resolved) {
			return [];
		}

		const kept: Mutable<NonNullable<ChangesRequested["replies"]>[number]> = { note: reply.note };

		if (text !== "") {
			kept.text = text;
		}

		if (reply.resolved) {
			kept.resolved = true;
		}

		return [kept];
	});

	const verdict: Mutable<ChangesRequested> = { outcome, ...said };

	if (replies.length !== 0) {
		verdict.replies = replies;
	}

	return verdict;
}

/** "n1", "n1 and n2", "n1, n2 and n3". */
const listed = (ids: ReadonlyArray<string>): string =>
	ids.length <= 1 ? (ids[0] ?? "") : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1) ?? ""}`;

/**
 * Why approving would lose something: a reply with words, which only a request for changes carries,
 * named as the dock names that move (`changes`: "Request changes" on a review, "Keep planning" on a
 * plan). Resolving goes without saying on an approval, which settles every comment.
 */
export const approvalProblem = (draft: ReviewDraft, changes: string): string | null => {
	const worded = draft.replies.filter((reply) => hasWords(reply.text)).map((reply) => reply.note);

	if (worded.length === 0) {
		return null;
	}

	return worded.length === 1
		? `Your reply on ${listed(worded)} goes with ${changes}.`
		: `Your replies on ${listed(worded)} go with ${changes}.`;
};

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
 */
const heldAt = (
	note: DraftNote,
	content: ReadonlyArray<Block>,
	before?: ReadonlyArray<Block>,
): Anchor | undefined => {
	const fits = (block: number): boolean => {
		const now = content[block - 1];

		return now !== undefined && anchorProblem(now, { ...note.on, block }) === null;
	};

	const at = (block: number): Anchor | undefined =>
		fits(block) ? (block === note.on.block ? note.on : { ...note.on, block }) : undefined;

	const { quote, lines, point, time, region } = note.on;

	if (quote !== undefined) {
		if (fits(note.on.block)) {
			return note.on;
		}

		const found = content.findIndex((_, index) => fits(index + 1));

		return found === -1 ? undefined : at(found + 1);
	}

	const was = before?.[note.on.block - 1];
	const here = content[note.on.block - 1];

	// The part as it was, wherever it is now: in its place first.
	if (here !== undefined && unchanged(was, here)) {
		return at(note.on.block);
	}

	const moved = content.findIndex((block) => unchanged(was, block));

	if (moved !== -1) {
		return at(moved + 1);
	}

	if (region !== undefined && here?.type === "diagram") {
		return at(note.on.block);
	}

	if (lines === undefined && point === undefined && time === undefined && region === undefined) {
		return before === undefined || was?.type === here?.type ? at(note.on.block) : undefined;
	}

	return undefined;
};

/**
 * The draft as a new version can hold it: its version moved on, each note moved to where it sits on
 * the new content, and each the new content can't hold as the person meant it dropped (`heldAt`).
 * `before` is what the version the draft was written on showed, which the agent's turn that replaced
 * it keeps. The comment and the replies are kept: they are on the review and its comments, which
 * every version has.
 */
export const keptOnVersion = (
	draft: ReviewDraft,
	version: number,
	content: ReadonlyArray<Block>,
	before?: ReadonlyArray<Block>,
): ReviewDraft => ({
	...draft,
	version,
	notes: draft.notes.flatMap((note) => {
		const on = heldAt(note, content, before);

		return on === undefined ? [] : [on === note.on ? note : { ...note, on }];
	}),
});

const isRecord = (value: Json | undefined): value is JsonObject =>
	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- it reads what an earlier page kept, a field at a time, keeping what it can: a schema would refuse what this keeps
	typeof value === "object" && value !== null && !Array.isArray(value);

const isNumber = (value: Json | undefined): value is number =>
	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- it reads what an earlier page kept, a field at a time, keeping what it can: a schema would refuse what this keeps
	typeof value === "number" && Number.isFinite(value);

/** An anchor as a draft kept it, or `undefined` for one this page can't read. */
const keptAnchor = (kept: Json | undefined): Anchor | undefined => {
	if (!isRecord(kept) || !Number.isInteger(kept.block) || (kept.block as number) < 1) {
		return undefined;
	}

	const { quote, lines, region, point, time } = kept;

	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- it reads what an earlier page kept, a field at a time, keeping what it can: a schema would refuse what this keeps
	if (quote !== undefined && typeof quote !== "string") {
		return undefined;
	}

	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- it reads what an earlier page kept, a field at a time, keeping what it can: a schema would refuse what this keeps
	if (region !== undefined && typeof region !== "string") {
		return undefined;
	}

	if (time !== undefined && !isNumber(time)) {
		return undefined;
	}

	if (
		lines !== undefined &&
		!(
			isRecord(lines) &&
			isNumber(lines.start) &&
			isNumber(lines.end) &&
			(lines.side === undefined || lines.side === "old" || lines.side === "new")
		)
	) {
		return undefined;
	}

	if (point !== undefined && !(isRecord(point) && isNumber(point.x) && isNumber(point.y))) {
		return undefined;
	}

	return kept as Anchor;
};

/**
 * A review's draft as it was kept, read as leniently as another version of this page may have left
 * it: what can't be read is left out, as is a comment with nothing written in it, a composer left
 * open and empty.
 */
const keptReview =
	(version: number) =>
	(kept: Json): ReviewDraft => {
		if (!isRecord(kept)) {
			return emptyAt(version);
		}

		const notes = (Array.isArray(kept.notes) ? (kept.notes as ReadonlyArray<Json>) : []).flatMap(
			(note): Array<DraftNote> => {
				// oxlint-disable-next-line anti-slop/no-runtime-typeof -- it reads what an earlier page kept, a field at a time, keeping what it can: a schema would refuse what this keeps
				if (!isRecord(note) || typeof note.key !== "string" || typeof note.text !== "string") {
					return [];
				}

				const on = keptAnchor(note.on);

				return on === undefined || !hasWords(note.text)
					? []
					: [{ key: note.key, on, text: note.text }];
			},
		);

		const replies = (
			Array.isArray(kept.replies) ? (kept.replies as ReadonlyArray<Json>) : []
		).flatMap((reply): Array<DraftReply> =>
			isRecord(reply) &&
			// oxlint-disable-next-line anti-slop/no-runtime-typeof -- it reads what an earlier page kept, a field at a time, keeping what it can: a schema would refuse what this keeps
			typeof reply.note === "string" &&
			// oxlint-disable-next-line anti-slop/no-runtime-typeof -- it reads what an earlier page kept, a field at a time, keeping what it can: a schema would refuse what this keeps
			typeof reply.text === "string" &&
			// oxlint-disable-next-line anti-slop/no-runtime-typeof -- it reads what an earlier page kept, a field at a time, keeping what it can: a schema would refuse what this keeps
			typeof reply.resolved === "boolean"
				? [{ note: reply.note, text: reply.text, resolved: reply.resolved }]
				: [],
		);

		return {
			version: Number.isInteger(kept.version) ? (kept.version as number) : version,
			// oxlint-disable-next-line anti-slop/no-runtime-typeof -- it reads what an earlier page kept, a field at a time, keeping what it can: a schema would refuse what this keeps
			comment: typeof kept.comment === "string" ? kept.comment : "",
			notes,
			replies,
		};
	};

/** A key for a new draft note, after those the draft has: `d1`, `d2`. */
const nextKey = (notes: ReadonlyArray<DraftNote>): string =>
	`d${notes.reduce((most, note) => Math.max(most, Number(/^d(\d+)$/.exec(note.key)?.[1] ?? 0)), 0) + 1}`;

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

/** A review's draft, and the moves that change it (`useReviewDraft`). */
export interface ReviewDrafting {
	readonly draft: ReviewDraft;
	readonly add: (on: Anchor) => string;
	readonly write: (key: string, text: string) => void;
	readonly drop: (key: string) => void;
	readonly place: (key: string, on: Anchor) => void;
	readonly reply: (note: string, text: string) => void;
	readonly resolve: (note: string) => void;
	readonly comment: (text: string) => void;
	readonly clear: () => void;
	readonly dropped: ReadonlyArray<DraftNote>;
}

/**
 * What the person is writing on a review, kept in this browser (as its draft's part `review`) until
 * it is sent: a reload, or the agent's next turn, loses none of it. When the agent sends a new
 * version, the draft moves to it, less the comments the new version can't hold (`keptOnVersion`).
 *
 * `add` starts a comment on a part of the review and gives its key; `write` and `drop` change and
 * remove it, and `place` moves it, as a pick of lines runs on. `reply` writes on a comment already
 * sent, `resolve` resolves it or takes that back, and `comment` is the dock's box. `clear` lets go of
 * everything, once it has been sent. Several changes in one event build on each other. `dropped` is
 * what the move to this version took away, for the person to be told, with their words.
 */
export const useReviewDraft = (ask: ReviewAsk): ReviewDrafting => {
	const { version } = ask;
	const [kept, keep] = useDraft(draftKey(ask, "review"), keptReview(version), emptyAt(version));

	const draft =
		kept.version === version
			? kept
			: keptOnVersion(kept, version, ask.prompt.content, contentAt(ask, kept.version));

	// What this version couldn't hold, as the draft was when it arrived: the view is drawn afresh for
	// each version, and the move is kept in the browser at once.
	const [dropped] = useState(() =>
		kept.notes.filter((note) => !draft.notes.some((each) => each.key === note.key)),
	);

	// The draft as the latest change left it, so several changes in one event build on each other.
	const latest = useRef(draft);
	useLayoutEffect(() => {
		latest.current = draft;
	});
	// No dependency list: it runs after every render, for one that brings a new version.
	useEffect(() => {
		// A draft kept on an earlier version is kept as the new version holds it.
		if (kept.version !== version) {
			keep(draft);
		}
	}, undefined);

	const change = (next: (was: ReviewDraft) => ReviewDraft) => {
		latest.current = next(latest.current);
		keep(latest.current);
	};

	return {
		draft,
		add: (on) => {
			const key = nextKey(latest.current.notes);
			change((was) => ({ ...was, notes: [...was.notes, { key, on, text: "" }] }));

			return key;
		},
		write: (key, text) =>
			change((was) => ({
				...was,
				notes: was.notes.map((note) => (note.key === key ? { ...note, text } : note)),
			})),
		drop: (key) =>
			change((was) => ({ ...was, notes: was.notes.filter((note) => note.key !== key) })),
		place: (key, on) =>
			change((was) => ({
				...was,
				notes: was.notes.map((note) => (note.key === key ? { ...note, on } : note)),
			})),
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
		clear: () => change(() => emptyAt(version)),
		dropped,
	};
};
