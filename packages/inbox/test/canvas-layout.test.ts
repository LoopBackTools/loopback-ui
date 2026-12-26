import { readFileSync } from "node:fs";
import { join } from "node:path";
import { diagramPositions } from "@loopbacktools/client";
import type { DiagramPosition } from "@loopbacktools/client";
import type { ElkNode } from "elkjs/lib/elk.bundled.js";
import { describe, expect, it } from "vitest";
import { flowOf, positionsOf } from "../src/diagram/canvas/flow.ts";
import { tileFill, tileOf } from "../src/diagram/canvas/icons.ts";
import { labelWidth, linesOf } from "../src/diagram/canvas/label.ts";
import {
	elkGraph,
	loadElk,
	place,
	roomBeside,
	rowsOf,
	sizeOf,
} from "../src/diagram/canvas/layout.ts";
import { labelInset, outlineOf } from "../src/diagram/canvas/outlines.ts";
import type { Elk, Placed, Rect } from "../src/diagram/canvas/layout.ts";
import { fitted, flowProps } from "../src/diagram/canvas/view.tsx";
import { read } from "../src/diagram/mermaid.ts";
import type { Arrow, Box, CanvasModel, Group } from "../src/diagram/model.ts";

const corpus = (name: string): string =>
	readFileSync(join(import.meta.dirname, "diagram-corpus", name), "utf8");

const canvasOf = async (source: string): Promise<CanvasModel> => {
	const answer = await read(source);

	if (!answer.ok || answer.value.family !== "canvas") {
		throw new Error(`Not a canvas diagram:\n${source}`);
	}

	return answer.value;
};

/** ELK as the canvas loads it, with every graph it is asked to lay out kept, in order. */
const spiedElk = () => {
	const graphs: Array<ElkNode> = [];

	const elk = async (): Promise<Elk> => {
		const real = await loadElk();

		return {
			layout: (graph) => {
				graphs.push(structuredClone(graph));

				return real.layout(graph);
			},
		};
	};

	return { elk, graphs };
};

/** A model built by hand: a flowchart in `direction`, its boxes, groups and arrows. */
const flowchart = (
	direction: CanvasModel["direction"],
	boxes: ReadonlyArray<Box>,
	arrows: ReadonlyArray<Arrow> = [],
	groups: ReadonlyArray<Group> = [],
): CanvasModel => ({ family: "canvas", type: "flowchart-v2", direction, boxes, groups, arrows });

/** A box as Mermaid's read gives it, its outline in the model's field for it. */
const made = (fields: Omit<Box, "shape">, outline = "squareRect"): Box => ({
	...fields,
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's word for a node's outline
	shape: outline,
});

const box = (id: string, group?: string): Box =>
	group === undefined
		? made({ id, name: id, second: "Worker", lines: [] })
		: made({ id, name: id, second: "Worker", lines: [], group });

/** A flowchart box named `name`, with `second` as its second line where it has one. */
const worded = (name: string, second?: string): Box =>
	second === undefined
		? made({ id: "x", name, lines: [] })
		: made({ id: "x", name, second, lines: [] });

/** An architecture service with its own icon. */
const service = (icon: string): Box => made({ id: "s", name: "Thing", lines: [], icon }, "service");

/** A c4 element: Mermaid's word for its macro, its kind, and whether it is outside the system. */
const element = (outline: string, kind: string, external = false): Box =>
	external
		? made({ id: "e", name: "E", lines: [], kind, external }, outline)
		: made({ id: "e", name: "E", lines: [], kind }, outline);

const arrow = (from: string, to: string, nth = 0): Arrow => ({
	from,
	to,
	nth,
	stroke: "normal",
	kind: "arrow_point",
});

const at = (entries: ReadonlyArray<readonly [string, number, number]>) =>
	new Map<string, DiagramPosition>(entries.map(([id, x, y]) => [id, { x, y }]));

const rectOf = (placed: Placed, id: string): Rect => {
	const rect = placed.boxes.get(id);

	if (rect === undefined) {
		throw new Error(`${id} was not placed.`);
	}

	return rect;
};

const overlap = (a: Rect, b: Rect): boolean =>
	a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Each pair of boxes that overlap, by their ids: none, for a good placement. */
const overlapsIn = (placed: Placed): Array<string> => {
	const rects = [...placed.boxes];

	return rects.flatMap(([a, first], index) =>
		rects.slice(index + 1).flatMap(([b, second]) => (overlap(first, second) ? [`${a} ${b}`] : [])),
	);
};

const NO_ELK = async (): Promise<Elk> => {
	throw new Error("ELK was loaded.");
};

