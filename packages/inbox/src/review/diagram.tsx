import type { DiagramBlock } from "@loopbacktools/client";
import { Match, Predicate } from "effect";
import type { Mermaid, MermaidConfig } from "mermaid";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { CodeLines } from "./code.tsx";
import { FONT } from "./dot.ts";
import type { DotAnswer, DotAsked } from "./dot.ts";
import { Caption } from "./media.tsx";

/**
 * The elements a drawn diagram keeps: SVG's shapes, text, groups, styles and paint, as Mermaid and
 * Graphviz draw with. Anything else goes, with all it holds: `script`; `foreignObject`, `iframe`,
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
 * where a plain scan sees none, and none of Mermaid's or Graphviz's own output has one. Without them,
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

/** Whether a node is an element. A parsed SVG document has no window, so no `Element` to compare by. */
const isElement = (node: Node): node is Element => node.nodeType === node.ELEMENT_NODE;

/** Whether an element is an SVG's root: an `svg`, told by its name for the same reason. */
const isSvg = (element: Element): element is SVGSVGElement => element.localName === "svg";

/**
 * Takes from an element, and from everything in it, what would run, navigate or fetch: elements in a
 * namespace other than the drawing's, or not among `KEPT`; handlers, links out and every attribute
 * in the XML namespace (`xml:base`); and from CSS, in `style` elements and every attribute, whatever
 * fetches from elsewhere (`inertCss`), a `style` emptied and an attribute dropped where its CSS
 * can't be read as the browser reads it. Comments and
 * processing instructions go, and CDATA becomes plain text: an HTML parser would read any of them as
 * markup. Its attributes and children are copied first: both are live, and taking one out would skip
 * the next.
 */
const clean = (element: Element, namespace: string | null) => {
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
		if (child.nodeType === child.TEXT_NODE) {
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
			child.remove();
		} else if (name === "a") {
			clean(child, namespace);
			child.replaceWith(...child.childNodes);
		} else if (KEPT.has(name)) {
			clean(child, namespace);
		} else {
			child.remove();
		}
	}

	if (element.localName.toLowerCase() === "style") {
		element.textContent = inertCss(element.textContent ?? "") ?? "";
	}
};

/**
 * An SVG a diagram was drawn as, with nothing in it that runs, navigates or fetches: only the
 * elements of `KEPT` (no `script`, `foreignObject`, `iframe`, `object`, `embed` or HTML), no `on*`
 * handler, no link but to a part of itself (a link's text is kept, without the link), no comment,
 * processing instruction or CDATA, and no CSS that reaches elsewhere. An SVG that can't be read gives
 * `null`.
 */
export const cleanSvgElement = (svg: string): SVGSVGElement | null => {
	const document = new DOMParser().parseFromString(svg, "image/svg+xml");
	const root = document.documentElement;

	if (!isSvg(root) || document.getElementsByTagName("parsererror").length > 0) {
		return null;
	}

	clean(root, root.namespaceURI);

	return root;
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
 * `useWidth`, an xyChart's `width`, a dot graph's `pad`) can make it that large.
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
 * `use`, a pattern, a marker, a mask or a clip draws it at whatever size they set, and neither
 * Mermaid nor Graphviz puts one there.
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

/**
 * A width in pixels, as a number (as Mermaid writes one), in px, or in pt (as Graphviz does); a
 * percentage or anything else gives nothing.
 */
const pixels = (length: string | null): number | undefined => {
	const match = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(px|pt)?\s*$/i.exec(length ?? "");

	if (match === null) {
		return undefined;
	}

	const value = Number(match[1]);

	return match[2]?.toLowerCase() === "pt" ? (value * 4) / 3 : value;
};

