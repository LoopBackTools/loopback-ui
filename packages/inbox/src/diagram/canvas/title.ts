import { markedText } from "../../unseen.tsx";

/** How a group's title is set at its frame's top: over as many lines as it takes. */
export const TITLE = "px-3 pt-2.5 text-[14px] leading-5 font-semibold wrap-anywhere";

/** A title's line, and the room over the first. */
export const TITLE_LINE = 20;
const OVER = 10;

/**
 * How many lines a group's title takes in a frame `width` wide, read off the title itself, set out of
 * sight: the frame, and the boxes under the title, are placed by it before anything is drawn. One
 * where nothing is laid out, as in a test.
 */
export const titleLines = (name: string, width: number): number => {
	if (typeof document === "undefined") {
		return 1;
	}

	const title = document.createElement("p");
	title.className = TITLE;
	title.textContent = markedText(name);
	title.style.cssText = `position:absolute;top:0;left:0;visibility:hidden;width:${width}px`;
	document.body.append(title);
	const high = title.offsetHeight;
	title.remove();

	return Math.max(1, Math.round((high - OVER) / TITLE_LINE));
};
