import { hasWords, refOfKey } from "@loopbacktools/client";
import type { Ask, AskRef } from "@loopbacktools/client";
import { use, useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { askKey, turnOf, turnsOf } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { forgetWorkings } from "./diagram/working.ts";
import { isJsonObject, isString } from "./guards.ts";
import { parseJson } from "./json.ts";
import type { Json } from "./json.ts";
import { heldMemories, PageMemoryContext } from "./memory.ts";
import type { PageMemory } from "./memory.ts";
import { useMe } from "./people.tsx";
import { looksLikeSecret } from "./secrets.ts";

/** Where every draft is kept in this browser: under this, then the reader, the ask's key and the part. */
const DRAFTS = "loopback.draft.";

/** Where every draft of `reader`'s is kept: their id, written without a `.`, then one. */
const readerKey = (reader: string): string =>
	`${DRAFTS}${encodeURIComponent(reader).replaceAll(".", "%2E")}.`;

/**
 * Where one part of the reply to an ask is kept in this browser until it is sent: under the reader's
 * id, so what one person wrote is never what the next person to open the ask on this browser is
 * shown. The id is written without a `.`, so the key reads back as `<reader>.<ask's key>.<part>`.
 */
export const draftKey = (reader: string, ask: AskRef, part: string): string =>
	`${readerKey(reader)}${askKey(ask)}.${part}`;

/**
 * Where the signed-in person keeps one part of the reply to `ask`, once Loopback has said who they
 * are: `undefined` until then, and a draft with no key lasts as long as the page.
 */
export const useDraftKey = (ask: AskRef, part: string): string | undefined => {
	const me = useMe();

	return me === undefined ? undefined : draftKey(me, ask, part);
};

/**
 * Lets go of every draft kept in this browser, whoever's, a reply flagged as looking like a secret
 * included, every draft, reply and place a mounted inbox holds for the page, and every edit of a diagram
 * not sent yet: what the app does when someone signs out, so the next person to sign in finds none
 * of it.
 *
 * With a `reader`, only theirs: what the app does when one of the accounts signed in here signs out
 * and the rest stay. Their drafts and edits go, in this browser and on the page, and so does every
 * place the page holds and what of an ask had been on screen: those are kept by their ask, not by
 * whose they are, and what one person saw is never taken as seen by the next.
 */
export const forgetDrafts = (reader?: string): void => {
	const prefix = reader === undefined ? DRAFTS : readerKey(reader);

	for (const memory of heldMemories()) {
		for (const kept of [memory.drafts, memory.replies]) {
			for (const key of kept.keys()) {
				if (key.startsWith(prefix)) {
					kept.delete(key);
				}
			}
		}

		memory.places.clear();
	}

	forgetWorkings(reader);

	try {
		const kept = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at));

		for (const key of kept) {
			if (key?.startsWith(prefix) === true) {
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

/** The words of each answer, comment or reply in a list or by its key. */
const textsOf = (each: Json = null): ReadonlyArray<Json | undefined> =>
	(isJsonObject(each) ? Object.values(each) : isList(each) ? each : []).map((one) =>
		isJsonObject(one) ? one.text : undefined,
	);

/** The words in what one part of a draft keeps: none of what was picked or ticked. */
const wordsIn = (kept: Json): ReadonlyArray<string> => {
	const all = isJsonObject(kept)
		? [...textsOf(kept), kept.comment, ...textsOf(kept.notes), ...textsOf(kept.replies)]
		: [kept];

	return all.filter((each) => isString(each)).filter(hasWords);
};

/** The parts of a draft that hold words: a box's, a question's answers', and a review's comments. */
const WORDED = ["answers", "comment", "review", "reviewParts"];

/** What `reader` has written to `ask` and not sent, as the page holds it, or else this browser. */
export const unsentWords = (
	memory: PageMemory,
	reader: string,
	ask: AskRef,
): ReadonlyArray<string> =>
	WORDED.flatMap((part) => {
		const key = draftKey(reader, ask, part);
		const page = memory.drafts.get(key);

		try {
			return page === undefined ? readDraft(key, wordsIn, []) : wordsIn(parseJson(page));
		} catch {
			return [];
		}
	});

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

const isList = (value: Json): value is ReadonlyArray<Json> => Array.isArray(value);

/**
 * What was written before the draft had a key, `early`, with what is `kept` there: words stand after
 * the kept ones on a line of their own, unless those end with them already, a list holds both, and
 * anything else is as it was kept.
 */
const joined = (kept: Json, early: Json): Json => {
	if (isString(kept) && isString(early)) {
		const has = early === "" || kept === early || kept.endsWith(`\n${early}`);

		return has ? kept : kept === "" ? early : `${kept}\n${early}`;
	}

	if (isList(kept) && isList(early)) {
		const held = new Set(kept.map((each) => JSON.stringify(each)));

		return [...kept, ...early.filter((each) => !held.has(JSON.stringify(each)))];
	}

	if (isJsonObject(kept) && isJsonObject(early)) {
		return Object.fromEntries(
			[...new Set([...Object.keys(kept), ...Object.keys(early)])].map((key) => [
				key,
				kept[key] === undefined || early[key] === undefined
					? (kept[key] ?? early[key] ?? null)
					: joined(kept[key], early[key]),
			]),
		);
	}

	return kept;
};

/** A draft as its view holds it: `isEarly` from when the key came to words already there, to the next change. */
interface Held<T> {
	readonly at: string | undefined;
	readonly value: T;
	/** The page's own copy as the value was read from it, or written to it: another since is another view's. */
	readonly page: string | undefined;
	readonly isEarly?: boolean;
}

/** A draft as it is, what keeps another in its place, and what changes it as it is by now (`useDraft`). */
export type Draft<T> = readonly [
	value: T,
	keep: (next: T) => void,
	change: (how: (now: T) => T) => void,
];

const unfollowed = () => () => {};

/** Whether two drafts would be kept as the same words. */
const isSame = <T>(one: T, other: T): boolean => JSON.stringify(one) === JSON.stringify(other);

/**
 * What `useDraft` and `usePageDraft` keep under `key`: for the life of the page, in the memory of the
 * inbox around (`PageMemory`), and where `stored`, in this browser's storage as well.
 */
const useKept = <T>(
	key: string | undefined,
	decode: (kept: Json) => T,
	empty: T,
	stored: boolean,
): Draft<T> => {
	const memory = use(PageMemoryContext);

	const pageAt = (at: string | undefined) =>
		at === undefined ? undefined : memory?.drafts.get(at);

	// Followed, as another view of the ask may change it: the one a reply was sent from lets go of what
	// went, though the person has left it and come back to a new one.
	const onPage = useSyncExternalStore(
		memory?.drafts.follow ?? unfollowed,
		() => pageAt(key),
		() => pageAt(key),
	);

	// The page's own copy first: it holds what storage won't, and is never older than storage's.
	const load = (at: string | undefined): Held<T> => {
		const page = pageAt(at);

		if (page !== undefined) {
			try {
				return { at, page, value: decode(parseJson(page)) };
			} catch {
				// Read from storage instead, as though the page had none.
			}
		}

		return { at, page, value: at === undefined || !stored ? empty : readDraft(at, decode, empty) };
	};

	const [held, setHeld] = useState(() => load(key));
	let current = held;

	const isEmpty = (value: T): boolean => isSame(value, empty);
	const asJson = (value: T): Json => parseJson(JSON.stringify(value));

	// The key arrives once Loopback says who is reading: what is kept for them is read then, and what
	// they wrote meanwhile stays, after it. It is theirs: another person's view is drawn afresh
	// (`AskDetail`). Of what is kept for the page alone, as which view was open, only one can hold.
	if (held.at !== key) {
		const kept = load(key);
		const isFirst = isEmpty(kept.value);
		const isEarly = held.at === undefined && !isEmpty(held.value) && (stored || isFirst);

		const value = (): T =>
			isFirst ? held.value : decode(joined(asJson(kept.value), asJson(held.value)));

		current = isEarly ? { at: key, page: kept.page, value: value(), isEarly } : kept;
		setHeld(current);
	} else if (held.page !== onPage) {
		current = load(key);
		setHeld(current);
	}

	const store = (next: T) => {
		if (key === undefined) {
			return;
		}

		const kept = JSON.stringify(next);
		const emptied = isEmpty(next);

		// An emptied one too: that it is empty now is news to another view, which may have read it from storage.
		memory?.drafts.set(key, kept);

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

	const keep = (next: T) => {
		store(next);
		setHeld({ at: key, page: pageAt(key), value: next });
	};

	const change = (how: (now: T) => T) => {
		const now = key === undefined ? held.value : load(key).value;
		const next = how(now);

		if (!isSame(next, now)) {
			keep(next);
		}
	};

	const { isEarly = false, value } = current;

	// Once, as though it had been written now: a sign-out later lets go of it as of any draft.
	const keepEarly = useEffectEvent(() => store(value));

	useEffect(() => {
		if (isEarly) {
			keepEarly();
		}
	}, [isEarly]);

	return [value, keep, change];
};

/**
 * Something the person has written or picked and not yet sent, kept in this browser under `key`
 * (`draftKey`, by `useDraftKey`): a reload onto a newer Loopback, or the agent's next turn, loses
 * none of it. Setting it back to `empty` removes it; where storage is unavailable, as in a private
 * window, it lasts as long as the page. A draft with words in it that read as a secret lasts as long
 * as the page and is never written to storage. A draft with no key yet lasts as long as its view,
 * and is kept under the key once there is one, after what is kept there already.
 *
 * Every view of a draft shows it as it is by now, whichever changed it: a reply lets go of what it sent
 * from the view it was sent in, and the person may have left that and come back meanwhile. `change`
 * changes it as it is by now, and not as its own view last drew it.
 */
export const useDraft = <T>(
	key: string | undefined,
	decode: (kept: Json) => T,
	empty: T,
): Draft<T> => useKept(key, decode, empty, true);

/**
 * What the person had open in `ask`, kept for the life of the page and never in storage, as `part`
 * of what they keep for it at the turn it is at (`turnsOf`): which of several questions was open,
 * the box asking why they can't, a plan shown as written or rendered, a comment being written.
 * Going to another ask and coming back on the same turn finds it so; the ask's next turn, the
 * agent's answer or its new version, opens as though nothing was, as each turn's view, drawn
 * afresh, did before the page kept any of it, so a plan's new version opens in Raw wherever a line
 * hides, whatever was chosen on the last. The part is kept with the turn after an `@`, never a
 * `.`, so its key reads back as a draft's (`sweepDrafts`).
 */
export const usePageDraft = <T>(
	ask: KnownAsk,
	part: string,
	decode: (kept: Json) => T,
	empty: T,
): Draft<T> => useKept(useDraftKey(ask, `${part}@${turnsOf(ask)}`), decode, empty, false);

/** A yes or no kept as a draft: `true`, or anything else as no. */
export const keptYes = (kept: Json): boolean => kept === true;

/** Words kept as a draft: a string, or nothing. */
export const keptText = (kept: Json): string => (isString(kept) ? kept : "");
