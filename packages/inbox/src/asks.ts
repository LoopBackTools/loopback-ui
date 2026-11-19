import {
	type Actor,
	type Ask,
	hasWords,
	type InboxState,
	type ReviewAsk,
	type UnknownAsk,
} from "@loopbacktools/client";

/** An ask of a kind this page knows how to draw. */
export type KnownAsk = Exclude<Ask, UnknownAsk>;

/**
 * The one key an ask goes by in the inbox: in lists, selections, React keys, drafts and
 * notifications. Its id, until asks are named by their owner too.
 */
export const askKey = (ask: { readonly id: string; readonly owner?: string | undefined }): string =>
	ask.id;

/** "A", "A and B", "A, B and C". */
const listed = (words: readonly string[]): string =>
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
	readonly yours: readonly Ask[];
	/** Updates not yet read. */
	readonly updates: readonly Ask[];
	/** Those with the agent: Waiting on the agent. */
	readonly theirs: readonly Ask[];
	/** Those the person snoozed, until each wakes. */
	readonly snoozed: readonly Ask[];
	/** Closed asks. */
	readonly recent: readonly Ask[];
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
 * `null` while it is open.
 */
export const outcomeOf = (ask: Ask): Outcome | null => {
	if (ask.status !== "closed") return null;
	const last = ask.kind === "unknown" ? undefined : ask.thread.at(-1);
	if (last?.author !== "human") return "Closed";
	switch (last.reply.outcome) {
		case "answered":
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
 * That an agent is blocked on the person's answer, and what it said blocks it, if it did. `null`
 * unless the ask is the person's move with an agent waiting on it; an update never holds an agent up.
 */
export const waitingOf = (ask: Ask): { readonly blocking?: string } | null => {
	if (ask.status !== "awaiting_human" || !ask.waiting || ask.kind === "update") return null;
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
	if (ask.kind === "unknown") return undefined;
	const change = ask.thread.findLast(
		(entry) => entry.author === "agent" && entry.replaced !== undefined,
	);
	if (change?.author !== "agent") return undefined;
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

/**
 * What the person said when they couldn't do what the agent then changed: their "can't", and why,
 * when it is the last thing they said before the agent's last change, which answers it, as C3K-0
 * quotes it. `undefined` when the change answered anything else, or the ask is as first sent.
 */
export const cantBefore = (
	ask: Ask,
): { readonly at: string; readonly reason: string; readonly by?: Actor } | undefined => {
	if (ask.kind === "unknown") return undefined;
	const change = ask.thread.findLastIndex(
		(entry) => entry.author === "agent" && entry.replaced !== undefined,
	);
	const said = ask.thread
		.slice(0, Math.max(change, 0))
		.findLast((entry) => entry.author === "human");
	if (said?.author !== "human" || said.reply.outcome !== "cant_do") return undefined;
	if (!hasWords(said.reply.reason)) return undefined;
	return {
		at: said.at,
		reason: said.reply.reason,
		...(said.by === undefined ? {} : { by: said.by }),
	};
};

/** Whether a review is a plan the agent finished, for approval before it starts. */
export const isPlan = (ask: Ask): ask is ReviewAsk & { readonly plan: true } =>
	ask.kind === "review" && ask.plan;
