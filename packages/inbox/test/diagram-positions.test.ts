import { readFileSync } from "node:fs";
import { join } from "node:path";
import { diagramPositions, withoutPositions } from "@loopbacktools/client";
import type { Change, DiagramPosition } from "@loopbacktools/client";
import { describe, expect, it } from "vitest";
import { read } from "../src/diagram/mermaid.ts";
import { sameDiagram } from "../src/diagram/model.ts";
import type { CanvasModel, DiagramModel } from "../src/diagram/model.ts";
import { applyChanges, patch } from "../src/diagram/patch.ts";
import {
	layoutChanges,
	layoutOf,
	movePositions,
	placesOf,
	positionLine,
	sidesKey,
	sidesLine,
} from "../src/diagram/positions.ts";
import { statementMap } from "../src/diagram/statements.ts";

const corpus = (name: string): string =>
	readFileSync(join(import.meta.dirname, "diagram-corpus", name), "utf8");

const modelOf = async (source: string): Promise<DiagramModel> => {
	const answer = await read(source);

	if (!answer.ok) {
		throw new Error(`Mermaid refused it: ${answer.message}\n${source}`);
	}

	return answer.value;
};

const canvasOf = async (source: string): Promise<CanvasModel> => {
	const model = await modelOf(source);

	if (model.family !== "canvas") {
		throw new Error(`A ${model.family} model.`);
	}

	return model;
};

/** The lines of a source a change rewrites or takes away: a line only added to is none. */
const touched = (source: string, changes: ReadonlyArray<Change>): Array<string> => {
	const lines: Array<{ text: string; from: number; to: number }> = [];
	let from = 0;

	for (const text of source.split("\n")) {
		lines.push({ text, from, to: from + text.length });
		from += text.length + 1;
	}

	// A line is touched where a change takes away or rewrites any of its text, or the line itself.
	const hit = (line: { readonly from: number; readonly to: number }) =>
		changes.some((change) => {
			if (change.from === change.to) {
				return change.from > line.from && change.from < line.to;
			}

			const start = Math.max(change.from, line.from);
			const end = Math.min(change.to, line.to + 1);

			return start < end && (start < line.to || line.from === line.to);
		});

	return lines.flatMap((line) => (hit(line) ? [line.text.trim()] : []));
};

const BOARD = corpus("board-1.mmd");

/** Where a tab draws board 1, as ELK laid it out. */
const DRAWN = new Map<string, DiagramPosition>([
	["stripe", { x: 0, y: 170 }],
	["webhooks", { x: 250, y: 170 }],
	["ledger", { x: 500, y: 0.4 }],
	["retries", { x: 500, y: 170 }],
	["retrier", { x: 750, y: 169.6 }],
	["dead_letters", { x: 750, y: 350 }],
]);

