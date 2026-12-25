import { useEffect } from "react";
import type { RefObject } from "react";
import { isTyping } from "./diagram/canvas/keys.ts";
import { DOCK, scrollersOver, windowShown } from "./sight.ts";

/** How long the page takes at most to lie as it will after its window has another size, in milliseconds. */
const SETTLED = 250;

/** What stays clear around a field brought into sight, in pixels. */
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
	const { top, height } = cursor.getBoundingClientRect();
	copy.remove();

	const box = field.getBoundingClientRect();

	return new DOMRect(box.left, box.top + top - field.scrollTop, box.width, height);
};

/** The line the person's cursor is on in `field`: all of the field, where it holds one line. */
const writingAt = (field: HTMLElement): DOMRect => {
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	if (field instanceof HTMLTextAreaElement) {
		return lineOf(field);
	}

	const selection = field.isContentEditable ? getSelection() : null;
	const line = selection?.rangeCount === 1 ? selection.getRangeAt(0).getBoundingClientRect() : null;

	return line !== null && line.height > 0 ? line : field.getBoundingClientRect();
};

/**
 * Scrolls `field` into what shows of the page, all of it where there is room, and the line the person
 * writes on in any case, clear of the bar over its top and the dock over its foot,
 * from the innermost box that scrolls it to the page. What is there already stays where it is.
 */
const bringIntoSight = (field: HTMLElement): void => {
	const shown = windowShown();

	for (const scroller of scrollersOver(field).toReversed()) {
		const box = scroller.getBoundingClientRect();
		const bar = scroller.querySelector("[data-phone-bar]")?.getBoundingClientRect();
		const dock = scroller.querySelector(`[${DOCK}]`);
		const over = dock === null || dock.contains(field) ? undefined : dock.getBoundingClientRect();
		// One out of the way, as under an open source, covers nothing.
		const docked = over === undefined || over.height === 0 ? undefined : over;

		const top = Math.max(shown.top, box.top, bar?.bottom ?? 0) + CLEAR;
		const bottom = Math.min(shown.bottom, box.bottom, docked?.top ?? Infinity) - CLEAR;
		const whole = field.getBoundingClientRect();
		const at = whole.height > bottom - top ? writingAt(field) : whole;

		if (at.top < top) {
			scroller.scrollBy({ top: at.top - top });
		} else if (at.bottom > bottom) {
			scroller.scrollBy({ top: at.bottom - bottom });
		}
	}
};

/**
 * Keeps the field the person is writing in on screen as its window changes size: zoomed, turned on its
 * side, or drawn smaller. Everything above the field then takes another height, which would carry it off,
 * and a browser follows the field only at the next key.
 */
export const useFieldInSight = (rootRef: RefObject<HTMLElement | null>): void => {
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;

		const look = () => {
			const field = document.activeElement;

			if (
				// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
				field instanceof HTMLElement &&
				isTyping(field) &&
				rootRef.current?.contains(field) === true
			) {
				bringIntoSight(field);
			} else if (
				// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
				field instanceof HTMLElement &&
				field.closest('[role="menu"], [role="dialog"]') !== null
			) {
				// An open menu, or a sheet, has only its own box to scroll.
				field.scrollIntoView({ block: "nearest" });
			}
		};

		const resized = () => {
			clearTimeout(timer);
			timer = setTimeout(look, SETTLED);
		};

		window.addEventListener("resize", resized);

		return () => {
			clearTimeout(timer);
			window.removeEventListener("resize", resized);
		};
	}, [rootRef]);
};
