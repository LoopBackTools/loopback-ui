import { readFileSync } from "node:fs";
import { join } from "node:path";
import { diagramPositions, withoutPositions } from "@loopbacktools/client";
import type { Change, DiagramPosition } from "@loopbacktools/client";
import { describe, expect, it } from "vitest";
import { read } from "../src/diagram/mermaid.ts";
import { sameDiagram } from "../src/diagram/model.ts";
import type { CanvasModel, DiagramModel } from "../src/diagram/model.ts";
import { applyChanges, patch } from "../src/diagram/patch.ts";
import { movePositions, positionLine } from "../src/diagram/positions.ts";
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
