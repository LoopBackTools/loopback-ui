import {
	agentWords,
	allowsCall,
	askKey,
	hasWords,
	isSnoozed,
	listNotes,
	toolCallParts,
} from "@loopbacktools/client";
import type {
	Actor,
	Ask,
	AskRef,
	InboxState,
	PermissionRequest,
	QuestionAsk,
	Reply,
	ReviewAsk,
	UnknownAsk,
} from "@loopbacktools/client";
import type { Types } from "effect";

/** An ask of a kind this page knows how to draw. */
export type KnownAsk = Exclude<Ask, UnknownAsk>;

/**
 * The one key an ask goes by in the inbox: in lists, selections, React keys, drafts and
 * notifications. The contract's, by its owner and id, as two people's asks can share an id.
 */
export { askKey };

/** An ask as the inbox names it to its host and to Loopback: its owner and id, and nothing else of it. */
export const refOf = (ask: AskRef): AskRef => ({ id: ask.id, owner: ask.owner });

/**
 * Whether the agent's new versions of an ask are edits of it, drawn in place as they arrive rather
 * than as a new turn: an update's, which a live update has many of. Anything the person has open
 * on it, a draft comment being written among it, stays open through them.
 */
export const editedInPlace = (ask: Pick<KnownAsk, "kind">): boolean => ask.kind === "update";

/**
 * How many turns an ask has taken: every entry of its thread, each a move of the person's or the
 * agent's, a new version included, but the edits of an ask edited in place (`editedInPlace`).
 */
export const turnsOf = (ask: KnownAsk): number =>
	editedInPlace(ask)
		? ask.thread.filter((entry) => !(entry.author === "agent" && entry.replaced !== undefined))
				.length
		: ask.thread.length;

/** The turn an ask is at, by its key: its view is drawn afresh for each. */
export const turnOf = (ask: KnownAsk): string => `${askKey(ask)}:${turnsOf(ask)}`;

/**
 * What an ask is called in a list or a notification. A question ask with one question by that
 * question; one with several by their headers, listed, when each has one ("Database, Region and
 * Checks"), or else by its first question; every other ask by its title.
 */
export const headline = (ask: Ask): string => {
	switch (ask.kind) {
		case "question": {
			const { questions } = ask.prompt;

			const headers = questions.flatMap((question) =>
				question.header === undefined ? [] : [question.header],
			);

			return questions.length > 1 && headers.length === questions.length
				? listNotes(headers)
				: (questions[0]?.question ?? "");
		}

		case "unknown":
			return "A thread this page can't show";
		default:
			return ask.prompt.title;
	}
};

/**
 * Whether an ask only tells its owner of something no one hears them on: an update they can't ask back
 * on, as an auto-mode block's, where someone an update is shared with may not for other reasons.
 */
const isNotice = (ask: Ask): boolean =>
	ask.kind === "update" &&
	ask.status !== "closed" &&
	!ask.permissions.askBack &&
	ask.permissions.dismiss;

/**
 * Whether an ask is the person's to answer at `now`, in ms: their move, and not one they snoozed,
 * until it wakes, an update among them, but not one that only tells them something (`isNotice`). Of
 * the asks they may answer (`needsMe`), what Your turn lists, the tab counts and notifies of, and the
 * inbox opens by itself.
 */
export const needsYou = (ask: Ask, now: number): boolean =>
	ask.status === "awaiting_human" && !isSnoozed(ask, now) && !isNotice(ask);

/** The inbox's open and recent asks, in the list's sections, each in the inbox's own order. */
export interface Sections {
	/** The person's to answer: Your turn. */
	readonly yours: ReadonlyArray<Ask>;
	/** Shared with the person to see and ask back only, so it waits on someone else: Waiting on others. */
	readonly others: ReadonlyArray<Ask>;
	/** Those with the agent: Waiting on the agent. */
	readonly theirs: ReadonlyArray<Ask>;
	/** Those the person snoozed, until each wakes. */
	readonly snoozed: ReadonlyArray<Ask>;
	/** Closed asks, after those that only tell the person something, which wait in the open list unread. */
	readonly recent: ReadonlyArray<Ask>;
}

/**
 * Whether an ask needs this person: it needs someone, and they may answer it. An ask shared with them
 * to see only never does, whatever `needsYou` says. The server stamps `decide` for the reader, always
 * true for their own asks; an ask that says nothing of it (one this page can't read) is not theirs to
 * answer.
 */
