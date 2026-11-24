import { refOfKey } from "@loopbacktools/client";
import type { Ask, AskRef } from "@loopbacktools/client";
import { use, useState } from "react";
import { askKey, turnOf, turnsOf } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { isJsonObject, isString } from "./guards.ts";
import { parseJson } from "./json.ts";
import type { Json } from "./json.ts";
import { heldMemories, PageMemoryContext } from "./memory.ts";
import { useMe } from "./people.tsx";
import { looksLikeSecret } from "./secrets.ts";

/** Where every draft is kept in this browser: under this, then the reader, the ask's key and the part. */
const DRAFTS = "loopback.draft.";

/**
 * Where one part of the reply to an ask is kept in this browser until it is sent: under the reader's
 * id, so what one person wrote is never what the next person to open the ask on this browser is
 * shown. The id is written without a `.`, so the key reads back as `<reader>.<ask's key>.<part>`.
 */
export const draftKey = (reader: string, ask: AskRef, part: string): string =>
	`${DRAFTS}${encodeURIComponent(reader).replaceAll(".", "%2E")}.${askKey(ask)}.${part}`;

/**
 * Where the signed-in person keeps one part of the reply to `ask`, once Loopback has said who they
 * are: `undefined` until then, and a draft with no key lasts as long as the page.
 */
export const useDraftKey = (ask: AskRef, part: string): string | undefined => {
	const me = useMe();

	return me === undefined ? undefined : draftKey(me, ask, part);
};

/**
 * Where the signed-in person keeps one part of what they had open in `ask` at the turn it is at
 * (`turnsOf`), as `useDraftKey` does: the ask's next turn, the agent's answer or its new version,
 * opens as though nothing was, as each turn's view, drawn afresh, did before the page kept any of
 * it. The part is written with the turn after an `@`, never a `.`, so the key reads back as a
 * draft's (`sweepDrafts`).
 */
export const useTurnKey = (ask: KnownAsk, part: string): string | undefined =>
	useDraftKey(ask, `${part}@${turnsOf(ask)}`);

/**
 * Lets go of every draft kept in this browser, whoever's, a reply flagged as looking like a secret
 * included, and every draft and place a mounted inbox holds for the page: what the app does when
 * someone signs out, so the next person to sign in finds none of it.
 */
export const forgetDrafts = (): void => {
	for (const memory of heldMemories()) {
		memory.drafts.clear();
		memory.places.clear();
	}

	try {
		const kept = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at));

		for (const key of kept) {
			if (key?.startsWith(DRAFTS) === true) {
				localStorage.removeItem(key);
			}
		}
	} catch {
		// Storage can be unavailable; there is then nothing kept to let go of.
	}
};

/**
 * Lets go of everything kept in this browser for each of `asks` that is closed: every part of its
 * draft, a reply flagged as looking like a secret included, and where it was scrolled to before it
 * closed. A closed ask takes no reply, so nothing kept for one would ever be sent, however it closed:
 * answered here, by its agent, in the terminal or from another device. A draft kept in a shape `draftKey` never writes, as drafts were kept before
 * they were kept by reader, goes too: no one reads it back.
 */
export const sweepDrafts = (asks: ReadonlyArray<Ask>): void => {
	const closed = new Set(asks.flatMap((ask) => (ask.status === "closed" ? [askKey(ask)] : [])));

	// The turn each closed ask closed on: a place kept from an earlier turn is never gone back to.
	const closedOn = new Map(
		asks.flatMap((ask) =>
			ask.status === "closed" && ask.kind !== "unknown"
				? [[askKey(ask), turnOf(ask)] as const]
				: [],
		),
	);

	// `loopback.draft.<reader>.<askKey>.<part>`: the reader has no `.` in it and the part is a word,
	// the ask's key whatever lies between, read as the contract reads one (`refOfKey`). A key that
	// doesn't read so, `draftKey` never wrote.
	const gone = (key: string): boolean => {
		const rest = key.slice(DRAFTS.length);
		const of = refOfKey(rest.slice(rest.indexOf(".") + 1, rest.lastIndexOf(".")));

		return of === undefined || closed.has(askKey(of));
	};

	for (const memory of heldMemories()) {
		for (const key of memory.drafts.keys()) {
			if (gone(key)) {
				memory.drafts.delete(key);
			}
		}

		for (const [key, place] of memory.places) {
			if (closed.has(key) && place.turn !== closedOn.get(key)) {
				memory.places.delete(key);
			}
		}
	}

	try {
		const kept = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at));

		for (const key of kept) {
			if (key !== null && key.startsWith(DRAFTS) && gone(key)) {
				localStorage.removeItem(key);
			}
		}
	} catch {
		// Storage can be unavailable; there is then nothing kept to let go of.
	}
};

