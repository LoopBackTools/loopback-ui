import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Predicate } from "effect";
import { describe, expect, it } from "vitest";
import { read } from "../src/diagram/mermaid.ts";
import { sameDiagram } from "../src/diagram/model.ts";
import type {
	ChartModel,
	DiagramModel,
	GanttModel,
	GanttTask,
	SequenceModel,
	SequenceRow,
} from "../src/diagram/model.ts";
import { statementMap, statementsOf } from "../src/diagram/statements.ts";
import type { Part, Statement } from "../src/diagram/statements.ts";
import {
	editStatement as editChart,
	writeStatement as writeChart,
} from "../src/diagram/write/charts.ts";
import type { ChartDeclared } from "../src/diagram/write/charts.ts";
import {
	editStatement as editTaskStatement,
	writeStatement as writeGantt,
} from "../src/diagram/write/gantt.ts";
import type { GanttDeclared } from "../src/diagram/write/gantt.ts";
import { decoded, Unwritable } from "../src/diagram/write/list-text.ts";
import {
	editStatement as editSequence,
	writeStatement as writeSequence,
} from "../src/diagram/write/sequence.ts";
import type { SequenceColumn, SequenceDeclared } from "../src/diagram/write/sequence.ts";

const folder = join(import.meta.dirname, "diagram-corpus");

const corpus = readdirSync(folder)
	.filter((name) => name.endsWith(".mmd"))
	.sort()
	.map((name) => [name, readFileSync(join(folder, name), "utf8")] as const);

const source = (name: string): string => {
	const found = corpus.find(([file]) => file === name);

	if (found === undefined) {
		throw new Error(`No ${name} in the corpus.`);
	}

	return found[1];
};

const modelOf = async (text: string): Promise<DiagramModel> => {
	const answer = await read(text);

	if (!answer.ok) {
		throw new Error(`Mermaid refused it: ${answer.message}\n${text}`);
	}

	return answer.value;
};

const sequenceOf = async (text: string): Promise<SequenceModel> => {
	const model = await modelOf(text);

	if (model.family !== "sequence") {
		throw new Error(`A ${model.family} model.`);
	}

	return model;
};

const ganttOf = async (text: string): Promise<GanttModel> => {
	const model = await modelOf(text);

	if (model.family !== "gantt") {
		throw new Error(`A ${model.family} model.`);
	}

	return model;
};

const chartOf = async (text: string): Promise<ChartModel> => {
	const model = await modelOf(text);

	if (model.family !== "chart") {
		throw new Error(`A ${model.family} model.`);
	}

	return model;
};

const tasksOf = (model: GanttModel): ReadonlyArray<GanttTask> =>
	model.sections.flatMap((section) => section.tasks);

/** The type a model's statements are cut for. */
const typeOf = (model: DiagramModel): string =>
	model.family === "chart" || model.family === "source" ? model.type : model.family;

/** What a model's part is, in the form its family's writer takes. */
type Listed =
	| { readonly family: "sequence"; readonly declared: SequenceDeclared }
	| { readonly family: "gantt"; readonly declared: GanttDeclared }
	| { readonly family: "chart"; readonly declared: ChartDeclared };

const sequenceDeclared = (model: SequenceModel, part: Part): SequenceDeclared | undefined => {
	if (part.kind === "row") {
		return model.rows[part.nth];
	}

	const column =
		part.kind === "column" ? model.columns.find((each) => each.id === part.id) : undefined;

	return column === undefined ? undefined : { kind: "column", column };
};

const declaredOf = (model: DiagramModel, part: Part): ReadonlyArray<Listed> => {
	if (model.family === "sequence") {
		const declared = sequenceDeclared(model, part);

		return declared === undefined ? [] : [{ family: "sequence", declared }];
	}

	if (model.family === "gantt" && part.kind === "task") {
		const task = tasksOf(model).find((each) => each.id === part.id);

		return task === undefined
			? []
			: [{ family: "gantt", declared: { kind: "task", task, dateFormat: model.dateFormat } }];
	}

	if (model.family === "chart" && part.kind === "row") {
		const row = model.rows[part.nth];

		return row === undefined
			? []
			: [
					{
						family: "chart",
						declared: { kind: "row", type: model.type, columns: model.columns, row },
					},
				];
	}

	return [];
};

const write = (listed: Listed, indent: string): string => {
	switch (listed.family) {
		case "sequence":
			return writeSequence(listed.declared, indent);
		case "gantt":
			return writeGantt(listed.declared, indent);
		case "chart":
			return writeChart(listed.declared, indent);
	}
};

