import type { Ask, AskRef } from "@loopbacktools/client";
import { useState } from "react";
import { askKey } from "./asks.ts";
import { isString } from "./guards.ts";
import type { Json } from "./json.ts";

/** Where every draft is kept in this browser: under this, then the ask's key, then the part. */
const DRAFTS = "loopback.draft.";

/** Where one part of the reply to an ask is kept in this browser until it is sent. */
export const draftKey = (ask: AskRef, part: string): string => `${DRAFTS}${askKey(ask)}.${part}`;

/**
 * Lets go of everything kept in this browser for each of `asks` that is closed: every part of its
 * draft, a reply flagged as looking like a secret included. A closed ask takes no reply, so nothing
 * kept for one would ever be sent, however it closed: answered here, by its agent, in the terminal or
 * from another device.
 */
export const sweepDrafts = (asks: ReadonlyArray<Ask>): void => {
	const closed = new Set(asks.flatMap((ask) => (ask.status === "closed" ? [askKey(ask)] : [])));

	if (closed.size === 0) {
		return;
	}

	try {
		const kept = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at));

		for (const key of kept) {
			if (key === null || !key.startsWith(DRAFTS)) {
				continue;
			}

			// `loopback.draft.<askKey>.<part>`: the part is a word, the key whatever lies before it.
			const of = key.slice(DRAFTS.length, key.lastIndexOf("."));

			if (closed.has(of)) {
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

		// SAFETY: what `JSON.parse` gives is JSON: null, a boolean, a number, a string, or arrays and
		// objects of them. `decode` reads it as leniently as it was kept.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a check that it is JSON would refuse a number past a double's range, which JSON.parse reads as Infinity and this keeps
		return kept === null ? empty : decode(JSON.parse(kept) as Json);
	} catch {
		return empty;
	}
};

/**
 * Something the person has written or picked and not yet sent, kept in this browser under `key`
 * (`draftKey`): a reload onto a newer Loopback, or the agent's next turn, loses none of it. Setting
 * it back to `empty` removes it; where storage is unavailable, as in a private window, it lasts as
 * long as the page.
 */
export const useDraft = <T>(
	key: string,
	decode: (kept: Json) => T,
	empty: T,
): readonly [T, (next: T) => void] => {
	const [draft, setDraft] = useState<T>(() => readDraft(key, decode, empty));

	const keep = (next: T) => {
		setDraft(next);

		try {
			const kept = JSON.stringify(next);

			if (kept === JSON.stringify(empty)) {
				localStorage.removeItem(key);
			} else {
				localStorage.setItem(key, kept);
			}
		} catch {
			// Storage can be unavailable; the draft then lasts as long as the page.
		}
	};

	return [draft, keep] as const;
};

/** Words kept as a draft: a string, or nothing. */
export const keptText = (kept: Json): string => (isString(kept) ? kept : "");