/** Where A's copy goes, in a group with C, with a box outside it at each of `others`. */
const grouped = (others: ReadonlyArray<Rect>, groups: ReadonlyArray<Group>) =>
	roomBeside(
		flowchart(
			"LR",
			[box("a", "g"), box("c", "g"), ...others.map((_, at) => box(`d${at}`))],
			[],
			groups,
		),
		new Map([
			["a", { x: 0, y: 0, width: 200, height: 64 }],
			["c", { x: 300, y: 0, width: 200, height: 64 }],
			...others.map((at, nth): [string, Rect] => [`d${nth}`, at]),
		]),
		[],
		"a",
		() => 1,
	);

describe("placing boxes", () => {
	it("lays a diagram with no positions out with ELK: layered, the source's direction, 40 between boxes and 70 between layers", async () => {
		const model = await canvasOf(corpus("board-1.mmd"));
		const { elk, graphs } = spiedElk();
		const placed = await place(model, new Map(), new Map(), elk);

		expect(graphs).toHaveLength(1);

		expect(graphs[0]?.layoutOptions).toEqual({
			"elk.algorithm": "layered",
			"elk.direction": "RIGHT",
			"elk.spacing.nodeNode": "40",
			"elk.layered.spacing.nodeNodeBetweenLayers": "70",
			"elk.hierarchyHandling": "INCLUDE_CHILDREN",
		});

		// Each box 200 by 64, but LEDGER, a cylinder, taller: its words go under its cap.
		expect(graphs[0]?.children?.map((child) => [child.id, child.width, child.height])).toEqual(
			model.boxes.map((each) => [
				`box:${each.id}`,
				200,
				each.id === "ledger" ? sizeOf(model.type, each).height : 64,
			]),
		);
		expect(
			sizeOf(model.type, model.boxes.find((each) => each.id === "ledger") ?? box("x")).height,
		).toBeGreaterThan(64);

		expect(graphs[0]?.edges?.map((edge) => [edge.sources, edge.targets])).toEqual(
			model.arrows.map((each) => [[`box:${each.from}`], [`box:${each.to}`]]),
		);

		// Each label goes with its arrow at the size its pill is drawn, for ELK to leave it room.
		expect(graphs[0]?.edges?.map((edge) => edge.labels ?? [])).toEqual(
			model.arrows.map((each) =>
				each.label === undefined
					? []
					: [{ text: each.label, width: labelWidth(each.label), height: 24 }],
			),
		);

		// Stripe, then webhooks a layer on, with room for POST between; RETRIES and the retrier
		// next to each other, 70 apart; LEDGER and DEAD_LETTERS share the last layer, 40 apart.
		const stripe = rectOf(placed, "stripe");
		const webhooks = rectOf(placed, "webhooks");
		const retries = rectOf(placed, "retries");
		const retrier = rectOf(placed, "retrier");
		const ledger = rectOf(placed, "ledger");
		const dead = rectOf(placed, "dead_letters");

		expect(webhooks.x - (stripe.x + stripe.width)).toBeGreaterThanOrEqual(70 + labelWidth("POST"));
		expect(retrier.x - (retries.x + retries.width)).toBe(70);
		expect(ledger.x).toBe(dead.x);
		expect(Math.abs(ledger.y - dead.y)).toBeGreaterThanOrEqual(64 + 40);
		expect(overlapsIn(placed)).toEqual([]);
		expect([...placed.boxes.keys()].sort()).toEqual(model.boxes.map((each) => each.id).sort());
	});

	it.each([
		["LR", "RIGHT"],
		["TD", "DOWN"],
		["RL", "LEFT"],
		["BT", "UP"],
	] as const)("lays %s out %s", (direction, elk) => {
		expect(elkGraph(flowchart(direction, [box("a")])).layoutOptions?.["elk.direction"]).toBe(elk);
	});

	it("lays groups out as compound nodes, with 24 padding and 40 at the top", async () => {
		const model = await canvasOf(corpus("agent-nested-subgraphs.mmd"));
		const graph = elkGraph(model);

		const find = (nodes: ReadonlyArray<ElkNode>, id: string): ElkNode | undefined => {
			for (const node of nodes) {
				const found = node.id === id ? node : find(node.children ?? [], id);

				if (found !== undefined) {
					return found;
				}
			}

			return undefined;
		};

		const billing = find(graph.children ?? [], "group:billing");

		expect(billing?.layoutOptions).toMatchObject({
			"elk.padding": "[top=40,left=24,bottom=24,right=24]",
			"elk.spacing.nodeNode": "40",
			"elk.layered.spacing.nodeNodeBetweenLayers": "70",
		});

		expect(billing?.children?.map((child) => child.id)).toEqual(["box:webhooks", "box:retrier"]);
		expect(find(graph.children ?? [], "group:core")?.children?.map((child) => child.id)).toEqual([
			"group:billing",
			"box:ledger",
		]);

		const { elk, graphs } = spiedElk();
		const placed = await place(model, new Map(), new Map(), elk);

		expect(graphs).toHaveLength(1);
		expect(overlapsIn(placed)).toEqual([]);
	});

	it("gives a group's name as many lines as it takes at the group's width, and lays out again for it", async () => {
		const group: Group = { id: "g", name: "A long name" };
		const model = flowchart("TD", [box("a", "g"), box("b")], [], [group]);
		const { elk, graphs } = spiedElk();
		const once = await place(model, new Map(), new Map(), elk, () => 1);

		expect(graphs).toHaveLength(1);

		const widths: Array<number> = [];

		const placed = await place(model, new Map(), new Map(), elk, (_name, width) => {
			widths.push(width);

			return 3;
		});

		const frame = placed.groups.get("g");
		const before = once.groups.get("g");

		expect(graphs).toHaveLength(3);
		expect(graphs[2]?.children?.[0]?.layoutOptions?.["elk.padding"]).toContain("top=80,");
		expect(frame?.height).toBe((before?.height ?? 0) + 40);
		expect(rectOf(placed, "a").y - (frame?.y ?? 0)).toBe(80);
		expect(new Set(widths)).toEqual(new Set([before?.width]));
	});

	it("grows a group upwards for its name where the source places the boxes", async () => {
		const group: Group = { id: "g", name: "A long name" };
		const model = flowchart("TD", [box("a", "g")], [], [group]);
		const at = new Map([["a", { x: 0, y: 0 }]]);
		const { elk, graphs } = spiedElk();
		const placed = await place(model, at, new Map(), elk, () => 2);

		expect(graphs).toEqual([]);
		expect(rectOf(placed, "a")).toMatchObject({ x: 0, y: 0 });
		expect(placed.groups.get("g")).toMatchObject({ x: -24, y: -60 });
	});

	it("keeps every box where the source puts it, and never calls ELK, when all have positions", async () => {
		const source = [
			"---",
			"positions:",
			"  stripe: [0, 170]",
			"  webhooks: [250, 170]",
			"  ledger: [500, 0]",
			"  retries: [500, 170]",
			"  retrier: [750, 170]",
			"  dead_letters: [750, 350]",
			"  alert_on_call: [500, 350]",
			"---",
			corpus("board-1.mmd").replace(
				"  stripe -->|POST|",
				'  alert_on_call["Alert on-call<br>Slack #billing-ops"]\n  stripe -->|POST|',
			),
			"  dead_letters --> alert_on_call",
			"",
		].join("\n");

		const placed = await place(await canvasOf(source), diagramPositions(source), new Map(), NO_ELK);

		expect(
			Object.fromEntries([...placed.boxes].map(([id, rect]) => [id, [rect.x, rect.y]])),
		).toEqual(
			Object.fromEntries([...diagramPositions(source)].map(([id, { x, y }]) => [id, [x, y]])),
		);
	});

	it("places each box without one 260 on from its first connected positioned box, stepping 88 across until it overlaps nothing, without ELK", async () => {
		// `c`'s first arrow from a box with a position is from `x`; `d` follows `c` once `c` is placed.
		const model = flowchart(
			"LR",
			[box("a"), box("b"), box("x"), box("c"), box("d")],
			[arrow("d", "c"), arrow("x", "c"), arrow("a", "c"), arrow("a", "b")],
		);

		const placed = await place(
			model,
			at([
				["a", 0, 0],
				["b", 260, 0],
				["x", 0, 400],
			]),
			new Map(),
			NO_ELK,
		);

		expect(rectOf(placed, "a")).toMatchObject({ x: 0, y: 0 });
		expect(rectOf(placed, "b")).toMatchObject({ x: 260, y: 0 });
		// 260 on from `x`, not from `a`, whose place 260 on `b` holds.
		expect(rectOf(placed, "c")).toMatchObject({ x: 260, y: 400 });
		expect(rectOf(placed, "d")).toMatchObject({ x: 520, y: 400 });

		const down = await place(
			flowchart("TD", [box("a"), box("b"), box("c")], [arrow("a", "c")]),
			at([
				["a", 0, 0],
				["b", 0, 260],
			]),
			new Map(),
			NO_ELK,
		);

		// 260 down, then 88 across at a time: 88 and 176 still meet `b`, 264 is clear.
		expect(rectOf(down, "c")).toMatchObject({ x: 264, y: 260 });

		const left = await place(
			flowchart("RL", [box("a"), box("c")], [arrow("a", "c")]),
			at([["a", 0, 0]]),
			new Map(),
			NO_ELK,
		);

		expect(rectOf(left, "c")).toMatchObject({ x: -260, y: 0 });

		const up = await place(
			flowchart("BT", [box("a"), box("c")], [arrow("c", "a")]),
			at([["a", 0, 0]]),
			new Map(),
			NO_ELK,
		);

		expect(rectOf(up, "c")).toMatchObject({ x: 0, y: -260 });
	});

	it("steps every new box beside one positioned box until none overlaps", async () => {
		const added = ["n1", "n2", "n3", "n4", "n5"];

		const placed = await place(
			flowchart(
				"LR",
				[box("a"), ...added.map((id) => box(id))],
				added.map((id) => arrow("a", id)),
			),
			at([["a", 0, 0]]),
			new Map(),
			NO_ELK,
		);

		expect(added.map((id) => [rectOf(placed, id).x, rectOf(placed, id).y])).toEqual([
			[260, 0],
			[260, 88],
			[260, 176],
			[260, 264],
			[260, 352],
		]);

		expect(overlapsIn(placed)).toEqual([]);
	});

	it("steps past a box as large as any, however many go beside it", async () => {
		const added = Array.from({ length: 300 }, (_, index) => `n${index}`);

		const placed = await place(
			flowchart(
				"LR",
				[box("a"), ...added.map((id) => box(id))],
				added.map((id) => arrow("a", id)),
			),
			at([["a", 0, 0]]),
			new Map([["a", { width: 10_000, height: 10_000 }]]),
			NO_ELK,
		);

		// The first step of 88 past 10,000, then one after another.
		expect(rectOf(placed, "n0")).toMatchObject({ x: 260, y: 10_032 });
		expect(rectOf(placed, "n299")).toMatchObject({ x: 260, y: 10_032 + 299 * 88 });
	});

	it("puts a box connected to nothing in a row under the diagram, without ELK", async () => {
		const placed = await place(
			flowchart("LR", [box("a"), box("b"), box("lone"), box("other")], [arrow("a", "b")]),
			at([
				["a", 0, 0],
				["b", 260, 40],
			]),
			new Map(),
			NO_ELK,
		);

		// Under the lowest box (b, to 104), 70 below it, from the diagram's left, 40 between them.
		expect(rectOf(placed, "lone")).toMatchObject({ x: 0, y: 174 });
		expect(rectOf(placed, "other")).toMatchObject({ x: 240, y: 174 });
		expect(overlapsIn(placed)).toEqual([]);
	});

	it("ignores a positions line for an id the diagram doesn't have", async () => {
		const model = flowchart("LR", [box("a"), box("b")], [arrow("a", "b")]);

		// Only a line for a box that has gone: as good as none, so ELK lays it out.
		const { elk, graphs } = spiedElk();
		const laid = await place(model, at([["gone", 900, 900]]), new Map(), elk);

		expect(graphs).toHaveLength(1);
		expect([...laid.boxes.keys()]).toEqual(["a", "b"]);

		const placed = await place(
			model,
			at([
				["a", 10, 20],
				["gone", 900, 900],
			]),
			new Map(),
			NO_ELK,
		);

		expect([...placed.boxes.keys()].sort()).toEqual(["a", "b"]);
		expect(rectOf(placed, "a")).toMatchObject({ x: 10, y: 20 });
		expect(rectOf(placed, "b")).toMatchObject({ x: 270, y: 20 });
	});
});

