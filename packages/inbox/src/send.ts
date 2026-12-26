import { ApiError, hasWords } from "@loopbacktools/client";
import type { CODES, Reply, ReplyBody } from "@loopbacktools/client";
import { Cause, Effect, Equal, Exit } from "effect";
import {
	createContext,
	use,
	useEffectEvent,
	useLayoutEffect,
	useRef,
	useSyncExternalStore,
} from "react";
import { isPermission, wordsOf } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { TellAsk, useClient, WalledContext } from "./context.tsx";
import type { Failure, Onward } from "./dock.tsx";
import { usePageMemory } from "./memory.ts";
import type { Held as PressHeld } from "./presses.ts";
import { useMe, useMoves } from "./people.tsx";
import { isRefused, lostOf, reasonOf } from "./refusal.ts";
import { inTime, isMine, useReplying } from "./replying.ts";
import type { Came } from "./replying.ts";
import { saysYes, SightContext } from "./sight.ts";
import type { Asked, PartKind, ToCome, Unshown, Waits } from "./sight.ts";

/** What Loopback refuses a reply with when the agent changed the ask before it landed. */
const CHANGED = "ask.changed" satisfies (typeof CODES)[number];

/** What the dock says of an answer that hasn't gone, as something had only just come or moved (`Presses`). */
const HELD: Record<PressHeld["why"], Failure> = {
	new: { title: "Not sent yet. Something new came in. Press again to send.", quiet: true },
	moved: { title: "Not sent yet. The page moved just then. Press again to send.", quiet: true },
};

/** What it says from this many in a row on: they press faster than any of them can go. */
const TOO_FAST = 3;

const WAIT: Failure = {
	title: "Something new came in. Wait a moment, then press again.",
	quiet: true,
};

/**
 * Whether a reply is what the person wrote or picked, and no yes or no to what the agent sent: a word
 * that comes into the thread meanwhile changes nothing about what they mean.
 */
const isTheirWords = (ask: KnownAsk, { outcome }: ReplyBody): boolean =>
	outcome === "answered"
		? !isPermission(ask)
		: outcome === "changes_requested" || outcome === "follow_up" || outcome === "cant_do";

/**
 * Why a reply didn't go through, in the person's terms. The agent changed the ask before it landed, or
 * Loopback refused it as it is: the agent has nothing yet. Or nothing answered, or a fault did, and then
 * the page can't know: a reply may be recorded and its answer lost on the way back. It can be sent
 * again either way, as Loopback refuses the second of two.
 */
const failureOf = (cause: unknown): Failure => {
	if (cause instanceof ApiError && cause.status === 409 && cause.code === CHANGED) {
		return {
			title: "It changed before your answer landed",
			description: "Look at what changed, then send again.",
		};
	}

	return isRefused(cause)
		? { title: "Your reply was not accepted", description: reasonOf(cause) }
		: { title: "Your answer may not have arrived", description: lostOf(cause) };
};

/** A reply in the thread since the first of those that came back with no answer. */
interface Arrived {
	readonly reply: Reply;
	/** Whether it is the person's own: `false` where neither it nor the page says who gave it. */
	readonly isTheirs: boolean;
}

/**
 * The reply that the thread holds since the person sent the first of `sent`: one of those, or else
 * the first that may be theirs, as from another tab or their phone. None where only others replied.
 */
const arrivedOf = (
	thread: KnownAsk["thread"],
	from: number,
	sent: ReadonlyArray<ReplyBody>,
	me: string | undefined,
): Arrived | undefined => {
	const maybe = thread.slice(from).flatMap((each): ReadonlyArray<Arrived> => {
		if (each.author !== "human") {
			return [];
		}

		const mine = isMine(each, me);

		return mine === false ? [] : [{ reply: each.reply, isTheirs: mine === true }];
	});

	return maybe.find(({ reply }) => sent.some((each) => Equal.equals(each, reply))) ?? maybe[0];
};

/** That a reply which may have been lost was there all along. Nothing went wrong, so it is said quietly. */
const ARRIVED = { title: "Your answer had already arrived.", quiet: true, done: true };

/** The most of an answer's own words that are said in a line: longer ones are left to the thread. */
const NAMED = 40;

