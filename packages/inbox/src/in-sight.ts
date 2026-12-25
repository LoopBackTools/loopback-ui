import { useEffect } from "react";
import type { RefObject } from "react";
import { isTyping } from "./diagram/canvas/keys.ts";
import { DOCK, scrollersOver, windowShown } from "./sight.ts";

/** How long the page takes at most to lie as it will after its window has another size, in milliseconds. */
const SETTLED = 250;

/** What stays clear around a field brought into sight, in pixels. */
const CLEAR = 8;

/**
 * Where the person writes in `field`: the line its cursor is on, in one that lays its words out as the
 * page does, as a diagram's source is; all of the field, where only the browser knows.
 */
const writingAt = (field: HTMLElement): DOMRect => {
	const selection = field.isContentEditable ? getSelection() : null;
	const line = selection?.rangeCount === 1 ? selection.getRangeAt(0).getBoundingClientRect() : null;

	return line !== null && line.height > 0 ? line : field.getBoundingClientRect();
};

/**
 * Scrolls `field` into what shows of the page, clear of the bar over its top and the dock over its foot,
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
		const at = writingAt(field);

		// Its top comes first, where it is higher than the room: that is where its words begin.
		if (at.top < top || at.height > bottom - top) {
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