it("measures a group's name once for a width, however many places a box is tried in", async () => {
	const model = await canvasOf(corpus("agent-nested-subgraphs.mmd"));
	const [first] = model.boxes;
	const asked: Array<string> = [];

	await place(
		model,
		new Map(first === undefined ? [] : [[first.id, { x: 0, y: 0 }]]),
		new Map(),
		undefined,
		(name, width) => {
			asked.push(`${width} ${name}`);

			return 2;
		},
	);

	expect(asked.length).toBeGreaterThan(1);
	expect(new Set(asked).size).toBe(asked.length);
});

describe("sizes", () => {
	it("makes a box 200 wide and at least 64 high, as high as its lines", () => {
		expect(sizeOf("flowchart-v2", box("a"))).toEqual({ width: 200, height: 64 });

		expect(sizeOf("flowchart-v2", made({ id: "a", name: "A", lines: [] }))).toEqual({
			width: 200,
			height: 64,
		});

		// A class: its name, its annotation, then a line for each member.
		expect(
			sizeOf(
				"classDiagram",
				made(
					{
						id: "Retrier",
						name: "Retrier",
						kind: "interface",
						lines: ["+int attempts", "+apply() bool", "-wait(int n) void"],
					},
					"classBox",
				),
			),
		).toEqual({ width: 200, height: 12 + 40 + 8 + 3 * 20 + 12 });

		// An entity: its name, then a line for each attribute.
		expect(
			sizeOf(
				"er",
				made({ id: "LEDGER", name: "LEDGER", lines: ["string id PK", "int amount"] }, "erBox"),
			),
		).toEqual({ width: 200, height: 12 + 20 + 8 + 2 * 20 + 12 });

		// An architecture junction is a point arrows meet at, not a box.
		expect(sizeOf("architecture", made({ id: "j", name: "", lines: [] }, "junction"))).toEqual({
			width: 24,
			height: 24,
		});
	});

	it("frames a group with its boxes' bounds plus 24, and 40 at the top for its label", async () => {
		const model = flowchart(
			"LR",
			[box("a", "inner"), box("b", "inner"), box("c", "outer")],
			[arrow("a", "b")],
			[
				{ id: "outer", name: "Outer" },
				{ id: "inner", name: "Inner", parent: "outer" },
			],
		);

		const placed = await place(
			model,
			at([
				["a", 0, 0],
				["b", 300, 100],
				["c", 0, 300],
			]),
			new Map(),
			NO_ELK,
		);

		expect(placed.groups.get("inner")).toEqual({ x: -24, y: -40, width: 548, height: 228 });
		// Its own box, and the inner group's frame.
		expect(placed.groups.get("outer")).toEqual({ x: -48, y: -80, width: 596, height: 468 });
	});
});