/**
 * A drawing's own box: its `viewBox`'s size, and the pixels a unit of it is drawn at by the width it
 * declares (Graphviz declares points, a third more than its units; Mermaid, one each; a width it
 * doesn't declare in pixels, one each). A drawing with no `viewBox` is given one around what it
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
 * one that would be wider or taller than 100,000px (`LARGEST`); and one the browser then draws with
 * a word under 14px all the same. The first two judge the source alone, so a diagram's box, narrow or
 * wide, never changes them, and measuring it again sets the same size. A diagram not laid out yet,
 * hidden as a phone hides the ask behind its list, isn't measured: `Diagram` measures it once it
 * shows.
 */
export const legible = (svg: SVGSVGElement): number | null => {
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
	if (smallestDrawn(svg) < SMALLEST - 0.01) {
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
	frame.textContent = `:host { contain: paint !important; } svg { display: block; flex-shrink: 0; }${
		pickable ? " g.node { cursor: pointer; }" : ""
	}`;
	const drawn = host.ownerDocument.importNode(svg, true);
	root.replaceChildren(frame, drawn);

	return drawn;
};

/** Mermaid's id for a flowchart's node: `flowchart-<id>-<n>`, after the diagram's own id. */
const MERMAID_NODE = /(?:^|-)flowchart-(.+)-\d+$/;

/**
 * The id the source gives the node an element of a drawn diagram is in: Mermaid's node id, or dot's
 * node name, which its node's `title` holds.
 */
export const nodeIdOf = (element: Element, syntax: "mermaid" | "dot"): string | undefined => {
	const node = element.closest("g.node");

	if (node === null) {
		return undefined;
	}

	if (syntax === "dot") {
		return node.querySelector("title")?.textContent ?? undefined;
	}

	return MERMAID_NODE.exec(node.id)?.[1];
};

/**
 * How Mermaid draws: never on its own, with its strictest security, labels as SVG text rather than
 * HTML in a `foreignObject` (which `cleanSvg` takes out), flat, and in the inbox's greys
 * (`mermaidConfig` adds every diagram type at its natural size). `secure` holds all of that against
 * an agent's `%%{init}%%` or front matter: Mermaid drops those keys from a directive, at any depth,
 * so no source can set the theme's CSS, the colours, HTML labels or a diagram shrunk to fit;
 * `mermaidConfig` adds every font, size and weight. (A source's own `classDef` and `style` still
 * style its nodes; `legible` keeps its words 14px, or shows its source.)
 *
 * What Mermaid fetches while it lays a diagram out is not stopped here. It draws in the page before
 * `cleanSvg` sees the result, and a source can name a picture or a stylesheet in ways no rewriting of
 * the source can find them all: a shape's `img`, a sequence participant's icon, a `classDef`'s CSS.
 * The deployment's Content-Security-Policy stops those fetches, as it stops a markdown image's.
 */
export const MERMAID: MermaidConfig = {
	startOnLoad: false,
	securityLevel: "strict",
	secure: [
		"secure",
		"securityLevel",
		"startOnLoad",
		"maxTextSize",
		"suppressErrorRendering",
		"maxEdges",
		"theme",
		"themeVariables",
		"themeCSS",
		"fontFamily",
		"altFontFamily",
		"fontSize",
		"htmlLabels",
		"look",
		"darkMode",
		"useMaxWidth",
	],
	suppressErrorRendering: true,
	htmlLabels: false,
	look: "classic",
	theme: "base",
	fontFamily: FONT,
	themeVariables: {
		darkMode: true,
		background: "#0f1013",
		fontFamily: FONT,
		fontSize: "15px",
		primaryColor: "#1c1d22",
		primaryTextColor: "#f5f5f5",
		primaryBorderColor: "#6b6b72",
		secondaryColor: "#1c1d22",
		tertiaryColor: "#1c1d22",
		lineColor: "#8b8b93",
		textColor: "#d4d4d8",
		edgeLabelBackground: "#0f1013",
		// A chart in CBS-0's colours: its words in the meta greys, its axes hairlines, and its series a
		// grey, then the board's amber, then greys. Mermaid's own palette is peach and salmon, and orange
		// means only that an agent is waiting.
		xyChart: {
			backgroundColor: "#0f1013",
			titleColor: "#e4e4e7",
			xAxisTitleColor: "#8b8b93",
			xAxisLabelColor: "#8b8b93",
			xAxisTickColor: "#ffffff1f",
			xAxisLineColor: "#ffffff1f",
			yAxisTitleColor: "#8b8b93",
			yAxisLabelColor: "#8b8b93",
			yAxisTickColor: "#ffffff1f",
			yAxisLineColor: "#ffffff1f",
			plotColorPalette: "#c4c4c8, #f2b65a, #8b8b93, #e4e4e7, #6b6b72",
		},
	},
	// A chart as wide as a card's diagram box (880, less its edges and 24px sides), and as short as
	// CBS-0's, its title at the board's 15px.
	xyChart: { width: 830, height: 220, titleFontSize: 15 },
};

/** Every key in a Mermaid config, at any depth, that names a font, a size or a weight. */
export const fontKeys = (config: MermaidConfig): ReadonlyArray<string> => {
	const found = new Set<string>();

	// The entries of a section of the config, or of a list in it: each a key, and a value of any kind.
	const walk = (entries: ReadonlyArray<readonly [string, unknown]>) => {
		for (const [key, inner] of entries) {
			if (/font|size|weight/i.test(key)) {
				found.add(key);
			}

			if (Predicate.isObjectOrArray(inner)) {
				walk(Object.entries(inner));
			}
		}
	};

	// Whatever Mermaid gives at run time: only an object or an array has entries to walk.
	if (Predicate.isObjectOrArray(config)) {
		walk(Object.entries(config));
	}

	return [...found];
};

/**
 * The width a gantt chart is laid out at. Mermaid otherwise lays one out as wide as the page it is
 * drawn in, a phone's 390px or a monitor's 2,560; 1,200 is what it uses when it has no page to
 * measure.
 */
const GANTT_WIDTH = 1200;

/** Sections of a Mermaid config, by name, as `naturalSize` sets them. */
interface Sections {
	readonly [name: string]: Sections | boolean | number;
}

/** Whether a value in `Sections` is a section of its own, the only kind of object it holds. */
const isSection = (value: Sections[string] | undefined): value is Sections =>
	Predicate.isObject(value);

/**
 * Every diagram type at its natural size, never shrunk to fit the box it is drawn in:
 * `useMaxWidth: false` in every section of Mermaid's config whose defaults name it, at any depth
 * (`c4.flowchart` too), this Mermaid or a later one, and in the two sections Mermaid reads it from
 * without naming it, `railroad` and `wardley-beta`. A gantt chart is laid out at `GANTT_WIDTH`.
 * Each word of a drawing is then drawn at the size its source set, a unit a pixel, until `legible`
 * sizes it.
 */
const naturalSize = (defaults: MermaidConfig): Sections => {
	// The entries of a section of the config, each a key and a value of any kind: what is set in it,
	// or nothing where it names no `useMaxWidth`.
	const walk = (entries: ReadonlyArray<readonly [string, unknown]>): Sections | undefined => {
		const found: Record<string, Sections | false> = {};

		for (const [key, inner] of entries) {
			const within =
				key === "useMaxWidth"
					? false
					: Predicate.isObject(inner)
						? walk(Object.entries(inner))
						: undefined;

			if (within !== undefined) {
				found[key] = within;
			}
		}

		return Object.keys(found).length === 0 ? undefined : found;
	};

	// Whatever Mermaid gives at run time: only an object, not a list, is a section.
	const sections =
		(Predicate.isObject(defaults) ? walk(Object.entries(defaults)) : undefined) ?? {};

	return {
		...sections,
		railroad: { useMaxWidth: false },
		"wardley-beta": { useMaxWidth: false },
		gantt: {
			...(isSection(sections.gantt) ? sections.gantt : undefined),
			useMaxWidth: false,
			useWidth: GANTT_WIDTH,
		},
	};
};

/**
 * `MERMAID` with every diagram type at its natural size (`naturalSize`), and every font, size and
 * weight Mermaid's own defaults name added to `secure`, so no directive or front matter sets one, in
 * any diagram type, this Mermaid or a later one (`sequence.messageFontSize`,
 * `quadrantChart.xAxisLabelFontSize` and the rest).
 */
export const mermaidConfig = (defaults: MermaidConfig): MermaidConfig => {
	const natural = naturalSize(defaults);

	return {
		...MERMAID,
		...natural,
		xyChart: {
			...MERMAID.xyChart,
			...(isSection(natural["xyChart"]) ? natural["xyChart"] : undefined),
		},
		secure: [...(MERMAID.secure ?? []), ...fontKeys(defaults)],
	};
};

/** Mermaid, loaded the first time a diagram needs it, so the inbox carries it only once one shows. */
let mermaid: Promise<Mermaid> | undefined;
let drawn = 0;

const loadMermaid = () => {
	mermaid ??= import("mermaid").then(({ default: loaded }) => {
		loaded.initialize(mermaidConfig(loaded.mermaidAPI.defaultConfig));

		return loaded;
	});

	return mermaid;
};

/**
 * How long Graphviz may take over a dot source, once it has loaded, before its source shows instead:
 * dot has no cap like Mermaid's `maxEdges`, and a dense graph of a few kilobytes can take a minute or
 * more.
 */
export const DOT_DEADLINE = 2000;

/**
 * How long Graphviz may take to load in its worker, a megabyte and more on a first visit, before the
 * worker is stopped: its source shows, and the next time the diagram is shown it is tried again.
 */
export const DOT_LOAD_DEADLINE = 30_000;

/** That Graphviz didn't load: nothing about the source, so the drawing is tried again next time. */
class UnloadedError extends Error {}

/**
 * A dot source laid out as SVG, in a worker of its own (`dot-worker.ts`), so the page never waits on
 * Graphviz. Graphviz has `DOT_LOAD_DEADLINE` to load, and then `DOT_DEADLINE` to lay the source out;
 * past either, the worker is stopped. A source Graphviz refuses, or took too long over, fails as a
 * source that can't be drawn does; Graphviz that didn't load, or the worker that failed to start,
 * fails with `UnloadedError`.
 */
const layOutDot = (source: string): Promise<string> =>
	new Promise((resolve, reject) => {
		const worker = new Worker(new URL("./dot-worker.js", import.meta.url), { type: "module" });

		const settle = (done: () => void) => {
			clearTimeout(deadline);
			worker.terminate();
			done();
		};

		let deadline = setTimeout(
			() => settle(() => reject(new UnloadedError("Graphviz didn't load."))),
			DOT_LOAD_DEADLINE,
		);

		worker.addEventListener("message", ({ data }: MessageEvent<DotAnswer>) => {
			if (data.type === "started") {
				clearTimeout(deadline);
				deadline = setTimeout(
					() => settle(() => reject(new Error("Graphviz took too long."))),
					DOT_DEADLINE,
				);
			} else if (data.type === "drawn") {
				settle(() => resolve(data.svg));
			} else if (data.type === "unloaded") {
				settle(() => reject(new UnloadedError("Graphviz didn't load.")));
			} else {
				settle(() => reject(new Error("Graphviz refused it.")));
			}
		});
		worker.addEventListener("error", () =>
			settle(() => reject(new UnloadedError("Graphviz couldn't be started."))),
		);
		const asked: DotAsked = { source };
		worker.postMessage(asked, []);
	});

/** A diagram's source drawn as SVG, cleaned; it fails if the source can't be drawn. */
const draw = async (syntax: "mermaid" | "dot", source: string): Promise<SVGSVGElement> => {
	// Mermaid lays the source out in the page, as the agent wrote it, and fetches what it names on the
	// way: the deployment's Content-Security-Policy stops that, not `cleanSvg` (see `MERMAID`).
	const svg =
		syntax === "mermaid"
			? (await (await loadMermaid()).render(`loopback-diagram-${(drawn += 1)}`, source)).svg
			: await layOutDot(source);

	const cleaned = cleanSvgElement(svg);

	if (cleaned === null || cleaned.namespaceURI !== SVG_NAMESPACE) {
		throw new Error("Not an SVG.");
	}

	return cleaned;
};

/** Each source drawn, or failing to be, by its syntax and its text. */
const drawings = new Map<string, Promise<SVGSVGElement>>();

/** How many drawings are kept: those of the asks on screen, and a few more. */
const DRAWINGS_KEPT = 32;

/**
 * A diagram's source drawn once, however often it is shown: a turn of the ask draws its view afresh,
 * and the drawing it had is mounted again rather than laid out again. A source that can't be drawn,
 * or took too long, isn't tried again either. Graphviz that didn't load is no fault of the source:
 * that failure isn't kept, and the next time the diagram is shown it is drawn afresh.
 */
const drawOnce = (syntax: "mermaid" | "dot", source: string): Promise<SVGSVGElement> => {
	const key = `${syntax}\n${source}`;
	const kept = drawings.get(key);

	if (kept !== undefined) {
		return kept;
	}

	const drawing = draw(syntax, source);
	drawings.set(key, drawing);

	// Lets go of a drawing whose Graphviz didn't load, once it fails, should it still be the one kept.
	const forgetUnloaded = async () => {
		try {
			await drawing;
		} catch (error) {
			if (error instanceof UnloadedError && drawings.get(key) === drawing) {
				drawings.delete(key);
			}
		}
	};

	void forgetUnloaded();

	if (drawings.size > DRAWINGS_KEPT) {
		drawings.delete(drawings.keys().next().value ?? key);
	}

	return drawing;
};

/**
 * A diagram the agent wrote as Mermaid or dot, drawn in place, as CBS-0 sets its chart. While it is
 * drawn, or if it can't be, its source shows instead. `onNode` takes the id of a node the person
 * clicks, as the source names it.
 */
export function Diagram({
	block,
	onNode,
}: {
	readonly block: DiagramBlock;
	readonly onNode?: (id: string) => void;
}) {
	const [result, setResult] = useState<{
		readonly of: string;
		readonly svg: SVGSVGElement;
	} | null>(null);

	const host = useRef<HTMLDivElement>(null);
	const { syntax, source } = block;
	const of = `${syntax}\n${source}`;
	useEffect(() => {
		let current = true;
		drawOnce(syntax, source).then(
			(svg) => {
				if (current) {
					setResult({ of, svg });
				}
			},
			// A diagram that can't be drawn keeps showing its source.
			() => {},
		);

		return () => {
			current = false;
		};
	}, [of, syntax, source]);
	// A drawing whose source set a word too small to read at four times its size, or put one in a
	// definition: its source shows. That is the source's doing, so no box, narrow or wide, draws it.
	const [unreadable, setUnreadable] = useState<string | null>(null);
	const svg = result?.of === of && unreadable !== of ? result.svg : null;
	const pickable = onNode !== undefined;
	useLayoutEffect(() => {
		const target = host.current;

		if (svg === null || target === null) {
			return undefined;
		}

		const mounted = mountSvg(target, svg, pickable);

		const fit = () => {
			if (legible(mounted) === null) {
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
	}, [svg, pickable, of]);

	return (
		<figure className="flex flex-col gap-2.5">
			{svg === null ? (
				<CodeLines code={source} />
			) : (
				// Paint containment here, outside the shadow tree, which nothing in it can style: whatever
				// the diagram's CSS does to its host, it stays inside this box.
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
										const id = target instanceof Element ? nodeIdOf(target, syntax) : undefined;

										if (id !== undefined) {
											onNode(id);
										}
									},
								})}
					/>
				</div>
			)}
			{block.caption === undefined ? null : <Caption>{block.caption}</Caption>}
		</figure>
	);
}
