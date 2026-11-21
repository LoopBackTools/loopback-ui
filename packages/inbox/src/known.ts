import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { ApiError } from "@loopbacktools/client";
import type { Ask, AskRef } from "@loopbacktools/client";
import { Cause, Effect, Exit } from "effect";
import { Atom } from "effect/reactivity";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { askKey, refOfKey } from "./asks.ts";
import { useClient, useInbox } from "./context.tsx";
import type { InboxClient } from "./state.ts";
import type { Mutable } from "./mutable.ts";

/**
 * Asks the page has met outside the inbox's lists (search results, a mark's answer, a fetch by id),
 * by askKey. Kept per client for as long as it is, past the moments nothing reads them: an ask the
 * person archived stays known after it leaves Recent, and opens again from it.
 */
export const knownAtom = Atom.family((_client: InboxClient) =>
	Atom.keepAlive(Atom.make<ReadonlyMap<string, Ask>>(new Map())),
);

/** Whether `a` changed after `b`, by when each last changed. */
const newer = (a: Ask, b: Ask): boolean => Date.parse(a.updatedAt) > Date.parse(b.updatedAt);

/**
 * Remembers asks the page has met, each by its key: its newer copy, or the one met last where both
 * last changed at once, as a mark (a snooze, an archive) answers with the ask unchanged but for it.
 */
export const useRemember = (): ((asks: ReadonlyArray<Ask>) => void) => {
	const set = useAtomSet(knownAtom(useClient()));

	return useCallback(
		(asks: ReadonlyArray<Ask>) => {
			if (asks.length === 0) {
				return;
			}

			set((held) => {
				const next = new Map(held);

				for (const ask of asks) {
					const key = askKey(ask);
					const was = next.get(key);

					if (was === undefined || !newer(was, ask)) {
						next.set(key, ask);
					}
				}

				return next;
			});
		},
		[set],
	);
};

/** Each known copy, by the inbox's copy of it when the page first met it there: written once. */
const firstSeen = new WeakMap<Ask, Ask | undefined>();

/**
 * The copy of an ask to show, of the inbox's (`listed`) and a known one (`held`): whichever there
 * is, else the newer. A known copy and the inbox's that last changed at once differ only in the
 * person's marks, which leave an ask's `updatedAt` as it was: the known copy is the newer while the
 * inbox's is still the one it was when the known copy was first met, as an archive's answer is until
 * the feed hears of it; once the inbox's copy changes, the inbox's is, as it is after an unarchive on
 * another device. The card (`useAskFor`) and search's rows both show what this picks, so a row and
 * its card never disagree.
 */
export const shownCopy = (listed: Ask | undefined, held: Ask | undefined): Ask | undefined => {
	if (held !== undefined && !firstSeen.has(held)) {
		firstSeen.set(held, listed);
	}

	if (listed === undefined) {
		return held;
	}

	if (held === undefined) {
		return listed;
	}

	return newer(listed, held) || (!newer(held, listed) && firstSeen.get(held) !== listed)
		? listed
		: held;
};

/** The inbox's copy of each ask its lists hold, by key. */
export const useListed = (): ReadonlyMap<string, Ask> => {
	const { open, recent } = useInbox();

	return useMemo(
		() => new Map([...open, ...recent].map((ask) => [askKey(ask), ask] as const)),
		[open, recent],
	);
};

/** What an ask fetched by its owner and id came to, while it isn't held anywhere else. */
type Fetched =
	| { readonly key: string; readonly missing: true }
	| { readonly key: string; readonly failure: string };

/** The ask open beside the list, as `useAskFor` finds it. */
export interface AskFor {
	readonly ask?: Ask;
	/** Loopback has no such ask, or none the person may read any more: it answered 404. */
	readonly missing: boolean;
	/** Being fetched by its owner and id. */
	readonly loading: boolean;
	/** Why fetching it failed, where Loopback didn't answer that it has none. */
	readonly failure?: string;
}

/**
 * The ask open beside the list, named by its owner and id: the inbox's copy or a known one, as
 * `shownCopy` picks, else fetched by its owner and id once. While the ask is fetched, the copy last shown stays on screen, so an ask that leaves the
 * lists, archived or taken away, doesn't blink out before Loopback says where it went.
 *
 * An open ask shown from a known copy, outside the lists, is fetched again each time the inbox
 * changes, while it stays open and unlisted: the feed hears the agent change an ask past the loaded
 * pages, but the inbox leaves it out of its lists (`mergeInboxes` stops each list where its pages
 * do), and the client says which ask a frame named only on a stream of its own sockets. One fetch
 * at a time for it, and one more where the inbox changed while that was on its way; a 404 lets go of
 * the copy, so it is fetched as any unknown ask is, and said to be gone.
 */