describe("labels", () => {
	/** Forty characters, as a long box name on a real chart runs. */
	const LONG = "Move each tenant's rollout to the new one";

	it("wraps a long name in a box as wide as today, and makes it as tall as the lines it wraps to", () => {
		const size = sizeOf("flowchart-v2", worded(LONG));

		expect(size.width).toBe(200);
		expect(size.height).toBeGreaterThan(64);
		expect(size.height).toBeGreaterThanOrEqual(12 * 2 + 20 * linesOf(LONG, 174, 9));
	});

	it("keeps a short name's box as it was: 200 by 64", () => {
		expect(sizeOf("flowchart-v2", worded("Plan"))).toEqual({ width: 200, height: 64 });
		expect(sizeOf("flowchart-v2", worded("Plan", "Worker"))).toEqual({ width: 200, height: 64 });
	});

	it("counts lines as words wrap, a word too long for a line broken across lines", () => {
		expect(linesOf("", 100, 10)).toBe(1);
		expect(linesOf("one two", 100, 10)).toBe(1);
		expect(linesOf("one two three", 60, 10)).toBe(3);
		expect(linesOf("x".repeat(25), 100, 10)).toBe(3);
	});

	it("gives a diamond's label the diamond's inside, so it grows until the label fits there", () => {
		const box = made({ id: "x", name: LONG, lines: [] }, "diamond");
		const size = sizeOf("flowchart-v2", box);
		const inset = labelInset(outlineOf("diamond"), size.width, size.height);

		// As wide as its longest word needs beside its icon, so none breaks.
		expect(inset.width).toBeGreaterThanOrEqual("rollout".length * 9 + 44);
		expect(inset.height).toBeGreaterThanOrEqual(20 * linesOf(LONG, inset.width, 9));
		expect(size.height).toBeGreaterThan(sizeOf("flowchart-v2", worded(LONG)).height);
	});

	it("keeps a circle square, and draws a state's dot at Mermaid's own size, with no label", () => {
		const circle = sizeOf("flowchart-v2", made({ id: "x", name: "Start", lines: [] }, "circle"));
		expect(circle.width).toBe(circle.height);

		expect(sizeOf("flowchart-v2", made({ id: "x", name: "Begin", lines: [] }, "sm-circ"))).toEqual({
			width: 24,
			height: 24,
		});
	});

	it("has room for a copy beside its box, across the way on, clear of others and of their groups", () => {
		const rects = new Map([
			["a", { x: 0, y: 0, width: 200, height: 64 }],
			["b", { x: 0, y: 100, width: 200, height: 64 }],
			["c", { x: 300, y: 0, width: 200, height: 64 }],
		]);

		const roomIn = (direction: CanvasModel["direction"], boxes: ReadonlyArray<Box>) =>
			roomBeside(
				flowchart(direction, boxes, [], [{ id: "g", name: "Group" }]),
				rects,
				[],
				"a",
				() => 1,
			);

		expect(roomIn("LR", [box("a")])).toEqual({ x: 0, y: 104 });
		expect(roomIn("TD", [box("a")])).toEqual({ x: 240, y: 0 });
		// Past B, 24 clear of it, by steps of 8.
		expect(roomIn("LR", [box("a"), box("b"), box("c")])).toEqual({ x: 0, y: 192 });
		// B's group has a frame 24 round it: past that, and clear of it.
		expect(roomIn("LR", [box("a"), box("b", "g"), box("c")])).toEqual({ x: 0, y: 216 });
	});

	it("has room for a copy where its groups' frames, grown round it, take in no other box", () => {
		const group = { id: "g", name: "Group" };

		// Under A is free, but the frame over A and C would reach down over D, which is under C.
		expect(grouped([{ x: 300, y: 120, width: 200, height: 64 }], [group])).toEqual({
			x: 528,
			y: 0,
		});
		// The frame would end clear of D, the one of the group round it wouldn't.
		expect(
			grouped(
				[{ x: 300, y: 200, width: 200, height: 64 }],
				[
					{ ...group, parent: "o" },
					{ id: "o", name: "Outer" },
				],
			),
		).toEqual({ x: 528, y: 0 });
		// Nowhere is clear of it: the nearest place, as if there were no frame.
		expect(
			grouped(
				[
					{ x: 300, y: 120, width: 200, height: 64 },
					{ x: 560, y: -100, width: 200, height: 64 },
				],
				[group],
			),
		).toEqual({ x: 0, y: 104 });
	});

	it("draws a box of another type as today: no flowchart outline, the board's box", () => {
		expect(rowsOf("stateDiagram", made({ id: "x", name: "Idle", lines: [] }, "rect")).outline).toBe(
			undefined,
		);
		expect(rowsOf("flowchart-v2", worded("Plan")).outline?.id).toBe("rect");
	});

	it("draws a box with a stored size at that size, its label wrapping inside it", async () => {
		const model = flowchart("LR", [box("a"), box("b")], [arrow("a", "b")]);

		const placed = await place(
			model,
			at([
				["a", 0, 0],
				["b", 300, 0],
			]),
			new Map([["a", { width: 320, height: 140 }]]),
			NO_ELK,
		);

		expect(rectOf(placed, "a")).toEqual({ x: 0, y: 0, width: 320, height: 140 });
		expect(rectOf(placed, "b")).toEqual({ x: 300, y: 0, width: 200, height: 64 });
	});

	it("gives ELK a stored size, where nothing is positioned yet", async () => {
		const model = flowchart("LR", [box("a"), box("b")], [arrow("a", "b")]);
		const { elk, graphs } = spiedElk();

		const placed = await place(model, new Map(), new Map([["b", { width: 260, height: 90 }]]), elk);

		expect(graphs[0]?.children?.find((node) => node.id === "box:b")).toMatchObject({
			width: 260,
			height: 90,
		});
		expect(rectOf(placed, "b")).toMatchObject({ width: 260, height: 90 });
	});
});

