/**
 * How small a drawing may be and still be read: what the first view opens at, what a yes that waits
 * brings on screen, and what counts as seen (`Sight`) all go by this.
 */

/**
 * The least zoom a drawing opens at (design §9): a box's 15px name is read at it, and the smallest
 * words we draw, at 14px.
 */
export const READABLE = 0.7;

/** The least height of letters on screen that can be read, in pixels: our smallest at that zoom. */
export const LEAST_LETTERS = 14 * READABLE;

/** What rounding takes from a size read off the page. */
const ROUNDED = 0.98;

/** A box this wide or wider says how it is scaled closely enough: `offsetWidth` is a whole number. */
const WIDE_ENOUGH = 100;

/** A transform's linear part: what it scales, skews and turns by. */
export type Linear = Pick<DOMMatrixReadOnly, "a" | "b" | "c" | "d">;

/**
 * How much smaller or larger `inner` draws than `outer`, on the axis it draws smaller on: `inner`
 * taken into `outer`'s space (`outer`⁻¹ × `inner`), so whatever both are drawn through cancels out.
 */
export const scaleWithin = (outer: Linear, inner: Linear): number => {
	const det = outer.a * outer.d - outer.b * outer.c;
	const a = (outer.d * inner.a - outer.c * inner.b) / det;
	const b = (outer.a * inner.b - outer.b * inner.a) / det;
	const c = (outer.d * inner.c - outer.c * inner.d) / det;
	const d = (outer.a * inner.d - outer.b * inner.c) / det;

	return Math.min(Math.hypot(a, b), Math.hypot(c, d));
};

/** How a drawing in SVG scales its words on screen: through its `viewBox`, and what they lie in there. */
const scaledInSvg = (svg: SVGSVGElement, holder: Element): number => {
	const units = svg.viewBox?.baseVal?.width ?? 0;
	const whole = units > 0 ? svg.getBoundingClientRect().width / units : 1;
	// Words in a `foreignObject` are the page's own, and are drawn as that is.
	const drawn = holder.closest<SVGGraphicsElement>("text, tspan, foreignObject, g");
	const outer = svg.getScreenCTM?.() ?? null;
	const inner = drawn?.getScreenCTM?.() ?? null;

	return outer === null || inner === null ? whole : whole * scaleWithin(outer, inner);
};

/** How the page scales the words of an element on screen, by a transform or a zoom around it. */
const scaledOnPage = (holder: Element): number => {
	let scale = 1;

	for (let around: Element | null = holder; around !== null; around = around.parentElement) {
		const wide = "offsetWidth" in around ? Number(around.offsetWidth) : 0;

		if (wide > 0) {
			scale = around.getBoundingClientRect().width / wide;
		}

		if (wide >= WIDE_ENOUGH) {
			break;
		}
	}

	return scale > 0 ? scale : 1;
};

/** Whether all of the words of an element of a drawing are drawn large enough on screen to be read. */
export const canRead = (element: Element): boolean => {
	const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	const seen = new Set<Element>();

	while (walk.nextNode() !== null) {
		const holder = walk.currentNode.parentElement;

		if (holder === null || seen.has(holder) || (walk.currentNode.nodeValue ?? "").trim() === "") {
			continue;
		}

		seen.add(holder);
		const size = Number.parseFloat(getComputedStyle(holder).fontSize);
		const svg = holder.closest("svg");
		const scale = svg === null ? scaledOnPage(holder) : scaledInSvg(svg, holder);

		if (size * scale < LEAST_LETTERS * ROUNDED) {
			return false;
		}
	}

	return true;
};
