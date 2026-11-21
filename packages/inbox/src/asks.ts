import { askKey, hasWords, permissionsOf } from "@loopbacktools/client";
import type {
	Actor,
	Ask,
	AskRef,
	Audience,
	InboxState,
	PermissionRequest,
	QuestionAsk,
	Reply,
	ReviewAsk,
	UnknownAsk,
} from "@loopbacktools/client";
import type { Mutable } from "./mutable.ts";

/** An ask of a kind this page knows how to draw. */
export type KnownAsk = Exclude<Ask, UnknownAsk>;

/**
 * The one key an ask goes by in the inbox: in lists, selections, React keys, drafts and
 * notifications. The contract's, by its owner and id, as two people's asks can share an id.
 */
export { askKey };

/** An ask as the inbox names it to its host and to Loopback: its owner and id, and nothing else of it. */
export const refOf = (ask: AskRef): AskRef => ({ id: ask.id, owner: ask.owner });

/** The ask a key names (`askKey`): its owner and id, as the JSON array the contract writes holds them. */
export const refOfKey = (key: string): AskRef => {
	// SAFETY: every key the inbox reads is one `askKey` wrote, the JSON of an ask's owner and id.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- decoding it would add a refusal of a key not of that pair, which this reads as it is
	const [owner, id] = JSON.parse(key) as [string, string];

	return { id, owner };
};

/** What the person reading may reply to an ask with: a question back, a final answer, a dismissal. */
export interface Moves {
	readonly askBack: boolean;
	readonly decide: boolean;
	readonly dismiss: boolean;
}

const EVERY_MOVE: Moves = { askBack: true, decide: true, dismiss: true };

/** Whose an ask is and who it is shared with, as an ask carries them. */
export interface Shared {
	readonly owner: string;
	readonly audience?: Audience | undefined;
}

/**
 * What the person reading, `me` by their id, may reply to an ask with, by the rule Loopback refuses
 * replies by (`permissionsOf`): its owner anything; someone it is shared with a question back, a
 * final answer only where its audience lets them decide, and never a dismissal (`mayDismiss`). An
 * ask with no audience offers anyone else every move but Dismiss, and any ask offers every move
 * until the inbox knows who is reading. The inbox holds only asks shared with the person, so they
 * are taken to be in the groups it is shared with.
 */
export const movesOf = (ask: Shared, me: string | undefined): Moves => {
	const { owner, audience } = ask;
	const dismiss = mayDismiss(ask, me);

	if (audience === undefined || me === undefined || owner === me) {
		return { ...EVERY_MOVE, dismiss };
	}

	const groups = [...audience.groups];

	const { askBack, decide } = permissionsOf(
		{ owner, audience: { ...audience, groups } },
		{ id: me, groups },
	);

	return { askBack, decide, dismiss };
};

/**
 * Whether the person reading, `me` by their id, may dismiss an ask: its owner, and anyone until the
 * inbox knows who is reading. No audience lets anyone else dismiss, so this needs none: an ask of a
 * kind this page can't read, whose audience it can't read either, is dismissed by the same rule.
 */
export const mayDismiss = (ask: { readonly owner: string }, me: string | undefined): boolean =>
	me === undefined || ask.owner === me;

