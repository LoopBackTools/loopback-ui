import { LANDED } from "./context.tsx";

/** Puts focus on the heading of what `place` shows, for a screen reader to say what it is. */
export const focusHeading = (place: HTMLElement | null): boolean => {
	const headings = [...(place?.querySelectorAll<HTMLElement>("h1, h2, [role=heading]") ?? [])];

	// On a phone the list or the ask is out of sight, and what is takes no focus.
	return headings.some((heading) => {
		heading.tabIndex = -1;
		heading.style.outline = "none";
		heading.setAttribute(LANDED, "");
		heading.focus({ preventScroll: true });

		return document.activeElement === heading;
	});
};
