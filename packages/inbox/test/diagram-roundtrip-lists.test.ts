import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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
import { splice, Unwritable } from "../src/diagram/write/text.ts";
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

const declaredOf = (model: DiagramModel, part: Part, text = ""): ReadonlyArray<Listed> => {
	if (model.family === "sequence") {
		const declared = sequenceDeclared(model, part);

		return declared === undefined ? [] : [{ family: "sequence", declared }];
	}

	if (model.family === "gantt" && part.kind === "task") {
		const task = tasksOf(model).find((each) => each.id === part.id);

		return task === undefined
			? []
			: [
					{
						family: "gantt",
						declared: {
							kind: "task",
							task,
							dateFormat: model.dateFormat,
							inclusiveEndDates: /^\s*inclusiveEndDates\b/m.test(text),
						},
					},
				];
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
				const declared = statement.declares.flatMap((part) => declaredOf(model, part, text));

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

const packetRow = (values: ReadonlyArray<number>) => ({
	kind: "row" as const,
	type: "packet",
	columns: ["first bit", "last bit"],
	row: { label: "a", values },
});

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

		expect(after.rows).toEqual([...before.rows, ...rows]);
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

		expect(after.rows).toEqual([...before.rows, ...rows]);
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

		expect(after.rows).toEqual([...before.rows, ...rows]);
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

		expect((await sequenceOf(text)).rows).toEqual(rows);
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
			writeGantt(
				{ kind: "task", task: each, dateFormat: "YYYY-MM-DD", inclusiveEndDates: false },
				"  ",
			),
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
				writeGantt(
					{ kind: "task", task: each, dateFormat: "YYYY-MM-DD", inclusiveEndDates: false },
					"  ",
				),
			]),
		);

		expect(after.sections.map((section) => section.name)).toEqual(["Server", "UI", "Later; maybe"]);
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

			const line = writeGantt(
				{ kind: "task", task: each, dateFormat: format, inclusiveEndDates: false },
				"  ",
			);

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

		expect(
			writeGantt(
				{ kind: "task", task: each, dateFormat: "YYYY-MM-DD", inclusiveEndDates: false },
				"",
			),
		).toBe("Two days :d1, 2026-12-10, 2d");
	});

	it("refuses a date in a format it can't print", () => {
		const each = task({ id: "x", name: "X", start: "2026-12-10", end: "2026-12-11" });

		expect(() =>
			writeGantt({ kind: "task", task: each, dateFormat: "X", inclusiveEndDates: false }, ""),
		).toThrow(Unwritable);
	});

	it("keeps a colon and a double quote in a task's name", async () => {
		const each = task({
			id: "c1",
			name: 'Plan: the "big" one',
			start: "2026-12-10",
			end: "2026-12-12",
			duration: "2d",
		});

		const line = writeGantt(
			{ kind: "task", task: each, dateFormat: "YYYY-MM-DD", inclusiveEndDates: false },
			"  ",
		);

		const model = await ganttOf(`gantt\n  dateFormat YYYY-MM-DD\n${line}\n`);

		expect(tasksOf(model).map((found) => ({ ...found, name: found.name }))).toEqual([each]);
	});
});

type Row = ChartModel["rows"][number];

