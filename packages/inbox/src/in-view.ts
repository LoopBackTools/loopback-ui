import { DOCK, SAID } from "./marks.ts";

/*
 * What of the page the person sees: where its window, what scrolls it and what stands over it leave room.
 */

/** The rectangle of the screen something shows in. */
export interface Box {
	readonly top: number;
	readonly right: number;
	readonly bottom: number;
	readonly left: number;
}

/** Whether an element cuts off what runs past its edges, whether or not the person can scroll it. */
const cutsOff = (style: CSSStyleDeclaration): boolean =>
	/^(auto|scroll|hidden)$/.test(style.overflowY) || /^(auto|scroll|hidden)$/.test(style.overflowX);

/** Whether the person can scroll what an element cuts off, which a script can do to more than they can. */
const scrolls = (style: CSSStyleDeclaration): boolean =>
	/^(auto|scroll)$/.test(style.overflowY) || /^(auto|scroll)$/.test(style.overflowX);

/** What cuts `element` off at its edges, the innermost last. */
export const scrollersOver = (element: Element): ReadonlyArray<HTMLElement> => {
	const over: Array<HTMLElement> = [];

	for (let around = element.parentElement; around !== null; around = around.parentElement) {
		if (around !== document.documentElement && cutsOff(getComputedStyle(around))) {
			over.unshift(around);
		}
	}

	return over;
};

/** What of the window shows: less than it all with a phone's keyboard up, or pinched in. */
export const windowShown = (): Box => {
	const { visualViewport: shown } = window;

	return shown === null || shown === undefined
		? { top: 0, right: window.innerWidth, bottom: window.innerHeight, left: 0 }
		: {
				top: shown.offsetTop,
				right: shown.offsetLeft + shown.width,
				bottom: shown.offsetTop + shown.height,
				left: shown.offsetLeft,
			};
};

/** The least of an ask what stays on screen over it leaves to read, in pixels: a few lines of it. */
const LEAST_ROOM = 96;

/**
 * Whether what stays on screen over an ask, `stays` pixels high in all, leaves no room to read it in a
 * window `height` high: then it goes along with the page instead.
 */
export const leavesNoRoom = (height: number, stays: number): boolean =>
	height > 0 && height - stays < LEAST_ROOM;

/** What two boxes share. */
const within = (one: Box, other: Box): Box => ({
	top: Math.max(one.top, other.top),
	right: Math.min(one.right, other.right),
	bottom: Math.min(one.bottom, other.bottom),
	left: Math.max(one.left, other.left),
});

/**
 * What of `scroller`'s box shows `focused`, clear of a phone's bar, of a dock that stands over it, and of
 * the dock's line where that stands by itself: the one place that says how much of the page they cover. A
 * dock out of the way, or at rest at the end of the ask, covers nothing.
 */
export const freeOver = (scroller: HTMLElement, focused: Element): Box => {
	const room = within(windowShown(), scroller.getBoundingClientRect());
	const bar = scroller.querySelector("[data-phone-bar]");
	const dock = scroller.querySelector(`[${DOCK}]`);
	const docked = dock?.getBoundingClientRect();
	const line = scroller.querySelector(`[${SAID}]`);

	const foot =
		line === null || line.contains(focused)
			? room.bottom
			: Math.min(room.bottom, line.getBoundingClientRect().top);

	return {
		...room,
		top:
			bar === null || bar.contains(focused)
				? room.top
				: Math.max(room.top, bar.getBoundingClientRect().bottom),
		bottom:
			dock === null ||
			docked === undefined ||
			docked.height === 0 ||
			dock.contains(focused) ||
			getComputedStyle(dock).position !== "sticky"
				? foot
				: Math.min(foot, docked.top),
	};
};

const heightOf = ({ top, bottom }: Box): number => bottom - top;

/** Where the person is in what has the focus: at the caret in an editor, which may be taller than the window. */
export const caretIn = (focused: Element): Box => {
	const selection = focused.matches("[contenteditable=true]") ? window.getSelection() : null;
	const node = selection?.focusNode ?? null;

	if (selection === null || node === null || !focused.contains(node)) {
		return focused.getBoundingClientRect();
	}

	const range = document.createRange();
	range.setStart(node, selection.focusOffset);
	const caret = range.getBoundingClientRect();

	if (heightOf(caret) > 0) {
		return caret;
	}

	// On an empty line a caret has no box of its own.
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	return (node instanceof Element ? node : (node.parentElement ?? focused)).getBoundingClientRect();
};

/** What the person can scroll `element` in, the innermost first. */
export const scrolledBy = (element: Element): ReadonlyArray<HTMLElement> =>
	scrollersOver(element)
		.filter((each) => scrolls(getComputedStyle(each)))
		.toReversed();
