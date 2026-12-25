import { bytesOf, MAX_ASK_BYTES } from "@loopbacktools/client";
import type {
	Answered,
	Approved,
	ChangesRequested,
	EditedDiagram,
	FollowUp,
	Read,
	ReplyBody,
} from "@loopbacktools/client";
import { useState } from "react";
import type { RefObject } from "react";
import { useSend } from "../send.ts";
import { askedOf, draftedOf } from "./draft.ts";
import type { ReviewDrafting } from "./draft.ts";
import type { NotedAsk } from "./place.ts";

/**
 * A reply that carries what the person drafted on an ask's parts, its new notes and its replies on
 * notes sent: a verdict on a review or a plan, a read of an update, an answer to a question, or a
 * question back on any of them.
 */
export type NotedReply = Approved | ChangesRequested | Read | Answered | FollowUp;

/**
 * A reply carrying the draft, as a reply's body is written: its notes, its replies, a verdict's, a
 * read's or a question back's edited diagrams, and an answer's answers and their choices, in lists of
 * their own.
 */
export const bodyOf = (reply: NotedReply): ReplyBody => {
	const { notes, replies, ...rest } = reply;

	const listed = {
		...(notes === undefined ? undefined : { notes: [...notes] }),
		...(replies === undefined ? undefined : { replies: [...replies] }),
	};

	if (rest.outcome === "answered") {
		return {
			...rest,
			answers: rest.answers.map((answer) => ({ ...answer, selected: [...answer.selected] })),
			...listed,
		};
	}

	// A verdict's, a question back's or an update's read: each carries its edited diagrams in a list
	// of its own.
	const { diagrams, ...sent } = rest;

	return {
		...sent,
		...(diagrams === undefined ? undefined : { diagrams: [...diagrams] }),
		...listed,
	};
};

/**
 * How large the largest of `replies` is as each is sent, where it is larger than a reply may be, as
 * the core measures a reply (`checkReplySize`: its body as JSON, UTF-8, against `MAX_ASK_BYTES`), so no
 * move sends what the server refuses; `null` where every one fits.
 */
export const oversize = (replies: ReadonlyArray<NotedReply>): number | null => {
	const bytes = Math.max(...replies.map((reply) => bytesOf(bodyOf(reply))));

	return bytes > MAX_ASK_BYTES ? bytes : null;
};

/**
 * What a review's dock says, in place of its hint, while the reply its edited diagrams go with is
 * `bytes` long, more than a reply may be: its KiB rounded up, as the server rounds them. When the
 * person's own words are part of it (`commented`: the box's, or a comment or reply drafted), it
 * offers shortening them as well as undoing edits.
 */
export const sizeWarning = (bytes: number, commented: boolean): string =>
	`With the edited diagrams this reply is ${Math.ceil(bytes / 1024)} KiB, and a reply holds at most ${MAX_ASK_BYTES / 1024} KiB. ${commented ? "Shorten your comment or undo some edits" : "Undo some edits"} to send it.`;

/**
 * A review's edited diagrams, as its dock sends them (`useEdits`): those edited now, and how many
 * edits are in them, everyone's; and `settle`, which waits for the tab's own edits to be the room's
 * and gives the diagrams then.
 */
export interface Edits {
	readonly diagrams: ReadonlyArray<EditedDiagram>;
	readonly count: number;
	readonly settle: () => Promise<ReadonlyArray<EditedDiagram>>;
}

/** No diagrams: what every reply but a review's carries. */
const NO_DIAGRAMS: ReadonlyArray<EditedDiagram> = [];

/** Whether `reply`, built with `diagrams`, carries edited diagrams and is too large to send. */
const tooLarge = (reply: NotedReply, diagrams: ReadonlyArray<EditedDiagram>): boolean =>
	diagrams.length > 0 && oversize([reply]) !== null;