/** The statement's own line and indent in a source. */
const placed = (text: string, statement: Statement) => {
	const start = text.lastIndexOf("\n", statement.from - 1) + 1;
	const prefix = text.slice(start, statement.from);
	const indented = prefix.trim() === "";

	return {
		from: indented ? start : statement.from,
		indent: indented ? prefix : "",
		to: statement.to,
	};
};

const replaced = (
	text: string,
	statement: Statement,
	by: (old: string, indent: string) => string,
): string => {
	const at = placed(text, statement);

	return text.slice(0, at.from) + by(text.slice(at.from, at.to), at.indent) + text.slice(at.to);
};

const lists = (
	await Promise.all(
		corpus.map(async ([name, text]) => {
			const answer = await read(text);

			return { name, text, model: answer.ok ? answer.value : undefined };
		}),
	)
).flatMap((each) =>
	each.model !== undefined && ["sequence", "gantt", "chart"].includes(each.model.family)
		? [{ name: each.name, text: each.text, model: each.model }]
		: [],
);

describe("rule 3: a statement's writer, put in its source in place of the statement", () => {
	it("finds the list sources of the corpus", () => {
		expect(lists.map((each) => each.name)).toEqual(
			expect.arrayContaining([
				"agent-gantt.mmd",
				"agent-pie.mmd",
				"agent-sequence.mmd",
				"agent-xychart.mmd",
				"gantt.mmd",
				"journey.mmd",
				"packet.mmd",
				"pie.mmd",
				"quadrantChart.mmd",
				"radar.mmd",
				"sankey.mmd",
				"sequence.mmd",
				"treemap.mmd",
				"venn.mmd",
				"wardley.mmd",
				"xychart.mmd",
			]),
		);
	});

	for (const { name, text, model } of lists) {
		it(`${name}: each statement printed from what it declares, Mermaid reads the same diagram`, async () => {
			const map = await statementMap(text, typeOf(model));
			let made = text;
			let printed = 0;

			// From the last statement back, so earlier offsets stay true.
			for (const statement of [...map.statements].reverse()) {
				const declared = statement.declares.flatMap((part) => declaredOf(model, part));

				if (declared.length === 0) {
					continue;
				}

				made = replaced(made, statement, (_, indent) =>
					declared.map((each) => write(each, indent)).join("\n"),
				);

				printed += 1;
			}

			expect(printed).toBeGreaterThan(0);
			expect(sameDiagram(await modelOf(made), model)).toBe(true);
		});
	}
});

const ARROWS = [
	"->>",
	"-->>",
	"-x",
	"--x",
	"->",
	"-->",
	"-)",
	"--)",
	"<<->>",
	"<<-->>",
	"-|\\",
	"-|/",
	String.raw`-\\`,
	"-//",
	"/|-",
	String.raw`\|-`,
	"//-",
	String.raw`\\-`,
	"--|\\",
	"--|/",
	String.raw`--\\`,
	"--//",
	"/|--",
	String.raw`\|--`,
	"//--",
	String.raw`\\--`,
	"()->>",
	"->>()",
	"()->>()",
	"()-->>()",
];

/** The rows of a model with their texts decoded, so a text that went through an entity compares with what was given. */
const plain = (rows: ReadonlyArray<SequenceRow>) =>
	rows.map((row) => ("text" in row ? { ...row, text: decoded(row.text) } : row));

const rowAt = (model: SequenceModel, from: string, text: string): number =>
	model.rows.findIndex((row) => row.kind === "message" && row.from === from && row.text === text);

const asMessage = (declared: SequenceDeclared) => {
	if (declared.kind !== "message") {
		throw new Error(`A ${declared.kind}, not a message.`);
	}

	return declared;
};

const asNote = (declared: SequenceDeclared) => {
	if (declared.kind !== "note") {
		throw new Error(`A ${declared.kind}, not a note.`);
	}

	return declared;
};

const asOpen = (declared: SequenceDeclared) => {
	if (declared.kind !== "open") {
		throw new Error(`A ${declared.kind}, not a block's opening.`);
	}

	return declared;
};

const asDivider = (declared: SequenceDeclared) => {
	if (declared.kind !== "divider") {
		throw new Error(`A ${declared.kind}, not a divider.`);
	}

	return declared;
};

const asColumn = (declared: SequenceDeclared): SequenceColumn => {
	if (declared.kind !== "column") {
		throw new Error(`A ${declared.kind}, not a participant.`);
	}

	return declared.column;
};

const task = (
	more: Partial<GanttTask> & Pick<GanttTask, "id" | "name" | "start" | "end">,
): GanttTask => ({
	tags: [],
	...more,
});

