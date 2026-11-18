import type { DiagramBlock } from "@loopbacktools/client";
import type { MermaidConfig } from "mermaid";
import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CodeLines } from "./code.tsx";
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
			if (char === quote) quote = null;
		} else if (char === '"' || char === "'") {
			quote = char;
		} else if (char === "(" || char === "{") {
			depth += 1;
		} else if (char === ")" || char === "}") {
			depth -= 1;
			if (depth < 0) return at;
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
	if (UNREADABLE.test(css)) return null;
	let out = "";
	let at = 0;
	for (const match of css.matchAll(REACHES)) {
		const start = match.index;
		const token = match[0].toLowerCase();
		if (start < at || (token === "url(" && OWN.test(css.slice(start)))) continue;
		const end = token.startsWith(":host")
			? start + token.length
			: endOf(
					css,
					start,
					token === "@import" ? "import" : token === "@font-face" ? "block" : "call",
				);
		out += `${css.slice(at, start)}${token.endsWith("(") ? " none " : " "}`;
		at = end;
	}
	return at === 0 ? css : out + css.slice(at);
};

/** Whether a node is an element. A parsed SVG document has no window, so no `Element` to compare by. */
const isElement = (node: Node): node is Element => node.nodeType === node.ELEMENT_NODE;

/**
 * Takes from an element, and from everything in it, what would run, navigate or fetch: elements in a
 * namespace other than the drawing's, or not among `KEPT`; handlers and links out; and from CSS, in
 * `style` elements and every attribute, whatever fetches from elsewhere (`inertCss`), a `style`
 * emptied and an attribute dropped where its CSS can't be read as the browser reads it. Comments and
 * processing instructions go, and CDATA becomes plain text: an HTML parser would read any of them as
 * markup. Its attributes and children are copied first: both are live, and taking one out would skip
 * the next.
 */
const clean = (element: Element, namespace: string | null) => {
	for (const attribute of Array.from(element.attributes)) {
		const inert = isHandler(attribute) || linksOut(attribute) ? null : inertCss(attribute.value);
		if (inert === null) element.removeAttributeNode(attribute);
		else if (inert !== attribute.value) attribute.value = inert;
	}
	for (const child of Array.from(element.childNodes)) {
		if (child.nodeType === child.TEXT_NODE) continue;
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
	if (root.localName !== "svg" || document.getElementsByTagName("parsererror").length > 0) {
		return null;
	}
	clean(root, root.namespaceURI);
	return root as unknown as SVGSVGElement;
};

/** `cleanSvgElement`'s SVG as markup, or nothing for an SVG that can't be read. */
export const cleanSvg = (svg: string): string => {
	const cleaned = cleanSvgElement(svg);
	return cleaned === null ? "" : new XMLSerializer().serializeToString(cleaned);
};

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/** The smallest size a word is set at anywhere in the inbox. */
const SMALLEST = 14;

/** The most a diagram is scaled up to bring its words to 14px. One that needs more shows its source. */
const MOST = 4;

/** What holds a drawing's definitions, which are drawn only where something uses them. */
const DEFINITIONS = "defs, symbol, marker, pattern, mask, clipPath";

/**
 * Whether a word is drawn where the person can see it: not a definition, not hidden, not inside
 * anything undisplayed or transparent, and with a box of its own.
 */
const isShown = (text: SVGGraphicsElement, view: Window): boolean => {
	if (text.closest(DEFINITIONS) !== null) return false;
	if (["hidden", "collapse"].includes(view.getComputedStyle(text).visibility)) return false;
	for (let at: Element | null = text; at !== null; at = at.parentElement) {
		const style = view.getComputedStyle(at);
		if (style.display === "none" || Number.parseFloat(style.opacity) === 0) return false;
	}
	const box = text.getBoundingClientRect();
	return box.width > 0 && box.height > 0;
};

/**
 * The size the smallest shown word of a drawn diagram is on screen, in px: what it is set at, as
 * drawn, on the axis it is drawn smaller on.
 */
const smallestWord = (svg: SVGSVGElement): number => {
	const view = svg.ownerDocument.defaultView;
	let smallest = Number.POSITIVE_INFINITY;
	if (view === null) return smallest;
	for (const text of svg.querySelectorAll<SVGGraphicsElement>("text, tspan")) {
		const size = Number.parseFloat(view.getComputedStyle(text).fontSize);
		// jsdom lays nothing out, and has no screen to measure against.
		const matrix = "getScreenCTM" in text ? text.getScreenCTM() : null;
		if (
			(text.textContent ?? "").trim() !== "" &&
			matrix !== null &&
			size > 0 &&
			isShown(text, view)
		) {
			const drawnAt = Math.min(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d));
			smallest = Math.min(smallest, size * drawnAt);
		}
	}
	return smallest;
};

/**
 * Scales a drawn diagram so its smallest shown word is 14px on screen, as every word in the inbox
 * is, from whatever set it smaller: Mermaid's own defaults (a gantt chart's 10px), a `classDef`, a
 * transform. A diagram that grows wider than the card scrolls sideways in its box.
 *
 * Gives the scale it set (1 for none), or `null` for a diagram that would need more than four times
 * its size, which it leaves alone: its source is shown instead. A diagram not laid out yet, hidden as
 * a phone hides the ask behind its list, isn't measured: `Diagram` measures it again once it shows.
 */
