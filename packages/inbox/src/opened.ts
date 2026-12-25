import { askKey } from "@loopbacktools/client";
import type { ApiError, Ask, AskRef } from "@loopbacktools/client";
import { Cause, Effect, Exit, Option } from "effect";
import type { Types } from "effect";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { useClient, useInbox } from "./context.tsx";
import { useTryOnReturn } from "./hooks.ts";

/**
 * What Loopback last told the page of the ask open beside the list, by its key, for while the inbox
 * holds no copy of it: the ask as a fetch, the search it was opened from or a move on it answered
 * with it (`tell`), or that it has no such ask, one the feeds never held (`missing`) or one that
 * left them (`left`), or why a fetch failed (`failure`), and whether one the person asked for by Try
 * again has failed since (`stillFailed`).
 */
type Told =
	| { readonly key: string; readonly ask: Ask }
	| { readonly key: string; readonly missing: true }
	| { readonly key: string; readonly left: true }
	| { readonly key: string; readonly failure: string | null; readonly stillFailed: boolean };

/** That fetching the ask open beside the list failed, and the way to have it fetched again. */
export interface Unfetched {
	/** What Loopback answered, as a sentence: `null` where it wasn't reached at all. */
	readonly why: string | null;
	/** Whether it is being fetched again because the person asked. */
	readonly trying: boolean;
	/** Whether it failed again after the person asked. */
	readonly stillFailed: boolean;
	/** Fetches it again: what Try again does. */
	readonly tryAgain: () => void;
}

/** The ask open beside the list, as `useAskFor` finds it. */
export interface AskFor {
	readonly ask?: Ask;
	/**
	 * Loopback has no such ask, or none the person may read, and the inbox's feeds never held it: it
	 * answered 404 for a link to one that is gone, or was never theirs.
	 */
	readonly missing: boolean;
	/** Being fetched by its owner and id. */
	readonly loading: boolean;
	/**
	 * That fetching it failed, where Loopback didn't answer that it has none. Beside `ask`, that is the
	 * copy last shown, which Loopback couldn't give again.
	 */
	readonly failure?: Unfetched;
	/**
	 * Takes an ask as Loopback answered with it, for while the inbox holds no copy of it: as a search
	 * found it, for the card it opens, or as a move on it left it. An archive takes an ask out of
	 * everything the inbox's feeds hold, so only its answer says how the ask now is.
	 */
	readonly tell: (ask: Ask) => void;
}

/**
 * What Loopback answered as a fetch failed, as a sentence. `null` where it wasn't reached: what a
 * browser says of that is in words of its own, which help no one.
 */
const whyOf = (failure: ApiError | undefined): string | null => {
	if (failure?.status === 0) {
		return null;
	}

	const why = failure?.message.trim() ?? "";

	return why === "" ? "Loopback gave no reason." : /[.!?…]$/.test(why) ? why : `${why}.`;
};

/** Whether `a` changed after `b`, by when each last changed. */
const newer = (a: Ask, b: Ask): boolean => Date.parse(a.updatedAt) > Date.parse(b.updatedAt);

/**
 * The ask open beside the list, named by its owner and id: the inbox's copy, in its lists or among
 * the asks its feeds heard of past where the lists stop (`heard`), which the feeds keep current as
 * they hear every change to it. Where the inbox holds none, as for an ask archived, or closed before
 * the asks its lists have loaded, what Loopback last told the page of it: the copy the search it was
 * opened from found, or a move's answer (`tell`), or else a fetch by its owner and id, made once. One
 * that failed is made again when the person asks for it, and by itself as they come back to the page
 * and as the inbox is live again, once each time and with nothing said of it.
 * What Loopback told is let go once the feeds hold the ask again, a copy once they hear the ask
 * change after it, so nothing told outlives what they heard: should the ask leave them again, it is
 * fetched afresh. While it is fetched, the copy last shown stays on screen, so an ask that leaves the
 * lists doesn't blink out before Loopback says where it went, and it stays where the fetch fails,
 * with what the person is writing in it; a fetch for an ask they have moved on from is called off. One
 * the feeds held that Loopback then has none of for the person, as when its owner stops sharing it,
 * has left: `onLeft` moves them on from it. Only one the feeds never held is `missing`.
 */