/** What Mermaid reads of the new tasks, compared with what they declare. */
const readBack = async (text: string, declared: ReadonlyArray<GanttTask>) => {
	const model = await ganttOf(text);

	return declared.map((each) => tasksOf(model).find((found) => found.id === each.id));
};

const appended = (text: string, lines: ReadonlyArray<string>): string =>
	`${text.replace(/\s*$/, "\n")}${lines.join("\n")}\n`;

describe("rules 1 and 3: sequence statements for new parts", () => {
	const base = source("sequence.mmd");

	it("prints a message with each arrow, central connections included", async () => {
		const before = await sequenceOf(base);

		const rows = ARROWS.map((arrow): SequenceRow => ({
			kind: "message",
			from: "S",
			to: "W",
			text: `via ${arrow}`,
			arrow,
		}));

		const after = await sequenceOf(
			appended(
				base,
				rows.map((row) => writeSequence(row, "  ")),
			),
		);

		expect(plain(after.rows)).toEqual([...before.rows, ...rows]);
	});

	it("prints notes in each place, over one participant and over two", async () => {
		const before = await sequenceOf(base);

		const rows: ReadonlyArray<SequenceRow> = [
			{ kind: "note", over: ["S"], placement: "left of", text: "left" },
			{ kind: "note", over: ["W"], placement: "right of", text: "right" },
			{ kind: "note", over: ["S"], placement: "over", text: "over one" },
			{ kind: "note", over: ["S", "L"], placement: "over", text: "over two: a, b" },
		];

		const after = await sequenceOf(
			appended(
				base,
				rows.map((row) => writeSequence(row, "  ")),
			),
		);

		expect(plain(after.rows)).toEqual([...before.rows, ...rows]);
	});

	it("prints every block, opened, divided and closed, nested, with and without text", async () => {
		const before = await sequenceOf(base);

		const message: SequenceRow = { kind: "message", from: "S", to: "W", text: "m", arrow: "->>" };

		const rows: ReadonlyArray<SequenceRow> = [
			{ kind: "open", block: "alt", text: "first" },
			message,
			{ kind: "divider", block: "alt", text: "second" },
			{ kind: "open", block: "loop", text: "" },
			message,
			{ kind: "close", block: "loop" },
			{ kind: "divider", block: "alt", text: "" },
			message,
			{ kind: "close", block: "alt" },
			{ kind: "open", block: "opt", text: "maybe" },
			message,
			{ kind: "close", block: "opt" },
			{ kind: "open", block: "par", text: "one" },
			message,
			{ kind: "divider", block: "par", text: "two" },
			message,
			{ kind: "close", block: "par" },
			{ kind: "open", block: "par_over", text: "over" },
			message,
			{ kind: "divider", block: "par_over", text: "and" },
			message,
			{ kind: "close", block: "par_over" },
			{ kind: "open", block: "critical", text: "must" },
			message,
			{ kind: "divider", block: "critical", text: "else this" },
			message,
			{ kind: "close", block: "critical" },
			{ kind: "open", block: "break", text: "stop" },
			message,
			{ kind: "close", block: "break" },
			{ kind: "open", block: "rect", text: "rgb(200, 220, 255)" },
			message,
			{ kind: "close", block: "rect" },
		];

		const lines: Array<string> = [];
		let depth = 1;

		for (const row of rows) {
			depth -= row.kind === "close" || row.kind === "divider" ? 1 : 0;
			lines.push(writeSequence(row, "  ".repeat(depth)));
			depth += row.kind === "open" || row.kind === "divider" ? 1 : 0;
		}

		const after = await sequenceOf(appended(base, lines));

		expect(plain(after.rows)).toEqual([...before.rows, ...rows]);
	});

	it("prints a participant with an alias, an actor, a database, and an id with a space", async () => {
		const columns: ReadonlyArray<SequenceColumn> = [
			{ id: "P", kind: "participant" },
			{ id: "Q", alias: "Quiet one", kind: "participant" },
			{ id: "Ann", alias: "Ann: the actor", kind: "actor" },
			{ id: "Db", alias: "Store", kind: "database" },
			{ id: "Q2", kind: "queue" },
		];

		const text = `sequenceDiagram\n${columns.map((column) => writeSequence({ kind: "column", column }, "  ")).join("\n")}\n`;

		expect((await sequenceOf(text)).columns).toEqual(columns);
	});

	it("keeps a text that has what Mermaid ends a line at: a semicolon, a hash, a line break", async () => {
		const rows: ReadonlyArray<SequenceRow> = [
			{ kind: "message", from: "S", to: "W", text: "a; b # c", arrow: "->>" },
			{ kind: "message", from: "S", to: "W", text: "line<br/>two", arrow: "->>" },
			{ kind: "note", over: ["S"], placement: "over", text: "x; y #1" },
			{ kind: "open", block: "alt", text: "p; q" },
			{ kind: "close", block: "alt" },
		];

		const text = `sequenceDiagram\n${rows.map((row) => writeSequence(row, "  ")).join("\n")}\n`;

		expect(plain((await sequenceOf(text)).rows)).toEqual(rows);
	});

	it("refuses a message with no text, which Mermaid refuses to read", () => {
		expect(() =>
			writeSequence({ kind: "message", from: "S", to: "W", text: "", arrow: "->>" }, "  "),
		).toThrow(Unwritable);
	});
});

