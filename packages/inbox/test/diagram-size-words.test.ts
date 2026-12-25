import { describe, expect, it } from "vitest";
import { linesOf } from "../src/diagram/canvas/label.ts";
import { sizeOf } from "../src/diagram/canvas/layout.ts";
import { labelInset, lookOf, OFFERED, outlineOf } from "../src/diagram/canvas/outlines.ts";
import type { Box } from "../src/diagram/model.ts";

/** A flowchart box named `name`, in the outline Mermaid calls `outline`. */
const box = (name: string, outline: string): Box => ({
	id: "a",
	name,
	lines: [],
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's word for a node's outline
	shape: outline,
});

/** The outlines that grow with their words: not a bolt or a dot, drawn at one size. */
const GROWING = OFFERED.filter((each) => lookOf(each).fixed === undefined).map(({ id }) => id);

/** The room a box's label has inside its outline. */
const room = (name: string, outline: string): number => {
	const size = sizeOf("flowchart-v2", box(name, outline));

	return labelInset(outlineOf(outline), size.width, size.height).width;
};

describe("a box's size, for its longest word", () => {
	it.each([
		["a diamond", "diamond"],
		["a hexagon", "hexagon"],
		["a circle", "circle"],
	])("is wide enough in %s that no word breaks, its icon beside it", (_what, outline) => {
		// 9 pixels a letter, beside an icon of 32 with 12 after it.
		expect(room("Waiting for you", outline)).toBeGreaterThanOrEqual("Waiting".length * 9 + 44);
	});

	it("stays 200 wide where every word fits", () => {
		expect(sizeOf("flowchart-v2", box("Waiting for you", "rect")).width).toBe(200);
	});

	it("stops growing for a word past any label's, which breaks", () => {
		expect(sizeOf("flowchart-v2", box("x".repeat(400), "rect")).width).toBeLessThanOrEqual(480);
	});

	it.each(GROWING)("is the least that holds its words in %s", (outline) => {
		for (const count of [1, 9, 40, 200]) {
			const name = Array.from({ length: count }, (_, index) => "x".repeat((index % 11) + 1)).join(
				" ",
			);

			const { width, height } = sizeOf("flowchart-v2", box(name, outline));
			const square = width === height && width !== 200;

			/** Whether the words fit so much smaller, beside the tile where the box has one. */
			const holds = (less: number): boolean => {
				const inset = labelInset(outlineOf(outline), square ? width - less : width, height - less);
				const longest = Math.min(count, 11) * 9 + 44;

				return (
					inset.height >= Math.max(32, 20 * linesOf(name, inset.width - 44, 9)) &&
					(!square || inset.width >= longest)
				);
			};

			expect(holds(0), `${count} words in ${width} by ${height}`).toBe(true);
			expect(height === 64 || !holds(1), `${count} words in ${width} by ${height}`).toBe(true);
		}
	});

	it("grows wider, not only taller, for a label of thousands of letters", () => {
		const { width, height } = sizeOf("flowchart-v2", box("word ".repeat(1000), "rect"));

		expect(width).toBeGreaterThan(200);
		expect(height).toBeLessThan(4000);
	});

	it.each([
		["words", "word ".repeat(40_000)],
		["letters with no space", "x".repeat(200_000)],
		["words of one letter", "x ".repeat(100_000)],
	])(
		"holds all of 200 KB of %s, in under a second an outline",
		{ timeout: 30_000 },
		(_what, name) => {
			const started = performance.now();
			const outlines = ["rect", "stadium", "diam", "circle"];
			const sizes = outlines.map((id) => ({ id, ...sizeOf("flowchart-v2", box(name, id)) }));

			expect(performance.now() - started).toBeLessThan(outlines.length * 1000);

			// 200,000 letters at 9 pixels each and 20 a line can't be drawn on less.
			for (const { id, width, height } of sizes) {
				expect(width * height, id).toBeGreaterThan(name.trim().length * 9 * 20);
			}
		},
	);

	it("keeps the size a person gave it", () => {
		expect(sizeOf("flowchart-v2", box("Waiting", "diamond"), { width: 90, height: 60 })).toEqual({
			width: 90,
			height: 60,
		});
	});
});