/** The button that sends a reply, where that isn't a choice of the ask's or the person's own question. */
const MOVE = {
	approved: "Approve",
	changes_requested: "Request changes",
	done: "Done",
	cant_do: "Can't do this",
	read: "Got it",
	dismissed: "Dismiss",
} as const;

/**
 * What a reply is called in a line: what it chose, or else its words, where that is short, or its
 * button. None for several answers.
 */
const nameOf = (reply: Reply): string | undefined => {
	if (reply.outcome === "unknown" || reply.outcome === "follow_up") {
		return undefined;
	}

	if (reply.outcome !== "answered") {
		return MOVE[reply.outcome];
	}

	const [only, ...more] = reply.answers;

	if (only === undefined || more.length > 0) {
		return undefined;
	}

	const line = only.selected.length > 0 ? only.selected.join(", ") : (only.text ?? "");

	return line === "" || line.length > NAMED || line.includes("\n") ? undefined : line;
};

/** What a reply picks, whatever is written with it. */
const picksIn = (reply: Reply) =>
	reply.outcome === "answered"
		? reply.answers.map(({ question, selected }) => ({ question, selected }))
		: reply.outcome;

/** All that the person wrote in a reply: into its questions, with it, on its parts, and in its diagrams. */
const writtenIn = (reply: Reply): string =>
	[
		...(reply.outcome === "answered" ? reply.answers.map(({ text }) => text) : []),
		wordsOf(reply),
		...("notes" in reply ? (reply.notes ?? []).map(({ text }) => text) : []),
		...("replies" in reply ? (reply.replies ?? []).map(({ text }) => text) : []),
		...("diagrams" in reply ? (reply.diagrams ?? []).map(({ source }) => source) : []),
	]
		.filter(hasWords)
		.join("\n\n");

/** That the thread holds a reply since one was lost, and what the person wrote that it doesn't hold. */
export interface Arrival {
	readonly failure: Failure;
	readonly unsent?: string;
}

/**
 * What the page says once the thread holds `arrived`, after `sent`, oldest first, of which none came
 * back with an answer that took it: whether that is the newest of them, and if not, which answer counts
 * and that the newest doesn't. It is compared as it was sent, so where Loopback should keep one
 * otherwise, it is said as one that this page never sent, and nothing the person wrote is let go.
 */
const arrivalOf = ({ reply, isTheirs }: Arrived, sent: ReadonlyArray<ReplyBody>): Arrival => {
	const last = sent.at(-1);

	if (last === undefined || Equal.equals(reply, last)) {
		return { failure: ARRIVED };
	}

	const tried = sent.findIndex((each) => Equal.equals(each, reply));

	const which =
		tried === 0
			? "Your first answer had already arrived"
			: tried > 0
				? "An earlier answer of yours had already arrived"
				: isTheirs
					? "You've already answered this"
					: "This is already answered";

	const [counts, name] = [nameOf(reply), nameOf(last)];
	const written = writtenIn(last);
	const isWritten = written !== "" && written !== writtenIn(reply);

	const lost =
		name !== undefined && name !== counts
			? `"${name}"`
			: isWritten
				? "What you wrote now"
				: Equal.equals(picksIn(reply), picksIn(last))
					? undefined
					: "What you chose now";

	const title = `${which}${counts === undefined ? "" : `: ${counts}`}.`;

	const failure =
		lost === undefined
			? { ...ARRIVED, title }
			: { ...ARRIVED, title, rest: `${lost} didn't go through.` };

	return isWritten && written !== name ? { failure, unsent: written } : { failure };
};

/**
 * What a yes that came before all of the ask had been on screen says, as the page goes to what hadn't:
 * why the page moved, and that the agent has nothing yet. Nothing went wrong, so it is said quietly.
 */
const NOT_SEEN = {
	title: "Not sent yet.",
	rest: "Here's what you hadn't seen.",
	quiet: true,
};

/** The same, with how much of a drawing is left after what the press went to: a press for each part. */
const withMore = (failure: Failure, { presses, isFinal }: ToCome): Failure => {
	if (failure.rest !== NOT_SEEN.rest) {
		return failure;
	}

	if (presses === undefined || !Number.isFinite(presses)) {
		return { ...failure, isFinal };
	}

	const parts = presses === 1 ? "part" : "parts";

	return { ...failure, isFinal, more: presses === 0 ? "" : `${presses} more ${parts}` };
};