describe("rules 1 and 3: gantt statements for new parts", () => {
	const base = source("gantt.mmd");

	it("prints a task with a date start and a duration, an `after` start, an end date and tags", async () => {
		const tasks = [
			task({
				id: "n1",
				name: "Date and duration",
				start: "2026-12-10",
				end: "2026-12-12",
				duration: "2d",
			}),
			task({
				id: "n2",
				name: "After, with tags",
				start: "2026-12-12",
				end: "2026-12-15",
				startsAfter: "n1",
				duration: "3d",
				tags: ["done", "active"],
			}),
			task({ id: "n3", name: "End date", start: "2026-12-20", end: "2026-12-25", tags: ["crit"] }),
			task({
				id: "n4",
				name: "Milestone",
				start: "2026-12-25",
				end: "2026-12-25",
				startsAfter: "n3",
				duration: "0d",
				tags: ["milestone"],
			}),
		];

		const lines = tasks.map((each) =>
			writeGantt({ kind: "task", task: each, dateFormat: "YYYY-MM-DD" }, "  "),
		);

		expect(await readBack(appended(base, lines), tasks)).toEqual(tasks);
	});

	it("prints a section heading, and the task under it", async () => {
		const each = task({
			id: "n1",
			name: "Under",
			start: "2026-12-10",
			end: "2026-12-11",
			duration: "1d",
		});

		const after = await ganttOf(
			appended(base, [
				writeGantt({ kind: "section", name: "Later; maybe" }, "  "),
				writeGantt({ kind: "task", task: each, dateFormat: "YYYY-MM-DD" }, "  "),
			]),
		);

		expect(after.sections.map((section) => decoded(section.name))).toEqual([
			"Server",
			"UI",
			"Later; maybe",
		]);
		expect(after.sections.at(-1)?.tasks).toEqual([each]);
	});

	for (const [format, start, end, startText, endText] of [
		["DD/MM/YYYY", "2026-12-10", "2026-12-20", "10/12/2026", "20/12/2026"],
		[
			"YYYY-MM-DD HH:mm",
			"2026-12-10T09:30",
			"2026-12-10T17:45",
			"2026-12-10 09:30",
			"2026-12-10 17:45",
		],
		["DD-MMM-YYYY", "2026-12-10", "2026-12-20", "10-Dec-2026", "20-Dec-2026"],
		["MM/DD/YY", "2026-12-10", "2026-12-20", "12/10/26", "12/20/26"],
	] as const) {
		it(`prints its dates in the source's dateFormat ${format}`, async () => {
			const each = task({ id: "f1", name: "Formatted", start, end });
			const line = writeGantt({ kind: "task", task: each, dateFormat: format }, "  ");

			expect(line).toBe(`  Formatted :f1, ${startText}, ${endText}`);

			const model = await ganttOf(`gantt\n  dateFormat ${format}\n${line}\n`);

			expect(tasksOf(model)).toEqual([each]);
		});
	}

	it("prints a duration as a duration", async () => {
		const each = task({
			id: "d1",
			name: "Two days",
			start: "2026-12-10",
			end: "2026-12-12",
			duration: "2d",
		});

		expect(writeGantt({ kind: "task", task: each, dateFormat: "YYYY-MM-DD" }, "")).toBe(
			"Two days :d1, 2026-12-10, 2d",
		);
	});

	it("refuses a date in a format it can't print, and a name with a colon", () => {
		const each = task({ id: "x", name: "X", start: "2026-12-10", end: "2026-12-11" });

		expect(() => writeGantt({ kind: "task", task: each, dateFormat: "X" }, "")).toThrow(Unwritable);

		expect(() =>
			writeGantt({ kind: "task", task: { ...each, name: "a: b" }, dateFormat: "YYYY-MM-DD" }, ""),
		).toThrow(Unwritable);
	});
});

type Row = ChartModel["rows"][number];

