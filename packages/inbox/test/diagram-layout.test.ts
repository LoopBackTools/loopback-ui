import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { diagramPositions, withoutPositions } from "@loopbacktools/client";
import type { Change, DiagramPosition } from "@loopbacktools/client";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { OFFERED, outlineOf } from "../src/diagram/canvas/outlines.ts";
import { parsed, read } from "../src/diagram/mermaid.ts";
import { sameDiagram } from "../src/diagram/model.ts";
import type { CanvasModel, Side } from "../src/diagram/model.ts";
import { applyChanges, patch } from "../src/diagram/patch.ts";
import type { CanvasEdit } from "../src/diagram/patch.ts";
import { layoutChanges, layoutOf, sidesKey } from "../src/diagram/positions.ts";
import type { Joins } from "../src/diagram/positions.ts";
import { ask, isDb } from "../src/diagram/read/db.ts";
import { statementMap } from "../src/diagram/statements.ts";
import { edited, looksLost, stylesLost } from "./diagram-edited.ts";

/**
 * The layout block a canvas edit writes beside the Mermaid it changes (box sizes and each line's
 * sides), and the edits the canvas makes with it, held to Mermaid's own reading of the result.
 */

const corpus = (name: string): string =>
	readFileSync(join(import.meta.dirname, "diagram-corpus", name), "utf8");

const canvasOf = async (source: string): Promise<CanvasModel> => {
	const answer = await read(source);

	if (!answer.ok) {
		throw new Error(`Mermaid refused it, line ${answer.line}: ${answer.message}\n${source}`);
	}

	if (answer.value.family !== "canvas") {
		throw new Error(`A ${answer.value.family} model.`);
	}

	return answer.value;
};

/** An edit made on a source, as the canvas makes it: the source after it, or why it was refused. */
const made = async (
	source: string,
	edit: (model: CanvasModel) => CanvasEdit,
): Promise<{ readonly after: string } | { readonly refused: string }> => {
	const model = await canvasOf(source);
	const done = patch(source, await statementMap(source, model.type), edit(model));

	return "refused" in done ? done : { after: applyChanges(source, done.changes) };
};

const Edges = Schema.Array(
	Schema.Struct({
		start: Schema.String,
		end: Schema.String,
		style: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
	}),
);

/** Each line's style as Mermaid's flowchart db gives it, keyed `from->to#n`; or Mermaid's refusal. */
const stylesOf = async (source: string): Promise<Map<string, ReadonlyArray<string>>> => {
	const answer = await parsed(source, (diagram) =>
		isDb(diagram.db) ? ask(diagram.db, "getEdges", Edges) : [],
	);

	if (!answer.ok) {
		throw new Error(`Mermaid refused it: ${answer.message}\n${source}`);
	}

	const styles = new Map<string, ReadonlyArray<string>>();
	const counts = new Map<string, number>();

	for (const edge of answer.value) {
		const pair = `${edge.start}->${edge.end}`;
		const nth = counts.get(pair) ?? 0;

		counts.set(pair, nth + 1);
		styles.set(`${pair}#${nth}`, edge.style ?? []);
	}

	return styles;
};

describe("linkStyle once a line goes", () => {
	const SOURCE = corpus("agent-linkstyle.mmd");

	const LINES = [
		{ from: "a", to: "b", nth: 0 },
		{ from: "b", to: "c", nth: 0 },
		{ from: "b", to: "d", nth: 0 },
		{ from: "d", to: "c", nth: 0 },
	];

	it.each(LINES.map((line) => [`${line.from}->${line.to}`, line] as const))(
		"leaves a source Mermaid reads, every other line in its own style, when %s is deleted",
		async (_name, line) => {
			const before = await stylesOf(SOURCE);
			const done = await made(SOURCE, (model) => ({ kind: "delete-arrow", model, arrow: line }));

			if ("refused" in done) {
				throw new Error(done.refused);
			}

			const after = await stylesOf(done.after);
			const key = `${line.from}->${line.to}#0`;

			expect(after.has(key)).toBe(false);
			expect(after).toEqual(new Map([...before].filter(([each]) => each !== key)));
			expect([...after.values()].every((style) => style.length > 0)).toBe(true);
		},
	);

	it.each(["a", "b", "c", "d"])(
		"leaves a source Mermaid reads, every line kept in its own style, when box %s goes with its lines",
		async (id) => {
			const before = await stylesOf(SOURCE);
			const done = await made(SOURCE, (model) => ({ kind: "delete-box", model, id }));

			if ("refused" in done) {
				throw new Error(done.refused);
			}

			const after = await stylesOf(done.after);

			expect(after).toEqual(
				new Map(
					[...before].filter(([key]) => !key.startsWith(`${id}->`) && !key.includes(`->${id}#`)),
				),
			);
		},
	);
});