describe("React Flow's nodes", () => {
	const model = flowchart(
		"LR",
		[box("a", "inner"), box("b", "inner"), box("c", "outer"), box("d")],
		[arrow("a", "b"), arrow("c", "d")],
		[
			{ id: "outer", name: "Outer" },
			{ id: "inner", name: "Inner", parent: "outer" },
		],
	);

	const given = at([
		["a", 0, 0],
		["b", 300, 100],
		["c", 0, 300],
		["d", 600, 300],
	]);

	it("puts each box relative to its group, where the source puts it absolutely, and back", async () => {
		const { nodes } = flowOf(model, await place(model, given, new Map(), NO_ELK));
		const node = (id: string) => nodes.find((each) => each.id === id);

		expect(node("group:outer")).toMatchObject({ position: { x: -48, y: -80 } });
		expect(node("group:outer")?.parentId).toBeUndefined();
		expect(node("group:inner")).toMatchObject({
			parentId: "group:outer",
			position: { x: 24, y: 40 },
		});
		expect(node("box:a")).toMatchObject({ parentId: "group:inner", position: { x: 24, y: 40 } });
		expect(node("box:b")).toMatchObject({ parentId: "group:inner", position: { x: 324, y: 140 } });
		expect(node("box:c")).toMatchObject({ parentId: "group:outer", position: { x: 48, y: 380 } });
		expect(node("box:d")).toMatchObject({ position: { x: 600, y: 300 } });
		expect(node("box:d")?.parentId).toBeUndefined();

		// A parent comes before what it holds.
		const order = nodes.map((each) => each.id);
		expect(order.indexOf("group:outer")).toBeLessThan(order.indexOf("group:inner"));
		expect(order.indexOf("group:inner")).toBeLessThan(order.indexOf("box:a"));

		expect(positionsOf(nodes)).toEqual(given);

		// A box moved within its group reads back moved by as much.
		const moved = nodes.map((each) =>
			each.id === "box:a" ? { ...each, position: { x: 34, y: 45 } } : each,
		);

		expect(positionsOf(moved).get("a")).toEqual({ x: 10, y: 5 });
	});

	it("sizes each box's node as the layout did, and joins arrows on the sides that face", async () => {
		const placed = await place(model, given, new Map(), NO_ELK);
		const { nodes, edges } = flowOf(model, placed);

		expect(nodes.find((each) => each.id === "box:a")).toMatchObject({ width: 200, height: 64 });
		expect(nodes.find((each) => each.id === "group:inner")).toMatchObject({
			width: 548,
			height: 228,
		});

		expect(
			edges.map((edge) => [edge.source, edge.sourceHandle, edge.target, edge.targetHandle]),
		).toEqual([
			["box:a", "R", "box:b", "L"],
			["box:c", "R", "box:d", "L"],
		]);

		const architecture = await canvasOf(corpus("architecture.mmd"));
		const laid = flowOf(architecture, await place(architecture, new Map(), new Map(), loadElk));

		expect(
			laid.edges.map((edge) => [edge.source, edge.sourceHandle, edge.target, edge.targetHandle]),
		).toEqual([
			["box:stripe", "R", "box:webhooks", "L"],
			["box:webhooks", "R", "box:ledger", "L"],
			["box:webhooks", "B", "box:dead", "T"],
		]);
	});
});