describe("rules 1 and 3: chart statements for new rows", () => {
	const cases: ReadonlyArray<readonly [string, string, ReadonlyArray<Row>, string]> = [
		["pie", "pie.mmd", [{ label: "New: one, (two) #1", values: [7.5] }], "  "],
		[
			"xychart",
			"xychart.mmd",
			[
				{ label: "Extra, (x)", values: ["line", 1, 2.5, -3] },
				{ label: "", values: ["bar", 4, 5, 6] },
			],
			"  ",
		],
		["quadrantChart", "quadrantChart.mmd", [{ label: "Campaign: C, (x)", values: [0.2, 1] }], "  "],
		["sankey", "sankey.mmd", [{ label: "Dead, letters", values: ['To "q" x', 3] }], ""],
		["radar", "radar.mmd", [{ label: "Plan: C (x)", values: [2, 2, 2] }], "  "],
		["treemap", "treemap.mmd", [{ label: "Other / New: leaf, (x)", values: [12.5] }], "    "],
		[
			"packet",
			"packet.mmd",
			[
				{ label: "Flags: (x)", values: [64, 64] },
				{ label: "Pad", values: [65, 80] },
			],
			"  ",
		],
		[
			"journey",
			"journey.mmd",
			[
				{ label: "Pay it", values: [4, "Customer, Stripe", "Checkout"] },
				{ label: "Alone", values: [1, "", "Checkout"] },
			],
			"    ",
		],
		[
			"venn",
			"venn.mmd",
			[
				{ label: "C", values: [5, "Third: (x)"] },
				{ label: "A,C", values: [2, ""] },
			],
			"  ",
		],
		[
			"wardley",
			"wardley.mmd",
			[
				{ label: "Billing: (x)", values: [1, 0] },
				{ label: "Small", values: [0.07, 0.013] },
			],
			"  ",
		],
	];

	for (const [type, file, rows, indent] of cases) {
		it(`${type}: a new row is read back as declared`, async () => {
			const before = await chartOf(source(file));

			const lines = rows.map((row) =>
				writeChart({ kind: "row", type, columns: before.columns, row }, indent),
			);

			const after = await chartOf(appended(source(file), lines));

			expect(
				after.rows.map((row) => ({
					label: decoded(row.label),
					values: row.values.map((value) => (Predicate.isString(value) ? decoded(value) : value)),
				})),
			).toEqual([...before.rows, ...rows]);
		});
	}

	it("refuses a label a quoted label can't hold", () => {
		expect(() =>
			writeChart(
				{ kind: "row", type: "pie", columns: ["value"], row: { label: 'say "hi"', values: [1] } },
				"",
			),
		).toThrow(Unwritable);
	});
});

/**
 * The span edits. A writer prints a whole statement only for a new part; an edit to a statement
 * that exists changes only the span it edits. Each case edits a part whose statement holds a
 * construct the model has no field for, and checks the statement's text but for that span, every
 * other line byte for byte, and that Mermaid still reads the construct and the edited value.
 */
