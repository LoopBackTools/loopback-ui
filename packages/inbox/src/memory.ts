import { createContext, useEffect, useState } from "react";
import type { Sighted } from "./sight.ts";

/**
 * Where an ask was scrolled to as the person left it, and the turn its thread was at then: coming
 * back on the same turn finds it there again.
 */
export interface Place {
	readonly top: number;
	readonly turn: string;
}

/**
 * What the inbox holds for the life of the page, beside what it keeps in this browser's storage:
 * every draft by its key (`draftKey`), written as storage writes it, those storage won't take
 * included, and what the person had open in an ask; where each ask was scrolled to as they left it,
 * and what of it had been on screen, by the ask's key. Going to another ask and coming back finds all
 * of it as it was.
 */
export interface PageMemory {
	readonly drafts: Map<string, string>;
	readonly places: Map<string, Place>;
	readonly sights: Map<string, Sighted>;
}

/** Every memory a mounted inbox holds now: what signing out lets go of, and a close sweeps. */
const held = new Set<PageMemory>();

/** The memory of the inbox around: `null` outside one, where drafts last as long as their view. */
export const PageMemoryContext = createContext<PageMemory | null>(null);

/** A memory for as long as the caller is mounted, `InboxProvider`'s: one `heldMemories` reaches. */
export const useHeldMemory = (): PageMemory => {
	const [memory] = useState<PageMemory>(() => ({
		drafts: new Map(),
		places: new Map(),
		sights: new Map(),
	}));

	useEffect(() => {
		held.add(memory);

		return () => {
			held.delete(memory);
		};
	}, [memory]);

	return memory;
};

/** Every memory mounted inboxes hold now. */
export const heldMemories = (): ReadonlySet<PageMemory> => held;
