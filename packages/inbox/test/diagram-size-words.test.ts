import { describe, expect, it } from "vitest";
import { sizeOf } from "../src/diagram/canvas/layout.ts";
import { labelInset, outlineOf } from "../src/diagram/canvas/outlines.ts";
import type { Box } from "../src/diagram/model.ts";

/** A flowchart box named `name`, in the outline Mermaid calls `outline`. */
const box = (name: string, outline: string): Box => ({
	id: "a",
	name,
	lines: [],
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's word for a node's outline
	shape: outline,
});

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

	it("keeps the size a person gave it", () => {
		expect(sizeOf("flowchart-v2", box("Waiting", "diamond"), { width: 90, height: 60 })).toEqual({
			width: 90,
			height: 60,
		});
	});
});
