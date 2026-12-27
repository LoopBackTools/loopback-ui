import { createContext, use, useCallback, useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { caretIn, freeOver, scrolledBy } from "./in-view.ts";
import type { Box } from "./in-view.ts";
import { DOCK, TOGETHER } from "./marks.ts";

/** Told to the window once a page has been laid out another way (`useLaidOut`). */
export const LAID_OUT = "loopback:laid-out";

const heightOf = ({ top, bottom }: Box): number => bottom - top;

/** How far a box from `top` to `bottom` is from standing in `room`: none where it's in it, or fills it. */
const outOf = (room: Box, top: number, bottom: number): number => {
	if (bottom - top > room.bottom - room.top) {
		return top >= room.bottom || bottom <= room.top ? top - room.top : 0;
	}

	return top < room.top ? top - room.top : Math.max(0, bottom - room.bottom);
};

/** Whether the person can see where they are in what has the focus. */
const isFocusShown = (focused: Element): boolean => {
	const { top, bottom } = caretIn(focused);

	return scrolledBy(focused).every((each) => outOf(freeOver(each, focused), top, bottom) === 0);
};

/** What scrolls the page around `focused`, and how large that is. */
const pageOver = (focused: Element) => {
	const page = scrolledBy(focused).at(-1);

	return { page, size: `${page?.offsetWidth} ${page?.clientHeight}` };
};

/** How long after one step a scroll by hand may go on by itself until its next, in milliseconds. */
const BY_HAND = 150;

/**
 * Follows whether what has the focus in `box` is in sight for the person. Only the focus and a scroll
 * change that, whoever scrolls: what a window of another size or another layout has taken out of sight
 * was in sight for them. So a scroll between the two, as the page's end moves, tells nothing, unless it
 * comes from their hand, under which a phone's own bars come and go.
 */
const followFocus = (box: RefObject<Element | null>) => {
	let shown: Element | null = null;
	let byHandAt = Number.NEGATIVE_INFINITY;
	/** The page as it was last laid out: what scrolls it, and how large that was. */
	let laid: ReturnType<typeof pageOver> | null = null;

	const focus = (): Element | null => {
		const focused = document.activeElement;

		return focused !== null && box.current?.contains(focused) === true ? focused : null;
	};

	const look = () => {
		const focused = focus();
		shown = focused !== null && isFocusShown(focused) ? focused : null;
	};

	/** The focus has gone to something: the page is as it stands. */
	const focusIn = () => {
		const focused = focus();
		laid = focused === null ? null : pageOver(focused);
		look();
	};

	const scrolled = () => {
		const now = performance.now();
		const focused = focus();

		if (now - byHandAt < BY_HAND) {
			byHandAt = now;
			look();
		} else if (focused !== null && laid !== null) {
			const { page, size } = pageOver(focused);

			if (page === laid.page && size === laid.size) {
				look();
			}
		}
	};

	const byHand = () => {
		byHandAt = performance.now();
	};

	const passive = { capture: true, passive: true };
	focusIn();
	document.addEventListener("focusin", focusIn);
	window.addEventListener("scroll", scrolled, passive);
	window.addEventListener("wheel", byHand, passive);
	window.addEventListener("touchmove", byHand, passive);

	return {
		/**
		 * What has the focus, where that was in sight before the page went over to another layout. Not what a
		 * mouse or a finger has pressed: whoever did may be reading elsewhere since, and the dock stays in
		 * sight as they scroll. A field counts however the focus came to it, as somebody writes there.
		 */
		kept: (): Element | null => {
			const focused = focus();

			return focused === shown && focused?.matches(":focus-visible") === true ? focused : null;
		},
		/** The page is laid out: what has come into sight by that is in sight. */
		laidOut: () => {
			const focused = focus();

			if (focused !== null) {
				laid = pageOver(focused);
				shown = isFocusShown(focused) ? focused : shown;
			}
		},
		stop: () => {
			document.removeEventListener("focusin", focusIn);
			window.removeEventListener("scroll", scrolled, true);
			window.removeEventListener("wheel", byHand, true);
			window.removeEventListener("touchmove", byHand, true);
		},
	};
};

/**
 * Brings `focused` into view, no further than it takes and at once; gives whether anything had to move.
 * All of the dock or of the panel around it comes along where there's room.
 */
const bringFocus = (focused: Element): boolean => {
	if (isFocusShown(focused)) {
		return false;
	}

	const whole = focused.closest(`[${DOCK}], [${TOGETHER}], .surface-dock`);
	let { top, bottom } = caretIn(focused);
	let moved = false;

	for (const scroller of scrolledBy(focused)) {
		const free = freeOver(scroller, focused);
		const all = whole !== null && scroller.contains(whole) ? whole.getBoundingClientRect() : null;
		const to = all !== null && heightOf(all) <= heightOf(free) ? all : { top, bottom };
		const by = outOf(free, to.top, to.bottom);
		const went = by - scrollBy([scroller], "scrollTop", by);
		moved ||= went !== 0;
		top -= went;
		bottom -= went;
	}

	return moved;
};

/**
 * Scrolls `scrollers` by `by`, each as far as it goes before the next; gives how much of that was left
 * once none could go further.
 */
const scrollBy = (
	scrollers: ReadonlyArray<Element>,
	way: "scrollTop" | "scrollLeft",
	by: number,
): number => {
	let left = by;

	for (const scroller of scrollers) {
		if (Math.abs(left) < 1) {
			break;
		}

		const was = scroller[way];
		scroller[way] = was + left;
		left -= scroller[way] - was;
	}

	return left;
};

/** Says that the page has gone over to another layout: nothing, outside an ask. */
export const LaidOutContext = createContext<() => void>(() => {});

/**
 * Keeps what has the focus in `box` in sight as the page goes over to another layout, as where the dock
 * comes to rest after the ask: it is brought back into view, once, where that has taken it out of sight.
 * What the person scrolled away from themselves stays where it is. `leaves` is told as the page moves for
 * it, for whatever holds the page still. Gives what to call once the page is laid out (`LaidOutContext`).
 */
export const useFocusLaidOut = (
	box: RefObject<Element | null>,
	leaves: () => void,
): (() => void) => {
	const followed = useRef<ReturnType<typeof followFocus> | null>(null);

	useLayoutEffect(() => {
		const following = followFocus(box);
		followed.current = following;

		return () => {
			following.stop();
			followed.current = null;
		};
	}, [box]);

	return useCallback(() => {
		const kept = followed.current?.kept() ?? null;

		if (kept !== null && bringFocus(kept)) {
			leaves();
		}

		followed.current?.laidOut();
		window.dispatchEvent(new Event(LAID_OUT));
	}, [leaves]);
};

/**
 * Tells the ask around each time the page goes over to another `layout`, or back: where the dock comes to
 * rest after the ask, from a wide screen's to a phone's, and in a window of another size. It is told as the
 * page is drawn that way, not as the window changes, which comes before.
 */
export const useLaidOut = (layout: string): void => {
	const laidOut = use(LaidOutContext);
	const was = useRef(layout);

	useLayoutEffect(() => {
		if (was.current !== layout) {
			was.current = layout;
			laidOut();
		}
	}, [layout, laidOut]);
};