describe("icons", () => {
	it.each([
		[
			["worker", "service", "server", "api", "function", "lambda", "container", "backend", "app"],
			"code",
			"#F2B65A",
		],
		[
			["database", "db", "d1", "sql", "sqlite", "postgres", "mysql", "kv", "table"],
			"cylinder",
			"#7CC4FF",
		],
		[["queue", "kafka", "sqs", "stream", "topic"], "queue", "#C4A7FF"],
		[["bucket", "r2", "s3", "storage", "blob", "files"], "bucket", "#5FD49A"],
		[["outside", "external", "third-party"], "globe", "#C4C4C8"],
		[
			["alert", "slack", "email", "pager", "pagerduty", "sms", "on-call", "notify"],
			"bell",
			"#FF6B5E",
		],
		[["person", "user", "customer", "team"], "user", "#C4C4C8"],
		[["browser", "client", "phone", "mobile"], "browser", "#C4C4C8"],
	] as const)("gives %j the %s tile, in %s", (words, tile, tint) => {
		for (const word of words) {
			expect(tileOf("flowchart-v2", worded("Thing", `Runs as a ${word.toUpperCase()}`))).toEqual({
				tile,
				tint,
			});

			expect(tileOf("swimlane", worded(`The ${word}`))).toEqual({ tile, tint });
		}
	});

	it("reads the second line's words before the label's, as whole words", () => {
		expect(tileOf("flowchart-v2", worded("Alert queue", "Slack #billing-ops"))).toMatchObject({
			tile: "bell",
		});

		expect(tileOf("flowchart-v2", worded("Postgres", "primary"))).toMatchObject({
			tile: "cylinder",
		});

		expect(tileOf("flowchart-elk", worded("Alert on-call", "Slack"))).toMatchObject({
			tile: "bell",
		});

		// Part of a word is no word: "networker" and "apps" name nothing.
		expect(tileOf("flowchart-v2", worded("Networker", "apps"))).toEqual({
			tile: "square",
			tint: "#C4C4C8",
		});

		// Board 1's boxes.
		expect(
			[
				worded("Stripe", "Outside"),
				worded("webhooks", "Worker"),
				worded("LEDGER", "D1 database"),
				worded("RETRIES", "Queue · 2s → 64s"),
				worded("DEAD_LETTERS", "R2 bucket"),
			].map((each) => tileOf("flowchart-v2", each)?.tile),
		).toEqual(["globe", "code", "cylinder", "queue", "bucket"]);
	});

	it("fills a tile with its tint at 14%", () => {
		expect(tileFill("#F2B65A")).toBe("#F2B65A24");
	});

	it("maps architecture's own icons onto the same tiles", () => {
		expect(
			["server", "database", "disk", "internet", "cloud"].map((icon) =>
				tileOf("architecture", service(icon)),
			),
		).toEqual([
			{ tile: "code", tint: "#F2B65A" },
			{ tile: "cylinder", tint: "#7CC4FF" },
			{ tile: "bucket", tint: "#5FD49A" },
			{ tile: "globe", tint: "#C4C4C8" },
			{ tile: "cloud", tint: "#C4C4C8" },
		]);
	});

	it("gives a c4 element the tile of its kind, an external one in grey", () => {
		expect(tileOf("c4", element("person", "person"))).toEqual({ tile: "user", tint: "#C4C4C8" });
		expect(tileOf("c4", element("system", "system"))).toEqual({ tile: "code", tint: "#F2B65A" });
		expect(tileOf("c4", element("container_db", "container"))).toEqual({
			tile: "cylinder",
			tint: "#7CC4FF",
		});

		expect(tileOf("c4", element("external_system", "system", true))).toEqual({
			tile: "code",
			tint: "#C4C4C8",
		});
	});

	it("gives class, state and er boxes no tile", () => {
		for (const type of ["classDiagram", "stateDiagram", "er"]) {
			expect(tileOf(type, worded("Worker", "database"))).toBeUndefined();
		}
	});
});