describe("positions in the front matter", () => {
	it("are written as the contract reads them back", () => {
		const after = applyChanges(BOARD, movePositions(BOARD, new Map(), DRAWN));

		expect(diagramPositions(after)).toEqual(
			new Map([
				["stripe", { x: 0, y: 170 }],
				["webhooks", { x: 250, y: 170 }],
				["ledger", { x: 500, y: 0 }],
				["retries", { x: 500, y: 170 }],
				["retrier", { x: 750, y: 170 }],
				["dead_letters", { x: 750, y: 350 }],
			]),
		);
		expect(after.startsWith("---\npositions:\n  stripe: [0, 170]\n")).toBe(true);
		expect(after.endsWith(BOARD)).toBe(true);
	});

	it("go after the agent's own front matter, whose lines stay as they are", () => {
		const source = `---\ntitle: Board 1\nconfig:\n  theme: dark\n---\n${BOARD}`;
		const changes = movePositions(source, new Map([["stripe", { x: 10, y: 20 }]]), DRAWN);
		const after = applyChanges(source, changes);

		expect(touched(source, changes)).toEqual([]);
		expect(
			after.startsWith(
				"---\ntitle: Board 1\nconfig:\n  theme: dark\npositions:\n  stripe: [10, 20]\n",
			),
		).toBe(true);
		expect(diagramPositions(after).get("stripe")).toEqual({ x: 10, y: 20 });
	});

	it("quote an id that isn't letters, digits, _ and -", () => {
		expect(positionLine("billing.retrier", { x: 750, y: 170 })).toBe(
			'  "billing.retrier": [750, 170]',
		);
		expect(positionLine("a-b_1", { x: -5.6, y: 3.2 })).toBe("  a-b_1: [-6, 3]");

		const source = "flowchart LR\n  a --> b\n";

		const after = applyChanges(
			source,
			movePositions(
				source,
				new Map([["billing.retrier", { x: 1, y: 2 }]]),
				new Map([["a", { x: 0, y: 0 }]]),
			),
		);

		expect(diagramPositions(after).get("billing.retrier")).toEqual({ x: 1, y: 2 });
		expect(after).toContain('  "billing.retrier": [1, 2]\n');
	});

	it("leave Mermaid's parse as it was", async () => {
		for (const source of [
			BOARD,
			corpus("agent-positions.mmd"),
			corpus("classDiagram.mmd"),
			corpus("architecture.mmd"),
		]) {
			const model = await canvasOf(source);

			const drawn = new Map(
				model.boxes.map((box, at): [string, DiagramPosition] => [
					box.id,
					{ x: at * 100, y: at * 50 },
				]),
			);

			const placed = applyChanges(source, movePositions(source, new Map(), drawn));

			expect(sameDiagram(await modelOf(placed), model), placed).toBe(true);
			expect(sameDiagram(await modelOf(withoutPositions(placed)), model)).toBe(true);
		}
	});

	it("are written for every box where it is drawn by the first edit, and a later move changes only its box's line", async () => {
		const map = await statementMap(BOARD, "flowchart-v2");
		const model = await canvasOf(BOARD);

		const first = patch(
			BOARD,
			map,
			{ kind: "rename-box", model, id: "retries", name: "RETRY QUEUE", second: "Queue · 2s → 64s" },
			DRAWN,
		);

		if ("refused" in first) {
			throw new Error(first.refused);
		}

		const edited = applyChanges(BOARD, first.changes);

		expect([...diagramPositions(edited).keys()]).toEqual([
			"stripe",
			"webhooks",
			"ledger",
			"retries",
			"retrier",
			"dead_letters",
		]);
		expect(touched(BOARD, first.changes)).toEqual(['retries["RETRIES<br>Queue · 2s → 64s"]']);

		// The tab draws a box with no line where ELK put it; a move leaves it without one.
		const later = edited.replace("  dead_letters: [750, 350]\n", "");
		const drawn = new Map([...DRAWN, ["dead_letters", { x: 760, y: 360 }]]);

		const move = patch(
			later,
			await statementMap(later, "flowchart-v2"),
			{ kind: "move-boxes", model, moved: new Map([["ledger", { x: 520, y: 10 }]]) },
			drawn,
		);

		if ("refused" in move) {
			throw new Error(move.refused);
		}

		expect(touched(later, move.changes)).toEqual(["ledger: [500, 0]"]);
		expect(move.move).toBe(true);
		expect(diagramPositions(applyChanges(later, move.changes))).toEqual(
			new Map([...diagramPositions(later), ["ledger", { x: 520, y: 10 }]]),
		);
	});

	it("drop a line for a box the diagram no longer has with the next edit, and a deleted box's line", async () => {
		const source = `---\npositions:\n  stripe: [0, 170]\n  gone: [5, 5]\n  ledger: [500, 0]\n---\n${BOARD}`;
		const map = await statementMap(source, "flowchart-v2");
		const model = await canvasOf(source);
		const done = patch(source, map, { kind: "delete-box", model, id: "ledger" });

		if ("refused" in done) {
			throw new Error(done.refused);
		}

		expect([...diagramPositions(applyChanges(source, done.changes)).keys()]).toEqual(["stripe"]);
	});

	it("are kept for a box added where it was dropped", async () => {
		const source = `---\npositions:\n  stripe: [0, 170]\n---\n${BOARD}`;
		const model = await canvasOf(source);

		const done = patch(source, await statementMap(source, "flowchart-v2"), {
			kind: "add-box",
			model,
			// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
			box: { name: "Alert", lines: [], shape: "squareRect" },
			at: { x: 40.4, y: 80.6 },
		});

		if ("refused" in done) {
			throw new Error(done.refused);
		}

		expect(applyChanges(source, done.changes)).toContain(
			"  stripe: [0, 170]\n  alert: [40, 81]\n---",
		);
	});
});

