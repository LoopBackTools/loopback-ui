import type {
	Answered,
	Approved,
	ChangesRequested,
	FollowUp,
	Read,
	ReplyBody,
} from "@loopbacktools/client";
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
 * A reply carrying the draft, as a reply's body is written: its notes, its replies, a verdict's or a
 * question back's edited diagrams, and an answer's answers and their choices, in lists of their own.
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

	if (rest.outcome === "read") {
		return { ...rest, ...listed };
	}

	const { diagrams, ...verdict } = rest;

	return {
		...verdict,
		...(diagrams === undefined ? undefined : { diagrams: [...diagrams] }),
		...listed,
	};
};

/**
 * The moves of a dock whose reply carries what is drafted on an ask's parts, whatever the reply is: a
 * review's verdict, a plan's, an update's read, a question's answers, or a question back. `words`
 * are the dock's box's. Each reply is checked before it goes (`problem`), and what stops it is the
 * dock's error for as long as the draft and the box are as they were. `notes` is how many new
 * comments are drafted, `count` how many comments and replies, and `drafted` says whether there is
 * any of these or words in the box. `send` sends a reply the kind built from the draft (`draftedOf`),
 * under the key its move is known by; `askBack` sends the draft as a question back, the box's words
 * its question (`askedOf`), or with nothing drafted goes to the box. Each resolves to whether its
 * reply went, and once one went the draft is let go: what the kind keeps beside it, as a box's words
 * kept apart, is its own to let go.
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
	}: {
		/** The dock's box, which Ask back takes the person to while nothing is drafted. */
		readonly box: RefObject<HTMLTextAreaElement | null>;
		/** What the box holds. */
		readonly words: string;
		/** Why a reply can't go as it is, or `null` where it can. */
		readonly problem: (reply: R | FollowUp) => string | null;
	},
) => {
	// Why the last reply the person tried can't go is said for as long as what they wrote is as it was.
	const { sending, error, send, refuse } = useSend(
		ask,
		onReplied,
		JSON.stringify([draft.draft, words]),
	);

	const drafted = draftedOf(draft.draft);
	const notes = drafted.notes?.length ?? 0;
	const count = notes + (drafted.replies?.length ?? 0);
	const said = words.trim();

	const go = async (reply: R | FollowUp, as: string): Promise<boolean> => {
		const stopped = problem(reply);

		if (stopped !== null) {
			refuse(stopped);

			return false;
		}

		const went = await send(as, bodyOf(reply));

		if (went) {
			draft.clear();
		}

		return went;
	};

	return {
		sending,
		busy: sending !== null,
		error,
		notes,
		count,
		drafted: count > 0 || said !== "",
		/** The box's words, trimmed; `undefined` while it has none. */
		comment: said === "" ? undefined : said,
		send: (reply: R, as: string = reply.outcome) => go(reply, as),
		askBack: async (): Promise<boolean> => {
			if (count === 0 && said === "") {
				box.current?.focus();

				return false;
			}

			return go(askedOf(drafted, words), "ask");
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
