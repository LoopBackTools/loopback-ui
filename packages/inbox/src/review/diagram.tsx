import type { DiagramBlock } from "@loopbacktools/client";
import { Article, PencilSimple } from "@phosphor-icons/react";
import { Match } from "effect";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { coveredIn } from "../diagram/covered.ts";
import { glimpse, render, UNREACHED } from "../diagram/mermaid.ts";
import { putBack } from "../diagram/spelled.ts";
import { SourcePanel } from "../diagram/source.tsx";
import { isElement } from "../guards.ts";
import { LOADING } from "../sight.ts";
import { markedText, UNSEEN } from "../unseen.tsx";
import { CodeLines } from "./code.tsx";
import { Caption } from "./media.tsx";

/**
 * The elements a drawn diagram keeps: SVG's shapes, text, groups, styles and paint, as Mermaid draws
 * with. Anything else goes, with all it holds: `script`; `foreignObject`, `iframe`,
 * `object` and `embed`, which hold documents of their own; the animations, which can set a handler or
 * a link; and HTML, which the page would lift out of the SVG (a `meta` refresh navigates). A link,
 * `a`, goes too, but its contents stay.
 */
const KEPT = new Set(
	[
		"svg",
		"g",
		"defs",
		"symbol",
		"use",
		"title",
		"desc",
		"style",
		"path",
		"rect",
		"circle",
		"ellipse",
		"line",
		"polyline",
		"polygon",
		"text",
		"tspan",
		"textPath",
		"marker",
		"linearGradient",
		"radialGradient",
		"stop",
		"pattern",
		"clipPath",
		"mask",
		"image",
		"filter",
		"feBlend",
		"feColorMatrix",
		"feComponentTransfer",
		"feComposite",
		"feDropShadow",
		"feFlood",
		"feFuncA",
		"feFuncB",
		"feFuncG",
		"feFuncR",
		"feGaussianBlur",
		"feMerge",
		"feMergeNode",
		"feMorphology",
		"feOffset",
	].map((name) => name.toLowerCase()),
);

/** Whether an attribute is a handler (`onload`, `onclick` and the like), whatever its case. */
const isHandler = (attribute: Attr) => /^on/i.test(attribute.localName);

/** Whether an attribute is a link (`href`, `xlink:href`) to anywhere but a part of the diagram. */
const linksOut = (attribute: Attr) =>
	attribute.localName.toLowerCase() === "href" && !attribute.value.trim().startsWith("#");

/** The XML namespace: `xml:base` and `xml:space` live in it. */
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";

/** Whether an attribute is in the XML namespace: `xml:base` changes where a relative link points. */
const isXml = (attribute: Attr) => attribute.namespaceURI === XML_NAMESPACE;

/**
 * What lets CSS hide a token from a plain scan: an escape, a comment, a CR or a form feed (the browser
 * ends a string at one, where a scanner may not), or a CR written as a character reference.
 */
const UNREADABLE = /[\\\r\f]|\/\*|&#(?:13|x0*d);?/i;

/**
 * What in CSS can fetch from elsewhere (an import, a font face, a `url()`, an image set, `src()`,
 * `image()`, a cross-fade) or reach the element the diagram is drawn in (`:host`, `:host-context`).
 */
