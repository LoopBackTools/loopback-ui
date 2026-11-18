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

/** What in CSS can fetch from elsewhere: an import, a font face, a `url()`, an image set. */
const FETCHES = /@import\b|@font-face\b|(?:-webkit-)?image-set\(|url\(/gi;

/** A `url()` to a part of the drawing itself, as a marker or a gradient is: one that fetches nothing. */
const OWN = /^url\(\s*["']?\s*#/i;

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
 * CSS that fetches nothing from elsewhere: no `@import` and no `@font-face`, and every `url()` and
 * image set that doesn't point at a part of the drawing gone (`none` in its place). Comments and
 * backslashes go first where anything is to be taken out, so an escape can't hide a `url(` (CSS
 * reads `u` then an escaped `r` as `ur`). CSS that fetches nothing comes back as it was.
 */
export const inertCss = (css: string): string => {
	const plain = css.replace(/\/\*[\s\S]*?\*\//g, "").replaceAll("\\", "");
	let out = "";
	let at = 0;
	let changed = false;
	for (const match of plain.matchAll(FETCHES)) {
		const start = match.index;
		const token = match[0].toLowerCase();
		if (start < at || (token === "url(" && OWN.test(plain.slice(start)))) continue;
		const kind = token === "@import" ? "import" : token === "@font-face" ? "block" : "call";
		out += plain.slice(at, start) + (kind === "call" ? "none" : "");
		at = endOf(plain, start, kind);
		changed = true;
	}
	return changed ? out + plain.slice(at) : css;
};

/** Whether a node is an element. A parsed SVG document has no window, so no `Element` to compare by. */
const isElement = (node: Node): node is Element => node.nodeType === node.ELEMENT_NODE;

/**
 * Takes from an element, and from everything in it, what would run, navigate or fetch: elements in a
 * namespace other than the drawing's, or not among `KEPT`; handlers and links out; and from CSS, in
 * `style` elements and every attribute, whatever fetches from elsewhere (`inertCss`). Comments and
 * processing instructions go, and CDATA becomes plain text: an HTML parser would read any of them as
 * markup. Its attributes and children are copied first: both are live, and taking one out would skip
 * the next.
 */
const clean = (element: Element, namespace: string | null) => {
	for (const attribute of Array.from(element.attributes)) {
		if (isHandler(attribute) || linksOut(attribute)) {
			element.removeAttributeNode(attribute);
		} else {
			const inert = inertCss(attribute.value);
			if (inert !== attribute.value) attribute.value = inert;
		}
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
		element.textContent = inertCss(element.textContent ?? "");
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

/**
 * Draws a cleaned SVG in `host`'s shadow root: copied in as nodes, so the page never reads it as HTML,
 * and in a tree of its own, so no rule of its styles can reach the page. `pickable` shows its nodes
 * take a click.
 */
export const mountSvg = (host: HTMLElement, svg: SVGSVGElement, pickable = false): void => {
	const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
	const frame = host.ownerDocument.createElement("style");
	frame.textContent = `svg { display: block; flex-shrink: 0; }${
		pickable ? " g.node { cursor: pointer; }" : ""
	}`;
	root.replaceChildren(frame, host.ownerDocument.importNode(svg, true));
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
 * inbox's greys. `secure` holds all of that against an agent's `%%{init}%%`: Mermaid drops those
 * keys from a directive, at any depth, so no source can set the theme's CSS, its fonts and sizes, its
 * colours, HTML labels or a diagram shrunk to fit.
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
		loaded.initialize(MERMAID);
		return loaded;
	});
	return mermaid;
};

const loadGraphviz = () => {
	graphviz ??= import("@viz-js/viz").then(({ instance }) => instance());
	return graphviz;
};

/** A shape's data in Mermaid (`A@{ … }`), where a picture can be named. */
const SHAPE_DATA = /@\{[\s\S]*?\}/g;

/** A shape's picture (`img: "…"`) and where it is, which Mermaid loads as it draws. */
const PICTURE = /(["']?)\bimg\1\s*:\s*(?:"[^"]*"|'[^']*'|[^,}\n]*)/gi;

/**
 * A Mermaid source with nothing in it for Mermaid to fetch as it draws: no shape's picture, and no
 * CSS in a `classDef` or `style` that reaches elsewhere. Mermaid lays a diagram out in the page
 * before `cleanSvg` sees it, so what it would fetch must be gone before it starts. A source with
 * nothing to fetch comes back as it was.
 */
export const mermaidSource = (source: string): string =>
	inertCss(source).replace(SHAPE_DATA, (data) => data.replace(PICTURE, 'x-img: ""'));

/** A diagram's source drawn as SVG, cleaned; it fails if the source can't be drawn. */
const draw = async (syntax: "mermaid" | "dot", source: string): Promise<SVGSVGElement> => {
	const svg =
		syntax === "mermaid"
			? (
					await (
						await loadMermaid()
					).render(`loopback-diagram-${(drawn += 1)}`, mermaidSource(source))
				).svg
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
	const svg = result?.of === of ? result.svg : null;
	const pickable = onNode !== undefined;
	useLayoutEffect(() => {
		if (svg !== null && host.current !== null) mountSvg(host.current, svg, pickable);
	}, [svg, pickable]);
	return (
		<figure className="flex flex-col gap-2.5">
			{svg === null ? (
				<CodeLines code={source} />
			) : (
				<div className="overflow-x-auto rounded-xl border border-(--loopback-figure-edge,var(--color-kumo-hairline)) bg-(--loopback-figure,var(--color-kumo-recessed)) px-6 py-5">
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
						className="flex justify-center-safe"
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