export const useAskFor = (ref: AskRef | null, onLeft: (left: AskRef) => void): AskFor => {
	const key = ref === null ? null : askKey(ref);
	// The ask by its parts, the same for as long as they are, however a host names it.
	const owner = ref?.owner;
	const id = ref?.id;
	const client = useClient();
	const inbox = useInbox();
	const [shown, setShown] = useState<{ readonly key: string; readonly ask: Ask } | null>(null);
	const [told, setTold] = useState<Told | null>(null);

	const held =
		key === null
			? undefined
			: ([...inbox.open, ...inbox.recent].find((each) => askKey(each) === key) ??
				inbox.heard.get(key));

	const settled = told?.key === key ? told : null;
	// The key of the ask open beside the list once the feeds have held it, while it stays open.
	const [heldOnce, setHeldOnce] = useState<string | null>(null);

	if (held !== undefined && key !== null && heldOnce !== key) {
		setHeldOnce(key);
	}

	// What Loopback told before the feeds held the ask again, or heard it change, is theirs to say now.
	const outlived =
		held !== undefined && settled !== null && (!("ask" in settled) || newer(held, settled.ask));

	const found = held ?? (settled !== null && "ask" in settled ? settled.ask : undefined);

	const failed = settled !== null && "failure" in settled ? settled : null;

	// The ask that is fetched again after a fetch of it failed, and whether by itself.
	const [again, setAgain] = useState<{ readonly key: string; readonly quietly: boolean } | null>(
		null,
	);

	const retry = failed !== null && again?.key === failed.key ? again : null;
	const trying = retry !== null && !retry.quietly;

	// Only once the inbox has its lists can it say an ask isn't in them.
	const wanted =
		key !== null && held === undefined && settled === null && inbox.status !== "connecting";

	// What Loopback answered of the ask asked for, as it answers.
	const answered = useEffectEvent((asked: AskRef, exit: Exit.Exit<Ask, ApiError>) => {
		const was = askKey(asked);
		setAgain(null);

		if (Exit.isSuccess(exit)) {
			setTold({ key: was, ask: exit.value });

			return;
		}

		const failure = Option.getOrUndefined(Cause.findErrorOption(exit.cause));

		// A thread that Loopback keeps and can't show now, as after it was taken back to an earlier
		// release, isn't gone: its answer says why.
		const isGone = failure?.status === 404 && failure.code !== "ask.unavailable";

		if (!isGone) {
			setTold({
				key: was,
				failure: whyOf(failure),
				stillFailed: trying || (failed?.stillFailed ?? false),
			});

			return;
		}

		if (heldOnce !== was) {
			setTold({ key: was, missing: true });

			return;
		}

		setTold({ key: was, left: true });
		onLeft(asked);
	});

	const asks = wanted || retry !== null;

	useEffect(() => {
		if (!asks || owner === undefined || id === undefined) {
			return undefined;
		}

		const asking = new AbortController();

		void Effect.runPromiseExit(client.ask({ id, owner }), { signal: asking.signal }).then(
			(exit) => {
				if (!asking.signal.aborted) {
					answered({ id, owner }, exit);
				}
			},
		);

		return () => asking.abort();
		// `failed`: a try may be asked for in the very step in which the last one fails.
	}, [asks, failed, owner, id, client]);

	/** Fetches again an ask whose fetch failed, by itself. One under way already goes on as it is. */
	const tryQuietly = () => {
		if (failed !== null && retry === null) {
			setAgain({ key: failed.key, quietly: true });
		}
	};

	useTryOnReturn(failed !== null, tryQuietly);

	const live = inbox.status === "live";
	const [wasLive, setWasLive] = useState(live);

	if (live !== wasLive) {
		setWasLive(live);

		if (live) {
			tryQuietly();
		}
	}

	if (outlived) {
		setTold(null);
	}

	if (found !== undefined && key !== null && (shown?.key !== key || shown.ask !== found)) {
		setShown({ key, ask: found });
	}

	const tell = useCallback((ask: Ask) => setTold({ key: askKey(ask), ask }), [setTold]);
	const asked: Types.Mutable<Pick<AskFor, "ask">> = {};

	if (found !== undefined) {
		asked.ask = found;
	} else if ((wanted || failed !== null) && shown !== null && shown.key === key) {
		asked.ask = shown.ask;
	}

	const asking: Types.Mutable<AskFor> = {
		...asked,
		missing: settled !== null && "missing" in settled,
		loading: wanted,
		tell,
	};

	if (failed !== null) {
		asking.failure = {
			why: failed.failure,
			trying,
			stillFailed: failed.stillFailed,
			tryAgain: () => setAgain({ key: failed.key, quietly: false }),
		};
	}

	return asking;
};
