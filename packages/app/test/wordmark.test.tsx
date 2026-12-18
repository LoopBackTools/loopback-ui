import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Mark } from "../src/index.ts";

/** The colours the mark's two paths are drawn in: the loop's stroke, and the arrowhead's fill and stroke. */
const coloursOf = (markup: string) =>
	[...markup.matchAll(/<path [^>]*>/g)].map(([path]) => ({
		fill: /fill="([^"]*)"/.exec(path)?.[1],
		stroke: /stroke="([^"]*)"/.exec(path)?.[1],
	}));

describe("the loop mark", () => {
	it("is drawn in Loopback's orange unless it's given a colour, as it always has been", () => {
		const markup = renderToStaticMarkup(<Mark />);

		expect(coloursOf(markup)).toEqual([
			{ fill: "none", stroke: "#F6821F" },
			{ fill: "#F6821F", stroke: "#F6821F" },
		]);
		expect(markup).toBe(
			'<svg aria-hidden="true" viewBox="2 4 86 72" width="26" height="22" class="shrink-0"><path d="M25.49 54.15A28.3 28.3 0 1 0 25.49 25.85" fill="none" stroke="#F6821F" stroke-width="15" stroke-linecap="round"></path><path d="M41.08 34.85 9.9 16.85 16.49 41.44Z" fill="#F6821F" stroke="#F6821F" stroke-width="3" stroke-linejoin="round"></path></svg>',
		);
	});

	it("draws both its paths in the colour it's given, the loop still unfilled", () => {
		for (const colour of ["#FF4F8B", "var(--color-accent)"]) {
			expect(coloursOf(renderToStaticMarkup(<Mark width={17} colour={colour} />))).toEqual([
				{ fill: "none", stroke: colour },
				{ fill: colour, stroke: colour },
			]);
		}
	});
});
