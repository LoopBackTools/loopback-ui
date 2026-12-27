import { useEffect } from "react";
import type { RefObject } from "react";
import { isTyping } from "./diagram/canvas/keys.ts";
import { boxesOf } from "./diagram/covered.ts";
import { caretIn, freeOver, scrolledBy, windowShown } from "./in-view.ts";

/** How long the page takes at most to lie as it will after its window has another size, in milliseconds. */
const SETTLED = 250;

/** What stays clear around what is brought into sight, in pixels. */
const CLEAR = 8;

/** What of a text box's look says where its lines break, and how high each is. */
const LAID_BY = [
	"boxSizing",
	"width",
	"paddingTop",
	"paddingRight",
	"paddingBottom",
	"paddingLeft",
	"borderTopWidth",
	"borderRightWidth",
	"borderBottomWidth",
	"borderLeftWidth",
	"borderStyle",
	"fontFamily",
	"fontSize",
	"fontStyle",
	"fontWeight",
	"fontVariantLigatures",
	"fontFeatureSettings",
	"letterSpacing",
	"lineHeight",
	"overflowWrap",
	"tabSize",
	"textIndent",
	"wordBreak",
	"wordSpacing",
] as const;

/**
 * The line the cursor is on in a text box, which no browser tells: its words up to there are laid out
 * once more beside it, out of sight, just as it lays them out itself.
 */
const lineOf = (field: HTMLTextAreaElement): DOMRect => {
	const look = getComputedStyle(field);
	const copy = document.createElement("div");

	for (const each of LAID_BY) {
		copy.style[each] = look[each];
	}

	Object.assign(copy.style, {
		position: "fixed",
		top: "0",
		left: "0",
		visibility: "hidden",
		whiteSpace: "pre-wrap",
	});

	const cursor = document.createElement("span");
	const at = field.selectionEnd;
	// With the rest of the word it is in, or a word would break elsewhere than it does in the box.
	const rest = /^\S*/u.exec(field.value.slice(at))?.[0] ?? "";
	cursor.textContent = "\u200B";
	copy.append(field.value.slice(0, at), cursor, rest);
	copy.setAttribute("aria-hidden", "true");
	document.body.append(copy);
	const letters = cursor.getBoundingClientRect();
	copy.remove();
	// A line is higher than its letters, and they stand in its middle.
	const height = Math.max(letters.height, Number.parseFloat(look.lineHeight) || 0);
	const top = letters.top - (height - letters.height) / 2;

	const box = field.getBoundingClientRect();

	return new DOMRect(box.left, box.top + top - field.scrollTop, box.width, height);
};

/** A place on the screen, from its top to its foot. */
type Stretch = Pick<DOMRect, "top" | "bottom">;

/** The line the person's cursor is on in `field`: all of the field, where it holds one line. */
const writingAt = (field: HTMLElement): Stretch =>
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	field instanceof HTMLTextAreaElement ? lineOf(field) : caretIn(field);

/**
 * Scrolls what `placeOf` finds into what is free of the page, clear of the bar over its top and the dock,
 * or its line, over its foot (`freeOver`), from the innermost box that scrolls it to the page. Where it is
 * free already nothing moves, nor where it stays put as the page goes by, as what is pinned does. One
 * higher than what is free shows its beginning, which `placeOf` may tell more closely by the room there is.
 */
const bringIntoSight = (element: HTMLElement, placeOf: (room: number) => Stretch): void => {
	for (const scroller of scrolledBy(element)) {
		const free = freeOver(scroller, element);
		const { top, bottom } = placeOf(free.bottom - free.top);
		const isHigher = bottom - top > free.bottom - free.top;

		if (top >= free.top && (isHigher ? top < free.bottom : bottom <= free.bottom)) {
			continue;
		}

		const stood = scroller.scrollTop;

		scroller.scrollBy({
			top:
				top < free.top || isHigher
					? top - free.top - CLEAR
					: Math.min(bottom - free.bottom + CLEAR, top - free.top),
			behavior: "instant",
		});

		if (scroller.scrollTop !== stood && placeOf(free.bottom - free.top).top === top) {
			scroller.scrollTop = stood;
		}
	}
};

/** All of a field where there is room for it, and the line the person writes on in any case. */
const fieldIn =
	(field: HTMLElement) =>
	(room: number): Stretch => {
		const whole = field.getBoundingClientRect();

		return whole.height > room - 2 * CLEAR ? writingAt(field) : whole;
	};

/** The line that the first words in `element` stand on: none where it has none, or none is laid out. */
const firstLineOf = (element: HTMLElement): Stretch | undefined => {
	const letters = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	const words = document.createRange();

	while (letters.nextNode() !== null) {
		words.selectNodeContents(letters.currentNode);
		const [line] = boxesOf(words);

		if (line !== undefined && (letters.currentNode.nodeValue ?? "").trim() !== "") {
			return line;
		}
	}

	return undefined;
};