export const needsMe = (ask: Ask, now: number): boolean =>
	needsYou(ask, now) && ask.permissions?.decide === true;

/**
 * Whether an ask waits on someone else: it needs a person, and this one may not answer it, as one
 * shared with them to see and ask back. What Waiting on others lists, and what its row and the rail
 * say the ask waits for (`ownerOf`), never that an agent waits on the person reading.
 */
export const waitsOnOthers = (ask: Ask): boolean =>
	ask.status === "awaiting_human" && ask.permissions?.decide !== true;

/** Whose answer an ask shared with the person waits for: its owner's, by name, or "the owner". */
export const ownerOf = (ask: Ask): string => ask.raisedBy?.name ?? "the owner";

export const sectionsOf = (inbox: InboxState, now: number): Sections => {
	const awake = inbox.open.filter((ask) => !isSnoozed(ask, now));

	return {
		yours: awake.filter((ask) => needsMe(ask, now)),
		others: awake.filter(waitsOnOthers),
		theirs: awake.filter((ask) => ask.status === "awaiting_agent"),
		snoozed: inbox.open.filter((ask) => isSnoozed(ask, now)),
		recent: [...awake.filter(isNotice), ...inbox.recent],
	};
};

/**
 * Whether a question is a permission prompt the Loopback plugin's hook opened, carrying the tool call
 * it is about. One whose call didn't fit the server's ask limit opens without it, its context still
 * holding the call whole, and is drawn as the question it is.
 */
export const isPermission = (
	ask: Ask,
): ask is QuestionAsk & { readonly permission: PermissionRequest } =>
	ask.kind === "question" && ask.permission !== undefined;

/**
 * What the agent says a permission prompt's call is for, as the inbox draws it beside the question
 * (`agentWords`): a Bash call's description, on one line, with nothing in it that draws nothing.
 * `undefined` for any other ask, and for a call that says nothing: the question is the call's own.
 */
export const agentSaid = (ask: Ask): string | undefined =>
	isPermission(ask) ? agentWords(toolCallParts(ask.permission).description) : undefined;

/** How an ask closed, in a word. */
export type Outcome =
	| "Answered"
	| "Approved"
	| "Allowed"
	| "Denied"
	| "Done"
	| "Read"
	| "Dismissed"
	| "Closed";

/**
 * How a closed ask ended, in a word: by the person's last reply, or "Closed" when the agent closed it.
 * A permission prompt answered says which way: "Allowed" where Allow was picked, as only that allows
 * the call, and "Denied" otherwise. `null` while it is open.
 */
export const outcomeOf = (ask: Ask): Outcome | null => {
	if (ask.status !== "closed") {
		return null;
	}

	const last = ask.kind === "unknown" ? undefined : ask.thread.at(-1);

	if (last?.author !== "human") {
		return "Closed";
	}

	switch (last.reply.outcome) {
		case "answered":
			if (isPermission(ask)) {
				return allowsCall(last.reply) ? "Allowed" : "Denied";
			}

			return "Answered";
		case "approved":
			return "Approved";
		case "done":
			return "Done";
		case "read":
			return "Read";
		case "dismissed":
			return "Dismissed";
		default:
			return "Closed";
	}
};

/**
 * How a closed ask ended: by the agent, with the reason it gave when it gave one, or by the person's
 * reply, the last thing on it. `null` while it is open. As `outcomeOf` reads it: anything but a
 * reply last is the agent's close.
 */
export type Ending =
	| {
			readonly by: "agent";
			readonly at: string;
			readonly reason?: string;
			/** Where the server closed it, not the agent: `expiry` when nothing waited on it for an hour. */
			readonly server?: true;
	  }
	| { readonly by: "person"; readonly at: string; readonly reply: Reply; readonly who?: Actor };

export const endingOf = (ask: Ask): Ending | null => {
	if (ask.status !== "closed") {
		return null;
	}

	const last = ask.kind === "unknown" ? undefined : ask.thread.at(-1);

	if (last?.author === "human") {
		const ending: Types.Mutable<Extract<Ending, { readonly by: "person" }>> = {
			by: "person",
			at: last.at,
			reply: last.reply,
		};

		if (last.by !== undefined) {
			ending.who = last.by;
		}

		return ending;
	}

	const at = ask.closedAt ?? last?.at ?? ask.updatedAt;

	const closed: Types.Mutable<Extract<Ending, { readonly by: "agent" }>> = { by: "agent", at };

	if (last?.closed !== undefined && hasWords(last.closed)) {
		closed.reason = last.closed;
	}

	// A close with origin `expiry` is the server's own, by the hooks job: no agent said it.
	if (last?.author === "agent" && last.origin === "expiry") {
		closed.server = true;
	}

	return closed;
};