/** The same, where what hadn't been seen is still to come. */
const STILL_LOADING = { title: "Not sent yet. This part is still loading.", quiet: true };

/**
 * The same, where something lies on a word of a drawing the person has changed. The dock's own line says
 * what they can do (`useHeld`).
 */
const COVERED = {
	title: "Not sent yet.",
	rest: "Some words in the diagram are covered.",
	quiet: true,
};

const UNSHOWN: Record<PartKind, string> = {
	Table: "A table",
	Picture: "A picture",
	Diagram: "A diagram",
	Text: "Some text",
};

/**
 * What a yes says that can't be given, as part of the ask can't be brought on screen: what it is, and
 * what the person can still do: to ask for it another way, only where they may ask back.
 */
const notShown = (kind: PartKind, askBack: boolean): Failure => ({
	title: `Not sent. ${UNSHOWN[kind]} in this request can't be shown here.`,
	description: askBack
		? "You can still say no, or ask the agent to send it another way."
		: "You can still say no.",
	quiet: true,
});

/**
 * What the dock says of a move the person made that wasn't sent: why it can't be (a refusal), or not yet,
 * with what the refusal was about, as `useSend`'s `about` names it.
 */
export interface Said {
	readonly failure: Failure;
	/** What the dock held when the move was refused: the refusal holds while it still does. */
	readonly about?: string;
	/**
	 * What the yes waited for when the dock said so by name: that holds only while it still waits for
	 * one of them, and isn't said of words the person has since moved apart, or of what has since come.
	 */
	readonly waitsFor?: ReadonlyArray<Waits | null>;
	/** Where a yes hasn't gone: whether a press goes on from there, or back to the yes alone. */
	readonly onward?: Onward["to"];
}

/** What `came` says of a reply that the thread holds, or what the thread on screen says of it by now. */
const arrivalIn = (
	{ failure, unanswered, unsent }: Came,
	ask: KnownAsk,
	me: string | undefined,
): Arrival | undefined => {
	if (failure?.done === true) {
		return unsent === undefined ? { failure } : { failure, unsent };
	}

	if (unanswered === undefined) {
		return undefined;
	}

	const { from, tries } = unanswered;
	const arrived = arrivedOf(ask.thread, from, tries, me);

	return arrived === undefined ? undefined : arrivalOf(arrived, tries);
};

/**
 * What the dock of the ask on screen says of a move that wasn't sent, held above the view it was made in.
 * That view is drawn afresh for each of the agent's turns, and the person must still read why, there. It
 * goes with the ask as they leave it: it is about that moment. What came of a reply stays (`useReplying`).
 */
export const SaidContext = createContext<
	readonly [Said | null, (said: Said | null) => void] | null
>(null);

const useSaid = () => {
	const said = use(SaidContext);

	if (said === null) {
		throw new Error("A dock renders inside an ask's detail.");
	}

	return said;
};

/**
 * That the thread holds a reply since one of the person's was lost, for a view with no dock to say it,
 * as a closed ask's: `undefined` where none was lost, or none is there.
 */
export const useArrival = (ask: KnownAsk): Arrival | undefined => {
	const { replying } = useReplying(ask);

	return arrivalIn(replying, ask, useMe());
};

/** A reply on its way to an ask, and what went wrong (`useSend`). */
export interface Sending {
	readonly sending: string | null;
	readonly error: Failure | null;
	/** `isAsked` is whether `may` has been asked of this press already: it counts as one. */
	readonly send: (key: string, reply: ReplyBody, isAsked?: boolean) => Promise<boolean>;
	readonly refuse: (title: string) => void;
	/**
	 * Whether a reply may go: one that says yes only once all of the ask has been on screen, and until
	 * then the page goes to what hadn't, and the dock says so. None goes just after something new has come
	 * (`Presses`). `send` asks it of every reply; a dock that has something to wait for first asks it as
	 * the move is pressed.
	 */
	readonly may: (reply: ReplyBody) => boolean;
}