// ---------------------------------------------------------------------------------------------
// Every layout edit on every flowchart of the corpus, read back by Mermaid.
// ---------------------------------------------------------------------------------------------

const CORPUS = join(import.meta.dirname, "diagram-corpus");

/** The corpus's flowcharts: each file whose first statement, past its front matter, is `flowchart`. */
const FLOWCHARTS = readdirSync(CORPUS)
	.filter((name) => name.endsWith(".mmd"))
	.filter((name) =>
		/^flowchart/.test(withoutPositions(corpus(name)).replace(/^---[\s\S]*?---\n/, "")),
	)
	.sort();

/** How long a test of the matrix may take: each reads a few hundred sources with Mermaid. */
const MATRIX = 180_000;

const SIDES: ReadonlyArray<Side> = ["T", "R", "B", "L"];

/** A line's sides, different for each of the first sixteen. */
const joinsAt = (index: number): Joins => ({
	from: SIDES[index % 4] ?? "T",
	to: SIDES[Math.floor(index / 4) % 4] ?? "T",
});

/** A source with every line's sides pinned, each its own, as the canvas leaves one it has drawn. */
const pinned = async (source: string): Promise<string> => {
	const model = await canvasOf(source);

	return applyChanges(
		source,
		layoutChanges(source, {
			sides: new Map(model.arrows.map((arrow, index) => [sidesKey(arrow), joinsAt(index)])),
		}),
	);
};

/** The lines of the Mermaid a change rewrites or takes away (the front matter left out): a line only added to is none. */
const touchedBody = (source: string, changes: ReadonlyArray<Change>): Array<string> => {
	const lines: Array<{ text: string; from: number; to: number }> = [];
	let from = 0;

	for (const text of source.split("\n")) {
		lines.push({ text, from, to: from + text.length });
		from += text.length + 1;
	}

	const close =
		lines[0]?.text === "---" ? lines.findIndex((line, at) => at > 0 && line.text === "---") : -1;

	const hit = (line: { readonly from: number; readonly to: number }) =>
		changes.some((change) => {
			if (change.from === change.to) {
				return change.from > line.from && change.from < line.to;
			}

			const start = Math.max(change.from, line.from);
			const end = Math.min(change.to, line.to + 1);

			return start < end && (start < line.to || line.from === line.to);
		});

	return lines.flatMap((line, at) => (at > close && hit(line) ? [line.text.trim()] : []));
};

/** A shape by the outline it names, so a reader's alias and the writer's name compare the same. */
const outlined = (model: CanvasModel): CanvasModel => ({
	...model,
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
	boxes: model.boxes.map((box) => ({ ...box, shape: outlineOf(box.shape)?.id ?? box.shape })),
});

interface Checked {
	readonly after: string;
	readonly model: CanvasModel;
	readonly touched: ReadonlyArray<string>;
}

/**
 * An edit made on a source and held to Mermaid's reading of the result: Mermaid reads it; its model
 * is the one `edited` works out; each line keeps its linkStyle and each box its classes; and each
 * line the edit keeps keeps its pinned sides, under the key it has after the edit, with no sides
 * line left naming a line the diagram doesn't have.
 */
