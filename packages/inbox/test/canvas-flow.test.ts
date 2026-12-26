import { describe, expect, it } from "vitest";
import { flowOf, LAYERS } from "../src/diagram/canvas/flow.ts";
import type { Placed, Rect } from "../src/diagram/canvas/layout.ts";
import { broughtIn, firstView, flowProps } from "../src/diagram/canvas/view.tsx";
import type { Arrow, Box, CanvasModel } from "../src/diagram/model.ts";

/**
 * What React Flow is given to draw a box-and-arrow diagram the person edits as they would in a
 * drawing tool (design 2026-12-02): a dot at the middle of each side to connect from and to, lines
 * under the boxes, a line kept on the dots it was drawn to, and two lines between one pair drawn
 * apart.
 */

const box = (id: string, group?: string): Box => {
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
	const plain: Box = { id, name: id, lines: [], shape: "squareRect" };

	return group === undefined ? plain : { ...plain, group };
};

const arrow = (from: string, to: string, nth = 0): Arrow => ({
	from,
	to,
	nth,
	stroke: "normal",
	kind: "arrow_point",
});

const rect = (x: number, y: number, width = 200, height = 64): Rect => ({ x, y, width, height });

/** A and B side by side, C under A, and A and B in a group. */
const model: CanvasModel = {
	family: "canvas",
	type: "flowchart-v2",
	direction: "LR",
	boxes: [box("a", "g"), box("b", "g"), box("c")],
	groups: [{ id: "g", name: "Group" }],
	arrows: [arrow("a", "b"), arrow("b", "a"), arrow("a", "c")],
};

const placed: Placed = {
	boxes: new Map([
		["a", rect(0, 0)],
		["b", rect(400, 0)],
		["c", rect(0, 300)],
	]),
	groups: new Map([["g", rect(-24, -40, 648, 128)]]),
	ends: [],
	labels: new Map(),
};

describe("a box's dots", () => {
	it("are four, one at the middle of each side, centred on its edge", () => {
		const node = flowOf(model, placed).nodes.find((each) => each.id === "box:a");

		const dots = (node?.handles ?? []).filter((handle) =>
			["L", "R", "T", "B"].includes(handle.id ?? ""),
		);

		const centre = (id: string) => {
			const dot = dots.find((each) => each.id === id);

			return dot === undefined
				? undefined
				: { x: dot.x + (dot.width ?? 0) / 2, y: dot.y + (dot.height ?? 0) / 2 };
		};

		expect(dots).toHaveLength(4);
		expect(centre("L")).toEqual({ x: 0, y: 32 });
		expect(centre("R")).toEqual({ x: 200, y: 32 });
		expect(centre("T")).toEqual({ x: 100, y: 0 });
		expect(centre("B")).toEqual({ x: 100, y: 64 });
		// No grips outside the box any more: every handle is a dot or the Connect tool's cover.
		expect(
			(node?.handles ?? []).every((handle) =>
				["L", "R", "T", "B", "all"].includes(handle.id ?? ""),
			),
		).toBe(true);
	});
});

describe("the stack", () => {
	it("draws lines over a group's frame and under every box", () => {
		const { nodes, edges } = flowOf(model, placed);
		const frame = nodes.find((each) => each.id === "group:g")?.zIndex ?? 0;
		const boxes = nodes.filter((each) => each.type === "box").map((each) => each.zIndex ?? 0);

		for (const edge of edges) {
			expect(edge.zIndex ?? 0).toBeGreaterThan(frame);
			expect(Math.min(...boxes)).toBeGreaterThan(edge.zIndex ?? 0);
		}
	});

	it("draws a line's label over the boxes, so no box hides its words, and the line itself under them", () => {
		expect(LAYERS.label).toBeGreaterThan(LAYERS.box);
		expect(LAYERS.label).toBeGreaterThan(LAYERS.chosen);
		expect(LAYERS.box).toBeGreaterThan(LAYERS.line);
	});

	it("lifts a selected line alone over the boxes, for its ends to be dragged to other dots", () => {
		expect(flowProps("select", false, true)).toMatchObject({
			elevateEdgesOnSelect: false,
			zIndexMode: "manual",
		});
		const { nodes, edges } = flowOf(model, placed, [{ kind: "arrow", from: "a", to: "b", nth: 0 }]);
		const boxes = nodes.filter((each) => each.type === "box").map((each) => each.zIndex ?? 0);
		const chosen = edges.find((edge) => edge.selected === true);
		const others = edges.filter((edge) => edge.selected !== true);

		expect(chosen?.zIndex ?? 0).toBeGreaterThan(Math.max(...boxes));
		expect(Math.min(...boxes)).toBeGreaterThan(Math.max(...others.map((edge) => edge.zIndex ?? 0)));
	});
});

