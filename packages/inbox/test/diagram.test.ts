import { afterEach, describe, expect, it } from "vitest";
import {
	cleanSvg,
	cleanSvgElement,
	MERMAID,
	mermaidSource,
	mountSvg,
	nodeIdOf,
} from "../src/review/diagram.tsx";

afterEach(() => document.body.replaceChildren());

/** An SVG drawn from `markup`, in SVG's namespace as Mermaid and Graphviz draw. */
const svgOf = (markup: string) => `<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`;

/** A diagram's SVG cleaned and mounted, as `Diagram` mounts it, in a host on the page. */
const mounted = (svg: string): HTMLElement => {
	const host = document.createElement("div");
	document.body.append(host);
	const clean = cleanSvgElement(svg);
	if (clean === null) throw new Error(`Nothing to mount from ${svg}`);
	mountSvg(host, clean);
	return host;
};

/** The first group in an SVG drawn from `markup`, as a diagram's node is. */
const svgGroup = (markup: string): Element => {
	const svg = new DOMParser().parseFromString(
		`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`,
		"image/svg+xml",
	);
	const group = svg.querySelector("g");
	if (group === null) throw new Error(`No group in ${markup}`);
	return group;
};

describe("a diagram's nodes", () => {
	it("reads a mermaid 12 node's id after the diagram's own, hyphens and all", () =>
		expect(
			nodeIdOf(
				svgGroup('<g id="loopback-diagram-1-flowchart-api-gateway-0" class="node"/>'),
				"mermaid",
			),
		).toBe("api-gateway"));

	it("reads a mermaid node's id from its group", () =>
		expect(nodeIdOf(svgGroup('<g id="flowchart-Stripe-3" class="node"/>'), "mermaid")).toBe(
			"Stripe",
		));

	it("reads a dot node's name from its title", () =>
		expect(nodeIdOf(svgGroup('<g id="node2" class="node"><title>Stripe</title></g>'), "dot")).toBe(
			"Stripe",
		));
});

describe("a drawn diagram", () => {
	it("keeps scripts, handlers and links out of a drawn diagram", () => {
		const out = cleanSvg(
			'<svg onload="x()"><script>x()</script><a href="https://evil"><text>t</text></a><foreignObject><div/></foreignObject><use href="#n1"/></svg>',
		);
		expect(out).not.toMatch(/script|onload|evil|foreignObject/);
		expect(out).toContain("<text>t</text>");
		expect(out).toContain('href="#n1"');
	});

	it("keeps out HTML that would leave the drawing and act on the page", () => {
		const out = cleanSvg(
			'<svg xmlns="http://www.w3.org/2000/svg"><g><text>t</text></g><meta xmlns="http://www.w3.org/1999/xhtml" http-equiv="refresh" content="0;url=https://evil"/><img src="x"/><set attributeName="href" to="https://evil"/></svg>',
		);
		expect(out).not.toMatch(/meta|refresh|evil|img|set/);
		expect(out).toContain("<text>t</text>");
	});
});

/** Markup an XML parser reads as inert, which the HTML parser would read as a live <img>. */
const HIDDEN = {
	comment: svgOf("<g><!--><img src=x onerror=alert(1)>--></g>"),
	"processing instruction": svgOf("<?x ><img src=x onerror=alert(1)>?>"),
	"CDATA section in a title": svgOf(
		"<title><![CDATA[</title><img src=x onerror=alert(1)>]]></title>",
	),
	"CDATA section in a style": svgOf(
		"<title><style><![CDATA[</style><img src=x onerror=alert(1)>]]></style></title>",
	),
} as const;

describe("a drawn diagram on the page", () => {
	it.each(Object.entries(HIDDEN))(
		"keeps markup hidden in a %s from reaching the page",
		(_kind, svg) => {
			const html = document.createElement("div");
			document.body.append(html);
			html.innerHTML = cleanSvg(svg);
			expect(html.querySelector("img, [onerror]")).toBeNull();
			const host = mounted(svg);
			expect(host.shadowRoot?.querySelector("img, [onerror]")).toBeNull();
			expect(document.querySelector("img, [onerror]")).toBeNull();
		},
	);

	it("keeps an outside URL out of a drawn diagram's styles and paint, and its own references in", () => {
		const out = cleanSvg(
			svgOf(
				[
					"<style>",
					"@import url(https://evil.test/a.css);",
					'@import "https://evil.test/b.css";',
					"@font-face { font-family: x; src: url(https://evil.test/f.woff) }",
					'.n { fill: url("https://evil.test/p.png"); background: image-set("https://evil.test/i.png" 1x) }',
					".e { fill: u\\rl(https://evil.test/e.png) }",
					".m { marker-end: url(#arrow) }",
					"</style>",
					'<rect style="fill: url(https://evil.test/s.png)" fill="url(https://evil.test/f.png)" filter="url(#shadow)"/>',
				].join(""),
			),
		);
		expect(out).not.toMatch(/evil|@import|@font-face|image-set/);
		expect(out).toContain("url(#arrow)");
		expect(out).toContain('filter="url(#shadow)"');
	});

	it("keeps a diagram's styles inside it, where no rule can reach the page", () => {
		const host = mounted(
			svgOf("<style>body { display: none } text { fill: red }</style><text>t</text>"),
		);
		expect(host.shadowRoot?.querySelector("svg style")?.textContent).toContain(
			"body { display: none }",
		);
		expect(host.shadowRoot?.querySelector("text")?.textContent).toBe("t");
		// Not in the page's own tree, where a rule would reach the page. (jsdom applies a shadow root's
		// styles page-wide and lists them in document.styleSheets; Chrome keeps them in the shadow root.)
		expect(document.querySelectorAll("style")).toHaveLength(0);
		expect(host.children).toHaveLength(0);
	});
});

describe("a Mermaid source", () => {
	it("lets no %%{init}%% change the theme's CSS, font size, colours or labels", async () => {
		const { default: mermaid } = await import("mermaid");
		mermaid.initialize(MERMAID);
		await mermaid.parse(
			[
				'%%{init: {"themeCSS": "body { display: none }", "fontSize": 9, "fontFamily": "x",',
				' "themeVariables": {"fontSize": "9px", "primaryColor": "#f6821f"}, "htmlLabels": true,',
				' "flowchart": {"htmlLabels": true, "useMaxWidth": true}}}%%',
				"flowchart LR",
				"  A --> B",
			].join("\n"),
		);
		const config = mermaid.mermaidAPI.getConfig();
		expect(config.themeCSS ?? "").not.toContain("display");
		expect(config.fontSize).not.toBe(9);
		expect(config.fontFamily).toBe(MERMAID.fontFamily);
		expect(config.themeVariables.fontSize).toBe("15px");
		expect(config.themeVariables.primaryColor).toBe("#1c1d22");
		expect(config.htmlLabels).toBe(false);
		expect(config.flowchart?.htmlLabels ?? false).toBe(false);
		expect(config.flowchart?.useMaxWidth).toBe(false);
	});

	it("names no outside image or style for Mermaid to fetch as it draws", () => {
		const source = mermaidSource(
			[
				"flowchart LR",
				'  A@{ img: "https://evil.test/i.png", label: "A" }',
				"  B@{ 'img': 'https://evil.test/j.png' }",
				"  classDef c fill:url(https://evil.test/p.png)",
				"  style A background:u\\rl(https://evil.test/e.png)",
				"  A --> B",
			].join("\n"),
		);
		expect(source).not.toMatch(/evil/);
		expect(source).toContain("A --> B");
		expect(mermaidSource("flowchart LR\n  A --> B")).toBe("flowchart LR\n  A --> B");
	});
});