/** The words a reply carries, if the person wrote any: a comment, a note, a reason, a question. */
const wordsOf = (reply: Reply): string | undefined => {
	switch (reply.outcome) {
		case "answered":
		case "approved":
		case "changes_requested":
		case "read":
			return reply.comment;
		case "done":
			return reply.note;
		case "cant_do":
			return reply.reason;
		case "follow_up":
			return reply.question;
		default:
			return undefined;
	}
};

/** The last words the person wrote on an ask: what they said, when, and who said it. */
export interface LastWords {
	readonly words: string;
	readonly at: string;
	readonly who?: Actor;
}

/**
 * The last words the person wrote on an ask, who wrote them and when: a closed ask shows them under
 * what it closed with, as DXI-0 shows the comment sent with the answers. Where their reply closed it,
 * that reply's words alone; where the agent closed it, the last they wrote before. `undefined` where
 * there are none.
 */
export const lastWords = (ask: Ask): LastWords | undefined => {
	if (ask.kind === "unknown") {
		return undefined;
	}

	const last = ask.thread.at(-1);

	// A reply that closed the ask speaks for itself, words or none; else what the person said last.
	for (const entry of last?.author === "human" ? [last] : ask.thread.toReversed()) {
		if (entry.author !== "human") {
			continue;
		}

		const words = wordsOf(entry.reply);

		if (words === undefined || !hasWords(words)) {
			continue;
		}

		const last: Types.Mutable<LastWords> = { words, at: entry.at };

		if (entry.by !== undefined) {
			last.who = entry.by;
		}

		return last;
	}

	return undefined;
};

/**
 * Whether an agent waits on the ask at `now` (ms): as the server says, until the moment it gives
 * (`waitingUntil`), when it gives one, as nothing else will say the agent stopped then.
 */
export const agentWaits = (ask: Ask, now: number): boolean =>
	ask.waiting && (ask.waitingUntil === undefined || Date.parse(ask.waitingUntil) > now);

/**
 * That an agent is blocked on the person's answer, and what it said blocks it, if it did. `null`
 * unless the ask is the person's move with an agent waiting on it at `now` (`agentWaits`); an update
 * never holds an agent up.
 */
export const waitingOf = (ask: Ask, now: number): { readonly blocking?: string } | null => {
	if (ask.status !== "awaiting_human" || !agentWaits(ask, now) || ask.kind === "update") {
		return null;
	}

	return ask.kind !== "unknown" && ask.blocking !== undefined && hasWords(ask.blocking)
		? { blocking: ask.blocking }
		: {};
};

/**
 * When the agent last changed what an ask shows: its newest move that replaced a version. What it
 * said as it did is a turn of the thread, where it was said. `undefined` while the ask is as the
 * agent first sent it.
 */
export const lastChange = (ask: Ask): { readonly at: string } | undefined => {
	if (ask.kind === "unknown") {
		return undefined;
	}

	const change = ask.thread.findLast(
		(entry) => entry.author === "agent" && entry.replaced !== undefined,
	);

	return change?.author === "agent" ? { at: change.at } : undefined;
};

/**
 * When the agent last edited an open update, which makes it live, as CH3-0's
 * "edited just now" and its Live chip say: its newest change, from the second version on.
 * `undefined` for any other ask, for an update as first sent, and for one that is closed.
 */
export const editedAt = (ask: Ask): string | undefined =>
	ask.kind === "update" && ask.status !== "closed" && ask.version > 1
		? (lastChange(ask)?.at ?? ask.updatedAt)
		: undefined;

/** Whether a review is a plan the agent finished, for approval before it starts. */
export const isPlan = (ask: Ask): ask is ReviewAsk & { readonly plan: true } =>
	ask.kind === "review" && ask.plan;

/**
 * Whether a review opens in diagram mode: one, not a plan, whose current content is exactly one
 * Mermaid diagram, in every state it can be in. A dot diagram is only ever its source, so a review of
 * one opens as any other review does.
 */
export const isDiagramReview = (ask: Ask): ask is ReviewAsk =>
	ask.kind === "review" &&
	!ask.plan &&
	ask.prompt.content.length === 1 &&
	ask.prompt.content[0]?.type === "diagram" &&
	ask.prompt.content[0].syntax === "mermaid";