/** A draft as it was kept, read as leniently as another version of this page may have left it. */
const readDraft = <T>(key: string, decode: (kept: Json) => T, empty: T): T => {
	try {
		const kept = localStorage.getItem(key);

		return kept === null ? empty : decode(parseJson(kept));
	} catch {
		return empty;
	}
};

/** Whether any words in `kept`, at any depth, read as a secret. */
const holdsSecret = (kept: Json): boolean => {
	if (isString(kept)) {
		return looksLikeSecret(kept);
	}

	if (Array.isArray(kept)) {
		return kept.some(holdsSecret);
	}

	return isJsonObject(kept) && Object.values(kept).some(holdsSecret);
};

/**
 * What `useDraft` and `usePageDraft` keep under `key`: for the life of the page, in the memory of the
 * inbox around (`PageMemory`), and where `stored`, in this browser's storage as well.
 */
const useKept = <T>(
	key: string | undefined,
	decode: (kept: Json) => T,
	empty: T,
	stored: boolean,
): readonly [T, (next: T) => void] => {
	const memory = use(PageMemoryContext);

	// The page's own copy first: it holds what storage won't, and is never older than storage's.
	const load = (at: string | undefined) => {
		const page = at === undefined ? undefined : memory?.drafts.get(at);

		if (page !== undefined) {
			try {
				return { at, value: decode(parseJson(page)) };
			} catch {
				// Read from storage instead, as though the page had none.
			}
		}

		return { at, value: at === undefined || !stored ? empty : readDraft(at, decode, empty) };
	};

	const [held, setHeld] = useState(() => load(key));
	let current = held;

	// The key arrives once Loopback says who is reading: what is kept for them is read then.
	if (held.at !== key) {
		current = load(key);
		setHeld(current);
	}

	const keep = (next: T) => {
		setHeld({ at: key, value: next });

		if (key === undefined) {
			return;
		}

		const kept = JSON.stringify(next);
		const emptied = kept === JSON.stringify(empty);

		if (emptied) {
			memory?.drafts.delete(key);
		} else {
			memory?.drafts.set(key, kept);
		}

		if (!stored) {
			return;
		}

		try {
			if (emptied || holdsSecret(parseJson(kept))) {
				localStorage.removeItem(key);
			} else {
				localStorage.setItem(key, kept);
			}
		} catch {
			// Storage can be unavailable; the draft then lasts as long as the page.
		}
	};

	return [current.value, keep] as const;
};

/**
 * Something the person has written or picked and not yet sent, kept in this browser under `key`
 * (`draftKey`, by `useDraftKey`): a reload onto a newer Loopback, or the agent's next turn, loses
 * none of it. Setting it back to `empty` removes it; where storage is unavailable, as in a private
 * window, it lasts as long as the page. A draft with words in it that read as a secret lasts as long
 * as the page and is never written to storage. A draft with no key yet lasts as long as its view.
 */
export const useDraft = <T>(
	key: string | undefined,
	decode: (kept: Json) => T,
	empty: T,
): readonly [T, (next: T) => void] => useKept(key, decode, empty, true);

/**
 * What the person had open in an ask, kept for the life of the page and never in storage, under
 * `key` as a draft is: which of several questions was open, the box asking why they can't, a plan
 * shown as written, a comment being written. Going to another ask and coming back finds it so.
 */
export const usePageDraft = <T>(
	key: string | undefined,
	decode: (kept: Json) => T,
	empty: T,
): readonly [T, (next: T) => void] => useKept(key, decode, empty, false);

/** A yes or no kept as a draft: `true`, or anything else as no. */
export const keptYes = (kept: Json): boolean => kept === true;

/** Words kept as a draft: a string, or nothing. */
export const keptText = (kept: Json): string => (isString(kept) ? kept : "");