describe("rule 3: an edit changes only the span it edits", () => {
	const SEQUENCE = [
		"sequenceDiagram",
		"  autonumber",
		"  box Purple Clients",
		"    participant U as User",
		"    participant B as Browser",
		"  end",
		"  participant W as webhooks",
		"  U->>+B: Pay",
		"  activate W",
		"  B->>W: POST /pay",
		"  Note right of W: validates",
		"  create participant N as Notifier",
		"  W-)N: told",
		"  alt ok",
		"    W->>B: 200",
		"  else bad",
		"    W-->>B: 500",
		"  end",
		"  deactivate W",
		"  B-->>-U: Done",
		"  destroy N",
		"  W-xN: bye",
		"",
	].join("\n");

	/** An edit of the statement that declares a sequence part: its new text, and the model Mermaid must read. */
	const edit = async (
		part: (model: SequenceModel) => Part,
		change: (was: SequenceDeclared) => SequenceDeclared,
	) => {
		const model = await sequenceOf(SEQUENCE);
		const map = await statementMap(SEQUENCE, "sequence");
		const target = part(model);
		const statement = statementsOf(map, target)[0];

		if (statement === undefined) {
			throw new Error("No statement declares the part.");
		}

		const was = sequenceDeclared(model, target);

		if (was === undefined) {
			throw new Error("No such part.");
		}

		const now = change(was);
		const at = placed(SEQUENCE, statement);
		const old = SEQUENCE.slice(at.from, at.to);
		const next = editSequence(old, was, now);

		if (next === null) {
			throw new Error(`No edit of ${old}.`);
		}

		const made = SEQUENCE.slice(0, at.from) + next + SEQUENCE.slice(at.to);

		const expected: SequenceModel =
			target.kind === "row" && now.kind !== "column"
				? { ...model, rows: model.rows.map((row, index) => (index === target.nth ? now : row)) }
				: now.kind === "column"
					? {
							...model,
							columns: model.columns.map((each) => (each.id === now.column.id ? now.column : each)),
						}
					: model;

		return { made, old, next, expected, statement };
	};

	const check = async (outcome: Awaited<ReturnType<typeof edit>>) => {
		const lines = SEQUENCE.split("\n");
		const after = outcome.made.split("\n");

		expect(after.length).toBe(lines.length);
		expect(after.filter((line, index) => line !== lines[index])).toEqual([outcome.next]);

		expect(sameDiagram(await modelOf(outcome.made), outcome.expected)).toBe(true);
	};

	it("keeps the `+` of an activation when a message's text changes", async () => {
		const outcome = await edit(
			(model) => ({ kind: "row", nth: rowAt(model, "U", "Pay") }),
			(was) => ({ ...asMessage(was), text: "Pay now" }),
		);

		expect(outcome.next).toBe("  U->>+B: Pay now");
		await check(outcome);
		expect(outcome.made).toContain("autonumber");
		expect(outcome.made).toContain("activate W");
		expect(outcome.made).toContain("deactivate W");
	});

	it("keeps the `+` when a message's end changes, and the `-` when its arrow does", async () => {
		const ends = await edit(
			(model) => ({ kind: "row", nth: rowAt(model, "U", "Pay") }),
			(was) => ({ ...asMessage(was), from: "W" }),
		);

		expect(ends.next).toBe("  W->>+B: Pay");
		await check(ends);

		const arrow = await edit(
			(model) => ({ kind: "row", nth: rowAt(model, "B", "Done") }),
			(was) => ({ ...asMessage(was), arrow: "->>", text: "Done!" }),
		);

		expect(arrow.next).toBe("  B->>-U: Done!");
		await check(arrow);
	});

	it("keeps a destroy and a create where the messages around them change", async () => {
		const outcome = await edit(
			(model) => ({ kind: "row", nth: rowAt(model, "W", "bye") }),
			(was) => ({ ...asMessage(was), text: "bye now" }),
		);

		expect(outcome.next).toBe("  W-xN: bye now");
		await check(outcome);
		expect(outcome.made).toContain("create participant N as Notifier");
		expect(outcome.made).toContain("destroy N");
	});

	it("keeps `create`, and a participant's box with its colour, when an alias changes", async () => {
		const created = await edit(
			() => ({ kind: "column", id: "N" }),
			(was) => ({
				kind: "column",
				column: { ...asColumn(was), alias: "Alerts" },
			}),
		);

		expect(created.next).toBe("  create participant N as Alerts");
		await check(created);

		const boxed = await edit(
			() => ({ kind: "column", id: "U" }),
			(was) => ({
				kind: "column",
				column: { ...asColumn(was), alias: "Customer" },
			}),
		);

		expect(boxed.next).toBe("    participant U as Customer");
		await check(boxed);
		expect(boxed.made).toContain("box Purple Clients");
	});

	it("changes a note's text and place, and a block's and divider's text, and nothing else", async () => {
		const note = await edit(
			(model) => ({ kind: "row", nth: model.rows.findIndex((row) => row.kind === "note") }),
			(was) => ({
				...asNote(was),
				placement: "over",
				over: ["W", "B"],
				text: "checked",
			}),
		);

		expect(note.next).toBe("  Note over W,B: checked");
		await check(note);

		const open = await edit(
			(model) => ({ kind: "row", nth: model.rows.findIndex((row) => row.kind === "open") }),
			(was) => ({ ...asOpen(was), text: "fine; really" }),
		);

		expect(open.next).toBe("  alt fine#59; really");
		expect(open.made.split("\n").filter((line) => line.includes("activate")).length).toBe(2);

		const divider = await edit(
			(model) => ({ kind: "row", nth: model.rows.findIndex((row) => row.kind === "divider") }),
			(was) => ({ ...asDivider(was), text: "failed" }),
		);

		expect(divider.next).toBe("  else failed");
		await check(divider);
	});

	it("refuses an edit of a statement that doesn't have the shape the declaration says", () => {
		expect(
			editSequence(
				"  A->>B: x",
				{ kind: "message", from: "B", to: "A", text: "x", arrow: "->>" },
				{ kind: "message", from: "B", to: "A", text: "y", arrow: "->>" },
			),
		).toBeNull();
	});

	const GANTT = [
		"gantt",
		"  dateFormat YYYY-MM-DD",
		"  excludes weekends",
		"  section Server",
		"  Contract            :done, s1, 2026-12-04, 2d",
		"  Server and agent    :active, s2, after s1, 3d",
		"  Release             :milestone, m1, after s2, 0d",
		"",
	].join("\n");

	const editTask = async (id: string, change: (was: GanttTask) => GanttTask) => {
		const model = await ganttOf(GANTT);
		const map = await statementMap(GANTT, "gantt");
		const statement = statementsOf(map, { kind: "task", id })[0];
		const was = tasksOf(model).find((each) => each.id === id);

		if (statement === undefined || was === undefined) {
			throw new Error(`No task ${id}.`);
		}

		const now = change(was);
		const at = placed(GANTT, statement);

		const next = editTaskStatement(
			GANTT.slice(at.from, at.to),
			{ kind: "task", task: was, dateFormat: model.dateFormat },
			{ kind: "task", task: now, dateFormat: model.dateFormat },
		);

		if (next === null) {
			throw new Error("No edit.");
		}

		const made = GANTT.slice(0, at.from) + next + GANTT.slice(at.to);
		const lines = GANTT.split("\n");

		expect(made.split("\n").filter((line, index) => line !== lines[index])).toEqual([next]);

		return { next, made, task: tasksOf(await ganttOf(made)).find((each) => each.id === id) };
	};

	it("moves a bar's start in its own statement, keeping the tags, the id, the padding and a duration", async () => {
		const moved = await editTask("s1", (was) => ({
			...was,
			start: "2026-12-07",
			end: "2026-12-09",
		}));

		expect(moved.next).toBe("  Contract            :done, s1, 2026-12-07, 2d");
		expect(moved.task?.start).toBe("2026-12-07");
		expect(moved.task?.duration).toBe("2d");
		expect(moved.made).toContain("excludes weekends");
	});

	it("changes a duration, an `after` start, an end date and a name, each by itself", async () => {
		const longer = await editTask("s2", (was) => ({ ...was, duration: "5d" }));

		expect(longer.next).toBe("  Server and agent    :active, s2, after s1, 5d");
		expect(longer.task?.duration).toBe("5d");

		const dated = await editTask("s2", (was) => {
			const { startsAfter: _, ...rest } = was;

			return { ...rest, start: "2026-12-10" };
		});

		expect(dated.next).toBe("  Server and agent    :active, s2, 2026-12-10, 3d");
		expect(dated.task?.start).toBe("2026-12-10");

		const ended = await editTask("s1", (was) => {
			const { duration: _, ...rest } = was;

			return { ...rest, end: "2026-12-09" };
		});

		expect(ended.next).toBe("  Contract            :done, s1, 2026-12-04, 2026-12-09");
		expect(ended.task?.end).toBe("2026-12-09");

		const named = await editTask("m1", (was) => ({ ...was, name: "Go live" }));

		expect(named.next).toBe("  Go live             :milestone, m1, after s2, 0d");
		expect(named.task?.name).toBe("Go live");
	});

	it("renames a section heading by its own text", () => {
		expect(
			editTaskStatement(
				"  section Server",
				{ kind: "section", name: "Server" },
				{ kind: "section", name: "Back end" },
			),
		).toBe("  section Back end");
	});

	/** Each chart edit: a statement of a source, the row's new values, and the statement it becomes. */
	const edits: ReadonlyArray<{
		readonly name: string;
		readonly text: string;
		readonly nth: number;
		/** The statement's line, where the cut finds a statement that declares nothing (a quadrant point with a class). */
		readonly line?: number;
		readonly change: (row: Row) => Row;
		readonly next: string;
		readonly keeps: string;
	}> = [
		{
			name: "xychart (horizontal): a value",
			text: 'xychart-beta horizontal\n  x-axis [mon, tue, wed]\n  y-axis "Retries" 0 --> 100\n  bar [12, 40, 33]\n  line [10, 30, 30]\n',
			nth: 0,
			change: (row) => ({ ...row, values: ["bar", 12, 99, 33] }),
			next: "  bar [12, 99, 33]",
			keeps: "xychart-beta horizontal",
		},
		{
			name: "xychart: a series given a title",
			text: "xychart-beta horizontal\n  x-axis [mon, tue]\n  bar [1, 2]\n",
			nth: 0,
			change: (row) => ({ ...row, label: "Retries" }),
			next: '  bar "Retries" [1, 2]',
			keeps: "xychart-beta horizontal",
		},
		{
			name: "quadrantChart: x, keeping the radius",
			text: "quadrantChart\n  x-axis Low --> High\n  y-axis Low --> High\n  Campaign C: [0.2, 0.3] radius: 12\n",
			nth: 0,
			change: (row) => ({ ...row, values: [0.4, 0.3] }),
			next: "  Campaign C: [0.4, 0.3] radius: 12",
			keeps: "y-axis Low --> High",
		},
		{
			name: "quadrantChart: x, keeping the class and the radius",
			text: "quadrantChart\n  x-axis Low --> High\n  y-axis Low --> High\n  Campaign C:::hot: [0.2, 0.3] radius: 12\n  classDef hot color: #ff0000\n",
			nth: 0,
			line: 4,
			change: (row) => ({ ...row, values: [0.4, 0.3] }),
			next: "  Campaign C:::hot: [0.4, 0.3] radius: 12",
			keeps: "classDef hot color: #ff0000",
		},
		{
			name: "pie: a value and a label",
			text: 'pie showData\n  title Outcomes\n  "Applied" : 86\n  "Retrying" : 10\n',
			nth: 1,
			change: () => ({ label: "Retried", values: [12] }),
			next: '  "Retried" : 12',
			keeps: "pie showData",
		},
		{
			name: "sankey: a value",
			text: 'sankey\nWebhooks,Applied,86\nRetried,"Dead, letters",4\n',
			nth: 1,
			change: (row) => ({ ...row, values: [row.values[0] ?? "", 9] }),
			next: 'Retried,"Dead, letters",9',
			keeps: "Webhooks,Applied,86",
		},
		{
			name: "radar: a value and a label",
			text: 'radar-beta\n  axis a["Speed"], b["Cost"]\n  curve x["Plan A"]{1, 2}\n  curve y["Plan B"]{3, 2}\n',
			nth: 1,
			change: () => ({ label: "Plan Z", values: [3, 5] }),
			next: '  curve y["Plan Z"]{3, 5}',
			keeps: 'axis a["Speed"], b["Cost"]',
		},
		{
			name: "treemap: a leaf's name and value, at its indent",
			text: 'treemap-beta\n"Billing"\n    "Webhooks": 30\n    "Ledger": 50\n',
			nth: 0,
			change: () => ({ label: "Billing / Hooks", values: [31] }),
			next: '    "Hooks": 31',
			keeps: '"Billing"',
		},
		{
			name: "packet: its bits and label",
			text: 'packet\n  0-15: "Source Port"\n  16-31: "Destination Port"\n',
			nth: 1,
			change: () => ({ label: "Dest", values: [16, 47] }),
			next: '  16-47: "Dest"',
			keeps: '0-15: "Source Port"',
		},
		{
			name: "journey: a score and its people",
			text: "journey\n  title Paying\n  section Checkout\n    Enter card: 3: Customer\n    Confirm: 5: Customer, Stripe\n",
			nth: 1,
			change: () => ({ label: "Confirm", values: [4, "Stripe", "Checkout"] }),
			next: "    Confirm: 4: Stripe",
			keeps: "section Checkout",
		},
		{
			name: "venn: a size, and a label added to a set",
			text: 'venn-beta\n  set A: 10\n  set B["Retries"]: 6\n  union A,B: 3\n',
			nth: 0,
			change: () => ({ label: "A", values: [11, "Webhooks"] }),
			next: '  set A["Webhooks"]: 11',
			keeps: 'set B["Retries"]: 6',
		},
		{
			name: "wardley: a position, keeping the label offset",
			text: "wardley-beta\n  title Billing\n  component Customer [0.95, 0.6] label [-20, 5]\n  component Ledger [0.4, 0.8]\n",
			nth: 0,
			change: () => ({ label: "Customer", values: [1, 0.6] }),
			next: "  component Customer [1.0, 0.6] label [-20, 5]",
			keeps: "title Billing",
		},
	];

	for (const each of edits) {
		it(`${each.name}`, async () => {
			const model = await chartOf(each.text);
			const map = await statementMap(each.text, model.type);

			const statement =
				each.line === undefined
					? statementsOf(map, { kind: "row", nth: each.nth })[0]
					: map.statements.find((found) => found.line === each.line);

			const was = model.rows[each.nth];

			if (statement === undefined || was === undefined) {
				throw new Error("No row.");
			}

			const now = each.change(was);
			const at = placed(each.text, statement);

			const next = editChart(
				each.text.slice(at.from, at.to),
				{ kind: "row", type: model.type, columns: model.columns, row: was },
				{ kind: "row", type: model.type, columns: model.columns, row: now },
			);

			expect(next).toBe(each.next);

			const made = each.text.slice(0, at.from) + (next ?? "") + each.text.slice(at.to);
			const lines = each.text.split("\n");

			expect(made.split("\n").filter((line, index) => line !== lines[index])).toEqual([each.next]);
			expect(made).toContain(each.keeps);

			const after = await chartOf(made);

			expect(after.rows).toEqual(model.rows.map((row, index) => (index === each.nth ? now : row)));
		});
	}
});