describe("the view", () => {
	const stage = { width: 1000, height: 800 };
	const insets = { top: 200, right: 100, bottom: 120, left: 24 };
	// The room is 876 wide from 24, and 480 tall from 200.

	it("opens and fits at 100%, centred in the stage less the card, the dock, the rail and an open panel", () => {
		expect(fitted({ x: 10, y: 20, width: 400, height: 200 }, stage, insets)).toEqual({
			x: 24 + (876 - 400) / 2 - 10,
			y: 200 + (480 - 200) / 2 - 20,
			zoom: 1,
		});
	});

	it("opens and fits to that room where it is too large for it, every box clear of the floating parts", () => {
		// Too tall at 100%, and too wide: 876 / 2000 holds it, centred top to bottom.
		const large = fitted({ x: 10, y: 20, width: 2000, height: 1000 }, stage, insets);
		expect(large.zoom).toBeCloseTo(876 / 2000);
		expect(large.x + 10 * large.zoom).toBeCloseTo(24);
		expect(large.x + 2010 * large.zoom).toBeCloseTo(24 + 876);
		expect(large.y + 20 * large.zoom).toBeCloseTo(200 + (480 - 1000 * large.zoom) / 2);

		// Too tall only: from the room's top edge to its foot, centred across.
		const tall = fitted({ x: 10, y: 20, width: 400, height: 960 }, stage, insets);
		expect(tall.zoom).toBeCloseTo(0.5);
		expect(tall.y + 20 * tall.zoom).toBeCloseTo(200);
		expect(tall.y + 980 * tall.zoom).toBeCloseTo(200 + 480);
		expect(tall.x + 10 * tall.zoom).toBeCloseTo(24 + (876 - 200) / 2);
	});

	const zoom = (width: number) => fitted({ x: 0, y: 0, width, height: 300 }, stage, insets).zoom;

	it("opens at 100% from the room's top left on a stage that leaves no room, as one not laid out yet", () => {
		expect(
			fitted({ x: 10, y: 20, width: 400, height: 200 }, { width: 0, height: 0 }, insets),
		).toEqual({
			x: 24 - 10,
			y: 200 - 20,
			zoom: 1,
		});
	});

	it("goes as far down as every box takes, to 10%", () => {
		expect(zoom(1200)).toBeCloseTo(876 / 1200);
		// V's golden room at 1280: wider than the room at 50%, so 50% hid its ends under the list and the rail.
		expect(zoom(2400)).toBeCloseTo(876 / 2400);
		expect(zoom(90_000)).toBe(0.1);
	});
});