/** "A", "A and B", "A, B and C". */
const listed = (words: ReadonlyArray<string>): string =>
	words.length <= 1
		? (words[0] ?? "")
		: `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;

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
				? listed(headers)
				: (questions[0]?.question ?? "");
		}

		case "unknown":
			return "An ask this page can't show";
		default:
			return ask.prompt.title;
	}
};

/** Whether the person has put an ask out of sight until a later time, which has not yet come. */
export const isSnoozed = (ask: Ask, now: number): boolean =>
	ask.status !== "closed" && ask.snoozedUntil !== undefined && Date.parse(ask.snoozedUntil) > now;

/**
 * Whether an ask is the person's to answer now: what Your turn lists, what opens by itself, and what
 * the tab counts and notifies of. An update only wants reading, and a snoozed ask waits until it wakes.
 */
export const needsYou = (ask: Ask, now: number): boolean =>
	ask.status === "awaiting_human" && ask.kind !== "update" && !isSnoozed(ask, now);

/** The inbox's open and recent asks, in the list's sections, each in the inbox's own order. */
export interface Sections {
	/** The person's to answer: Your turn. */
	readonly yours: ReadonlyArray<Ask>;
	/** Updates not yet read. */
	readonly updates: ReadonlyArray<Ask>;
	/** Those with the agent: Waiting on the agent. */
	readonly theirs: ReadonlyArray<Ask>;
	/** Those the person snoozed, until each wakes. */
	readonly snoozed: ReadonlyArray<Ask>;
	/** Closed asks. */
	readonly recent: ReadonlyArray<Ask>;
}

export const sectionsOf = (inbox: InboxState, now: number): Sections => {
	const awake = inbox.open.filter((ask) => !isSnoozed(ask, now));

	return {
		yours: awake.filter((ask) => needsYou(ask, now)),
		updates: awake.filter((ask) => ask.kind === "update" && ask.status === "awaiting_human"),
		theirs: awake.filter((ask) => ask.status === "awaiting_agent"),
		snoozed: inbox.open.filter((ask) => isSnoozed(ask, now)),
		recent: inbox.recent,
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

/** The choice of a permission prompt that allows its call, as the server offers it. */
export const ALLOW = "Allow";

/** The choice of a permission prompt that denies its call. */
export const DENY = "Deny";

/**
 * Whether an answer to a permission prompt allows its call: Allow picked, alone, as the server reads
 * it. Words alone, or Deny, never do.
 */
export const allowsCall = (reply: Extract<Reply, { readonly outcome: "answered" }>): boolean => {
	const [answer] = reply.answers;

	return answer?.selected.length === 1 && answer.selected[0] === ALLOW;
};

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
	| { readonly by: "agent"; readonly at: string; readonly reason?: string }
	| { readonly by: "person"; readonly at: string; readonly reply: Reply; readonly who?: Actor };

export const endingOf = (ask: Ask): Ending | null => {
	if (ask.status !== "closed") {
		return null;
	}

	const last = ask.kind === "unknown" ? undefined : ask.thread.at(-1);

	if (last?.author === "human") {
		const ending: Mutable<Extract<Ending, { readonly by: "person" }>> = {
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

	return last?.closed !== undefined && hasWords(last.closed)
		? { by: "agent", at, reason: last.closed }
		: { by: "agent", at };
};

/** The words a reply carries, if the person wrote any: a comment, a note, a reason, a question. */
const wordsOf = (reply: Reply): string | undefined => {
	switch (reply.outcome) {
		case "answered":
		case "approved":
		case "changes_requested":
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

		const last: Mutable<LastWords> = { words, at: entry.at };

		if (entry.by !== undefined) {
			last.who = entry.by;
		}

		return last;
	}

	return undefined;
};

/**
 * That an agent is blocked on the person's answer, and what it said blocks it, if it did. `null`
 * unless the ask is the person's move with an agent waiting on it; an update never holds an agent up.
 */
export const waitingOf = (ask: Ask): { readonly blocking?: string } | null => {
	if (ask.status !== "awaiting_human" || !ask.waiting || ask.kind === "update") {
		return null;
	}

	return ask.kind !== "unknown" && ask.blocking !== undefined && hasWords(ask.blocking)
		? { blocking: ask.blocking }
		: {};
};

/**
 * When the agent last changed what an ask shows, and what it said as it did: its newest move that
 * replaced a version. `undefined` while the ask is as the agent first sent it.
 */
export const lastChange = (
	ask: Ask,
): { readonly at: string; readonly message?: string } | undefined => {
	if (ask.kind === "unknown") {
		return undefined;
	}

	const change = ask.thread.findLast(
		(entry) => entry.author === "agent" && entry.replaced !== undefined,
	);

	if (change?.author !== "agent") {
		return undefined;
	}

	return change.message !== undefined && hasWords(change.message)
		? { at: change.at, message: change.message }
		: { at: change.at };
};

/**
 * When the agent last edited an update the person hasn't read yet, which makes it live, as CH3-0's
 * "edited just now" and its Live chip say: its newest change, from the second version on.
 * `undefined` for any other ask, for an update as first sent, and for one that is closed.
 */
export const editedAt = (ask: Ask): string | undefined =>
	ask.kind === "update" && ask.status !== "closed" && ask.version > 1
		? (lastChange(ask)?.at ?? ask.updatedAt)
		: undefined;

/** What the person last said an agent couldn't do: when, why, and who said it. */
export interface CantBefore {
	readonly at: string;
	readonly reason: string;
	readonly by?: Actor;
}

/**
 * What the person said when they couldn't do what the agent then changed: their "can't", and why,
 * when it is the last thing they said before the agent's last change, which answers it, as C3K-0
 * quotes it. `undefined` when the change answered anything else, or the ask is as first sent.
 */
export const cantBefore = (ask: Ask): CantBefore | undefined => {
	if (ask.kind === "unknown") {
		return undefined;
	}

	const change = ask.thread.findLastIndex(
		(entry) => entry.author === "agent" && entry.replaced !== undefined,
	);

	const said = ask.thread
		.slice(0, Math.max(change, 0))
		.findLast((entry) => entry.author === "human");

	if (said?.author !== "human" || said.reply.outcome !== "cant_do") {
		return undefined;
	}

	if (!hasWords(said.reply.reason)) {
		return undefined;
	}

	const cant: Mutable<CantBefore> = { at: said.at, reason: said.reply.reason };

	if (said.by !== undefined) {
		cant.by = said.by;
	}

	return cant;
};

/** Whether a review is a plan the agent finished, for approval before it starts. */
export const isPlan = (ask: Ask): ask is ReviewAsk & { readonly plan: true } =>
	ask.kind === "review" && ask.plan;
