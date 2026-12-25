import { use, useLayoutEffect, useRef } from "react";
import { PageMemoryContext } from "./memory.ts";
import { MOVED_MS } from "./presses.ts";
import type { Presses } from "./presses.ts";
import { DOCK } from "./sight.ts";

/*
 * A button that something other than the person moves takes no press at first: their finger was on its way
 * to what stood there before. Being asked for what they haven't seen doesn't stand in for that, as what
 * comes into sight with the button has been seen half a second later.
 */

/** What the person can press or write in. */
const PRESSED =
	"a[href], button, input, label, select, summary, textarea, [contenteditable=true], [role=button], [role=checkbox], [role=menuitem], [role=option], [role=radio]";

/** Whether the person sees any of `element` now: something of it at its top, its middle or its bottom. */
const isInView = (element: Element): boolean => {
	const { top, bottom, left, width } = element.getBoundingClientRect();
	const from = Math.max(top, 0) + 1;
	const to = Math.min(bottom, window.innerHeight) - 1;

	return (
		from < to &&
		[from, (from + to) / 2, to].some((y) => {
			const at = document.elementFromPoint(left + width / 2, y);

			return at !== null && element.contains(at);
		})
	);
};

/** Something the person can press, and by how many pixels it stands lower than it did. */
export interface Moved {
	readonly element: Element;
	readonly by: number;
}

/**
 * Notes where everything the person can press stands. What it answers tells what stands elsewhere since,
 * or is new, of all they saw before or see now: a button that comes into sight comes under a finger as
 * one does that was there.
 */
export const standing = (): (() => ReadonlyArray<Moved>) => {
	const stood = new Map(
		[...document.querySelectorAll(PRESSED)].map((element) => {
			const { top, left } = element.getBoundingClientRect();

			return [element, { top, left, seen: isInView(element) }];
		}),
	);

	return () =>
		[...document.querySelectorAll(PRESSED)].flatMap((element) => {
			const was = stood.get(element);
			const { top, left } = element.getBoundingClientRect();
			const by = was === undefined ? 0 : top - was.top;

			if (was !== undefined && Math.abs(by) < 1 && Math.abs(left - was.left) < 1) {
				return [];
			}

			return was?.seen === true || isInView(element) ? [{ element, by }] : [];
		});
};

/**
 * Takes no press on `moved` that began within `MOVED_MS` of now, or before: the next one counts. A press without a pointer, as by a key
 * or a screen reader, goes to what has the focus wherever that stands, and counts. In the dock, where an
 * answer may be on its way, the press goes on and `presses` hears of it: the answer is held as it is
 * sent, and the dock says so. Of anything else, a fold or a link, nothing is said.
 */
export const holdOff = (moved: ReadonlyArray<Moved>, presses?: Presses): void => {
	if (moved.length === 0) {
		return;
	}

	const listening = new AbortController();

	document.addEventListener(
		"click",
		(event) => {
			const under = event.composedPath();

			const button = moved.find(({ element }) => under.includes(element))?.element;

			if (event.detail === 0 || button === undefined) {
				return;
			}

			if (presses !== undefined && button.closest(`[${DOCK}]`) !== null) {
				presses.moved();
			} else {
				event.preventDefault();
				event.stopImmediatePropagation();
			}
		},
		{ capture: true, signal: listening.signal },
	);

	const stop = () => listening.abort();

	setTimeout(() => {
		if (presses === undefined) {
			stop();
		} else {
			presses.onceUp(stop);
		}
	}, MOVED_MS);
};

/**
 * What to call right before a change of state that isn't the person's doing: once it is drawn, whatever it
 * moved takes no press at first (`holdOff`).
 */
export const useMoving = (): (() => void) => {
	const moved = useRef<(() => ReadonlyArray<Moved>) | undefined>(undefined);
	const presses = use(PageMemoryContext)?.presses;

	useLayoutEffect(() => {
		if (moved.current !== undefined) {
			holdOff(moved.current(), presses);
			moved.current = undefined;
		}
	});

	return () => {
		moved.current ??= standing();
	};
};
