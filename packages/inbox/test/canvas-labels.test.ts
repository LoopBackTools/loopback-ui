import { describe, expect, it } from "vitest";
import { flowOf } from "../src/diagram/canvas/flow.ts";
import { extentOf, loadElk, place } from "../src/diagram/canvas/layout.ts";
import type { Placed, Rect } from "../src/diagram/canvas/layout.ts";
import { freeSpot } from "../src/diagram/canvas/lines.ts";
import { read } from "../src/diagram/mermaid.ts";
import type { CanvasModel } from "../src/diagram/model.ts";
import { LONG_SAMPLES } from "./diagram-long.ts";

/**
 * A line's label lies on no box, on no start or end, on no group's name and on no other label, so each
 * word of a diagram can be read, however long its names are.
 */

const modelOf = async (source: string): Promise<CanvasModel | undefined> => {
	const answer = await read(source);

	return answer.ok && answer.value.family === "canvas" ? answer.value : undefined;
};

const overlap = (a: Rect, b: Rect): boolean =>
	a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** What each label lies on, by name: none, where every word can be read. */
const coveredIn = (placed: Placed): Array<string> => {
	const labels = [...placed.labels].map(([index, at]) => [`label ${index}`, at] as const);

	const parts = [
		...[...placed.boxes].map(([id, at]) => [`box ${id}`, at] as const),
		...placed.ends.map(({ id, rect }) => [`end ${id}`, rect] as const),
	];

	return labels.flatMap(([name, at], index) =>
		[...parts, ...labels.slice(index + 1)].flatMap(([other, there]) =>
			overlap(at, there) ? [`${name} on ${other}`] : [],
		),
	);
};

/** A diagram placed with its boxes where `at` has them. */
const placedAt = async (
	source: string,
	at: Readonly<Record<string, readonly [number, number]>>,
) => {
	const model = await modelOf(source);

	if (model === undefined) {
		throw new Error(`Not a canvas diagram:\n${source}`);
	}

	const given = new Map(Object.entries(at).map(([id, [x, y]]) => [id, { x, y }]));

	return { model, placed: await place(model, given, new Map(), loadElk) };
};

/** Where a line's label and the frame of the group it goes into stand, the group named `name`. */
const intoGroup = async (name: string) => {
	const { placed } = await placedAt(
		`flowchart TD\n\tsubgraph g["${name}"]\n\t\tb["Ledger"]\n\tend\n\ta["Webhooks"] -->|"retries"| b`,
		{ a: [0, 0], b: [0, 140] },
	);

	const frame = placed.groups.get("g");
	const label = placed.labels.get(0);

	if (frame === undefined || label === undefined) {
		throw new Error("The group or the label was not placed.");
	}

	return { frame, label };
};

describe("a line's label", () => {
	it.each(LONG_SAMPLES)("lies on nothing with long names: %s", async (_id, source) => {
		const model = await modelOf(source);

		if (model === undefined) {
			return;
		}

		const placed = await place(model, new Map(), new Map(), loadElk);

		expect(placed.labels.size).toBe(
			model.arrows.filter(({ label, kind }) => label !== undefined && kind !== "invisible").length,
		);

		expect(coveredIn(placed)).toEqual([]);
	});

	it("goes beside its line where the boxes stand too close for it", async () => {
		const { model, placed } = await placedAt(
			'flowchart LR\n\ta["Webhooks"] -->|"reconciles every payment that failed overnight"| b["Ledger"]',
			{ a: [0, 0], b: [220, 0] },
		);

		expect(coveredIn(placed)).toEqual([]);

		const label = placed.labels.get(0);
		const { x, y, width, height } = extentOf(placed);
		expect(label).toBeDefined();
		expect(x).toBeLessThanOrEqual(label?.x ?? -Infinity);
		expect(y).toBeLessThanOrEqual(label?.y ?? -Infinity);
		expect(x + width).toBeGreaterThanOrEqual((label?.x ?? Infinity) + (label?.width ?? 0));
		expect(y + height).toBeGreaterThanOrEqual((label?.y ?? Infinity) + (label?.height ?? 0));

		// Its line's middle is 210, 32: the label is as far off that as it was placed.
		const { off, size } = flowOf(model, placed).edges[0]?.data?.label ?? {};
		expect(210 + (off?.x ?? 0) - (size?.width ?? 0) / 2).toBeCloseTo(label?.x ?? Number.NaN);
		expect(32 + (off?.y ?? 0) - (size?.height ?? 0) / 2).toBeCloseTo(label?.y ?? Number.NaN);
	});

	it("keeps off a group's name, and stays on its line beside a short one", async () => {
		// The line comes down at 100, the middle of both boxes, through where a long name is written.
		const long = await intoGroup("Reconciliation of every payment");
		expect(overlap(long.label, { ...long.frame, height: 28 })).toBe(false);

		const short = await intoGroup("EU");
		expect(short.label.x + short.label.width / 2).toBe(100);
		expect(short.label.y + short.label.height / 2).toBe(102);
		expect(overlap(short.label, { ...short.frame, height: 28 })).toBe(true);
	});
});

describe("a free place", () => {
	const size = { width: 100, height: 24 };

	it("is the middle itself where nothing is in the way", () => {
		expect(freeSpot({ x: 50, y: 50 }, size, [{ x: 200, y: 0, width: 50, height: 50 }])).toEqual({
			x: 50,
			y: 50,
		});
	});

	it("is the nearest past what is in the way, and past what is in the way there", () => {
		const box = { x: 0, y: 30, width: 300, height: 40 };
		// 4 clear of the box, above it: 30 - 4 - 12.
		expect(freeSpot({ x: 150, y: 45 }, size, [box])).toEqual({ x: 150, y: 14 });

		expect(
			freeSpot({ x: 150, y: 45 }, size, [box, { x: 100, y: 0, width: 100, height: 26 }]),
		).toEqual({ x: 150, y: 86 });
	});
});