/** All of a button where there is room for it, and else its beginning, as far as its first words. */
const buttonIn =
	(button: HTMLElement) =>
	(room: number): Stretch => {
		const whole = button.getBoundingClientRect();
		const line = whole.height > room ? firstLineOf(button) : undefined;

		if (line === undefined) {
			return whole;
		}

		return line.bottom - whole.top > room ? line : { top: whole.top, bottom: line.bottom };
	};

/**
 * Whether some of what has just got the focus is on screen, be it under the dock. A browser takes the
 * page at least that far to it, unless it was told to leave the page alone (`preventScroll`), as where
 * the person comes back to the place they were reading at.
 */
const isReached = (element: HTMLElement): boolean => {
	const { top, bottom } = element.getBoundingClientRect();

	return [windowShown(), ...scrolledBy(element).map((each) => each.getBoundingClientRect())].every(
		(room) => top < room.bottom && bottom > room.top,
	);
};

const focusedIn = (root: HTMLElement | null): HTMLElement | null => {
	const focused = document.activeElement;

	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	return focused instanceof HTMLElement && root?.contains(focused) === true ? focused : null;
};

/**
 * Brings what has the keyboard's focus clear of what has just come to stand over the page. What a mouse or
 * a finger has pressed stays where it is under it.
 */
export const bringFocusClear = (): void => {
	const focused = focusedIn(document.body);

	if (focused?.matches(":focus-visible") === true && isReached(focused)) {
		bringIntoSight(focused, isTyping(focused) ? fieldIn(focused) : buttonIn(focused));
	}
};

/**
 * Keeps what has the focus clear of what the inbox lays over the page, which no browser knows of:
 *
 * - What the keyboard, a screen reader or the page itself gives the focus to comes into sight. What a
 *   mouse presses stays where it is under it.
 * - The line being written stays in sight at each key, as its field grows under the dock, and the page
 *   moves by no more than that takes.
 * - The field stays as the window changes size: zoomed, turned on its side, drawn smaller, or with a
 *   phone's keyboard up. Everything above it then takes another height, which would carry it off, and a
 *   browser follows the field only at the next key.
 */
export const useFocusInSight = (rootRef: RefObject<HTMLElement | null>): void => {
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let frame: number | undefined;
		let isPressed = false;
		/** Whether the focus is new since the last look, or only what is written in it. */
		let isNew = false;

		const look = () => {
			frame = undefined;
			const focused = focusedIn(rootRef.current);
			const came = isNew;
			isNew = false;

			if (focused === null || !isReached(focused)) {
				return;
			}

			if (!isTyping(focused)) {
				if (came) {
					bringIntoSight(focused, buttonIn(focused));
				}
			} else {
				bringIntoSight(focused, came ? fieldIn(focused) : () => writingAt(focused));
			}
		};

		// Once the page has been laid out for what changed, and before it is drawn.
		const lookSoon = () => {
			frame ??= requestAnimationFrame(look);
		};

		const focusCame = () => {
			if (!isPressed) {
				isNew = true;
				lookSoon();
			}
		};

		const cursorMoved = () => {
			if (!isPressed && isTyping(document.activeElement)) {
				lookSoon();
			}
		};

		const pressed = () => {
			isPressed = true;
		};

		const letGo = () => {
			isPressed = false;
		};

		const settle = () => {
			const focused = document.activeElement;
			const field = focusedIn(rootRef.current);

			if (field !== null && isTyping(field)) {
				bringIntoSight(field, fieldIn(field));
			} else if (focused?.closest('[role="menu"], [role="dialog"]')) {
				// An open menu, or a sheet, has only its own box to scroll.
				focused.scrollIntoView({ block: "nearest" });
			}
		};

		const resized = () => {
			clearTimeout(timer);
			timer = setTimeout(settle, SETTLED);
		};

		const { visualViewport } = window;
		window.addEventListener("focusin", focusCame);
		window.addEventListener("input", cursorMoved);
		document.addEventListener("selectionchange", cursorMoved);
		window.addEventListener("pointerdown", pressed, true);
		window.addEventListener("pointerup", letGo, true);
		window.addEventListener("pointercancel", letGo, true);
		// A press that opens the browser's own menu may never be told to have ended.
		window.addEventListener("contextmenu", letGo, true);
		window.addEventListener("resize", resized);
		visualViewport?.addEventListener("resize", resized);

		return () => {
			clearTimeout(timer);

			if (frame !== undefined) {
				cancelAnimationFrame(frame);
			}

			window.removeEventListener("focusin", focusCame);
			window.removeEventListener("input", cursorMoved);
			document.removeEventListener("selectionchange", cursorMoved);
			window.removeEventListener("pointerdown", pressed, true);
			window.removeEventListener("pointerup", letGo, true);
			window.removeEventListener("pointercancel", letGo, true);
			window.removeEventListener("contextmenu", letGo, true);
			window.removeEventListener("resize", resized);
			visualViewport?.removeEventListener("resize", resized);
		};
	}, [rootRef]);
};
