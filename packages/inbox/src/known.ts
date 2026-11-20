import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { ApiError, type Ask, type LoopbackApi } from "@loopbacktools/client";
import { Cause, Effect, Exit } from "effect";
import { Atom } from "effect/reactivity";
import { useCallback, useEffect, useState } from "react";
import { askKey } from "./asks.ts";
import { useClient, useInbox } from "./context.tsx";

/**
 * Asks the page has met outside the inbox's lists (search results, a mark's answer, a fetch by id),
 * by askKey. Kept per client for as long as it is, past the moments nothing reads them: an ask the
 * person archived stays known after it leaves Recent, and opens again from it.
 */
export const knownAtom = Atom.family((_client: LoopbackApi) =>
	Atom.keepAlive(Atom.make<ReadonlyMap<string, Ask>>(new Map())),
);

/** Whether `a` changed after `b`, by when each last changed. */
const newer = (a: Ask, b: Ask): boolean => Date.parse(a.updatedAt) > Date.parse(b.updatedAt);

/**
 * Remembers asks the page has met, each by its key: its newer copy, or the one met last where both
 * last changed at once, as a mark (a snooze, an archive) answers with the ask unchanged but for it.
 */
export const useRemember = (): ((asks: readonly Ask[]) => void) => {
	const set = useAtomSet(knownAtom(useClient()));
	return useCallback(
		(asks: readonly Ask[]) => {
			if (asks.length === 0) return;
			set((held) => {
				const next = new Map(held);
				for (const ask of asks) {
					const key = askKey(ask);
					const was = next.get(key);
					if (was === undefined || !newer(was, ask)) next.set(key, ask);
				}
				return next;
			});
		},
		[set],
	);
};

/** What an ask fetched by its id came to, while it isn't held anywhere else. */
type Fetched =
	| { readonly key: string; readonly missing: true }
	| { readonly key: string; readonly failure: string };

/** The ask open beside the list, as `useAskFor` finds it. */
export interface AskFor {
	readonly ask?: Ask;
	/** Loopback has no such ask, or none the person may read any more: it answered 404. */
	readonly missing: boolean;
	/** Being fetched by its id. */
	readonly loading: boolean;
	/** Why fetching it by its id failed, where Loopback didn't answer that it has none. */
	readonly failure?: string;
}

/**
 * The ask open beside the list: the inbox's copy, else the newer of a known copy, else fetched by id
 * once.
 *
 * A known copy and the inbox's that last changed at once differ only in the person's marks, which
 * leave an ask's `updatedAt` as it was: the known copy is the newer while the inbox's is still the
 * one it was when the known copy was first seen here, as an archive's answer is until the feed hears
 * of it; once the inbox's copy changes, the inbox's is, as it is after an unarchive on another
 * device. While the ask is fetched, the copy last shown stays on screen, so an ask that leaves the
 * lists, archived or taken away, doesn't blink out before Loopback says where it went.
 */
export const useAskFor = (key: string | null): AskFor => {
	const client = useClient();
	const inbox = useInbox();
	const known = useAtomValue(knownAtom(client));
	const remember = useRemember();
	// Each known copy, by the inbox's copy of it when this first saw it: a cache, written once.
	const [firstSeen] = useState(() => new WeakMap<Ask, Ask | undefined>());
	const [shown, setShown] = useState<{ readonly key: string; readonly ask: Ask } | null>(null);
	const [fetched, setFetched] = useState<Fetched | null>(null);

	const listed =
		key === null
			? undefined
			: [...inbox.open, ...inbox.recent].find((each) => askKey(each) === key);
	const held = key === null ? undefined : known.get(key);
	if (held !== undefined && !firstSeen.has(held)) firstSeen.set(held, listed);
	const found =
		listed === undefined
			? held
			: held === undefined
				? listed
				: newer(listed, held) || (!newer(held, listed) && firstSeen.get(held) !== listed)
					? listed
					: held;

	// Only once the inbox has its lists can it say an ask isn't in them.
	const wanted = key !== null && found === undefined && inbox.status !== "connecting";
	useEffect(() => {
		if (!wanted || key === null) return undefined;
		let current = true;
		void Effect.runPromiseExit(client.ask(key)).then((exit) => {
			if (!current) return;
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
	}, [wanted, key, client, remember]);

	if (found !== undefined && key !== null) {
		if (shown?.key !== key || shown.ask !== found) setShown({ key, ask: found });
		// Found again: should it leave the lists once more, it is fetched afresh.
		if (fetched?.key === key) setFetched(null);
	}
	const settled = fetched !== null && fetched.key === key ? fetched : null;
	const loading = wanted && settled === null;
	return {
		...(found !== undefined
			? { ask: found }
			: loading && shown !== null && shown.key === key
				? { ask: shown.ask }
				: {}),
		missing: settled !== null && "missing" in settled,
		loading,
		...(settled !== null && "failure" in settled ? { failure: settled.failure } : {}),
	};
};
