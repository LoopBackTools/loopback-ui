import { useState } from "react";
import { askKey } from "./asks.ts";

/** Where one part of the reply to an ask is kept in this browser until it is sent. */
export const draftKey = (
	ask: { readonly id: string; readonly owner?: string | undefined },
	part: string,
): string => `loopback.draft.${askKey(ask)}.${part}`;

/** A draft as it was kept, read as leniently as another version of this page may have left it. */
const readDraft = <T>(key: string, decode: (kept: unknown) => T, empty: T): T => {
	try {
		const kept = localStorage.getItem(key);
		return kept === null ? empty : decode(JSON.parse(kept));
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
	decode: (kept: unknown) => T,
	empty: T,
): readonly [T, (next: T) => void] => {
	const [draft, setDraft] = useState<T>(() => readDraft(key, decode, empty));
	const keep = (next: T) => {
		setDraft(next);
		try {
			const kept = JSON.stringify(next);
			if (kept === JSON.stringify(empty)) localStorage.removeItem(key);
			else localStorage.setItem(key, kept);
		} catch {
			// Storage can be unavailable; the draft then lasts as long as the page.
		}
	};
	return [draft, keep] as const;
};

/** Words kept as a draft: a string, or nothing. */
export const keptText = (kept: unknown): string => (typeof kept === "string" ? kept : "");