/**
 * Sending a reply to an ask: which move is on its way (by the key it was sent under), what went
 * wrong, and `send`, which resolves to whether it went. `onSent` follows a reply that went.
 *
 * Every dock says what went wrong one way, in its message slot (`error`): `refuse` says why a move
 * won't go (an Allow that would drop the box's words, a request for changes that says nothing), for as long as
 * `about`, what the dock holds, is as it was then; a reply that fails says why it failed. Each move
 * sent clears what was said, and a failure replaces it, so an old refusal never hides a failure.
 *
 * Each reply is a call of its own, which nothing but its own end settles: a reply sent meanwhile on
 * another ask, from another dock or by a Dismiss, neither calls it off nor answers for it, so a draft
 * is cleared only once its own reply has gone. That it is on its way, and what came of it, is the page's
 * and not this view's (`useReplying`): whoever leaves the ask and comes back finds both.
 *
 * A reply that came back with no answer may have been recorded all the same. So once the thread holds one
 * by this person since then, as the page follows it or as it's read again where the next is refused,
 * the dock says that it had arrived, and not that the next one was refused.
 *
 * A reply that says yes (`saysYes`) goes only once all of the ask has been on screen (`Sight`). It is
 * asked here, of every reply there is, so no dock and no way of pressing goes around it. So is whether
 * something new has only just come, under a finger that was on its way to what stood there.
 *
 * While the workspace is walled (`Walled`) nothing is sent, and `send` resolves to `false` at once:
 * no agent could collect the reply. What the person drafted stays as it is.
 */