describe("React Flow's props", () => {
	it("needs 3px to drag a box and 1px to pan with a fine pointer, 8 and 8 with a finger", () => {
		expect(flowProps("select", false)).toMatchObject({
			nodeDragThreshold: 3,
			paneDragThreshold: 1,
		});
		expect(flowProps("select", true)).toMatchObject({ nodeDragThreshold: 8, paneDragThreshold: 8 });
		expect(flowProps("pan", true)).toMatchObject({ nodeDragThreshold: 8, paneDragThreshold: 8 });
	});

	it("draws dark, read only, from 10% (as far as Fit goes) to 200%, a selected line still under the boxes", () => {
		for (const coarse of [false, true]) {
			expect(flowProps("select", coarse)).toMatchObject({
				forceColorMode: "dark",
				nodesDraggable: false,
				nodesConnectable: false,
				edgesReconnectable: false,
				elementsSelectable: true,
				deleteKeyCode: null,
				minZoom: 0.1,
				maxZoom: 2,
				elevateEdgesOnSelect: false,
				zIndexMode: "manual",
				zoomOnDoubleClick: false,
			});
		}
	});

	it("starts a line only by a drag, never by a click on a handle, and never joins a box to itself but dot to dot", () => {
		const props = flowProps("select", false, true);
		expect(props.connectOnClick).toBe(false);
		expect(
			props.isValidConnection?.({
				source: "box:a",
				target: "box:a",
				sourceHandle: null,
				targetHandle: null,
			}),
		).toBe(false);
		expect(
			props.isValidConnection?.({
				source: "box:a",
				target: "box:b",
				sourceHandle: null,
				targetHandle: null,
			}),
		).toBe(true);
	});

	it("pans with Pan or a finger, and marquee-selects with Select and a fine pointer", () => {
		expect(flowProps("select", false)).toMatchObject({ panOnDrag: [1], selectionOnDrag: true });
		expect(flowProps("pan", false)).toMatchObject({ panOnDrag: true, selectionOnDrag: false });
		expect(flowProps("select", true)).toMatchObject({ panOnDrag: true, selectionOnDrag: false });
	});
});