const check = async (
	source: string,
	make: (model: CanvasModel) => CanvasEdit,
): Promise<Checked> => {
	const model = await canvasOf(source);
	const map = await statementMap(source, model.type);
	const before = { source, map, model };
	const edit = make(model);
	const done = patch(source, map, edit);

	if ("refused" in done) {
		throw new Error(`Refused: ${done.refused}\n${source}`);
	}

	const after = applyChanges(source, done.changes);
	const now = await canvasOf(after);
	const expected = edited(before, edit);

	expect(
		expected.family === "canvas" && sameDiagram(outlined(now), outlined(expected)),
		`Mermaid reads what the edit means:\n${after}`,
	).toBe(true);
	expect(await stylesLost(before, edit, after), `each line's linkStyle kept:\n${after}`).toEqual(
		[],
	);
	expect(await looksLost(before, edit, after), `each box's look kept:\n${after}`).toEqual([]);

	// Each arrow carries its pin through `edited`, as `stylesLost` carries its style.
	const was = layoutOf(source).sides;
	const moved = edit.kind === "reconnect" ? edit : undefined;

	const carried = edited(before, {
		...edit,
		model: {
			...model,
			arrows: model.arrows.map((arrow) => ({
				...arrow,
				pin:
					moved !== undefined && sidesKey(arrow) === sidesKey(moved.arrow)
						? moved.sides
						: was.get(sidesKey(arrow)),
			})),
		},
	});

	const sides = layoutOf(after).sides;

	if (carried.family === "canvas") {
		for (const arrow of carried.arrows) {
			const pin = "pin" in arrow ? arrow.pin : undefined;

			if (pin !== undefined) {
				expect(sides.get(sidesKey(arrow)), `${sidesKey(arrow)}'s sides:\n${after}`).toEqual(pin);
			}
		}
	}

	const keys = new Set(now.arrows.map(sidesKey));

	expect(
		[...sides.keys()].filter((key) => !keys.has(key)),
		`no sides line for no line:\n${after}`,
	).toEqual([]);

	return { after, model: now, touched: touchedBody(source, done.changes) };
};

/** Whether a line of the source names a box: as an id, a word of its own. */
const names = (line: string, id: string): boolean =>
	new RegExp(
		String.raw`(^|[^\w.-])${id.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}($|[^\w-])`,
	).test(line);

