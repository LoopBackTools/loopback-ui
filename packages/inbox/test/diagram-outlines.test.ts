import { describe, expect, it } from "vitest";
import { read } from "../src/diagram/mermaid.ts";
import {
	labelInset,
	lookOf,
	OFFERED,
	outlineLines,
	outlineOf,
	outlinePath,
	OUTLINES,
} from "../src/diagram/canvas/outlines.ts";

/** Each of the flowchart's bracket forms, as an agent writes a box in it. */
const BRACKET_FORMS = [
	"a[t]",
	"a(t)",
	"a([t])",
	"a[[t]]",
	"a[(t)]",
	"a((t))",
	"a>t]",
	"a{t}",
	"a{{t}}",
	"a[/t/]",
	String.raw`a[\t\]`,
	String.raw`a[/t\]`,
	String.raw`a[\t/]`,
	"a(((t)))",
];

/** The shape Mermaid's own reader gives a one-box flowchart's box. */
const readOutline = async (box: string): Promise<string> => {
	const answer = await read(`flowchart LR\n  ${box}\n`);

	if (!answer.ok || answer.value.family !== "canvas") {
		throw new Error(`Mermaid didn't read ${box}`);
	}

	return answer.value.boxes[0]?.shape ?? "";
};

describe("the flowchart's outlines", () => {
	it("are Mermaid's 53, each name naming one shape", () => {
		expect(OUTLINES).toHaveLength(53);
		const names = OUTLINES.flatMap((each) => each.names);
		expect(new Set(names).size).toBe(names.length);
	});

	it("find the shape of every bracket form as Mermaid's reader names it, and offer each one", async () => {
		const found = await Promise.all(
			BRACKET_FORMS.map(async (box) => outlineOf(await readOutline(box))?.id),
		);

		expect(found).toEqual([
			"rect",
			"rounded",
			"stadium",
			"fr-rect",
			"cyl",
			"circle",
			"odd",
			"diam",
			"hex",
			"lean-r",
			"lean-l",
			"trap-b",
			"trap-t",
			"dbl-circ",
		]);
		expect(found.every((id) => OFFERED.some((each) => each.id === id))).toBe(true);
	});

	it("find a named shape by any of its names, as the source wrote it", async () => {
		expect(outlineOf(await readOutline('a@{ shape: database, label: "t" }'))?.id).toBe("cyl");
		expect(outlineOf(await readOutline('a@{ shape: doc, label: "t" }'))?.id).toBe("doc");
		expect(outlineOf("classBox")).toBeUndefined();
	});
});

/** A path's subpaths, each its points in order and whether it closes, as `outlinePath` writes them. */
const subpathsOf = (d: string) =>
	d
		.split("M")
		.map((part) => part.trim())
		.filter((part) => part !== "")
		.map((part) => {
			const numbers = [...part.matchAll(/-?\d+(?:\.\d+)?/g)].map((found) => Number(found[0]));
			const points: Array<{ readonly x: number; readonly y: number }> = [];

			for (let index = 0; index + 1 < numbers.length; index += 2) {
				points.push({ x: numbers[index] ?? 0, y: numbers[index + 1] ?? 0 });
			}

			return { points, closed: part.endsWith("Z") };
		});

/** Whether `point` is inside the polygon `points`, by the even-odd rule. */
const inside = (
	points: ReadonlyArray<{ readonly x: number; readonly y: number }>,
	point: { readonly x: number; readonly y: number },
): boolean => {
	let within = false;

	for (let index = 0, last = points.length - 1; index < points.length; last = index, index += 1) {
		const a = points[index];
		const b = points[last];

		if (
			a !== undefined &&
			b !== undefined &&
			a.y > point.y !== b.y > point.y &&
			point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
		) {
			within = !within;
		}
	}

	return within;
};

/** Points along a rectangle's edges, its corners among them, five to a side. */
const around = (rect: {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}) =>
	[0, 0.25, 0.5, 0.75, 1].flatMap((t) => [
		{ x: rect.x + rect.width * t, y: rect.y },
		{ x: rect.x + rect.width * t, y: rect.y + rect.height },
		{ x: rect.x, y: rect.y + rect.height * t },
		{ x: rect.x + rect.width, y: rect.y + rect.height * t },
	]);

/** The sizes each outline is drawn at in the tests: a default box, a tall one, a square. */
const SIZES = [
	{ width: 200, height: 64 },
	{ width: 200, height: 160 },
	{ width: 120, height: 120 },
] as const;

describe("drawing the offered outlines", () => {
	it.each(OFFERED.map((each) => [each.id, each] as const))(
		"draws %s as one closed silhouette within its box, its label inside it",
		(_id, outline) => {
			for (const { width, height } of SIZES) {
				const subpaths = subpathsOf(outlinePath(outline, width, height));

				expect(subpaths).toHaveLength(1);
				const [silhouette] = subpaths;
				expect(silhouette?.closed).toBe(true);
				expect(silhouette?.points.length).toBeGreaterThanOrEqual(3);

				for (const point of silhouette?.points ?? []) {
					expect(point.x).toBeGreaterThanOrEqual(-0.01);
					expect(point.x).toBeLessThanOrEqual(width + 0.01);
					expect(point.y).toBeGreaterThanOrEqual(-0.01);
					expect(point.y).toBeLessThanOrEqual(height + 0.01);
				}

				for (const line of subpathsOf(outlineLines(outline, width, height))) {
					for (const point of line.points) {
						expect(point.x).toBeGreaterThanOrEqual(-0.01);
						expect(point.x).toBeLessThanOrEqual(width + 0.01);
						expect(point.y).toBeGreaterThanOrEqual(-0.01);
						expect(point.y).toBeLessThanOrEqual(height + 0.01);
					}
				}

				const inset = labelInset(outline, width, height);

				if (!lookOf(outline).labelled) {
					// Mermaid draws no label in a state's dots, an hourglass or a bolt.
					expect(inset.width * inset.height).toBe(0);
					continue;
				}

				expect(inset.width).toBeGreaterThan(0);
				expect(inset.height).toBeGreaterThan(0);

				for (const point of around(inset)) {
					expect(inside(silhouette?.points ?? [], point), `${JSON.stringify(point)}`).toBe(true);
				}
			}
		},
	);

	it("draws a diamond's label inside the diamond, not over it", () => {
		const inset = labelInset(outlineOf("diamond"), 200, 120);

		expect(inset.x).toBeGreaterThanOrEqual(50);
		expect(inset.x + inset.width).toBeLessThanOrEqual(150);
		expect(inset.y).toBeGreaterThanOrEqual(30);
		expect(inset.y + inset.height).toBeLessThanOrEqual(90);
	});

	it("draws a rectangle square-cornered and a rounded one round, as Mermaid tells them apart", () => {
		expect(subpathsOf(outlinePath(outlineOf("squareRect"), 200, 64))[0]?.points).toEqual([
			{ x: 0, y: 0 },
			{ x: 200, y: 0 },
			{ x: 200, y: 64 },
			{ x: 0, y: 64 },
		]);
		expect(
			subpathsOf(outlinePath(outlineOf("roundedRect"), 200, 64))[0]?.points.length,
		).toBeGreaterThan(4);
	});

	it("draws what it offers no outline for as the board's box, its label where it is today", () => {
		expect(labelInset(undefined, 200, 64)).toEqual({ x: 14, y: 12, width: 174, height: 40 });
		expect(subpathsOf(outlinePath(undefined, 200, 64))[0]?.closed).toBe(true);
	});
});
