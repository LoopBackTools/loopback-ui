import { useLayoutEffect, useRef } from "react";

/*
 * A button that something other than the person moves takes no press at first: their finger was on its way
 * to what stood there before. Being asked for what they haven't seen doesn't stand in for that, as what
 * comes into sight with the button has been seen half a second later.
 */

/** What the person can press or write in. */
const PRESSED =
	"a[href], button, input, label, select, summary, textarea, [contenteditable=true], [role=button], [role=checkbox], [role=menuitem], [role=option], [role=radio]";

/** How long what moved takes no press, in milliseconds. */
const MOVED_MS = 700;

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
 * Takes no press on `moved` for `MOVED_MS`, and says so to nobody: the next one counts. A press without a
 * pointer, as by a key or a screen reader, goes to what has the focus wherever that stands, and counts.
 */
export const holdOff = (moved: ReadonlyArray<Moved>): void => {
	if (moved.length === 0) {
		return;
	}

	const listening = new AbortController();

	document.addEventListener(
		"click",
		(event) => {
			const under = event.composedPath();

			if (event.detail > 0 && moved.some(({ element }) => under.includes(element))) {
				event.preventDefault();
				event.stopImmediatePropagation();
			}
		},
		{ capture: true, signal: listening.signal },
	);

	setTimeout(() => listening.abort(), MOVED_MS);
};

/**
 * What to call right before a change of state that isn't the person's doing: once it is drawn, whatever it
 * moved takes no press at first (`holdOff`).
 */
export const useMoving = (): (() => void) => {
	const moved = useRef<(() => ReadonlyArray<Moved>) | undefined>(undefined);

	useLayoutEffect(() => {
		if (moved.current !== undefined) {
			holdOff(moved.current());
			moved.current = undefined;
		}
	});

	return () => {
		moved.current ??= standing();
	};
};