describe.each(FLOWCHARTS)("the layout edits on %s", (name) => {
	const SOURCE = corpus(name);

	it(
		"draws a new line with its sides pinned, a loop and a line to a group among them, touching no line",
		async () => {
			const source = await pinned(SOURCE);
			const model = await canvasOf(source);
			const [first] = model.boxes;
			const last = model.boxes.at(-1);

			if (first === undefined || last === undefined) {
				throw new Error("No boxes.");
			}

			const ends: Array<readonly [string, string]> = [
				[first.id, last.id],
				[first.id, first.id],
				...model.groups.slice(0, 1).map((group) => [first.id, group.id] as const),
				...model.groups.slice(0, 1).map((group) => [group.id, group.id] as const),
			];

			for (const [from, to] of ends) {
				const sides: Joins = { from: "B", to: "T" };
				const nth = model.arrows.filter((each) => each.from === from && each.to === to).length;

				const done = await check(source, (each) => ({
					kind: "connect",
					model: each,
					arrow: { from, to, stroke: "normal", kind: "arrow_point" },
					sides,
				}));

				expect(done.touched).toEqual([]);
				expect(layoutOf(done.after).sides.get(sidesKey({ from, to, nth }))).toEqual(sides);
			}
		},
		MATRIX,
	);

	it(
		"moves each line's end, its new sides pinned and the lines between its old and new ends keyed anew",
		async () => {
			const source = await pinned(SOURCE);
			const model = await canvasOf(source);

			for (const { from, to: end, nth } of model.arrows) {
				const arrow = { from, to: end, nth };
				const to = model.boxes.find((box) => box.id !== arrow.to && box.id !== arrow.from)?.id;

				if (to === undefined) {
					continue;
				}

				const done = await check(source, (each) => ({
					kind: "reconnect",
					model: each,
					arrow,
					from: arrow.from,
					to,
					sides: { from: "L", to: "R" },
				}));

				for (const line of done.touched) {
					expect(
						names(line, arrow.from) ||
							names(line, arrow.to) ||
							names(line, to) ||
							/^linkStyle\s/.test(line),
						`${line} has nothing to do with ${sidesKey(arrow)}`,
					).toBe(true);
				}
			}
		},
		MATRIX,
	);

	it(
		"deletes each line: Mermaid reads the rest, each in its style, its sides kept under its new key",
		async () => {
			const source = await pinned(SOURCE);
			const model = await canvasOf(source);

			for (const { from, to, nth } of model.arrows) {
				const arrow = { from, to, nth };
				const done = await check(source, (each) => ({ kind: "delete-arrow", model: each, arrow }));

				for (const line of done.touched) {
					expect(
						names(line, arrow.from) || names(line, arrow.to) || /^linkStyle\s/.test(line),
						`${line} has nothing to do with ${sidesKey(arrow)}`,
					).toBe(true);
				}
			}
		},
		MATRIX,
	);

	it(
		"deletes each box with its lines, its place and every sides line that names it",
		async () => {
			const source = await pinned(SOURCE);
			const model = await canvasOf(source);

			const drawn = new Map(
				model.boxes.map((box, at): [string, DiagramPosition] => [box.id, { x: at * 100, y: 0 }]),
			);

			const placed = applyChanges(source, layoutChanges(source, { at: drawn }));

			for (const box of model.boxes) {
				const done = await check(placed, (each) => ({
					kind: "delete-box",
					model: each,
					id: box.id,
				}));

				expect(diagramPositions(done.after).has(box.id)).toBe(false);
				expect([...layoutOf(done.after).sides.keys()].filter((key) => names(key, box.id))).toEqual(
					[],
				);

				for (const line of done.touched) {
					expect(
						names(line, box.id) ||
							/^linkStyle\s/.test(line) ||
							model.arrows.some(
								(arrow) =>
									(arrow.from === box.id || arrow.to === box.id) &&
									(names(line, arrow.from) || names(line, arrow.to)),
							),
						`${line} has nothing to do with ${box.id}`,
					).toBe(true);
				}
			}
		},
		MATRIX,
	);

	it(
		"moves a box with the sides of its lines pinned, touching no line of the Mermaid",
		async () => {
			const model = await canvasOf(SOURCE);
			const [box] = model.boxes;

			if (box === undefined) {
				throw new Error("No boxes.");
			}

			const touching = model.arrows.filter((arrow) => arrow.from === box.id || arrow.to === box.id);
			const sides = new Map(touching.map((arrow, index) => [sidesKey(arrow), joinsAt(index + 5)]));

			const done = await check(SOURCE, (each) => ({
				kind: "move-boxes",
				model: each,
				moved: new Map([[box.id, { x: 40, y: 60 }]]),
				sides,
			}));

			expect(done.touched).toEqual([]);
			expect(diagramPositions(done.after).get(box.id)).toEqual({ x: 40, y: 60 });
			expect(layoutOf(done.after).sides).toEqual(sides);
		},
		MATRIX,
	);

	it(
		"resizes each box, its place and size in its line, touching no line of the Mermaid",
		async () => {
			const model = await canvasOf(SOURCE);
			let source = SOURCE;

			for (const [index, box] of model.boxes.entries()) {
				const at = { x: index * 30, y: 12 };
				const size = { width: 180 + index, height: 64 };

				const done = await check(source, (each) => ({
					kind: "resize-box",
					model: each,
					id: box.id,
					at,
					size,
				}));

				expect(done.touched).toEqual([]);
				expect(diagramPositions(done.after).get(box.id)).toEqual(at);
				expect(layoutOf(done.after).sizes.get(box.id)).toEqual(size);
				source = done.after;
			}

			// A move keeps each size.
			const [first] = model.boxes;

			if (first !== undefined) {
				const done = await check(source, (each) => ({
					kind: "move-boxes",
					model: each,
					moved: new Map([[first.id, { x: 500, y: 500 }]]),
				}));

				expect(layoutOf(done.after).sizes).toEqual(layoutOf(source).sizes);
			}
		},
		MATRIX,
	);

	it(
		"draws a box in each outline offered, its id, label, classes and properties kept",
		async () => {
			const model = await canvasOf(SOURCE);
			const [first] = model.boxes;

			if (first === undefined) {
				throw new Error("No boxes.");
			}

			for (const outline of OFFERED) {
				for (const box of outline === OFFERED[0] || outline.id === "doc" ? model.boxes : [first]) {
					if (outlineOf(box.shape)?.id === outline.id) {
						continue;
					}

					const done = await check(SOURCE, (each) => ({
						kind: "reshape-box",
						model: each,
						id: box.id,
						outline: outline.id,
					}));

					const now = done.model.boxes.find((each) => each.id === box.id);

					expect(
						outlineOf(now?.shape ?? "")?.id,
						`${box.id} as ${outline.id}:\n${done.after}`,
					).toBe(outline.id);

					for (const line of done.touched) {
						expect(names(line, box.id), `${line} doesn't name ${box.id}`).toBe(true);
					}
				}
			}
		},
		MATRIX,
	);
});

