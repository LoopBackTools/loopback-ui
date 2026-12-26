import { useLayoutEffect } from "react";
import type { RefObject } from "react";
import { LANDED } from "./context.tsx";

const headingsIn = (place: ParentNode | null): ReadonlyArray<HTMLElement> => [
	...(place?.querySelectorAll<HTMLElement>("h1, h2, [role=heading]") ?? []),
];

/** Puts focus on the first of `headings` that takes it, for a screen reader to say what is there. */
const focusFirst = (headings: ReadonlyArray<HTMLElement>): boolean =>
	// On a phone the list or the ask is out of sight, and what is takes no focus.
	headings.some((heading) => {
		heading.tabIndex = -1;
		heading.style.outline = "none";
		heading.setAttribute(LANDED, "");
		heading.focus({ preventScroll: true });

		return document.activeElement === heading;
	});

/** Puts focus on the heading of what `place` shows, for a screen reader to say what it is. */
export const focusHeading = (place: HTMLElement | null): boolean => focusFirst(headingsIn(place));

/**
 * For something that goes once one of its buttons is pressed, as a notice above the inbox does: takes the
 * focus on to the heading of what stands after it, which would fall to the page with the button. Whoever
 * has the focus somewhere else keeps it.
 */
export const useFocusPast = (goingRef: RefObject<HTMLElement | null>): void => {
	useLayoutEffect(() => {
		const going = goingRef.current;

		// As it goes it's still on the page: so what has the focus, and what comes after it, can be asked.
		return () => {
			if (going?.contains(document.activeElement) !== true) {
				return;
			}

			const headings = headingsIn(document);

			const after = headings.filter(
				(heading) =>
					(going.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
					!going.contains(heading),
			);

			requestAnimationFrame(() => {
				if (document.activeElement === null || document.activeElement === document.body) {
					focusFirst([...after, ...headings.filter((heading) => !after.includes(heading))]);
				}
			});
		};
	}, [goingRef]);
};