export const useSend = (ask: KnownAsk, onSent: () => void, about?: string): Sending => {
	const client = useClient();
	const walled = use(WalledContext) !== null;
	const { replying, post, quiet } = useReplying(ask);
	const { sending, unanswered } = replying;
	const [said, setSaid] = useSaid();
	const sight = use(SightContext);
	const { askBack } = useMoves(ask);
	const me = useMe();
	const tell = use(TellAsk);
	const { presses } = usePageMemory();
	// The thread as the page follows it may hold the reply before anything is sent again.
	const arrival = arrivalIn(replying, ask, me);
	const kept = unanswered === undefined || arrival !== undefined ? {} : { unanswered };
	// What came back with no answer so far, and from where in the thread one of those would stand.
	const before = unanswered ?? { from: ask.thread.length, tries: [] };

	const waits = useSyncExternalStore(sight.follow, sight.waits, sight.waits);
	const toCome = useSyncExternalStore(sight.follow, sight.toCome, sight.toCome);

	const isOver =
		said === null ||
		(said.about !== undefined && said.about !== about) ||
		(said.waitsFor !== undefined && !said.waitsFor.includes(waits));

	/** Says one thing of a move that isn't sent, in place of what came of the last reply. */
	const sayOnly = (next: Said) => {
		quiet(kept);
		setSaid(next);
	};

	const say = (failure: Failure, onward: Onward["to"]) =>
		sayOnly({ failure: { ...failure, at: performance.now() }, onward });

	/**
	 * The thread as it is now, where Loopback refused `reply` as it has moved on, and what that says where
	 * it holds another. The other may be the person's own with no reply of theirs lost, as from their phone
	 * or another tab. One refused only as the ask has changed is still wanted, so that says nothing of an
	 * earlier one.
	 */
	const readAgain = async (cause: unknown, reply: ReplyBody) => {
		if (!isRefused(cause) || cause.status !== 409) {
			return undefined;
		}

		const now = await Effect.runPromiseExit(inTime(client.ask(ask)));

		if (Exit.isFailure(now) || now.value.kind === "unknown") {
			return undefined;
		}

		const { thread } = now.value;
		const sent = [...before.tries, reply];
		const isWanted = unanswered === undefined && cause.code === CHANGED;
		const arrived = isWanted ? undefined : arrivedOf(thread, before.from, sent, me);

		return {
			ask: now.value,
			heard: thread.length,
			...(arrived !== undefined && { says: arrivalOf(arrived, sent) }),
		};
	};

	/** Says what the yes waits for, for as long as it does. */
	const sayWaits = (failure: Failure, what: Waits, onward: Onward["to"]) =>
		sayOnly({
			failure: { ...failure, at: performance.now() },
			waitsFor: [what, sight.waits()],
			onward,
		});

	const unshown = (kind: Unshown) => {
		if (kind === "Covered") {
			sayWaits(COVERED, kind, "yes");
		} else {
			say(notShown(kind, askBack), "yes");
		}
	};

	const sayAsked = (asked: Asked) => {
		if (asked === "shown") {
			say(NOT_SEEN, "next");
		} else if (asked === "loading") {
			sayWaits(STILL_LOADING, "loading", "next");
		}
	};

	/** Whether a yes goes, now that all of the ask has been on screen. */
	const isSeen = (reply: ReplyBody): boolean => {
		if (!saysYes(ask, reply)) {
			return true;
		}

		const asked = sight.ask(unshown);
		sayAsked(asked);

		return asked === "yes";
	};

	/** Says that a press was held, and why. */
	const sayHeld = (held: PressHeld) => {
		const why = held.inARow < TOO_FAST ? HELD[held.why] : WAIT;

		// Read out once, however often it's pressed.
		if (isOver || said.failure.title !== why.title) {
			sayOnly({
				failure: { ...why, at: performance.now() },
				...(about !== undefined && { about }),
			});
		}
	};

	const hearHeld = useEffectEvent(sayHeld);
	const hears = useRef<((held: PressHeld) => void) | null>(null);

	// As the dock comes and goes, and not a moment later: a press may come between.
	useLayoutEffect(() => {
		const hear = (held: PressHeld) => hearHeld(held);
		hears.current = hear;

		return presses.onHeld(hear);
	}, [presses]);

	const may = (reply: ReplyBody): boolean => {
		const held = presses.answers(isTheirWords(ask, reply));

		if (held === null) {
			return isSeen(reply);
		}

		presses.tell(held, hears.current);

		return false;
	};

	const over = () => setSaid(null);

	/** The way on from what the dock says of a yes that hasn't gone. */
	const onwardFrom = (to: Onward["to"]): Onward => {
		const isAll = to === "next" && waits === null;

		if (to === "next" && !isAll) {
			return {
				to,
				isAll,
				left: toCome.presses ?? 0,
				over,
				go: () => {
					sayAsked(sight.next(unshown));

					return true;
				},
			};
		}

		return {
			to: "yes",
			isAll,
			left: 0,
			over,
			go: () => {
				const goes = sight.back();

				if (goes) {
					over();
				}

				return goes;
			},
		};
	};

	const send = async (key: string, reply: ReplyBody, isAsked = false): Promise<boolean> => {
		if (walled || !(isAsked ? isSeen(reply) : may(reply))) {
			return false;
		}

		sight.forget();
		setSaid(null);
		const posted = await post(key, reply);

		if (posted === undefined) {
			return false;
		}

		const { exit, end } = posted;

		if (Exit.isSuccess(exit)) {
			const isTheirs = end();

			if (isTheirs) {
				onSent();
			}

			return isTheirs;
		}

		const cause = Cause.squash(exit.cause);
		const read = await readAgain(cause, reply);

		if (read?.says !== undefined) {
			const { says, heard } = read;
			// Only that something didn't go through is still said under a question asked by then: that an
			// answer had arrived would read as if it were one to that question.
			const isTheirs = end(says.failure.rest === undefined ? says : { ...says, heard });

			if (isTheirs) {
				// The page's own copy of the thread may be behind, as after the connection was lost.
				tell(read.ask);
			}

			return isTheirs && says.failure === ARRIVED;
		}

		if (isRefused(cause)) {
			end({
				...kept,
				failure: failureOf(cause),
				...(read !== undefined && { heard: read.heard }),
			});
		} else {
			const { from, tries } = before;
			end({ failure: failureOf(cause), unanswered: { from, tries: [...tries, reply] } });
		}

		return false;
	};

	const refuse = (title: string) => {
		sight.forget();
		sayOnly(about === undefined ? { failure: { title } } : { failure: { title }, about });
	};

	const move = isOver ? null : withMore(said.failure, toCome);
	const says = arrival?.failure ?? move ?? replying.failure ?? null;

	const error =
		move === null || arrival !== undefined || said?.onward === undefined
			? says
			: { ...move, onward: onwardFrom(said.onward) };

	return { sending, error, send, refuse, may };
};
