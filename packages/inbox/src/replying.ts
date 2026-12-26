import { ApiError } from "@loopbacktools/client";
import type { Ask, Entry, ReplyBody } from "@loopbacktools/client";
import { Effect } from "effect";
import type { Exit } from "effect";
import { useSyncExternalStore } from "react";
import { useClient } from "./context.tsx";
import type { Failure } from "./dock.tsx";
import { useDraftKey } from "./drafts.ts";
import { usePageMemory } from "./memory.ts";
import { useMe } from "./people.tsx";

/** How long Loopback has to answer a call somebody waits for, the whole answer included, in milliseconds. */
export const ANSWER_WITHIN_MS = 30_000;

/** `call`, with an end: one that nothing answers in `ANSWER_WITHIN_MS` is called off, and fails as unreached. */
export const inTime = <A>(call: Effect.Effect<A, ApiError>): Effect.Effect<A, ApiError> =>
	Effect.timeoutOrElse(call, {
		duration: ANSWER_WITHIN_MS,
		orElse: () =>
			Effect.fail(new ApiError({ status: 0, code: "network", message: "No answer came in time." })),
	});

/** The replies to an ask that came back with no answer, so that one of them may have been recorded. */
export interface Unanswered {
	/** How many entries the thread had as the first of them was sent. */
	readonly from: number;
	readonly tries: ReadonlyArray<ReplyBody>;
}

/** What came of the last reply to an ask, where it didn't simply go through. */
export interface Came {
	/** What the page says of it, until the person makes another move. */
	readonly failure?: Failure;
	/** The replies sent so far that came back with no answer, whatever was said since. */
	readonly unanswered?: Unanswered;
	/** What the person wrote that didn't go through, as the thread held another reply. */
	readonly unsent?: string;
	/**
	 * How many entries the thread had by then, where something didn't go through and it was read again: the
	 * page's own may be behind.
	 */
	readonly heard?: number;
}

/** A person's reply to an ask: on its way, by the key of the move it was sent with, or what came of it. */
export interface Replying extends Came {
	readonly sending: string | null;
	/** How many entries the thread had on the page as it was sent. */
	readonly from: number;
}

const NONE: Replying = { sending: null, from: 0 };

type Thread = ReadonlyArray<Entry>;

/** An ask's thread. One of a kind this page doesn't know has none that it can read. */
const threadOf = (ask: Ask): Thread => (ask.kind === "unknown" ? [] : ask.thread);

/** Whose reply `entry` is to the person reading, `me`: `undefined` where it or the page doesn't say. */
export const isMine = (
	entry: Extract<Entry, { readonly author: "human" }>,
	me: string | undefined,
): boolean | undefined =>
	entry.by === undefined || me === undefined ? undefined : entry.by.id === me;

/**
 * Whether what came of a reply is over: the agent has asked again, in the thread as it is now, after a
 * reply that may be the person's own has come into it since. It is said of the question that stood then,
 * and under the next one it would read as if that were answered. What the agent had said by the time it
 * came of the reply doesn't end it, nor does the agent's closing of the thread, which asks nothing.
 */
const isOver = (
	{ sending, from, unanswered, heard = 0 }: Replying,
	thread: Thread,
	me: string | undefined,
): boolean => {
	const since = unanswered?.from ?? from;

	const answered = thread.findIndex(
		(each, at) => at >= since && each.author === "human" && isMine(each, me) !== false,
	);

	return (
		sending === null &&
		answered !== -1 &&
		thread.some(
			(each, at) =>
				at > answered && at >= heard && each.author === "agent" && each.closed === undefined,
		)
	);
};

/** A reply that has been answered, or that nothing answered. */
interface Posted {
	readonly exit: Exit.Exit<Ask, ApiError>;
	/**
	 * Ends it, with what came of it: whether it was still there to end. It isn't once the person has
	 * signed out meanwhile, and then nothing of theirs is kept, and the page isn't theirs to move on.
	 */
	readonly end: (came?: Came) => boolean;
}

/**
 * The signed-in person's reply to `ask`: whether one is on its way, what came of the last, and `post`,
 * which sends one. It is the page's and no view's (`PageMemory`), so leaving the ask and coming back
 * finds the reply still on its way, and what went wrong meanwhile is said then. Each is a call of its own,
 * which nothing but its own end settles, and one that nothing answers ends by itself (`inTime`). What came
 * of one is said until the person makes another move, or the agent asks again after their answer (`isOver`).
 *
 * `post` sends nothing until Loopback has said who is reading: until then no ask offers a move (`useMoves`).
 */
export const useReplying = (ask: Ask) => {
	const client = useClient();
	const { replies } = usePageMemory();
	const key = useDraftKey(ask, "reply");
	const me = useMe();

	const now = () => {
		const kept = key === undefined ? undefined : replies.get(key);

		return kept === undefined || isOver(kept, threadOf(ask), me) ? NONE : kept;
	};

	const replying = useSyncExternalStore(replies.follow, now, now);

	const post = async (move: string, reply: ReplyBody): Promise<Posted | undefined> => {
		if (key === undefined || now().sending !== null) {
			return undefined;
		}

		const from = threadOf(ask).length;
		const own: Replying = { sending: move, from };
		replies.set(key, own);
		const exit = await Effect.runPromiseExit(inTime(client.reply(ask, reply)));

		const end = (came?: Came): boolean => {
			if (replies.get(key) !== own) {
				return false;
			}

			if (came === undefined) {
				replies.delete(key);
			} else {
				replies.set(key, { ...came, sending: null, from });
			}

			return true;
		};

		return { exit, end };
	};

	/** Leaves unsaid from now on what came of the last reply, but for what is `kept` of it. */
	const quiet = (kept: Pick<Came, "unanswered">) => {
		if (key !== undefined && now().sending === null) {
			replies.set(key, { ...kept, sending: null, from: threadOf(ask).length });
		}
	};

	return { replying, post, quiet };
};