describe("rules 1 and 3: chart statements for new rows", () => {
	const cases: ReadonlyArray<readonly [string, string, ReadonlyArray<Row>, string]> = [
		[
			"pie",
			"pie.mmd",
			[
				{ label: "New: one, (two) #1", values: [7.5] },
				{ label: 'say "hi"', values: [1] },
			],
			"  ",
		],
		[
			"xychart",
			"xychart.mmd",
			[
				{ label: "Extra, (x)", values: ["line", 1, 2.5, -3] },
				{ label: 'a "b" c', values: ["bar", 1, 1, 1] },
				{ label: "", values: ["bar", 4, 5, 6] },
			],
			"  ",
		],
		["quadrantChart", "quadrantChart.mmd", [{ label: "Campaign: C, (x)", values: [0.2, 1] }], "  "],
		["sankey", "sankey.mmd", [{ label: "Dead, letters", values: ['To "q" x', 3] }], ""],
		[
			"radar",
			"radar.mmd",
			[
				{ label: "Plan: C (x)", values: [2, 2, 2] },
				{ label: 'Plan "D"', values: [1, 1, 1] },
			],
			"  ",
		],
		[
			"treemap",
			"treemap.mmd",
			[
				{ label: "Other / New: leaf, (x)", values: [12.5] },
				{ label: 'Other / Say "hi"', values: [1] },
			],
			"    ",
		],
		[
			"packet",
			"packet.mmd",
			[
				{ label: "Flags: (x)", values: [64, 64] },
				{ label: "Pad", values: [65, 80] },
				{ label: 'Say "hi"', values: [81, 90] },
			],
			"  ",
		],
		[
			"journey",
			"journey.mmd",
			[
				{ label: "Pay it", values: [4, "Customer, Stripe", "Checkout"] },
				{ label: 'Step: one "x"', values: [2, "Me", "Checkout"] },
				{ label: "Alone", values: [1, "", "Checkout"] },
			],
			"    ",
		],
		[
			"venn",
			"venn.mmd",
			[
				{ label: "C", values: [5, "Third: (x)"] },
				{ label: "D", values: [1, 'Say "hi"'] },
				{ label: "A,C", values: [2, ""] },
			],
			"  ",
		],
		[
			"wardley",
			"wardley.mmd",
			[
				{ label: "Billing: (x)", values: [1, 0] },
				{ label: 'Say "hi"', values: [0.5, 0.5] },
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

			expect(after.rows).toEqual([...before.rows, ...rows]);
		});
	}

	it("journey: a new step after an empty section lands in it", async () => {
		const base = "journey\n  section Full\n    Step: 3: Me\n  section Empty\n";
		const before = await chartOf(base);
		const row = { label: "Later", values: [4, "Me, You", "Empty"] };

		const after = await chartOf(
			appended(base, [
				writeChart({ kind: "row", type: "journey", columns: before.columns, row }, "    "),
			]),
		);

		expect(after.rows).toEqual([...before.rows, row]);
	});

	it("writes a quadrant point's name with a double quote or an entity as the other types do, and refuses a label with a line break", async () => {
		const base = source("quadrantChart.mmd");

		for (const [label, written] of [
			['say "hi"', '  "say #34;hi#34;": [0.1, 0.2]'],
			["Fix #7; now", '  "Fix #35;7; now": [0.1, 0.2]'],
		] as const) {
			const line = writeChart(
				{
					kind: "row",
					type: "quadrantChart",
					columns: ["x", "y"],
					row: { label, values: [0.1, 0.2] },
				},
				"  ",
			);

			expect(line).toBe(written);
			expect((await chartOf(appended(base, [line]))).rows.at(-1)).toEqual({
				label,
				values: [0.1, 0.2],
			});
		}

		expect(() =>
			writeChart(
				{ kind: "row", type: "pie", columns: ["value"], row: { label: "a\nb", values: [1] } },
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
		"  link U: Dashboard @ https://example.com",
		'  links B: {"Repo": "https://example.com/r"}',
		'  properties B: {"class": "x"}',
		'  details B: {"a": "b"}',
		"  U->>+B: Pay",
		"  activate W",
		"  B->>W: POST /pay",
		"  Note right of W: validates",
		"  W->>U: wrap: a long text",
		"  W->>U: nowrap: short",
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

	it("keeps `wrap:` and `nowrap:`, which the model's text has none of, and the link, properties and details lines", async () => {
		const wrapped = await edit(
			(model) => ({ kind: "row", nth: rowAt(model, "W", "a long text") }),
			(was) => ({ ...asMessage(was), text: "a longer text" }),
		);

		expect(wrapped.next).toBe("  W->>U: wrap: a longer text");
		await check(wrapped);

		const unwrapped = await edit(
			(model) => ({ kind: "row", nth: rowAt(model, "W", "short") }),
			(was) => ({ ...asMessage(was), text: "brief" }),
		);

		expect(unwrapped.next).toBe("  W->>U: nowrap: brief");
		await check(unwrapped);

		for (const kept of ["link U: Dashboard", "links B:", "properties B:", "details B:"]) {
			expect(wrapped.made).toContain(kept);
		}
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
		"---",
		"displayMode: compact",
		"---",
		"gantt",
		"  dateFormat YYYY-MM-DD",
		"  excludes weekends",
		"  includes 2026-12-05",
		"  todayMarker off",
		"  tickInterval 1week",
		"  weekday monday",
		"  weekend friday",
		"  click s1 call cb(x)",
		'  click s1 href "https://example.com"',
		"  section Server",
		"  Contract            :done, s1, 2026-12-04, 2d",
		"  Server and agent    :active, s2, after s1, 3d",
		"  Release             :milestone, m1, after s2, 0d",
		"  Hold :h1, 2026-12-14, until s1",
		"  Short :q1, 2026-12-16, 4h",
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
			{ kind: "task", task: was, dateFormat: model.dateFormat, inclusiveEndDates: false },
			{ kind: "task", task: now, dateFormat: model.dateFormat, inclusiveEndDates: false },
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

	it("keeps `until`, a sub-day length, and the settings and click lines around a task", async () => {
		const held = await editTask("h1", (was) => ({ ...was, start: "2026-12-15" }));

		expect(held.next).toBe("  Hold :h1, 2026-12-15, until s1");
		expect(held.task?.start).toBe("2026-12-15");

		const short = await editTask("q1", (was) => ({ ...was, duration: "6h" }));

		expect(short.next).toBe("  Short :q1, 2026-12-16, 6h");
		expect(short.task?.duration).toBe("6h");

		for (const kept of [
			"includes 2026-12-05",
			"todayMarker off",
			"tickInterval 1week",
			"click s1 href",
		]) {
			expect(short.made).toContain(kept);
		}
	});

	it("writes a colon in a task's name as an entity when it renames the task", async () => {
		const named = await editTask("m1", (was) => ({ ...was, name: "Go: live" }));

		expect(named.next).toBe("  Go#58; live             :milestone, m1, after s2, 0d");
		expect(named.task?.name ?? "").toBe("Go: live");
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
			text: 'xychart-beta horizontal\n  x-axis "Day" [mon, tue, wed]\n  y-axis "Retries" 0 --> 100\n  bar [12, 40, 33]\n  line [10, 30, 30]\n',
			nth: 0,
			change: (row) => ({ ...row, values: ["bar", 12, 99, 33] }),
			next: "  bar [12, 99, 33]",
			keeps: "xychart-beta horizontal",
		},
		{
			name: "xychart: a value, keeping each point's label (a label may hold a comma)",
			text: 'xychart-beta\n  x-axis [mon, tue, wed]\n  line "Retries" [10 "low, early", 20 "mid", 30]\n',
			nth: 0,
			change: (row) => ({ ...row, values: ["line", 15, 25, 30] }),
			next: '  line "Retries" [15 "low, early", 25 "mid", 30]',
			keeps: "x-axis [mon, tue, wed]",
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
			text: "quadrantChart\n  x-axis Low --> High\n  y-axis Low --> High\n  quadrant-1 Expand\n  Campaign C: [0.2, 0.3] radius: 12\n",
			nth: 0,
			change: (row) => ({ ...row, values: [0.4, 0.3] }),
			next: "  Campaign C: [0.4, 0.3] radius: 12",
			keeps: "quadrant-1 Expand",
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
			text: 'radar-beta\n  axis a["Speed"], b["Cost"]\n  curve x["Plan A"]{1, 2}\n  curve y["Plan B"]{3, 2}\n  max 10\n  min 0\n  ticks 5\n  graticule polygon\n  showLegend false\n',
			nth: 1,
			change: () => ({ label: "Plan Z", values: [3, 5] }),
			next: '  curve y["Plan Z"]{3, 5}',
			keeps: "ticks 5",
		},
		{
			name: "xychart: a value on a numeric x axis",
			text: "xychart-beta\n  x-axis 1 --> 3\n  line [5, 6, 7]\n",
			nth: 0,
			change: (row) => ({ ...row, values: ["line", 5, 9, 7] }),
			next: "  line [5, 9, 7]",
			keeps: "x-axis 1 --> 3",
		},
		{
			name: "quadrantChart: y, keeping a point's colour and strokes",
			text: "quadrantChart\n  Pt: [0.3, 0.6] radius: 12, color: #ff3300, stroke-color: #10f0f0, stroke-width: 5px\n",
			nth: 0,
			change: (row) => ({ ...row, values: [0.3, 0.7] }),
			next: "  Pt: [0.3, 0.7] radius: 12, color: #ff3300, stroke-color: #10f0f0, stroke-width: 5px",
			keeps: "quadrantChart",
		},
		{
			name: "packet: a label, with bitsPerRow in the front matter",
			text: '---\nconfig:\n  packet:\n    bitsPerRow: 16\n---\npacket\n  0-15: "a"\n  16-31: "b"\n',
			nth: 1,
			change: (row) => ({ ...row, label: "bee" }),
			next: '  16-31: "bee"',
			keeps: "bitsPerRow: 16",
		},
		{
			name: "wardley: a position, keeping size, stages, a pipeline, accelerators and annotations",
			text: 'wardley-beta\n  size [1000, 500]\n  evolution Genesis->Custom->Product->Commodity\n  component A [0.5, 0.5]\n  pipeline A {\n    component B [0.4]\n  }\n  component C [0.3, 0.6]\n  accelerator C [0.3, 0.5]\n  deaccelerator C [0.3, 0.4]\n  annotations [0.1, 0.1]\n  annotation 1,[0.2, 0.2] "x"\n',
			nth: 1,
			line: 8,
			change: (row) => ({ ...row, values: [0.35, 0.6] }),
			next: "  component C [0.35, 0.6]",
			keeps: "deaccelerator C [0.3, 0.4]",
		},
		{
			name: "treemap: a leaf's value, keeping its class",
			text: 'treemap-beta\n"Billing"\n    "Webhooks": 30:::hot\n    "Ledger": 50\n    classDef hot fill:#f00\n',
			nth: 0,
			change: (row) => ({ ...row, values: [31] }),
			next: '    "Webhooks": 31:::hot',
			keeps: "classDef hot fill:#f00",
		},
		{
			name: "packet: a field given by its length, its label",
			text: 'packet\n  +8: "a"\n  +8: "b"\n  16-31: "c"\n',
			nth: 1,
			change: (row) => ({ ...row, label: "bee" }),
			next: '  +8: "bee"',
			keeps: '+8: "a"',
		},
		{
			name: "pie: a label with a double quote, as an entity",
			text: 'pie showData\n  "Applied" : 86\n',
			nth: 0,
			change: (row) => ({ ...row, label: 'Say "hi"' }),
			next: '  "Say #34;hi#34;" : 86',
			keeps: "pie showData",
		},
		{
			name: "journey: a score, after an empty section",
			text: "journey\n  section Empty\n  section Full\n    Step: 3: Me\n  section Last\n",
			nth: 0,
			change: (row) => ({ ...row, values: [5, "Me", "Full"] }),
			next: "    Step: 5: Me",
			keeps: "section Empty",
		},
		{
			name: "journey: a step named with a colon, as an entity",
			text: "journey\n  section Checkout\n    Confirm: 5: Customer\n",
			nth: 0,
			change: (row) => ({ ...row, label: "Confirm: pay" }),
			next: "    Confirm#58; pay: 5: Customer",
			keeps: "section Checkout",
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
			text: 'venn-beta\n  set A: 10\n  set B["Retries"]: 6\n  union A,B: 3\n  text A["note"]\n  style A fill:#f00\n',
			nth: 0,
			change: () => ({ label: "A", values: [11, "Webhooks"] }),
			next: '  set A["Webhooks"]: 11',
			keeps: 'text A["note"]',
		},
		{
			name: "wardley: a position, keeping the label offset",
			text: "wardley-beta\n  title Billing\n  component Customer [0.95, 0.6] label [-20, 5]\n  component Ledger [0.4, 0.8]\n",
			nth: 0,
			change: () => ({ label: "Customer", values: [1, 0.6] }),
			next: "  component Customer [1.0, 0.6] label [-20, 5]",
			keeps: "title Billing",
		},
		{
			name: "wardley: a position, keeping a decorator, and the anchors, links, notes and trends",
			text: 'wardley-beta\n  anchor Buyer [0.95, 0.9]\n  component Ledger [0.4, 0.8] inertia\n  component Pay [0.5, 0.6] (buy)\n  Buyer -> Ledger\n  note "hello" [0.1, 0.1]\n  evolve Pay 0.7\n',
			nth: 1,
			change: (row) => ({ ...row, values: [0.5, 0.65] }),
			next: "  component Pay [0.5, 0.65] (buy)",
			keeps: "evolve Pay 0.7",
		},
		{
			name: "wardley: a position, keeping inertia",
			text: "wardley-beta\n  component Ledger [0.4, 0.8] inertia\n",
			nth: 0,
			change: (row) => ({ ...row, values: [0.45, 0.8] }),
			next: "  component Ledger [0.45, 0.8] inertia",
			keeps: "wardley-beta",
		},
	];

	it("refuses an edit of the bits of a packet field given by its length, which has no first bit to edit", () => {
		expect(editChart('  +8: "a"', packetRow([0, 7]), packetRow([0, 15]))).toBeNull();
	});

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

/** A line of a source, with the model's own part for it and a change to make; the edit's text. */
const gantt0 = "gantt\n  dateFormat YYYY-MM-DD\n  section S\n  A :a1, 2026-12-01, 2d\n";

const lineEdit = async (
	head: string,
	line: string,
	index: number,
	change: (was: GanttTask) => GanttTask,
) => {
	const model = await ganttOf(`${head}${line}\n`);
	const was = tasksOf(model)[index];

	if (was === undefined) {
		throw new Error("No such task.");
	}

	const now = change(was);

	const next = editTaskStatement(
		line,
		{ kind: "task", task: was, dateFormat: model.dateFormat, inclusiveEndDates: false },
		{ kind: "task", task: now, dateFormat: model.dateFormat, inclusiveEndDates: false },
	);

	return { next, now, reread: async () => tasksOf(await ganttOf(`${head}${next}\n`))[index] };
};

describe("review fixes: I1 two edits on one span", () => {
	it("widens and moves a packet field given by one bit as one edit", async () => {
		const text = 'packet\n  0-15: "a"\n  16: "f"\n';
		const model = await chartOf(text);
		const was = model.rows[1];

		if (was === undefined) {
			throw new Error("No row.");
		}

		const wide = editChart(
			'  16: "f"',
			{ kind: "row", type: "packet", columns: model.columns, row: was },
			{ kind: "row", type: "packet", columns: model.columns, row: { ...was, values: [16, 17] } },
		);

		expect(wide).toBe('  16-17: "f"');
		expect((await chartOf(`packet\n  0-15: "a"\n${wide}\n`)).rows[1]?.values).toEqual([16, 17]);

		const moved = editChart(
			'  9: "f"',
			{ kind: "row", type: "packet", columns: model.columns, row: { label: "f", values: [9, 9] } },
			{
				kind: "row",
				type: "packet",
				columns: model.columns,
				row: { label: "f", values: [10, 10] },
			},
		);

		expect(moved).toBe('  10: "f"');
	});

	it("drags a task that gave only an end date, so it gains a start and a new end in one edit", async () => {
		const dragged = await lineEdit(gantt0, "  Next :2026-12-10", 1, (was) => {
			const { startsAfter: _, ...rest } = was;

			return { ...rest, start: "2026-12-05", end: "2026-12-12" };
		});

		expect(dragged.next).toBe("  Next :2026-12-05, 2026-12-12");
		expect(await dragged.reread()).toMatchObject({ start: "2026-12-05", end: "2026-12-12" });
	});

	it("gives a task that gave only a length a start, and a new length, in one edit", async () => {
		const given = await lineEdit(gantt0, "  Next :2d", 1, (was) => {
			const { startsAfter: _, ...rest } = was;

			return { ...rest, start: "2026-12-05", end: "2026-12-09", duration: "4d" };
		});

		expect(given.next).toBe("  Next :2026-12-05, 4d");
		expect(await given.reread()).toMatchObject({ start: "2026-12-05", duration: "4d" });
	});

	it("refuses two edits that overlap, as a splice", () => {
		expect(() =>
			splice("abcdef", [
				{ from: 1, to: 4, text: "x" },
				{ from: 3, to: 5, text: "y" },
			]),
		).toThrow(/overlap/);
	});
});

describe("review fixes: I2 inclusiveEndDates", () => {
	const text =
		"gantt\n  dateFormat YYYY-MM-DD\n  inclusiveEndDates\n  Build :a1, 2026-12-01, 2026-12-05\n";

	it("writes an end date the source's way, a day before Mermaid's end", async () => {
		const model = await ganttOf(text);
		const task = tasksOf(model)[0];

		expect(task?.end).toBe("2026-12-06");

		if (task === undefined) {
			throw new Error("No task.");
		}

		const declared = {
			kind: "task" as const,
			task,
			dateFormat: "YYYY-MM-DD",
			inclusiveEndDates: true,
		};

		expect(writeGantt(declared, "  ")).toBe("  Build :a1, 2026-12-01, 2026-12-05");

		const dragged = editTaskStatement("  Build :a1, 2026-12-01, 2026-12-05", declared, {
			...declared,
			task: { ...task, end: "2026-12-08" },
		});

		expect(dragged).toBe("  Build :a1, 2026-12-01, 2026-12-07");

		expect(
			tasksOf(await ganttOf(text.replace("  Build :a1, 2026-12-01, 2026-12-05", dragged ?? "")))[0]
				?.end,
		).toBe("2026-12-08");
	});

	it("is read back as the same diagram when each statement is printed again", async () => {
		const model = await ganttOf(text);
		const map = await statementMap(text, "gantt");
		const statement = map.statements.find((each) => each.declares.length > 0);
		const task = tasksOf(model)[0];

		if (statement === undefined || task === undefined) {
			throw new Error("No task.");
		}

		const made = replaced(text, statement, (_, indent) =>
			writeGantt({ kind: "task", task, dateFormat: "YYYY-MM-DD", inclusiveEndDates: true }, indent),
		);

		expect(sameDiagram(await modelOf(made), model)).toBe(true);
	});
});

describe("review fixes: I3 a label that holds #word;", () => {
	const labels = [
		["pie", "pie.mmd", "Ticket #42; done", [3]],
		["xychart", "xychart.mmd", "Ticket #42; done", ["bar", 1, 2, 3]],
		["radar", "radar.mmd", "Ticket #42; done", [1, 2, 3]],
		["treemap", "treemap.mmd", "Other / Fix #7; now", [3]],
		["packet", "packet.mmd", "Ticket #42; done", [64, 70]],
		["wardley", "wardley.mmd", "Ticket #42; done", [0.5, 0.5]],
	] as const;

	for (const [type, file, label, values] of labels) {
		it(`${type}: reads back as given, and a named entity too`, async () => {
			const before = await chartOf(source(file));
			const row = { label, values: [...values] };

			const after = await chartOf(
				appended(source(file), [
					writeChart(
						{ kind: "row", type, columns: before.columns, row },
						type === "treemap" ? "    " : "  ",
					),
				]),
			);

			expect(after.rows.at(-1)?.label ?? "").toBe(label);
		});
	}

	it("venn: a set's label with #word; reads back as given", async () => {
		const before = await chartOf(source("venn.mmd"));
		const row = { label: "C", values: [5, "Ticket #42; done"] };

		const after = await chartOf(
			appended(source("venn.mmd"), [
				writeChart({ kind: "row", type: "venn", columns: before.columns, row }, "  "),
			]),
		);

		expect(after.rows.at(-1)).toEqual(row);
	});

	it("decodes a named entity in a source's label", async () => {
		const model = await chartOf('pie\n  "Say #quot;hi#quot;" : 1\n');

		expect(model.rows.map((row) => row.label)).toEqual(['Say "hi"']);
	});

	it("refuses it where an entity can't be told from the text, naming the type and the text", () => {
		expect(() =>
			writeChart(
				{
					kind: "row",
					type: "sankey",
					columns: ["to", "value"],
					row: { label: "Fix #7; now", values: ["B", 1] },
				},
				"",
			),
		).toThrow(/sankey.*#7;/);
	});
});

describe("review fixes: I4 a journey person with a colon", () => {
	it("keeps it in a new step and in an edit", async () => {
		const base = "journey\n  section S\n    Step: 3: Me\n";
		const before = await chartOf(base);
		const row = { label: "Next", values: [2, "Ops: lead", "S"] };

		const after = await chartOf(
			appended(base, [
				writeChart({ kind: "row", type: "journey", columns: before.columns, row }, "    "),
			]),
		);

		expect(after.rows.map((each) => String(each.values[1]))).toEqual(["Me", "Ops: lead"]);

		const next = editChart(
			"    Step: 3: Me",
			{ kind: "row", type: "journey", columns: before.columns, row: before.rows[0] ?? row },
			{
				kind: "row",
				type: "journey",
				columns: before.columns,
				row: { label: "Step", values: [3, "Ops: lead", "S"] },
			},
		);

		expect(next).toBe("    Step: 3: Ops#58; lead");
	});
});

describe("review fixes: I5 wrap: outside messages", () => {
	const SOURCE = [
		"sequenceDiagram",
		"  participant A as wrap: Long",
		"  alt wrap: a long condition",
		"  A->>A: x",
		"  else wrap: other",
		"  A->>A: y",
		"  end",
		"  A->>A: WRAP: x",
		"",
	].join("\n");

	const run = async (
		find: (model: SequenceModel) => Part,
		change: (was: SequenceDeclared) => SequenceDeclared,
	) => {
		const model = await sequenceOf(SOURCE);
		const map = await statementMap(SOURCE, "sequence");
		const part = find(model);
		const statement = statementsOf(map, part)[0];
		const was = sequenceDeclared(model, part);

		if (statement === undefined || was === undefined) {
			throw new Error("No part.");
		}

		const at = placed(SOURCE, statement);
		const next = editSequence(SOURCE.slice(at.from, at.to), was, change(was));

		return { next, made: SOURCE.slice(0, at.from) + (next ?? "") + SOURCE.slice(at.to) };
	};

	it("keeps it on a block, a divider and an alias", async () => {
		const open = await run(
			(model) => ({ kind: "row", nth: model.rows.findIndex((row) => row.kind === "open") }),
			(was) => ({ ...asOpen(was), text: "short" }),
		);

		expect(open.next).toBe("  alt wrap: short");

		const divider = await run(
			(model) => ({ kind: "row", nth: model.rows.findIndex((row) => row.kind === "divider") }),
			(was) => ({ ...asDivider(was), text: "another" }),
		);

		expect(divider.next).toBe("  else wrap: another");

		const alias = await run(
			() => ({ kind: "column", id: "A" }),
			(was) => ({ kind: "column", column: { ...asColumn(was), alias: "Longer" } }),
		);

		expect(alias.next).toBe("  participant A as wrap: Longer");
		expect((await sequenceOf(alias.made)).columns[0]?.alias).toBe("Longer");
	});

	it("matches Mermaid's prefix exactly: WRAP: is text", async () => {
		const upper = await run(
			(model) => ({
				kind: "row",
				nth: model.rows.findIndex((row) => row.kind === "message" && row.text === "WRAP: x"),
			}),
			(was) => ({ ...asMessage(was), text: "plain" }),
		);

		expect(upper.next).toBe("  A->>A: plain");
		expect(
			(await sequenceOf(upper.made)).rows.some(
				(row) => row.kind === "message" && row.text === "plain",
			),
		).toBe(true);
	});
});

describe("review fixes: I6 a participant id with a space", () => {
	it("prints a spaced id with no alias, refuses one with an alias or a type", async () => {
		const column = { id: "Pay Service", kind: "participant" };

		expect(
			(await sequenceOf(`sequenceDiagram\n${writeSequence({ kind: "column", column }, "  ")}\n`))
				.columns,
		).toEqual([column]);

		expect(() =>
			writeSequence({ kind: "column", column: { ...column, alias: "Pay" } }, "  "),
		).toThrow(/sequence participant.*Pay Service.*alias/);

		expect(() =>
			writeSequence({ kind: "column", column: { ...column, kind: "database" } }, "  "),
		).toThrow(/Pay Service.*database/);

		expect(() =>
			editSequence(
				"  participant Pay Service",
				{ kind: "column", column },
				{ kind: "column", column: { ...column, alias: "Pay" } },
			),
		).toThrow(/Pay Service/);
	});
});

const pie = (row: Row) => () =>
	writeChart({ kind: "row", type: "pie", columns: ["value"], row }, "");

describe("review fixes: I7 each refusal names the type and what it can't print", () => {
	it("names them", () => {
		expect(pie({ label: "a\nb", values: [1] })).toThrow(/pie label.*line break/);
		expect(pie({ label: "a", values: ["x"] })).toThrow(/pie value must be a number/);

		expect(() =>
			writeChart(
				{
					kind: "row",
					type: "xychart",
					columns: ["type"],
					row: { label: "s", values: ["dot", 1] },
				},
				"",
			),
		).toThrow(/xychart series/);

		const task = { id: "a", name: "A", start: "2026-12-01", end: "2026-12-02", tags: [] };

		expect(() =>
			writeGantt(
				{
					kind: "task",
					task: { ...task, start: "soon" },
					dateFormat: "YYYY-MM-DD",
					inclusiveEndDates: false,
				},
				"",
			),
		).toThrow(/gantt date.*soon/);

		expect(() =>
			writeGantt({ kind: "task", task, dateFormat: "X", inclusiveEndDates: false }, ""),
		).toThrow(/gantt date.*dateFormat X.*token X/);

		expect(() =>
			writeSequence({ kind: "message", from: "A", to: "B", text: "", arrow: "->>" }, ""),
		).toThrow(/sequence message/);
	});
});

describe("review fixes: minors", () => {
	it("returns null for an id or tags edit it has no span for, and the text for no change", async () => {
		const column = { id: "A", kind: "participant" };

		expect(
			editSequence(
				"  participant A",
				{ kind: "column", column },
				{ kind: "column", column: { ...column, kind: "database" } },
			),
		).toBe('  participant A@{ "type": "database" }');
		expect(
			editSequence(
				"  participant A",
				{ kind: "column", column },
				{ kind: "column", column: { ...column, kind: "actor" } },
			),
		).toBe("  actor A");
		expect(
			editSequence(
				"  participant A",
				{ kind: "column", column },
				{ kind: "column", column: { ...column, id: "B" } },
			),
		).toBeNull();

		const task = {
			id: "a1",
			name: "A",
			start: "2026-12-01",
			end: "2026-12-03",
			duration: "2d",
			tags: [],
		};

		const was = { kind: "task" as const, task, dateFormat: "YYYY-MM-DD", inclusiveEndDates: false };

		expect(
			editTaskStatement("  A :a1, 2026-12-01, 2d", was, {
				...was,
				task: { ...task, tags: ["done"] },
			}),
		).toBeNull();
		expect(
			editTaskStatement("  A :a1, 2026-12-01, 2d", was, { ...was, task: { ...task, id: "a2" } }),
		).toBeNull();
		expect(editTaskStatement("  A :a1, 2026-12-01, 2d", was, was)).toBe("  A :a1, 2026-12-01, 2d");
	});

	it("renames a task under a dateFormat the writer can't print", () => {
		const task = {
			id: "a1",
			name: "A",
			start: "2026-12-01",
			end: "2026-12-03",
			duration: "2d",
			tags: [],
		};

		const was = { kind: "task" as const, task, dateFormat: "X", inclusiveEndDates: false };

		expect(
			editTaskStatement("  A :a1, 1764547200, 2d", was, { ...was, task: { ...task, name: "B" } }),
		).toBe("  B :a1, 1764547200, 2d");
	});

	it("refuses an empty name for a gantt task or section and a journey step", () => {
		const task = { id: "a1", name: " ", start: "2026-12-01", end: "2026-12-03", tags: [] };

		expect(() =>
			writeGantt({ kind: "task", task, dateFormat: "YYYY-MM-DD", inclusiveEndDates: false }, ""),
		).toThrow(/gantt task needs a name/);
		expect(() => writeGantt({ kind: "section", name: "" }, "")).toThrow(
			/gantt section needs a name/,
		);

		expect(() =>
			writeChart(
				{
					kind: "row",
					type: "journey",
					columns: ["score"],
					row: { label: "", values: [3, "Me", "S"] },
				},
				"",
			),
		).toThrow(/journey step needs a name/);
	});

	it("prints a small number without an exponent", async () => {
		const pie = await chartOf('pie\n  "A" : 1\n');

		const line = writeChart(
			{ kind: "row", type: "pie", columns: ["value"], row: { label: "B", values: [0.0000005] } },
			"  ",
		);

		expect(line).toBe('  "B" : 0.0000005');
		expect((await chartOf(`pie\n  "A" : 1\n${line}\n`)).rows.at(-1)?.values).toEqual([0.0000005]);
		expect(pie.rows).toHaveLength(1);
	});

	it("keeps a trailing # comment when a text is edited", async () => {
		const message = editSequence(
			"  A->>B: hi # note, more",
			{ kind: "message", from: "A", to: "B", text: "hi", arrow: "->>" },
			{ kind: "message", from: "A", to: "B", text: "hello", arrow: "->>" },
		);

		expect(message).toBe("  A->>B: hello # note, more");

		const note = editSequence(
			"  Note over A: hi # c",
			{ kind: "note", over: ["A"], placement: "over", text: "hi" },
			{ kind: "note", over: ["A"], placement: "over", text: "yo" },
		);

		expect(note).toBe("  Note over A: yo # c");

		const block = editSequence(
			"  alt ok # c",
			{ kind: "open", block: "alt", text: "ok" },
			{ kind: "open", block: "alt", text: "bad" },
		);

		expect(block).toBe("  alt bad # c");

		const step = await chartOf("journey\n  section S\n    Step: 3: Me # c\n");

		expect(
			editChart(
				"    Step: 3: Me # c",
				{
					kind: "row",
					type: "journey",
					columns: step.columns,
					row: step.rows[0] ?? { label: "", values: [] },
				},
				{
					kind: "row",
					type: "journey",
					columns: step.columns,
					row: { label: "Step", values: [3, "You", "S"] },
				},
			),
		).toBe("    Step: 3: You # c");
	});

	it("reads a block's edited text back through Mermaid", async () => {
		const text = "sequenceDiagram\n  participant A\n  alt ok\n  A->>A: x\n  end\n";
		const model = await sequenceOf(text);
		const row = model.rows[0];

		if (row?.kind !== "open") {
			throw new Error("Not a block.");
		}

		const next = editSequence("  alt ok", row, { ...row, text: "fine; really" });
		const after = await sequenceOf(text.replace("  alt ok", next ?? ""));

		expect(after.rows[0]).toEqual({ ...row, text: "fine; really" });
	});
});

const editedAsIs = (listed: Listed, line: string): string | null => {
	switch (listed.family) {
		case "sequence":
			return editSequence(line, listed.declared, listed.declared);
		case "gantt":
			return editTaskStatement(line, listed.declared, listed.declared);
		case "chart":
			return editChart(line, listed.declared, listed.declared);
	}
};

describe("rule 1: an edit that changes nothing returns the statement as it was", () => {
	for (const { name, text, model } of lists) {
		it(`${name}`, async () => {
			const map = await statementMap(text, typeOf(model));
			let checked = 0;

			for (const statement of map.statements) {
				const listed = statement.declares.flatMap((part) => declaredOf(model, part, text));
				const [only] = listed;

				if (listed.length !== 1 || only === undefined) {
					continue;
				}

				const at = placed(text, statement);
				const line = text.slice(at.from, at.to);

				const same = editedAsIs(only, line);

				expect(same).toBe(line);
				checked += 1;
			}

			expect(checked).toBeGreaterThan(0);
		});
	}
});

const messageOf = (text: string) =>
	({ kind: "message", from: "A", to: "B", text, arrow: "->>" }) as const;

describe("round 2: N1 a text that holds an entity is edited whole", () => {
	it("edits a message, a note, a block and an alias that the writers printed with an entity", async () => {
		expect(editSequence("  A->>B: x#59;y", messageOf("x;y"), messageOf("z"))).toBe("  A->>B: z");
		expect(editSequence("  A->>B: x#34;y # c", messageOf('x"y'), messageOf("z"))).toBe(
			"  A->>B: z # c",
		);

		expect(
			editSequence(
				"  Note over A: x#35;y",
				{ kind: "note", over: ["A"], placement: "over", text: "x#y" },
				{ kind: "note", over: ["A"], placement: "over", text: "z" },
			),
		).toBe("  Note over A: z");

		expect(
			editSequence(
				"  alt a#59;b",
				{ kind: "open", block: "alt", text: "a;b" },
				{ kind: "open", block: "alt", text: "c" },
			),
		).toBe("  alt c");

		expect(
			editSequence(
				"  participant A as X#59;Y",
				{ kind: "column", column: { id: "A", kind: "participant", alias: "X;Y" } },
				{ kind: "column", column: { id: "A", kind: "participant", alias: "Z" } },
			),
		).toBe("  participant A as Z");
	});

	it("edits a journey's people that the writer printed with an entity, read back by Mermaid", async () => {
		const text = "journey\n  section S\n    Step: 3: Ops#58; lead\n";
		const model = await chartOf(text);
		const row = model.rows[0];

		if (row === undefined) {
			throw new Error("No row.");
		}

		const next = editChart(
			"    Step: 3: Ops#58; lead",
			{ kind: "row", type: "journey", columns: model.columns, row },
			{
				kind: "row",
				type: "journey",
				columns: model.columns,
				row: { ...row, values: [3, "Dev", "S"] },
			},
		);

		expect(next).toBe("    Step: 3: Dev");
		expect((await chartOf(`journey\n  section S\n${next}\n`)).rows[0]?.values[1]).toBe("Dev");
	});
});

const read1 = async (line: string) => (await sequenceOf(`sequenceDiagram\n${line}\n`)).columns[0];

describe("round 2: N2 to N6, N8", () => {
	it("changes the kind of a participant whose config has no type, as Mermaid reads that shape", async () => {
		// With no type in the config, Mermaid reads the kind off the keyword.
		expect(await read1('  participant A@{ "label": "x" }')).toMatchObject({ kind: "participant" });
		expect(await read1('  actor A@{ "label": "x" }')).toMatchObject({ kind: "actor" });

		const swapped = editSequence(
			'  participant A@{ "label": "x" }',
			{ kind: "column", column: { id: "A", kind: "participant" } },
			{ kind: "column", column: { id: "A", kind: "actor" } },
		);

		expect(swapped).toBe('  actor A@{ "label": "x" }');
		expect(await read1(swapped ?? "")).toMatchObject({ kind: "actor" });

		const typed = editSequence(
			'  participant A@{ "label": "x" }',
			{ kind: "column", column: { id: "A", kind: "participant" } },
			{ kind: "column", column: { id: "A", kind: "database" } },
		);

		expect(typed).toBe('  participant A@{ "type": "database", "label": "x" }');
		expect(await read1(typed ?? "")).toMatchObject({ kind: "database" });

		const bare = editSequence(
			"  participant A",
			{ kind: "column", column: { id: "A", kind: "participant" } },
			{ kind: "column", column: { id: "A", kind: "queue" } },
		);

		expect(bare).toBe('  participant A@{ "type": "queue" }');
		expect(await read1(bare ?? "")).toMatchObject({ kind: "queue" });
	});

	it("escapes the kind it writes into a participant's config", async () => {
		const line = writeSequence({ kind: "column", column: { id: "A", kind: 'we"ird' } }, "  ");

		expect(line).toBe(String.raw`  participant A@{ "type": "we\"ird" }`);
		expect((await sequenceOf(`sequenceDiagram\n${line}\n`)).columns[0]?.kind).toBe('we"ird');

		// Mermaid reads an entity in a kind as it reads one in any text, and the model holds its character.
		const entity = writeSequence({ kind: "column", column: { id: "A", kind: "q#1; or;" } }, "  ");

		expect(entity).toBe('  participant A@{ "type": "q#35;1#59; or#59;" }');
		expect((await sequenceOf(`sequenceDiagram\n${entity}\n`)).columns[0]?.kind).toBe("q#1; or;");

		const edited = editSequence(
			'  participant A@{ "type": "queue" }',
			{ kind: "column", column: { id: "A", kind: "queue" } },
			{ kind: "column", column: { id: "A", kind: String.raw`a\b"d` } },
		);

		expect((await sequenceOf(`sequenceDiagram\n${edited}\n`)).columns[0]?.kind).toBe(
			String.raw`a\b"d`,
		);
	});

	it("refuses to edit the alias of a spaced id that holds ' as '", () => {
		const column = { id: "Pay Service as Pay", kind: "participant" };

		expect(() =>
			editSequence(
				"  participant Pay Service as Pay",
				{ kind: "column", column },
				{ kind: "column", column: { ...column, alias: "X" } },
			),
		).toThrow(/Pay Service as Pay.*alias can't be edited/);
	});

	it("edits the type of a participant that gets its kind from @{}", async () => {
		const was = { kind: "column" as const, column: { id: "A", kind: "actor" } };

		const next = editSequence('  participant A@{ "type": "actor" }', was, {
			kind: "column",
			column: { id: "A", kind: "participant" },
		});

		expect(next).toBe('  participant A@{ "type": "participant" }');
		expect((await sequenceOf(`sequenceDiagram\n${next}\n`)).columns[0]?.kind).toBe("participant");

		const db = editSequence(
			'  actor A@{ "type": "database" }',
			{ kind: "column", column: { id: "A", kind: "database" } },
			{ kind: "column", column: { id: "A", kind: "queue" } },
		);

		expect((await sequenceOf(`sequenceDiagram\n${db}\n`)).columns[0]?.kind).toBe("queue");
	});

	it("returns the text for a change this statement doesn't print, and null only for 'can't edit'", () => {
		const row = { label: "S", values: ["bar", 1, 2] };

		expect(
			editChart(
				"  bar [1, 2]",
				{ kind: "row", type: "xychart", columns: ["type", "a", "b"], row },
				{ kind: "row", type: "xychart", columns: ["type", "x", "b"], row },
			),
		).toBe("  bar [1, 2]");

		const task = {
			id: "a1",
			name: "A",
			start: "2026-12-01",
			end: "2026-12-03",
			duration: "2d",
			tags: [],
		};

		const was = { kind: "task" as const, task, dateFormat: "YYYY-MM-DD", inclusiveEndDates: false };

		expect(
			editTaskStatement("  A :a1, 2026-12-01, 2d", was, { ...was, dateFormat: "DD/MM/YYYY" }),
		).toBe("  A :a1, 2026-12-01, 2d");

		expect(
			editTaskStatement("  A :a1, 2026-12-01, 2d", was, { ...was, task: { ...task, id: "b" } }),
		).toBeNull();
	});

	it("refuses a sankey name outside its lexer's characters, naming the character", () => {
		for (const [name, code] of [
			["Café", "U+00E9"],
			["a\tb", "U+0009"],
		] as const) {
			expect(() =>
				writeChart(
					{
						kind: "row",
						type: "sankey",
						columns: ["to", "value"],
						row: { label: name, values: ["B", 1] },
					},
					"",
				),
			).toThrow(
				new RegExp(`sankey name can't hold the character ${code.replace("+", String.raw`\+`)}`),
			);
		}
	});

	it("refuses a number it can't print with its digits, and names the family on a divider", () => {
		expect(() =>
			writeChart(
				{ kind: "row", type: "pie", columns: ["value"], row: { label: "a", values: [1e-21] } },
				"",
			),
		).toThrow(/pie value of 1e-21/);

		expect(() => writeSequence({ kind: "divider", block: "loop", text: "x" }, "")).toThrow(
			/sequence loop block has no divider/,
		);
	});
});

const around = async (
	text: string,
	type: string,
	part: Part,
	make: (line: string) => string | null,
) => {
	const map = await statementMap(text, type);
	const statement = statementsOf(map, part)[0];

	if (statement === undefined) {
		throw new Error("No statement.");
	}

	const at = placed(text, statement);
	const next = make(text.slice(at.from, at.to));

	if (next === null) {
		throw new Error("No edit.");
	}

	const made = text.slice(0, at.from) + next + text.slice(at.to);
	const lines = text.split("\n");

	expect(made.split("\n").filter((line, index) => line !== lines[index])).toEqual([next]);

	return made;
};

describe("round 2: N7 lines every family keeps that no model holds", () => {
	it("sequence: accTitle, accDescr, a comment, an init directive and a front matter title", async () => {
		const text = [
			"---",
			"title: My plan",
			"---",
			"sequenceDiagram",
			"  accTitle: A title",
			"  accDescr: A description",
			"  %% a comment",
			'  %%{init: {"theme": "dark"}}%%',
			"  participant A",
			"  participant B",
			"  A->>B: hi",
			"",
		].join("\n");

		const model = await sequenceOf(text);
		const row = model.rows[0];

		if (row?.kind !== "message") {
			throw new Error("No message.");
		}

		const made = await around(text, "sequence", { kind: "row", nth: 0 }, (line) =>
			editSequence(line, row, { ...row, text: "hello" }),
		);

		for (const kept of [
			"title: My plan",
			"accTitle: A title",
			"accDescr: A description",
			"%% a comment",
			"%%{init",
		]) {
			expect(made).toContain(kept);
		}

		expect((await sequenceOf(made)).rows[0]).toEqual({ ...row, text: "hello" });
	});

	it("gantt: the same, and two sections of one name in a row", async () => {
		const text = [
			"---",
			"title: Plan",
			"---",
			"gantt",
			"  dateFormat YYYY-MM-DD",
			"  accTitle: A title",
			"  accDescr: A description",
			"  %% a comment",
			'  %%{init: {"theme": "dark"}}%%',
			"  section Server",
			"  section Server",
			"  A :a1, 2026-12-01, 2d",
			"  B :b1, 2026-12-04, 2d",
			"",
		].join("\n");

		const model = await ganttOf(text);
		const task = tasksOf(model)[0];

		if (task === undefined) {
			throw new Error("No task.");
		}

		const made = await around(text, "gantt", { kind: "task", id: "a1" }, (line) =>
			editTaskStatement(
				line,
				{ kind: "task", task, dateFormat: "YYYY-MM-DD", inclusiveEndDates: false },
				{
					kind: "task",
					task: { ...task, name: "Alpha" },
					dateFormat: "YYYY-MM-DD",
					inclusiveEndDates: false,
				},
			),
		);

		expect(made.match(/section Server/g)).toHaveLength(2);
		expect(tasksOf(await ganttOf(made)).map((each) => each.name)).toEqual(["Alpha", "B"]);

		for (const kept of [
			"title: Plan",
			"accTitle: A title",
			"accDescr: A description",
			"%% a comment",
			"%%{init",
		]) {
			expect(made).toContain(kept);
		}
	});

	it("charts: the same, in a pie and an xychart", async () => {
		const pie = [
			"---",
			"title: Outcomes",
			"---",
			"pie",
			"  accTitle: A title",
			"  accDescr: A description",
			"  %% a comment",
			'  %%{init: {"theme": "dark"}}%%',
			'  "A" : 1',
			'  "B" : 2',
			"",
		].join("\n");

		const model = await chartOf(pie);
		const row = model.rows[0];

		if (row === undefined) {
			throw new Error("No row.");
		}

		const made = await around(pie, "pie", { kind: "row", nth: 0 }, (line) =>
			editChart(
				line,
				{ kind: "row", type: "pie", columns: model.columns, row },
				{ kind: "row", type: "pie", columns: model.columns, row: { ...row, values: [5] } },
			),
		);

		for (const kept of [
			"title: Outcomes",
			"accTitle: A title",
			"accDescr: A description",
			"%% a comment",
			"%%{init",
		]) {
			expect(made).toContain(kept);
		}

		expect((await chartOf(made)).rows.map((each) => each.values[0])).toEqual([5, 2]);

		const xy = "xychart-beta\n  accTitle: A title\n  %% a comment\n  x-axis [a, b]\n  bar [1, 2]\n";
		const xyModel = await chartOf(xy);
		const series = xyModel.rows[0];

		if (series === undefined) {
			throw new Error("No series.");
		}

		const xyMade = await around(xy, "xychart", { kind: "row", nth: 0 }, (line) =>
			editChart(
				line,
				{ kind: "row", type: "xychart", columns: xyModel.columns, row: series },
				{
					kind: "row",
					type: "xychart",
					columns: xyModel.columns,
					row: { ...series, values: ["bar", 1, 9] },
				},
			),
		);

		expect(xyMade).toContain("accTitle: A title");
		expect(xyMade).toContain("%% a comment");
	});
});