describe("the layout block's sizes and sides", () => {
	const SOURCE = [
		"---",
		"title: Deploy",
		"positions:",
		"  push: [0, 170, 220, 80]",
		"  plan: [250, 170]",
		'  "billing.retrier": [500, 0, 180, 64]',
		'  "push->plan#0": [right, left]',
		'  "push->plan#1": [bottom, top]',
		"---",
		"flowchart LR",
		"  push --> plan",
		"  push -.-> plan",
		"",
	].join("\n");

	it("are read by box id and by line, the place of a resized box as the contract reads it", () => {
		expect(layoutOf(SOURCE)).toEqual({
			sizes: new Map([
				["push", { width: 220, height: 80 }],
				["billing.retrier", { width: 180, height: 64 }],
			]),
			sides: new Map([
				["push->plan#0", { from: "R", to: "L" }],
				["push->plan#1", { from: "B", to: "T" }],
			]),
		});
		expect(diagramPositions(SOURCE)).toEqual(
			new Map([
				["push", { x: 0, y: 170 }],
				["plan", { x: 250, y: 170 }],
				["billing.retrier", { x: 500, y: 0 }],
			]),
		);
		expect(sidesKey({ from: "push", to: "plan", nth: 0 })).toBe("push->plan#0");
		expect(sidesLine("a.b->c#2", { from: "T", to: "L" })).toBe('  "a.b->c#2": [top, left]');
		expect(positionLine("push", { x: 1.4, y: 2.6 }, { width: 219.6, height: 0.2 })).toBe(
			"  push: [1, 3, 220, 1]",
		);
	});

	it.each([
		["nothing across or down", "0, 0"],
		["less than the handles make a box", "79, 40"],
		["more than they do", "200, 10001"],
		["four hundred digits", `${"9".repeat(400)}, 64`],
	])("aren't read where a size is %s: the box is as big as its words need", (_what, size) => {
		const source = SOURCE.replace("220, 80", size);

		expect(layoutOf(source).sizes).toEqual(
			new Map([["billing.retrier", { width: 180, height: 64 }]]),
		);

		// Its line, written again, no longer says it.
		const moved = layoutChanges(source, { at: new Map([["push", { x: 10, y: 20 }]]) });
		expect(applyChanges(source, moved)).toContain("  push: [10, 20]\n");
	});

	it("aren't read where a place is further than any box goes, and the next move writes it right", () => {
		for (const far of ["9".repeat(400), "9007199254740991", "-1000001"]) {
			const source = SOURCE.replace("push: [0,", `push: [${far},`);

			expect([...placesOf(source).keys()], far).toEqual(["plan", "billing.retrier"]);

			const moved = movePositions(source, new Map([["push", { x: 10, y: 20 }]]), new Map());
			expect(applyChanges(source, moved)).toContain("  push: [10, 20, 220, 80]\n");
		}
	});

	it("are taken from what the agent reads with the rest of the block, by the contract the inbox imports", () => {
		expect(withoutPositions(SOURCE)).toBe(
			"---\ntitle: Deploy\n---\nflowchart LR\n  push --> plan\n  push -.-> plan\n",
		);
		expect(withoutPositions(SOURCE.replace("title: Deploy\n", ""))).toBe(
			"flowchart LR\n  push --> plan\n  push -.-> plan\n",
		);
	});

	it("are written, changed and taken away a line at a time, every other line as it was", () => {
		const changes = layoutChanges(SOURCE, {
			at: new Map([["push", { x: 10, y: 20 }]]),
			sizes: new Map([["plan", { width: 300, height: 90 }]]),
			sides: new Map([
				["push->plan#1", { from: "L", to: "L" }],
				["plan->push#0", { from: "T", to: "B" }],
			]),
			rekey: new Map([["push->plan#0", undefined]]),
		});

		expect(applyChanges(SOURCE, changes)).toBe(
			[
				"---",
				"title: Deploy",
				"positions:",
				"  push: [10, 20, 220, 80]",
				"  plan: [250, 170, 300, 90]",
				'  "billing.retrier": [500, 0, 180, 64]',
				'  "push->plan#1": [left, left]',
				'  "plan->push#0": [top, bottom]',
				"---",
				"flowchart LR",
				"  push --> plan",
				"  push -.-> plan",
				"",
			].join("\n"),
		);
	});

	it("take away a box's line with every sides line that names it", () => {
		expect(
			applyChanges(SOURCE, layoutChanges(SOURCE, { drop: new Set(["plan"]) })).split("---")[1],
		).toBe(
			'\ntitle: Deploy\npositions:\n  push: [0, 170, 220, 80]\n  "billing.retrier": [500, 0, 180, 64]\n',
		);
	});

	it("leave Mermaid's parse as it was", async () => {
		const model = await canvasOf(BOARD);

		const laid = applyChanges(
			BOARD,
			layoutChanges(BOARD, {
				at: new Map([["stripe", { x: 0, y: 0 }]]),
				sizes: new Map([["stripe", { width: 240, height: 96 }]]),
				sides: new Map(
					model.arrows.map((arrow) => [sidesKey(arrow), { from: "R", to: "L" } as const]),
				),
			}),
		);

		expect(layoutOf(laid).sides.size).toBe(model.arrows.length);
		expect(sameDiagram(await modelOf(laid), model), laid).toBe(true);
	});
});

describe("a crafted line's key", () => {
	it("is read in time linear in its length: 240 KB of `->` and no `#n` takes well under a second", () => {
		// The slow case: a lazy and a greedy group with no end to match tried every split.
		const key = "a->".repeat(80_000);
		const source = `---\npositions:\n  a: [0, 0]\n  ${JSON.stringify(key)}: [right, left]\n---\nflowchart LR\n  a --> b\n`;
		const started = performance.now();
		layoutChanges(source, { drop: new Set(["a"]) });

		expect(performance.now() - started).toBeLessThan(1000);
	});

	it("names its two ends by the first `->` and the last `#`", () => {
		const source = `---\npositions:\n  a: [0, 0]\n  "a->b->c#2": [right, left]\n  "x->y#0": [right, left]\n---\nflowchart LR\n  a --> b\n`;
		const dropped = applyChanges(source, layoutChanges(source, { drop: new Set(["a"]) }));

		expect(dropped).not.toContain('"a->b->c#2"');
		expect(dropped).toContain('"x->y#0"');
	});
});