/**
 * The moves of a dock whose reply carries what is drafted on an ask's parts, whatever the reply is: a
 * review's verdict, a plan's, an update's read, a question's answers, or a question back. `words`
 * are the dock's box's. Each reply is checked before it goes (`problem`), and what stops it is the
 * dock's error for as long as the draft and the box are as they were. `notes` is how many new
 * comments are drafted, `count` how many comments and replies, and `drafted` says whether there is
 * any of these or words in the box. `send` sends a reply the kind builds from the draft (`draftedOf`),
 * under the key its move is known by; `askBack` sends the draft as a question back, the box's words
 * its question (`askedOf`), or with nothing drafted goes to the box. Each resolves to whether its
 * reply went, and once one went the draft is let go: what the kind keeps beside it, as a box's words
 * kept apart, is its own to let go.
 *
 * A review's dock gives its edited diagrams (`edits`), and each reply is built with them. One that
 * can't go as they stand is refused at once; any other waits, its move busy, for the tab's own edits
 * to be the room's (`settle`, at most 2 seconds), and is built again with the diagrams then and checked
 * again before it goes. An edit is something to ask back on, as words or a comment are.
 *
 * A reply carrying edited diagrams that is larger than a reply may be (`oversize`) never goes, before
 * the wait or after it, as when a peer's edit grew it while it settled: the dock measures the same
 * diagrams as they arrive and says why in place of its hint (`sizeWarning`), its moves held until
 * edits are undone, so it is said there, once, and lifts as the edits do.
 */
export const useDraftedReply = <R extends NotedReply>(
	{
		ask,
		draft,
		onReplied,
	}: {
		readonly ask: NotedAsk;
		readonly draft: ReviewDrafting;
		readonly onReplied: () => void;
	},
	{
		box,
		words,
		problem,
		edits,
	}: {
		/** The dock's box, which Ask back takes the person to while nothing is drafted. */
		readonly box: RefObject<HTMLTextAreaElement | null>;
		/** What the box holds. */
		readonly words: string;
		/** Why a reply can't go as it is, or `null` where it can. */
		readonly problem: (reply: R | FollowUp) => string | null;
		/** A review's edited diagrams, which its verdicts and its question back carry. */
		readonly edits?: Edits | undefined;
	},
) => {
	// Why the last reply the person tried can't go is said for as long as what they wrote is as it was.
	const { sending, error, send, refuse, may } = useSend(
		ask,
		onReplied,
		JSON.stringify([draft.draft, words]),
	);

	// The move waiting for the tab's edits to be the room's, before it is sent.
	const [settling, setSettling] = useState<string | null>(null);
	const drafted = draftedOf(draft.draft);
	const notes = drafted.notes?.length ?? 0;
	const count = notes + (drafted.replies?.length ?? 0);
	const said = words.trim();
	const moving = settling ?? sending;

	const go = async (
		build: (diagrams: ReadonlyArray<EditedDiagram>) => R | FollowUp,
		as: string | undefined,
	): Promise<boolean> => {
		const shown = edits?.diagrams ?? NO_DIAGRAMS;
		const now = build(shown);
		const key = as ?? now.outcome;

		if (tooLarge(now, shown)) {
			return false;
		}

		const stopped = problem(now);

		if (stopped !== null) {
			refuse(stopped);

			return false;
		}

		// Asked as the move is pressed, before the wait for the edits, and of what they left as it goes.
		if (!may(bodyOf(now))) {
			return false;
		}

		let reply = now;

		if (edits !== undefined) {
			setSettling(key);
			const diagrams = await edits.settle();
			setSettling(null);
			reply = build(diagrams);

			if (tooLarge(reply, diagrams)) {
				return false;
			}

			const then = problem(reply);

			if (then !== null) {
				refuse(then);

				return false;
			}
		}

		const went = await send(key, bodyOf(reply), true);

		if (went) {
			draft.clear();
		}

		return went;
	};

	return {
		sending: moving,
		busy: moving !== null,
		error,
		notes,
		count,
		drafted: count > 0 || said !== "",
		/** The box's words, trimmed; `undefined` while it has none. */
		comment: said === "" ? undefined : said,
		/** Sends the reply `build` makes with the diagrams edited, under `as`, or its outcome. */
		send: (build: (diagrams: ReadonlyArray<EditedDiagram>) => R, as?: string) => go(build, as),
		askBack: async (): Promise<boolean> => {
			if (count === 0 && said === "" && (edits?.count ?? 0) === 0) {
				box.current?.focus();

				return false;
			}

			return go((diagrams) => askedOf(drafted, words, diagrams), "ask");
		},
		dismiss: async (): Promise<boolean> => {
			const went = await send("dismiss", { outcome: "dismissed" });

			if (went) {
				draft.clear();
			}

			return went;
		},
	};
};