export const useAskFor = (ref: AskRef | null): AskFor => {
	const key = ref === null ? null : askKey(ref);
	// The ask as its key names it, the same for as long as the key is, however a host names it.
	const wantedRef = useMemo(() => (key === null ? null : refOfKey(key)), [key]);
	const client = useClient();
	const inbox = useInbox();
	const known = useAtomValue(knownAtom(client));
	const remember = useRemember();
	const [shown, setShown] = useState<{ readonly key: string; readonly ask: Ask } | null>(null);
	const [fetched, setFetched] = useState<Fetched | null>(null);
	const setKnown = useAtomSet(knownAtom(client));
	// Each ask being fetched again, by key, and whether the inbox changed while it was on its way.
	const refreshing = useRef(new Map<string, boolean>());
	const seenInbox = useRef(inbox);

	const listed =
		key === null
			? undefined
			: [...inbox.open, ...inbox.recent].find((each) => askKey(each) === key);

	const held = key === null ? undefined : known.get(key);
	const found = shownCopy(listed, held);

	// Only once the inbox has its lists can it say an ask isn't in them.
	const wanted = key !== null && found === undefined && inbox.status !== "connecting";
	useEffect(() => {
		if (!wanted || key === null || wantedRef === null) {
			return undefined;
		}

		let current = true;
		void Effect.runPromiseExit(client.ask(wantedRef)).then((exit) => {
			if (!current) {
				return;
			}

			if (Exit.isSuccess(exit)) {
				remember([exit.value]);

				return;
			}

			const failure = Cause.squash(exit.cause);
			setFetched(
				failure instanceof ApiError && failure.status === 404
					? { key, missing: true }
					: { key, failure: failure instanceof Error ? failure.message : "no reason given" },
			);
		});

		return () => {
			current = false;
		};
	}, [wanted, key, wantedRef, client, remember]);

	// An open ask shown from a known copy, outside the lists, follows the inbox by being fetched again.
	const followed =
		key !== null && listed === undefined && held !== undefined && held.status !== "closed";

	const refresh = useCallback(
		(asked: AskRef) => {
			const of = askKey(asked);
			const flights = refreshing.current;

			if (flights.has(of)) {
				flights.set(of, true);

				return;
			}

			flights.set(of, false);

			const run = (): void => {
				void Effect.runPromiseExit(client.ask(asked)).then((exit) => {
					if (Exit.isSuccess(exit)) {
						remember([exit.value]);
					} else {
						const failure = Cause.squash(exit.cause);

						if (failure instanceof ApiError && failure.status === 404) {
							setKnown((all) => {
								const next = new Map(all);
								next.delete(of);

								return next;
							});
						}
					}

					if (flights.get(of) === true) {
						flights.set(of, false);
						run();
					} else {
						flights.delete(of);
					}
				});
			};

			run();
		},
		[client, remember, setKnown],
	);

	useEffect(() => {
		const changed = seenInbox.current !== inbox;
		seenInbox.current = inbox;

		if (changed && followed && wantedRef !== null) {
			refresh(wantedRef);
		}
	}, [inbox, followed, wantedRef, refresh]);

	if (found !== undefined && key !== null) {
		if (shown?.key !== key || shown.ask !== found) {
			setShown({ key, ask: found });
		}

		// Found again: should it leave the lists once more, it is fetched afresh.
		if (fetched?.key === key) {
			setFetched(null);
		}
	}

	const settled = fetched !== null && fetched.key === key ? fetched : null;
	const loading = wanted && settled === null;
	const asked: Mutable<Pick<AskFor, "ask">> = {};

	if (found !== undefined) {
		asked.ask = found;
	} else if (loading && shown !== null && shown.key === key) {
		asked.ask = shown.ask;
	}

	const asking: Mutable<AskFor> = {
		...asked,
		missing: settled !== null && "missing" in settled,
		loading,
	};

	if (settled !== null && "failure" in settled) {
		asking.failure = settled.failure;
	}

	return asking;
};
