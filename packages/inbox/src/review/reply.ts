import type { Approved, ChangesRequested, FollowUp, ReplyBody } from "@loopbacktools/client";
import type { RefObject } from "react";
import type { Types } from "effect";
import { useSend } from "../send.ts";
import { draftedOf, verdictOf } from "./draft.ts";
import type { ReviewDrafting } from "./draft.ts";
import type { NotedAsk } from "./place.ts";

/**
 * A reply that carries what the person drafted on an ask's parts, its new notes and its replies on
 * notes sent: a verdict on a review or a plan, or a question back on any ask that takes notes.
 */
export type NotedReply = Approved | ChangesRequested | FollowUp;

/** A reply carrying the draft, as a reply's body is written: its notes and replies in lists of their own. */
export const bodyOf = (reply: NotedReply): ReplyBody => {
	const { notes, replies, ...rest } = reply;

	const body: Types.Mutable<Extract<ReplyBody, { readonly outcome: NotedReply["outcome"] }>> = {
		...rest,
	};

	if (notes !== undefined) {
		body.notes = [...notes];
	}

	if (replies !== undefined) {
		body.replies = [...replies];
	}

	return body;
};

/**
 * The moves of a dock whose reply carries what is drafted on an ask's parts, whatever the reply is: a
 * review's verdict, a plan's, or a question back. Each reply is checked before it goes (`problem`),
 * and what stops it is the dock's error for as long as the draft is as it was. `notes` is how many new
 * comments are drafted, `count` how many comments and replies, and `drafted` says whether there is
 * any of these or words in the box, which are `comment`. `send` sends a reply the kind built from the
 * draft (`draftedOf`, `verdictOf`), under the key its move is known by; `askBack` sends the same as a
 * question back, with the box's words as its question, or with nothing drafted goes to the box. After
 * a move that went, the draft is let go.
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
		problem,
	}: {
		/** The dock's box, which Ask back takes the person to while nothing is drafted. */
		readonly box: RefObject<HTMLTextAreaElement | null>;
		/** Why a reply can't go as it is, or `null` where it can. */
		readonly problem: (reply: R | FollowUp) => string | null;
	},
) => {
	// Why the last reply the person tried can't go is said for as long as the draft is as it was then.
	const { sending, error, send, refuse } = useSend(ask, onReplied, JSON.stringify(draft.draft));
	const drafted = draftedOf(draft.draft);
	const notes = drafted.notes?.length ?? 0;
	const count = notes + (drafted.replies?.length ?? 0);

	const go = (reply: R | FollowUp, as: string) => {
		const stopped = problem(reply);

		if (stopped !== null) {
			refuse(stopped);

			return;
		}

		void send(as, bodyOf(reply)).then((went) => {
			if (went) {
				draft.clear();
			}
		});
	};

	return {
		sending,
		busy: sending !== null,
		error,
		notes,
		count,
		drafted: count > 0 || drafted.comment !== undefined,
		comment: drafted.comment,
		send: (reply: R, as: string = reply.outcome) => go(reply, as),
		askBack: () => {
			if (count === 0 && drafted.comment === undefined) {
				box.current?.focus();

				return;
			}

			go(verdictOf(draft.draft, "follow_up"), "ask");
		},
		dismiss: () =>
			void send("dismiss", { outcome: "dismissed" }).then((went) => {
				if (went) {
					draft.clear();
				}
			}),
	};
};