export const legible = (svg: SVGSVGElement): number | null => {
	if (svg.getClientRects().length === 0) return 1;
	const smallest = smallestWord(svg);
	if (!Number.isFinite(smallest) || smallest >= SMALLEST - 0.01) return 1;
	const scale = SMALLEST / smallest;
	if (!Number.isFinite(scale) || scale > MOST) return null;
	const { width, height } = svg.getBoundingClientRect();
	svg.style.setProperty("width", `${width * scale}px`);
	svg.style.setProperty("height", `${height * scale}px`);
	svg.style.setProperty("max-width", "none");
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
	if (node === null) return undefined;
	if (syntax === "dot") return node.querySelector("title")?.textContent ?? undefined;
	return MERMAID_NODE.exec(node.id)?.[1];
};

/** The font every diagram is set in: the page's sans, as all its text is. */
const FONT = "system-ui, sans-serif";

/** A diagram's natural size, never shrunk to fit: shrinking it would set its words under 14px. */
const NATURAL = { useMaxWidth: false } as const;

/**
 * How Mermaid draws: never on its own, with its strictest security, labels as SVG text rather than
 * HTML in a `foreignObject` (which `cleanSvg` takes out), flat, at its natural size, and in the
 * inbox's greys. `secure` holds all of that against an agent's `%%{init}%%` or front matter: Mermaid
 * drops those keys from a directive, at any depth, so no source can set the theme's CSS, the
 * colours, HTML labels or a diagram shrunk to fit; `mermaidConfig` adds every font, size and weight.
 * (A source's own `classDef` and `style` still style its nodes; `legible` keeps its words 14px.)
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
	flowchart: NATURAL,
	sequence: NATURAL,
	class: NATURAL,
	state: NATURAL,
	er: NATURAL,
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
	},
};

/** Every key in a Mermaid config, at any depth, that names a font, a size or a weight. */
export const fontKeys = (config: object): readonly string[] => {
	const found = new Set<string>();
	const walk = (value: unknown) => {
		if (value === null || typeof value !== "object") return;
		for (const [key, inner] of Object.entries(value)) {
			if (/font|size|weight/i.test(key)) found.add(key);
			walk(inner);
		}
	};
	walk(config);
	return [...found];
};

/**
 * `MERMAID` with every font, size and weight Mermaid's own defaults name added to `secure`, so no
 * directive or front matter sets one, in any diagram type, this Mermaid or a later one
 * (`sequence.messageFontSize`, `quadrantChart.xAxisLabelFontSize` and the rest).
 */
export const mermaidConfig = (defaults: object): MermaidConfig => ({
	...MERMAID,
	secure: [...(MERMAID.secure ?? []), ...fontKeys(defaults)],
});

/**
 * Dot's defaults, as Mermaid's: a source's own attributes still win. Graphviz sizes in points, which
 * the page draws at 4/3 of a pixel: 11.25 is 15px, and 10.5 is 14px.
 */
const DOT = {
	graphAttributes: { bgcolor: "transparent", fontname: FONT, fontcolor: "#d4d4d8" },
	nodeAttributes: {
		fontname: FONT,
		fontsize: 11.25,
		fontcolor: "#f5f5f5",
		color: "#6b6b72",
		style: "filled",
		fillcolor: "#1c1d22",
	},
	edgeAttributes: { fontname: FONT, fontsize: 10.5, fontcolor: "#a1a1a6", color: "#8b8b93" },
};

/**
 * Mermaid and Graphviz, loaded the first time a diagram needs them, so the inbox carries neither
 * until one shows.
 */
let mermaid: Promise<typeof import("mermaid").default> | undefined;
let graphviz: Promise<Awaited<ReturnType<typeof import("@viz-js/viz").instance>>> | undefined;
let drawn = 0;

const loadMermaid = () => {
	mermaid ??= import("mermaid").then(({ default: loaded }) => {
		loaded.initialize(mermaidConfig(loaded.mermaidAPI.defaultConfig));
		return loaded;
	});
	return mermaid;
};

const loadGraphviz = () => {
	graphviz ??= import("@viz-js/viz").then(({ instance }) => instance());
	return graphviz;
};

/** A diagram's source drawn as SVG, cleaned; it fails if the source can't be drawn. */
const draw = async (syntax: "mermaid" | "dot", source: string): Promise<SVGSVGElement> => {
	// Mermaid lays the source out in the page, as the agent wrote it, and fetches what it names on the
	// way: the deployment's Content-Security-Policy stops that, not `cleanSvg` (see `MERMAID`).
	const svg =
		syntax === "mermaid"
			? (await (await loadMermaid()).render(`loopback-diagram-${(drawn += 1)}`, source)).svg
			: (await loadGraphviz()).renderString(source, { format: "svg", engine: "dot", ...DOT });
	const cleaned = cleanSvgElement(svg);
	if (cleaned === null || cleaned.namespaceURI !== SVG_NAMESPACE) throw new Error("Not an SVG.");
	return cleaned;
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
		draw(syntax, source).then(
			(svg) => {
				if (current) setResult({ of, svg });
			},
			// A diagram that can't be drawn keeps showing its source.
			() => {},
		);
		return () => {
			current = false;
		};
	}, [of, syntax, source]);
	// A drawing whose words would need more than four times its size to read: its source shows.
	const [unreadable, setUnreadable] = useState<string | null>(null);
	const svg = result?.of === of && unreadable !== of ? result.svg : null;
	const pickable = onNode !== undefined;
	useLayoutEffect(() => {
		const target = host.current;
		if (svg === null || target === null) return undefined;
		const mounted = mountSvg(target, svg, pickable);
		const fit = () => {
			if (legible(mounted) === null) setUnreadable(of);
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
						// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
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
										const id = target instanceof Element ? nodeIdOf(target, syntax) : undefined;
										if (id !== undefined) onNode(id);
									},
								})}
					/>
				</div>
			)}
			{block.caption === undefined ? null : <Caption>{block.caption}</Caption>}
		</figure>
	);
}