const REACHES =
	/@import\b|@font-face\b|(?:-webkit-)?image-set\(|(?:-webkit-)?cross-fade\(|\bimage\(|\bsrc\(|url\(|:host(?:-context)?/gi;

/**
 * A `url()` to a part of the drawing itself, as a marker or a gradient is: one that fetches nothing.
 * Only CSS's own whitespace may come before the `#` (CR and FF are refused already): a no-break space
 * or any other space JavaScript's `\s` takes would make the browser read a path.
 */
const OWN = /^url\([ \t\n]*["']?[ \t\n]*#/i;

/**
 * Where the rule or call starting at `from` ends, quotes and nesting respected: past its `;` for an
 * import, past its block for a font face, past its `)` for a call.
 */
const endOf = (css: string, from: number, kind: "import" | "block" | "call"): number => {
	let depth = 0;
	let quote: string | null = null;

	for (let at = from; at < css.length; at++) {
		const char = css[at];

		if (quote !== null) {
			if (char === quote) {
				quote = null;
			}
		} else if (char === '"' || char === "'") {
			quote = char;
		} else if (char === "(" || char === "{") {
			depth += 1;
		} else if (char === ")" || char === "}") {
			depth -= 1;

			if (depth < 0) {
				return at;
			}

			if (depth === 0 && (kind === "call" ? char === ")" : kind === "block" && char === "}")) {
				return at + 1;
			}
		} else if (char === ";" && depth === 0 && kind === "import") {
			return at + 1;
		}
	}

	return css.length;
};

/**
 * CSS that fetches nothing from elsewhere and can't reach the element the diagram is drawn in, or
 * `null` for CSS to drop whole.
 *
 * CSS with an escape, a comment, a CR or a form feed is refused: each lets the browser read a token
 * where a plain scan sees none, and none of Mermaid's own output has one. Without them,
 * every `url(`, `@import`, image set or `:host` the browser reads is written out in full, so one
 * case-blind scan finds them all. Each goes: an import or a font face whole, a call for `none`, a
 * `:host` for a space, so nothing either side can join into another. CSS with nothing to take out
 * comes back exactly as written.
 */
export const inertCss = (css: string): string | null => {
	if (UNREADABLE.test(css)) {
		return null;
	}

	let out = "";
	let at = 0;

	for (const match of css.matchAll(REACHES)) {
		const start = match.index;
		const token = match[0].toLowerCase();

		if (start < at || (token === "url(" && OWN.test(css.slice(start)))) {
			continue;
		}

		const end = token.startsWith(":host")
			? start + token.length
			: endOf(
					css,
					start,
					Match.value(token).pipe(
						Match.when("@import", () => "import" as const),
						Match.when("@font-face", () => "block" as const),
						Match.orElse(() => "call" as const),
					),
				);

		out += `${css.slice(at, start)}${token.endsWith("(") ? " none " : " "}`;
		at = end;
	}

	return at === 0 ? css : out + css.slice(at);
};

/** Whether an element is an SVG's root: an `svg`, told by its name for the same reason. */
const isSvg = (element: Element): element is SVGSVGElement => element.localName === "svg";

/** Whether an element holds words a person would read: not code, which is never drawn. */
const holdsWords = (element: Element): boolean =>
	!["script", "style"].includes(element.localName.toLowerCase()) &&
	Array.from(element.childNodes).some((child) =>
		child.nodeType === child.TEXT_NODE || child.nodeType === child.CDATA_SECTION_NODE
			? (child.textContent ?? "").trim() !== ""
			: isElement(child) && holdsWords(child),
	);

/**
 * Takes from an element, and from everything in it, what would run, navigate or fetch: elements in a
 * namespace other than the drawing's, or not among `KEPT`; handlers, links out and every attribute
 * in the XML namespace (`xml:base`); and from CSS, in `style` elements and every attribute, whatever
 * fetches from elsewhere (`inertCss`), a `style` emptied and an attribute dropped where its CSS
 * can't be read as the browser reads it. Comments and
 * processing instructions go, and CDATA becomes plain text: an HTML parser would read any of them as
 * markup. Its attributes and children are copied first: both are live, and taking one out would skip
 * the next. Text outside a `style` has each character its source spelled out put back (`putBack`)
 * before what draws nothing in it is marked.
 *
 * Answers whether words went with what it took.
 */
const clean = (element: Element, namespace: string | null, spelled: Spelled): boolean => {
	let lost = false;

	for (const attribute of Array.from(element.attributes)) {
		const inert =
			isHandler(attribute) || linksOut(attribute) || isXml(attribute)
				? null
				: inertCss(attribute.value);

		if (inert === null) {
			element.removeAttributeNode(attribute);
		} else if (inert !== attribute.value) {
			attribute.value = inert;
		}
	}

	for (const child of Array.from(element.childNodes)) {
		// A label's text draws each character that draws nothing as its code point, as the rest of the
		// inbox marks it: a right-to-left override would otherwise reorder what the person approves.
		// One the source spelled out is one too, so what it spelled is put back first.
		if (child.nodeType === child.TEXT_NODE) {
			const written = child.textContent ?? "";
			const styles = element.localName.toLowerCase() === "style";
			const text = styles ? written : putBack(written, spelled);

			if (UNSEEN.test(text)) {
				child.textContent = markedText(text);
			} else if (text !== written) {
				child.textContent = text;
			}

			continue;
		}

		if (child.nodeType === child.CDATA_SECTION_NODE) {
			child.replaceWith(element.ownerDocument.createTextNode(child.textContent ?? ""));
			continue;
		}

		if (!isElement(child)) {
			child.remove();
			continue;
		}

		const name = child.localName.toLowerCase();

		if (child.namespaceURI !== namespace) {
			lost ||= holdsWords(child);
			child.remove();
		} else if (name === "a") {
			lost = clean(child, namespace, spelled) || lost;
			child.replaceWith(...child.childNodes);
		} else if (KEPT.has(name)) {
			lost = clean(child, namespace, spelled) || lost;
		} else {
			lost ||= holdsWords(child);
			child.remove();
		}
	}

	if (element.localName.toLowerCase() === "style") {
		element.textContent = inertCss(element.textContent ?? "") ?? "";
	}

	return lost;
};

/** What each stand-in in a drawing stands for, as `render` gives it (`standingIn`). */
type Spelled = ReadonlyMap<string, string>;

const NONE_SPELLED: Spelled = new Map();

/**
 * An SVG a diagram was drawn as, with nothing in it that runs, navigates or fetches: only the
 * elements of `KEPT` (no `script`, `foreignObject`, `iframe`, `object`, `embed` or HTML), no `on*`
 * handler, no link but to a part of itself (a link's text is kept, without the link), no comment,
 * processing instruction or CDATA, and no CSS that reaches elsewhere. Its text, its title and its
 * description have each character the source spelled out put back (`spelled`). An SVG that can't be
 * read gives `null`, and so does one with words in what goes, as some of Mermaid's types write a box's
 * name in HTML: without them the drawing would show the box and say nothing of what it is.
 */
export const cleanSvgElement = (
	svg: string,
	spelled: Spelled = NONE_SPELLED,
): SVGSVGElement | null => {
	const document = new DOMParser().parseFromString(svg, "image/svg+xml");
	const root = document.documentElement;

	if (!isSvg(root) || document.getElementsByTagName("parsererror").length > 0) {
		return null;
	}

	return clean(root, root.namespaceURI, spelled) ? null : root;
};

/** `cleanSvgElement`'s SVG as markup, or nothing for an SVG that can't be read. */
export const cleanSvg = (svg: string): string => {
	const cleaned = cleanSvgElement(svg);

	return cleaned === null ? "" : new XMLSerializer().serializeToString(cleaned);
};

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/** The smallest size a word is set at anywhere in the inbox. */
const SMALLEST = 14;

/**
 * The smallest word a diagram's source may set, in the drawing's own units: a quarter of 14, so it
 * reads at 14px drawn at four times its size. A diagram with a smaller one shows its source.
 */
const LEAST = SMALLEST / 4;

/**
 * The widest and tallest a drawing may be drawn, in pixels: a 300-node chain is 66,000 wide. Far
 * past that, the browser no longer draws it at the size it is given (Chrome clamps a box at 2^25px),
 * so its words come out smaller than they were sized, and one line of an agent's source (a gantt's
 * `useWidth`, an xyChart's `width`) can make it that large.
 */
const LARGEST = 100_000;

/** What holds a drawing's definitions, which a `use`, a fill, a marker, a mask or a clip draws. */
const DEFINITIONS = "defs, symbol, marker, pattern, mask, clipPath";

/**
 * Whether a word is drawn where the person can see it: not hidden, not inside anything undisplayed or
 * transparent, and with a box of its own.
 */
const isShown = (text: SVGGraphicsElement, view: Window): boolean => {
	if (["hidden", "collapse"].includes(view.getComputedStyle(text).visibility)) {
		return false;
	}

	for (let at: Element | null = text; at !== null; at = at.parentElement) {
		const style = view.getComputedStyle(at);

		if (style.display === "none" || Number.parseFloat(style.opacity) === 0) {
			return false;
		}
	}

	const box = text.getBoundingClientRect();

	return box.width > 0 && box.height > 0;
};

/** A transform's linear part: what it scales, skews and turns by. */
type Linear = Pick<DOMMatrixReadOnly, "a" | "b" | "c" | "d">;

/**
 * How much smaller or larger `inner` draws than `outer`, on the axis it draws smaller on: `inner`
 * taken into `outer`'s space (`outer`⁻¹ × `inner`), so whatever both are drawn through cancels out.
 */
const scaleWithin = (outer: Linear, inner: Linear): number => {
	const det = outer.a * outer.d - outer.b * outer.c;
	const a = (outer.d * inner.a - outer.c * inner.b) / det;
	const b = (outer.a * inner.b - outer.b * inner.a) / det;
	const c = (outer.d * inner.c - outer.c * inner.d) / det;
	const d = (outer.a * inner.d - outer.b * inner.c) / det;

	return Math.min(Math.hypot(a, b), Math.hypot(c, d));
};

/**
 * The size the smallest shown word of a drawing is set at in the drawing's own units, the units its
 * `viewBox` counts in: its font size, through every transform between it and the drawing, on the
 * axis it is drawn smaller on. However its box shows the drawing doesn't count: that is the inbox's
 * doing, and `legible` sizes it. A word in a definition counts as 0, as no size can be read for it: a
 * `use`, a pattern, a marker, a mask or a clip draws it at whatever size they set, and Mermaid
 * puts none there.
 */
const smallestWord = (svg: SVGSVGElement, drawing: Linear): number => {
	const view = svg.ownerDocument.defaultView;
	let smallest = Number.POSITIVE_INFINITY;

	if (view === null) {
		return smallest;
	}

	for (const text of svg.querySelectorAll<SVGGraphicsElement>("text, tspan")) {
		if ((text.textContent ?? "").trim() === "") {
			continue;
		}

		if (text.closest(DEFINITIONS) !== null) {
			return 0;
		}

		const size = Number.parseFloat(view.getComputedStyle(text).fontSize);
		const matrix = text.getScreenCTM();

		if (matrix !== null && isShown(text, view)) {
			smallest = Math.min(smallest, size * scaleWithin(drawing, matrix));
		}
	}

	return smallest;
};

/**
 * The size the smallest shown word of a drawing is drawn at on screen, in pixels: its font size
 * through every transform down to the page. What the browser drew, not what `legible` asked of it.
 */
const smallestDrawn = (svg: SVGSVGElement): number => {
	const view = svg.ownerDocument.defaultView;
	let smallest = Number.POSITIVE_INFINITY;

	if (view === null) {
		return smallest;
	}

	const page = { a: 1, b: 0, c: 0, d: 1 };

	for (const text of svg.querySelectorAll<SVGGraphicsElement>("text, tspan")) {
		if ((text.textContent ?? "").trim() === "") {
			continue;
		}

		const matrix = text.getScreenCTM();

		if (matrix !== null && isShown(text, view)) {
			const size = Number.parseFloat(view.getComputedStyle(text).fontSize);
			smallest = Math.min(smallest, size * scaleWithin(page, matrix));
		}
	}

	return smallest;
};

/** A word cut short, as Mermaid ends one. */
const CUT = /(?:\.{3}|\u2026)$/;

const unspaced = (text: string): string => text.replaceAll(/\s+/g, "");

/** A word that is a number, whole, however it is set: "1,250" and "$1,250" are 1250, "24/7" is none. */
const numberOf = (word: string): number | undefined => {
	const match = /^[-+−]?\p{Sc}?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)%?$/u.exec(word.trim());

	return match?.[1] === undefined ? undefined : Number(match[1].replaceAll(",", ""));
};

/**
 * How often a text writes a word: a number as a number. A comma in a source may set a number or part two
 * ("[1,250]"), so each reading counts there.
 */
const timesIn = (text: string, word: string): number => {
	const number = numberOf(word);

	if (number === undefined) {
		return unspaced(text).split(unspaced(word)).length - 1;
	}

	const whole = numberOf(text);

	const written =
		whole === undefined
			? [
					...(text.match(/\d+(?:\.\d+)?/g) ?? []),
					...(text.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?/g) ?? []),
				].map(numberOf)
			: [whole];

	return written.filter((each) => each === number).length;
};

/**
 * What a word is clipped to, on the screen, or nothing where it isn't: Mermaid 12.3.0 clips a treemap's
 * names to their boxes, and nothing else. Its size is read as Mermaid writes it, from the corner of what
 * it clips: a rectangle in a `clipPath` isn't drawn itself, so a browser may give it no box.
 */
const clipOf = (svg: SVGSVGElement, text: SVGGraphicsElement): DOMRect | undefined => {
	const clipped = text.closest<SVGGraphicsElement>("[clip-path]");
	const id = /^url\(["']?#(.+?)["']?\)$/.exec(clipped?.getAttribute("clip-path") ?? "")?.[1];
	const clip = Array.from(svg.querySelectorAll("clipPath")).find((each) => each.id === id);
	const rect = clip?.querySelector("rect");
	const width = pixels(rect?.getAttribute("width") ?? null);
	const height = pixels(rect?.getAttribute("height") ?? null);
	const matrix = clipped?.getScreenCTM() ?? null;

	return width === undefined || height === undefined || matrix === null
		? undefined
		: new DOMRect(matrix.e, matrix.f, matrix.a * width, matrix.d * height);
};

/**
 * Whether a drawing has lost a word its source has: one that isn't shown (a treemap hides a name its
 * box is too small for), one that goes on past an edge that cuts it off, the drawing's own or its box's
 * (`clipOf`), or one cut short, "..." and all, where the source doesn't end it so. A hidden word the
 * source doesn't write, or that words of its class show as often as it does, is Mermaid's own (a
 * treemap's total over all of it, beside each part's). Read off the finished drawing, so it holds for
 * whatever type draws it.
 */
const losesWord = (svg: SVGSVGElement, source: string): boolean => {
	const view = svg.ownerDocument.defaultView;

	if (view === null) {
		return false;
	}

	const own = svg.getBoundingClientRect();
	const range = svg.ownerDocument.createRange();

	const words = Array.from(
		svg.querySelectorAll<SVGGraphicsElement>("text, tspan, textPath"),
	).flatMap((element) =>
		Array.from(element.childNodes).flatMap((node) => {
			const text = node.nodeType === node.TEXT_NODE ? (node.textContent ?? "").trim() : "";

			return text === ""
				? []
				: [
						{
							node,
							text,
							element,
							as: element.closest("text")?.getAttribute("class") ?? "",
							shown: isShown(element, view),
						},
					];
		}),
	);

	const shown = words.filter((word) => word.shown);

	return (
		shown.some(({ node, element, text }) => {
			range.selectNodeContents(node);
			const box = range.getBoundingClientRect();
			// A line's box is higher than its letters, so only what is past the edge by more than that is cut.
			const over = box.height / 4;

			return (
				[own, clipOf(svg, element) ?? own].some(
					(edge) =>
						box.left < edge.left - 1 ||
						box.right > edge.right + 1 ||
						box.top < edge.top - over ||
						box.bottom > edge.bottom + over,
				) ||
				(CUT.test(text) && !unspaced(source).includes(unspaced(text)))
			);
		}) ||
		words.some(
			({ text, as, shown: isSeen }) =>
				!isSeen &&
				shown
					.filter((word) => word.as === as)
					.reduce((times, word) => times + timesIn(word.text, text), 0) < timesIn(source, text),
		)
	);
};

/**
 * A width in pixels, as a number (as Mermaid writes one) or in px; a percentage or anything else
 * gives nothing.
 */
const pixels = (length: string | null): number | undefined => {
	const match = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(?:px)?\s*$/i.exec(length ?? "");

	return match === null ? undefined : Number(match[1]);
};

/**
 * A drawing's own box: its `viewBox`'s size, and the pixels a unit of it is drawn at by the width it
 * declares (Mermaid, one each; a width it doesn't declare in pixels, one each). A drawing with no `viewBox` is given one around what it
 * draws, and declared at a pixel a unit, as it was drawn: its words then scale with its size, and
 * measuring it again reads the same box.
 */
const ownBox = (
	svg: SVGSVGElement,
): { readonly width: number; readonly height: number; readonly pixels: number } | null => {
	const [, , width = 0, height = 0] = (svg.getAttribute("viewBox") ?? "")
		.trim()
		.split(/[\s,]+/)
		.map(Number);

	if (width > 0 && height > 0) {
		const declared = pixels(svg.getAttribute("width"));

		return { width, height, pixels: declared === undefined ? 1 : declared / width };
	}

	const drawn = svg.getBBox();

	if (!(drawn.width > 0 && drawn.height > 0)) {
		return null;
	}

	svg.setAttribute("viewBox", `${drawn.x} ${drawn.y} ${drawn.width} ${drawn.height}`);
	svg.setAttribute("width", `${drawn.width}`);
	svg.setAttribute("height", `${drawn.height}`);

	return { width: drawn.width, height: drawn.height, pixels: 1 };
};

/**
 * Sizes a drawn diagram from its own words, never from its box: at the size it declares, or larger,
 * until its smallest shown word is 14px, as every word in the inbox is. Mermaid's own defaults set
 * some smaller (a gantt chart's ticks are 10), and so may a `classDef` or a transform. A diagram
 * wider than the card scrolls sideways in its box.
 *
 * Gives the scale it set, a unit to so many pixels, or `null` for a diagram it leaves alone, whose
 * source is shown instead: one whose source set a word under 3.5 units, or put one in a definition;
 * one that would be wider or taller than 100,000px (`LARGEST`); one the browser then draws with a word
 * under 14px all the same; one that has lost a word (`losesWord`); and one with a word that something
 * else it draws lies on, as another word does (`coveredIn`). The first two judge the source
 * alone, so a diagram's box, narrow or wide, never changes them, and measuring it again sets the same
 * size. A diagram not laid out yet, hidden as a phone hides the ask behind its list, isn't measured:
 * `Diagram` measures it once it shows.
 */
export const legible = (svg: SVGSVGElement, source: string): number | null => {
	// jsdom lays nothing out, and has no screen to measure against.
	if (svg.getClientRects().length === 0 || !("getScreenCTM" in svg)) {
		return 1;
	}

	const drawing = svg.getScreenCTM();

	if (drawing === null || drawing.a * drawing.d - drawing.b * drawing.c === 0) {
		return 1;
	}

	const box = ownBox(svg);

	if (box === null) {
		return 1;
	}

	const smallest = smallestWord(svg, drawing);

	if (!(smallest >= LEAST)) {
		return null;
	}

	const scale = Math.max(box.pixels, SMALLEST / smallest);
	const width = box.width * scale;
	const height = box.height * scale;

	if (width > LARGEST || height > LARGEST) {
		return null;
	}

	svg.style.setProperty("width", `${width}px`);
	svg.style.setProperty("height", `${height}px`);
	svg.style.setProperty("max-width", "none");

	// Whatever the size asked for, what counts is what the browser drew. A hundredth of a pixel is
	// rounding.
	if (smallestDrawn(svg) < SMALLEST - 0.01 || losesWord(svg, source) || coveredIn(svg).size > 0) {
		return null;
	}

	return scale;
};

/**
 * Draws a cleaned SVG in `host`'s shadow root: copied in as nodes, so the page never reads it as HTML,
 * in a tree of its own, so no rule of its styles can reach the page, and held to the host's box, so
 * nothing it draws can cover the page. Gives the SVG as drawn, for `legible` to size. `Diagram` also
 * contains the box the host sits in, from outside the shadow tree. `pickable` shows its nodes take a
 * click.
 */
export const mountSvg = (
	host: HTMLElement,
	svg: SVGSVGElement,
	pickable = false,
): SVGSVGElement => {
	const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
	const frame = host.ownerDocument.createElement("style");
	// Paint containment holds what the diagram draws to its box, and makes the box the frame a fixed
	// position is measured from. `!important` in the shadow root outranks the page's own, and the
	// diagram's rules can't name the host (`inertCss` takes out `:host`).
	frame.textContent = `:host { contain: paint !important; } svg { display: block; flex-shrink: 0; }${UNREACHED}${
		pickable ? " g.node { cursor: pointer; }" : ""
	}`;
	const drawn = host.ownerDocument.importNode(svg, true);
	root.replaceChildren(frame, drawn);

	return drawn;
};

/** Mermaid's id for a flowchart's node: `flowchart-<id>-<n>`, after the diagram's own id. */
const MERMAID_NODE = /(?:^|-)flowchart-(.+)-\d+$/;

/** The id the source gives the node an element of a drawn diagram is in: Mermaid's node id. */
export const nodeIdOf = (element: Element): string | undefined => {
	const node = element.closest("g.node");

	if (node === null) {
		return undefined;
	}

	return MERMAID_NODE.exec(node.id)?.[1];
};

/** Why a diagram's source shows in place of its drawing: it couldn't be drawn, or it draws nothing. */
export type NoDrawing = "failed" | "empty";

/** What drawing a source comes to: its SVG, cleaned, or why there is none. */
type Drawn = { readonly svg: SVGSVGElement } | { readonly svg: null; readonly why: NoDrawing };

const EMPTY: Drawn = { svg: null, why: "empty" };
const FAILED: Drawn = { svg: null, why: "failed" };

/** Everything an SVG puts on screen, and what only holds it for something else to draw. */
const DRAWS =
	"path, rect, circle, ellipse, line, polygon, polyline, text, image, use, foreignObject";

const HOLDS = "defs, marker, symbol, clipPath, mask, pattern";

const drawsNothing = (svg: SVGSVGElement): boolean =>
	Array.from(svg.querySelectorAll(DRAWS)).every((element) => element.closest(HOLDS) !== null);

/** A diagram's source drawn as SVG, cleaned; it fails if the source can't be drawn. */
const draw = async (source: string): Promise<Drawn> => {
	const found = await glimpse(source);

	if (found.ok && found.value.empty) {
		return EMPTY;
	}

	// Mermaid lays the source out in the page, as the agent wrote it, and fetches what it names on the
	// way: the deployment's Content-Security-Policy stops that, not `cleanSvg` (see `MERMAID`).
	const { svg, spelled } = await render(source);

	// What the source spelled out is put back here, before anything in the drawing is measured.
	const cleaned = cleanSvgElement(svg, spelled);

	if (cleaned === null || cleaned.namespaceURI !== SVG_NAMESPACE) {
		return FAILED;
	}

	return drawsNothing(cleaned) ? EMPTY : { svg: cleaned };
};

/** Each source drawn, or failing to be, by its text. */
const drawings = new Map<string, Promise<Drawn>>();

/** How many drawings are kept: those of the asks on screen, and a few more. */
const DRAWINGS_KEPT = 32;

/**
 * A diagram's source drawn once, however often it is shown: a turn of the ask draws its view afresh,
 * and the drawing it had is mounted again rather than laid out again. A source that can't be drawn
 * isn't tried again either.
 */
export const drawOnce = (source: string): Promise<Drawn> => {
	const kept = drawings.get(source);

	if (kept !== undefined) {
		return kept;
	}

	const drawing = draw(source).catch(() => FAILED);
	drawings.set(source, drawing);

	if (drawings.size > DRAWINGS_KEPT) {
		drawings.delete(drawings.keys().next().value ?? source);
	}

	return drawing;
};

/** What stands over a diagram's source where that shows in place of its drawing. */
export function Undrawn({
	why,
	className = "",
}: {
	readonly why: NoDrawing;
	readonly className?: string;
}) {
	return (
		<p className={`py-[5px] text-[15px] leading-[22px] text-kumo-subtle ${className}`}>
			{why === "empty"
				? "This diagram is empty. Here is its source."
				: "This diagram could not be drawn. Here is its source."}
		</p>
	);
}

/** The figure's one move at its top right, Edit or Source: pressed (`on`) while Source is open. */
const corner = (on: boolean) =>
	`absolute top-2.5 right-2.5 z-10 flex h-8 items-center gap-1.5 rounded-lg border border-(--loopback-copy-edge,var(--color-kumo-line)) px-2.5 text-[14px] leading-5 font-medium text-kumo-default hover:bg-(--loopback-row-on,var(--color-kumo-tint)) ${
		on
			? "bg-(--loopback-row-on,var(--color-kumo-tint))"
			: "bg-(--loopback-button,var(--color-kumo-base))"
	}`;

/**
 * A diagram the agent wrote as Mermaid, drawn in place, as CBS-0 sets its chart. While it is
 * drawn, or if it can't be, its source shows instead. A dot diagram is only ever its source: the
 * inbox draws and edits Mermaid alone. `onNode` takes the id of a node the person clicks, as the
 * source names it. `withSource` puts Source at the figure's top right, as an update's diagram has
 * it: it opens the source panel under the drawing, read only, where `onLine` takes a line picked by
 * its number for a note on it, Shift running the open one on to it. `onEdit` puts Edit there instead,
 * as a review's diagram has it (spec §7.1): it opens diagram mode on the diagram.
 */
export function Diagram({
	block,
	onNode,
	onLine,
	onEdit,
	withSource = false,
}: {
	readonly block: DiagramBlock;
	readonly onNode?: (id: string) => void;
	readonly onLine?: (line: number, extend: boolean) => void;
	readonly onEdit?: () => void;
	readonly withSource?: boolean;
}) {
	const [sourceOpen, setSourceOpen] = useState(false);
	const mermaid = block.syntax === "mermaid";
	const sourced = withSource && mermaid && onEdit === undefined;

	const [result, setResult] = useState<{
		readonly of: string;
		readonly svg: SVGSVGElement;
	} | null>(null);

	// The source that has no drawing, and why.
	const [undrawn, setUndrawn] = useState<{ readonly of: string; readonly why: NoDrawing } | null>(
		null,
	);

	const host = useRef<HTMLDivElement>(null);
	const { syntax, source } = block;
	const of = `${syntax}\n${source}`;
	useEffect(() => {
		if (!mermaid) {
			return undefined;
		}

		let current = true;
		void drawOnce(source).then((made) => {
			if (!current) {
				return;
			}

			// A diagram with no drawing keeps showing its source.
			if (made.svg === null) {
				setUndrawn({ of, why: made.why });
			} else {
				setResult({ of, svg: made.svg });
			}
		});

		return () => {
			current = false;
		};
	}, [of, mermaid, source]);
	// A drawing whose source set a word too small to read at four times its size, or put one in a
	// definition: its source shows. That is the source's doing, so no box, narrow or wide, draws it.
	const [unreadable, setUnreadable] = useState<string | null>(null);
	const svg = result?.of === of && unreadable !== of ? result.svg : null;
	// While it is drawn, its source is there to read, but what the agent sent is still to come.
	const drawing = mermaid && result?.of !== of && undrawn?.of !== of;
	const pickable = onNode !== undefined;
	useLayoutEffect(() => {
		const target = host.current;

		if (svg === null || target === null) {
			return undefined;
		}

		const mounted = mountSvg(target, svg, pickable);

		const fit = () => {
			if (legible(mounted, source) === null) {
				setUnreadable(of);
			}
		};

		fit();
		// Measured again whenever its box changes: once a diagram drawn hidden shows, and as the card
		// resizes. A frame later, so the size it sets doesn't land inside the observer's own delivery.
		let frame = 0;

		const observer = new ResizeObserver(() => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(fit);
		});

		observer.observe(target);

		return () => {
			observer.disconnect();
			cancelAnimationFrame(frame);
		};
	}, [svg, pickable, of, source]);

	// The figure's one move, at its top right: Edit in a review, Source in an update; a dot diagram
	// has neither. It has a key, so it's the same button with the source and with the drawing: a press as
	// the drawing comes still counts, and the focus stays on it.
	const sourceButton =
		mermaid && onEdit !== undefined ? (
			<button
				key="move"
				type="button"
				data-opens-stage=""
				onClick={onEdit}
				className={corner(false)}
			>
				<PencilSimple size={16} aria-hidden />
				Edit
			</button>
		) : sourced ? (
			<button
				key="move"
				type="button"
				aria-pressed={sourceOpen}
				onClick={() => setSourceOpen(!sourceOpen)}
				className={corner(sourceOpen)}
			>
				<Article size={16} aria-hidden />
				Source
			</button>
		) : null;

	return (
		<figure className="flex flex-col gap-2.5">
			{svg === null ? (
				<div {...(drawing ? { [LOADING]: "" } : {})} className="relative flex flex-col gap-2.5">
					{mermaid && !drawing ? (
						// Clear of the corner's move, which the source is under too.
						<Undrawn why={undrawn?.of === of ? undrawn.why : "failed"} className="pr-24" />
					) : null}
					<CodeLines code={source} />
					{sourceButton}
				</div>
			) : (
				<div className="relative">
					{/*
					 * Paint containment here, outside the shadow tree, which nothing in it can style:
					 * whatever the diagram's CSS does to its host, it stays inside this box.
					 */}
					<div className="overflow-x-auto rounded-xl border border-(--loopback-figure-edge,var(--color-kumo-hairline)) bg-(--loopback-figure,var(--color-kumo-recessed)) px-6 py-5 [contain:paint]">
						{/*
						 * The SVG is drawn in the page, not as an <img>, so a click can find the node it is on: in
						 * a shadow root, by `mountSvg`.
						 */}
						<div
							ref={host}
							role="img"
							aria-label={block.caption ?? "A diagram"}
							data-drawn=""
							// As wide as the drawing, so its box scrolls past the card's edge: the host's paint
							// containment would clip what spills out of it, not let the box scroll to it.
							className="flex w-max min-w-full justify-center-safe"
							{...(onNode === undefined
								? {}
								: {
										onClick: (event: MouseEvent<HTMLDivElement>) => {
											// Inside the shadow root: the event names the host, its path the node.
											const [target] = event.nativeEvent.composedPath();
											// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
											const id = target instanceof Element ? nodeIdOf(target) : undefined;

											if (id !== undefined) {
												onNode(id);
											}
										},
									})}
						/>
					</div>
					{sourceButton}
				</div>
			)}
			{sourced && sourceOpen ? (
				<SourcePanel
					document={source}
					readOnly
					onClose={() => setSourceOpen(false)}
					onLine={onLine}
					place="inline"
				/>
			) : null}
			{block.caption === undefined ? null : <Caption>{block.caption}</Caption>}
		</figure>
	);
}