describe("a line's dots", () => {
	it("are the ones the layout block keeps for it, where it keeps any", () => {
		const sides = new Map([["a->b#0", { from: "B" as const, to: "T" as const }]]);
		const { edges } = flowOf(model, placed, [], { sides });
		const ab = edges.find((edge) => edge.source === "box:a" && edge.target === "box:b");

		expect([ab?.sourceHandle, ab?.targetHandle]).toEqual(["B", "T"]);
	});

	it("are the sides that face, for an agent's line the block keeps none for", () => {
		const { edges } = flowOf(model, placed);
		const ac = edges.find((edge) => edge.source === "box:a" && edge.target === "box:c");

		expect([ac?.sourceHandle, ac?.targetHandle]).toEqual(["B", "T"]);
	});
});

describe("two lines between one pair", () => {
	it("are drawn apart, whichever way each goes", () => {
		const { edges } = flowOf(model, placed);

		const spread = (from: string, to: string) =>
			edges.find((edge) => edge.source === `box:${from}` && edge.target === `box:${to}`)?.data
				?.spread;

		expect(spread("a", "b")).not.toBe(spread("b", "a"));
		expect(Math.abs((spread("a", "b") ?? 0) - (spread("b", "a") ?? 0))).toBeGreaterThanOrEqual(16);
		expect(spread("a", "c")).toBe(0);
	});
});

describe("connecting", () => {
	const props = flowProps("select", false, true);

	it("snaps to a dot within 30px, and lets a line's end be dragged to another box", () => {
		expect(props).toMatchObject({ connectionRadius: 30, edgesReconnectable: true });
		expect(flowProps("select", false, false)).toMatchObject({ edgesReconnectable: false });
	});

	it("joins a box to itself from one of its dots to another, as Mermaid allows", () => {
		expect(
			props.isValidConnection?.({
				source: "box:a",
				target: "box:a",
				sourceHandle: "R",
				targetHandle: "T",
			}),
		).toBe(true);
		expect(
			props.isValidConnection?.({
				source: "box:a",
				target: "box:a",
				sourceHandle: "R",
				targetHandle: "R",
			}),
		).toBe(false);
		expect(
			props.isValidConnection?.({
				source: "box:a",
				target: "group:g",
				sourceHandle: "R",
				targetHandle: "L",
			}),
		).toBe(true);
	});
});

describe("the first view", () => {
	const stage = { width: 1280, height: 800 };
	const insets = { top: 200, right: 24, bottom: 120, left: 24 };

	it("fits a diagram that fits at a readable zoom", () => {
		expect(firstView({ x: 0, y: 0, width: 800, height: 300 }, stage, insets, "LR").zoom).toBe(1);
	});

	it("never opens below a readable zoom, its start in view: a wide chart from its left, a tall one from its top", () => {
		const wide = firstView({ x: 0, y: 0, width: 4000, height: 400 }, stage, insets, "LR");

		expect(wide.zoom).toBe(0.7);
		expect(wide.x).toBe(24);

		const tall = firstView({ x: 0, y: 0, width: 600, height: 4000 }, stage, insets, "TD");

		expect(tall.zoom).toBe(0.7);
		expect(tall.y).toBe(200);
	});

	it("is moved by as little as brings a part into the room there is, at any zoom, and else not", () => {
		const part = { x: 240, y: 0, width: 200, height: 64 };

		expect(broughtIn(part, { x: 0, y: 0, zoom: 4 }, stage, insets)).toEqual({
			x: -520,
			y: 216,
			zoom: 4,
		});
		expect(broughtIn(part, { x: 0, y: 250, zoom: 1 }, stage, insets)).toBeUndefined();
	});
});