/** Why a box's outline change is refused, or "" where it is made. */
const refusal = async (source: string, id: string, outline: string): Promise<string> => {
	const done = await made(source, (model) => ({ kind: "reshape-box", model, id, outline }));

	return "refused" in done ? done.refused : "";
};

describe("a box's outline", () => {
	it.each([
		[
			"a bracket form to another, the label as written",
			'flowchart LR\n  a["Say #quot;hi#quot;"]:::hot --> b\n  classDef hot fill:#f96\n',
			"diam",
			'  a{"Say #quot;hi#quot;"}:::hot --> b',
		],
		[
			"a bracket form to a named one",
			"flowchart LR\n  a[Ingest] --> b\n",
			"doc",
			'  a@{ shape: doc, label: "Ingest" } --> b',
		],
		[
			"a named one to a bracket form",
			'flowchart LR\n  a@{ shape: doc, label: "Ingest" } --> b\n',
			"cyl",
			'  a[("Ingest")] --> b',
		],
		[
			"a named one to another, its other properties kept",
			'flowchart LR\n  a@{ shape: doc, label: "Ingest", w: 120 } --> b\n',
			"rect",
			'  a@{ shape: rect, label: "Ingest", w: 120 } --> b',
		],
		["a bare box", "flowchart LR\n  a --> b\n", "hex", '  a{{"a"}} --> b'],
		[
			"the mention that gives it its outline, the last",
			"flowchart LR\n  a --> b\n  a[A]\n  a --> c\n",
			"circle",
			"  a((A))",
		],
		[
			"a box with a class to a named one, the class kept where it is and the outline on a line of its own",
			"flowchart LR\n  a[Ingest]:::hot --> b\n  classDef hot fill:#f96\n",
			"doc",
			'  a@{ shape: doc, label: "Ingest" }',
		],
	])("changes %s", async (_name, source, outline, line) => {
		const done = await check(source, (model) => ({ kind: "reshape-box", model, id: "a", outline }));

		expect(done.after.split("\n")).toContain(line);
	});

	it.each([
		[
			"a key in quotes kept with its value",
			'  a@{ shape: doc, label: "Ingest", "assigned": "Ann" } --> b',
			"cyl",
			'  a@{ shape: cyl, label: "Ingest", "assigned": "Ann" } --> b',
		],
		[
			"a shape and a label with their keys in quotes",
			'  a@{ "shape": doc, "label": "Ingest" } --> b',
			"cyl",
			'  a[("Ingest")] --> b',
		],
		[
			"a shape whose key is in quotes, and nothing between it and its value",
			'  a@{ "shape":"doc", label: "Ingest", w: 120 } --> b',
			"rect",
			'  a@{ "shape":rect, label: "Ingest", w: 120 } --> b',
		],
		[
			"another value that says shape and label",
			'  a@{ ticket: "shape: x, label: y", label: "Ingest", shape: doc } --> b',
			"cyl",
			'  a@{ ticket: "shape: x, label: y", label: "Ingest", shape: cyl } --> b',
		],
		[
			"a label with an apostrophe and no quotes",
			"  a@{ shape: doc, label: Don't wait } --> b",
			"cyl",
			'  a[("Don\'t wait")] --> b',
		],
		[
			"a label in single quotes with one of its own",
			"  a@{ shape: doc, label: 'It''s here, label: and there' } --> b",
			"cyl",
			'  a[("It\'s here, label: and there")] --> b',
		],
	])("changes in an @{ … } with %s", async (_name, line, outline, wanted) => {
		const done = await check(`flowchart LR\n${line}\n`, (model) => ({
			kind: "reshape-box",
			model,
			id: "a",
			outline,
		}));

		expect(done.after).toBe(`flowchart LR\n${wanted}\n`);
	});

	it.each([
		[
			"past another value that says label",
			['  a@{ ticket: "see label: old", label: "Ingest" }'],
			['  a@{ ticket: "see label: old", label: "Read" }'],
		],
		[
			"past a list that says label",
			["  a@{ tickets: [one, label: two], label: Ingest }"],
			['  a@{ tickets: [one, label: two], label: "Read" }'],
		],
		["with its key in quotes", ['  a@{ "label": "Ingest" }'], ['  a@{ "label": "Read" }']],
		[
			"where none is given but another value says one",
			['  a@{ ticket: "label: old" }'],
			['  a@{ ticket: "label: old", label: "Read" }'],
		],
	])("writes a label in an @{ … } %s", async (_name, lines, wanted) => {
		const done = await check(`flowchart LR\n${lines.join("\n")}\n`, (model) => ({
			kind: "rename-box",
			model,
			id: "a",
			name: "Read",
		}));

		expect(done.after).toBe(`flowchart LR\n${wanted.join("\n")}\n`);
	});

	it("is refused for another type, an outline Mermaid has none of, and the outline the box has", async () => {
		expect(
			await refusal(
				corpus("classDiagram.mmd"),
				(await canvasOf(corpus("classDiagram.mmd"))).boxes[0]?.id ?? "",
				"diam",
			),
		).toMatch(/keeps its outline/);
		expect(await refusal("flowchart LR\n  a --> b\n", "a", "blob")).toBe(
			"A flowchart has no outline blob.",
		);
		expect(await refusal("flowchart LR\n  a{A} --> b\n", "a", "diam")).toBe(
			"A is a diamond already.",
		);
	});
});

