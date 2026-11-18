import { describe, expect, it } from "vitest";
import { cleanSvg, nodeIdOf } from "../src/review/diagram.tsx";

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