describe("the sides lines a line's edit keys anew", () => {
	const SOURCE = [
		"---",
		"positions:",
		'  "a->b#0": [right, left]',
		'  "a->b#1": [bottom, top]',
		'  "a->b#2": [top, top]',
		"---",
		"flowchart LR",
		"  a --> b",
		"  a -.-> b",
		"  a ==> b",
		"",
	].join("\n");

	it("shift down past a deleted line, whose own goes", async () => {
		const done = await check(SOURCE, (model) => ({
			kind: "delete-arrow",
			model,
			arrow: { from: "a", to: "b", nth: 1 },
		}));

		expect(done.after.split("---")[1]).toBe(
			'\npositions:\n  "a->b#0": [right, left]\n  "a->b#1": [top, top]\n',
		);
	});

	it("shift down past a line moved away, which gets its own at its new ends", async () => {
		const done = await check(SOURCE, (model) => ({
			kind: "reconnect",
			model,
			arrow: { from: "a", to: "b", nth: 0 },
			from: "b",
			to: "a",
			sides: { from: "L", to: "B" },
		}));

		expect(layoutOf(done.after).sides).toEqual(
			new Map([
				["a->b#0", { from: "B", to: "T" }],
				["a->b#1", { from: "T", to: "T" }],
				["b->a#0", { from: "L", to: "B" }],
			]),
		);
	});
});
