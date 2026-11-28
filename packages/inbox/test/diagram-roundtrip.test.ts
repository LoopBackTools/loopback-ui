import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { read } from "../src/diagram/mermaid.ts";
import { sameDiagram } from "../src/diagram/model.ts";
import type { Arrow, Box, CanvasModel, Group } from "../src/diagram/model.ts";
import { statementMap, statementsOf } from "../src/diagram/statements.ts";
import type { Statement, StatementMap } from "../src/diagram/statements.ts";
import { architectureWriter } from "../src/diagram/write/architecture.ts";
import { c4Writer } from "../src/diagram/write/c4.ts";
import { classWriter } from "../src/diagram/write/class.ts";
import { erWriter } from "../src/diagram/write/er.ts";
import { flowWriter } from "../src/diagram/write/flow.ts";
import { RESERVED_IDS } from "../src/diagram/write/graph.ts";
import type { Declared, GraphWriter } from "../src/diagram/write/graph.ts";
import { stateWriter } from "../src/diagram/write/state.ts";
import { Unwritable } from "../src/diagram/write/text.ts";

/** Spec §4.5's rules 1 and 3 for the box-and-arrow types, over the corpus. */

const WRITERS = new Map<string, GraphWriter>([
	["flowchart-v2", flowWriter],
	["flowchart-elk", flowWriter],
	["swimlane", flowWriter],
	["classDiagram", classWriter],
	["stateDiagram", stateWriter],
	["er", erWriter],
	["architecture", architectureWriter],
	["c4", c4Writer],
]);

const folder = join(import.meta.dirname, "diagram-corpus");

/** The header a box-and-arrow source's first statement opens with. */
const CANVAS = /^(flowchart|graph|swimlane|classDiagram|stateDiagram|erDiagram|architecture|C4)/;

/** The first line of a source that is not its front matter. */
const headerLine = (source: string): string => {
	const lines = source.split("\n");
	const closing = lines[0]?.trim() === "---" ? lines.indexOf("---", 1) : -1;

	return (
		lines.slice(closing + 1).find((line) => line.trim() !== "" && !line.startsWith("%%")) ?? ""
	);
};

/** Every box-and-arrow source in the corpus, by its file's name. */
const corpus = readdirSync(folder)
	.filter((name) => name.endsWith(".mmd"))
	.sort()
	.map((name) => [name, readFileSync(join(folder, name), "utf8")] as const)
	.filter(([, source]) => CANVAS.test(headerLine(source)));

/**
 * Sources beside the corpus that write every outline, link, member, cardinality, side and macro a
 * writer prints, so that rule 3 reads each back.
 */
const EVERY: ReadonlyArray<readonly [string, string]> = [
	[
		"every flowchart outline and link",
		[
			"flowchart LR",
			'  a["Retry (6)"]',
			'  b("Rounded") --> c(["Stadium"]) --> d[["Subroutine"]]',
			'  e[("Cylinder<br>D1 database")] -.-> f(("Circle"))',
			'  g((("Double"))) ==> h{"Diamond?"}',
			'  i{{"Hexagon"}} --- j[/"Lean right"/]',
			String.raw`  k[\"Lean left"\] -.- l[/"Trapezoid"\]`,
			String.raw`  m[\"Inverted"/] === n>"Odd"]`,
			'  o(-"Ellipse"-) --x p@{ shape: cyl, label: "Cyl" }',
			'  q@{ shape: hex, label: "Hex" } -.-x r[Plain words]',
			"  r ==x s --o t",
			"  t -.-o u ==o v",
			"  v <--> w <-.-> x2 <==> y",
			"  y x--x z1 x-.-x z2 x==x z3",
			"  z3 o--o z4 o-.-o z5 o==o z6",
			"  z6 ~~~ z7",
			'  a -->|"Retry (6) times"| b',
			"  a -- Text label --> c",
			"  a -. dotted text .-> d",
			"  a == thick text ==> e",
			'  three["One<br>Two<br>Three"]',
			'  user@{ icon: "fa:user", form: "square", label: "User" }',
			'  md["`**Bold** text`"]',
			'  quote["Say #quot;hi#quot;"]',
			"  subgraph Just a title",
			"    lone",
			"  end",
			'  subgraph outer ["Outer (1)"]',
			"    subgraph inner [Inner]",
			"      deep",
			"    end",
			"  end",
		].join("\n"),
	],
	[
		"every class relation, member and annotation",
		[
			"classDiagram",
			'  class Webhook["Web hook (6)"] {',
			"    <<interface>>",
			"    +String id$",
			"    +apply(int n)* bool",
			"    -int retries",
			"    +issue #35;42#59; open",
			"    #count#59;",
			"  }",
			"  class Gen~T~",
			'  Webhook "1" ..> "*" Gen : feeds',
			"  Webhook <|-- Retried",
			"  Webhook *-- Part",
			"  Webhook o-- Pool",
			"  Webhook <|.. Impl",
			"  Webhook ..|> Port",
			"  Webhook <--> Peer : talks (6)",
			"  Webhook --() Sink",
			"  namespace Billing {",
			"    class Retrier",
			"  }",
		].join("\n"),
	],
	[
		"every state, choice and composite",
		[
			"stateDiagram-v2",
			"  [*] --> Received",
			'  state "Applied (6)" as Applied',
			"  Received : arrived",
			"  Received : signed",
			"  Received --> Applied : apply: now",
			"  state c <<choice>>",
			"  state f <<fork>>",
			"  state j <<join>>",
			"  Applied --> c",
			"  c --> f",
			"  f --> j",
			'  state "Retry loop" as Retrying {',
			"    [*] --> Waiting",
			"    Waiting --> Attempt : retry (6)",
			"  }",
			"  j --> Retrying",
			"  Retrying --> [*]",
		].join("\n"),
	],
	[
		"every er cardinality, alias and attribute",
		[
			"erDiagram",
			'  p["Person (6)"] {',
			'    string email PK, UK "login"',
			"    int age",
			"  }",
			"  ORDER {",
			"    string id PK",
			'    string note "see #35;42; now"',
			"  }",
			"  p ||--o{ ORDER : places",
			'  p |o--|| ADDRESS : "lives at"',
			"  p }o--o{ TAG : tagged",
			"  ORDER }|..|{ LINE_ITEM : contains",
			'  ORDER u--o{ NOTE : "has (6)"',
			"  p one or more to zero or one CARD : holds",
			'  "LINE ITEM" ||--o{ X : y',
			'  ORDER ||--|| SHIPMENT : ""',
		].join("\n"),
	],
	[
		"every architecture side, head and group",
		[
			"architecture-beta",
			"  group cloud(cloud)[Cloud]",
			"  group api(server)[Billing API] in cloud",
			"  service webhooks(server)[webhooks] in api",
			'  service ledger(database)["LEDGER (D1)"] in api',
			"  service stripe(internet)[Stripe]",
			"  service bare",
			"  junction hub in cloud",
			"  stripe:R --> L:webhooks",
			"  webhooks:R --> L:ledger",
			"  webhooks:B <-- T:hub",
			"  hub:L <--> R:bare",
			"  ledger{group}:R -- L:stripe",
		].join("\n"),
	],
	[
		"every c4 macro and relation",
		[
			"C4Component",
			"  title Billing parts",
			'  Person_Ext(customer, "Customer, outside", "Pays")',
			'  Container_Boundary(api, "API") {',
			'    Component(router, "Router", "Hono", "Routes (6) requests")',
			'    ComponentDb(cache, "Cache", "KV")',
			'    ComponentQueue_Ext(queue, "Queue")',
			'    Component(bare, "Bare", "", "No technology")',
			"  }",
			'  SystemDb_Ext(bank, "Bank")',
			'  Rel_U(customer, router, "Calls", "HTTPS")',
			'  Rel_Back(router, cache, "Reads")',
			'  BiRel(router, queue, "Sends")',
			'  Rel_L(router, bank, "Pays")',
			'  Rel_R(bank, bare, "Settles")',
			'  Rel_D(queue, bare, "Feeds")',
			'  Rel(router, bare, "")',
		].join("\n"),
	],
];

const SOURCES: ReadonlyArray<readonly [string, string]> = [...corpus, ...EVERY];

/** A source's model, which must parse as a box-and-arrow diagram. */
const canvasOf = async (source: string): Promise<CanvasModel> => {
	const answer = await read(source);

	if (!answer.ok) {
		throw new Error(`Mermaid refused it, line ${answer.line}: ${answer.message}\n${source}`);
	}

	if (answer.value.family !== "canvas") {
		throw new Error(`A ${answer.value.family} diagram, not a canvas.`);
	}

	return answer.value;
};

const writerOf = (type: string): GraphWriter => {
	const writer = WRITERS.get(type);

	if (writer === undefined) {
		throw new Error(`No graph writer for ${type}.`);
	}

	return writer;
};

/** A source with its model, its statement map, its writer and its header line. */
interface Read {
	readonly source: string;
	readonly model: CanvasModel;
	readonly map: StatementMap;
	readonly writer: GraphWriter;
	readonly header: string;
}

/** A source read whole: its statement map accounts for all of the parse, unless `whole` is false. */
const readAll = async (source: string, whole = true): Promise<Read> => {
	const model = await canvasOf(source);
	const map = await statementMap(source, model.type);
	const header = map.statements.find((each) => each.kind === "header");

	if (whole) {
		expect(map.whole).toBe(true);
	}

	return {
		source,
		model,
		map,
		writer: writerOf(model.type),
		header: header === undefined ? "" : source.slice(header.from, header.to),
	};
};

const textOf = (source: string, statement: Statement): string =>
	source.slice(statement.from, statement.to);

/** The source with one statement's text put in place of what it was. */
const spliced = (source: string, statement: Statement, text: string): string =>
	`${source.slice(0, statement.from)}${text}${source.slice(statement.to)}`;

/** Each statement and each part it declares; a close declares what its open does, so it is left out. */
/**
 * A state's concurrent region (`Active/region-2`): its block's open and its dividers declare it, and
 * no writer prints one, since a region is the lines between two dividers.
 */
const REGION = /\/region-\d+$/;

/** Each part a statement declares, with the statement, but a state's regions. */
const declared = (map: StatementMap) =>
	map.statements.flatMap((statement) =>
		statement.kind === "close"
			? []
			: statement.declares.flatMap((part) =>
					part.kind === "group" && REGION.test(part.id) ? [] : [[statement, part] as const],
				),
	);

const boxOf = (model: CanvasModel, id: string): Box => {
	const box = model.boxes.find((each) => each.id === id);

	if (box === undefined) {
		throw new Error(`No box ${id}.`);
	}

	return box;
};

const groupOf = (model: CanvasModel, id: string): Group => {
	const group = model.groups.find((each) => each.id === id);

	if (group === undefined) {
		throw new Error(`No group ${id}.`);
	}

	return group;
};

const arrowOf = (model: CanvasModel, from: string, to: string, nth: number): Arrow => {
	const arrow = model.arrows.find(
		(each) => each.from === from && each.to === to && each.nth === nth,
	);

	if (arrow === undefined) {
		throw new Error(`No arrow ${from} to ${to}, ${nth}.`);
	}

	return arrow;
};

/** Which of the arrows between its ends a statement declares this one as: 0 unless it holds two. */
const indexIn = (statement: Statement, from: string, to: string, nth: number): number =>
	statement.declares.filter(
		(part) => part.kind === "arrow" && part.from === from && part.to === to && part.nth < nth,
	).length;

/** Mermaid's ids for what the source gives only a name (a subgraph with a title alone). */
const GENERATED = /^subGraph\d+$/;

/** A group's id where the source gives one, else its name: ids Mermaid makes up compare by name. */
/** A group as it compares: by name where Mermaid made its id up, and a state's region as its state. */
const groupKey = (model: CanvasModel, id: string | undefined): string | undefined =>
	id !== undefined && GENERATED.test(id)
		? `named ${model.groups.find((group) => group.id === id)?.name ?? ""}`
		: id?.replace(REGION, "");

const keyedBox = (model: CanvasModel, box: Box | undefined) =>
	box === undefined ? undefined : { ...box, group: groupKey(model, box.group) };

const keyedGroup = (model: CanvasModel, group: Group | undefined) =>
	group === undefined
		? undefined
		: { ...group, id: groupKey(model, group.id), parent: groupKey(model, group.parent) };

/** The groups a group is in, outermost first. */
const ancestors = (model: CanvasModel, id: string | undefined): ReadonlyArray<Group> => {
	const found: Array<Group> = [];
	let at = id;

	while (at !== undefined) {
		const group = groupOf(model, at);

		// A region is no block of its own: what is in it is in its state's block.
		if (!REGION.test(group.id)) {
			found.unshift(group);
		}

		at = group.parent;
	}

	return found;
};

/**
 * A written statement where it sits: in the blocks of the groups it is in; for architecture, whose
 * groups are lines, after those groups' own lines.
 */
const placed = (read: Read, written: string, group: string | undefined): string => {
	const groups = ancestors(read.model, group);

	if (read.model.type === "architecture") {
		return [
			...groups.map((each) => read.writer.writeStatement({ kind: "group", group: each }, "")),
			written,
		].join("\n");
	}

	return groups.reduceRight(
		(inside, each) =>
			read.writer.writeStatement({ kind: "group", group: each, inside: [inside] }, ""),
		written,
	);
};

/** What Mermaid reads of a body of statements under the diagram's header. */
const readUnder = (read: Read, body: string): Promise<CanvasModel> =>
	canvasOf(`${read.header}\n${body}`);

/**
 * What a group's block holds when it is written alone: its boxes, named or (c4) declared, and the
 * groups in it, each with what it holds (some types refuse an empty block).
 */
const insideOf = (read: Read, group: Group): ReadonlyArray<string> => [
	...read.model.boxes.flatMap((box) =>
		box.group?.replace(REGION, "") === group.id
			? [read.writer.mention(box.id) ?? read.writer.writeStatement({ kind: "box", box }, "")]
			: [],
	),
	...read.model.groups.flatMap((each) =>
		!REGION.test(each.id) && each.parent?.replace(REGION, "") === group.id
			? [
					read.writer.writeStatement(
						{ kind: "group", group: each, inside: insideOf(read, each) },
						"",
					),
				]
			: [],
	),
];

/** A box with another name, so an edit to the box as the model holds it has a name to put back. */
const otherBox = (box: Box): Box => ({ ...box, name: `${box.name} (was)` });

/** An arrow with another label and another line, so an edit to it as the model holds it has both to put back. */
const otherArrow = (arrow: Arrow, type: string): Arrow => {
	const stroke: Arrow["stroke"] = arrow.stroke === "dotted" ? "normal" : "dotted";

	// Only a flowchart's line can be told apart from its heads: elsewhere the kind is the line.
	return type.startsWith("flowchart") || type === "swimlane"
		? { ...arrow, label: `${arrow.label ?? ""} (was)`, stroke }
		: { ...arrow, label: `${arrow.label ?? ""} (was)` };
};

describe("rule 1: no edits gives the source byte for byte", () => {
	it("covers every box-and-arrow type in the corpus", () => {
		const types = new Set(corpus.map(([name]) => name));

		for (const name of [
			"flowchart-v2.mmd",
			"flowchart-elk.mmd",
			"swimlane.mmd",
			"classDiagram.mmd",
			"stateDiagram.mmd",
			"er.mmd",
			"architecture.mmd",
			"c4.mmd",
		]) {
			expect(types.has(name), name).toBe(true);
		}
	});

	it.each(SOURCES)(
		"%s: an edit to what a statement already says gives it back as it is",
		async (_name, source) => {
			const read = await readAll(source);
			let checked = 0;

			for (const [statement, part] of declared(read.map)) {
				const text = textOf(source, statement);

				switch (part.kind) {
					// A box's label is checked below, at the statement that gives it.
					case "box":
						break;

					case "arrow": {
						const arrow = arrowOf(read.model, part.from, part.to, part.nth);
						const index = indexIn(statement, part.from, part.to, part.nth);

						// The edit is from another label and line to the arrow's own: nothing to change.
						const edited = read.writer.editStatement(
							text,
							{ kind: "arrow", arrow: otherArrow(arrow, read.model.type), index },
							{ kind: "arrow", arrow, index },
						);

						expect(edited, text).toBe(text);
						expect(
							read.writer.editStatement(
								text,
								{ kind: "arrow", arrow, index },
								{ kind: "arrow", arrow, index },
							),
						).toBe(text);
						checked += 2;
						break;
					}

					case "group": {
						if (statement.kind === "open" || read.model.type === "architecture") {
							const group = groupOf(read.model, part.id);

							// A class namespace has no name to edit but its id, so it takes only itself.
							const was =
								read.model.type === "classDiagram"
									? group
									: { ...group, name: `${group.name} (was)` };

							expect(
								read.writer.editStatement(
									text,
									{ kind: "group", group: was },
									{ kind: "group", group },
								),
								text,
							).toBe(text);
							checked += 1;
						}

						break;
					}

					default:
						throw new Error(`A canvas statement declared a ${part.kind}.`);
				}
			}

			// The statement that gives each box its label, edited to the label it gives, is as it was.
			for (const box of read.model.boxes) {
				const giving = statementsOf(read.map, { kind: "box", id: box.id }).filter((each) =>
					read.writer.labels(textOf(source, each), box.id),
				);

				const giver = read.writer.labelledBy === "first" ? giving[0] : giving.at(-1);

				const at =
					giver === undefined ? statementsOf(read.map, { kind: "box", id: box.id }) : [giver];

				for (const each of at) {
					const edited = read.writer.editStatement(
						textOf(source, each),
						{ kind: "box", box: otherBox(box) },
						{ kind: "box", box },
					);

					// A box no statement labels is named by its id, so a mention of it reads as it already;
					// where the statement is no mention that can hold a label (a relation, a transition), null.
					if (giver !== undefined || edited !== null) {
						expect(edited, textOf(source, each)).toBe(textOf(source, each));
						checked += 1;
					} else {
						expect(LABELLED_ELSEWHERE.has(read.model.type), textOf(source, each)).toBe(true);
						expect([box.id, ""], box.id).toContain(box.name);
					}
				}
			}

			expect(checked).toBeGreaterThan(0);
		},
		60_000,
	);
});

/** The types where a box may be named in a statement that can't hold its label: a relation, a transition, an edge. */
const LABELLED_ELSEWHERE = new Set(["classDiagram", "stateDiagram", "er", "architecture", "c4"]);

describe("rule 3: what a writer prints from what a statement declares reads back as it", () => {
	it.each(SOURCES)(
		"%s",
		async (_name, source) => {
			const read = await readAll(source);
			let checked = 0;

			for (const [statement, part] of declared(read.map)) {
				switch (part.kind) {
					case "box": {
						const box = boxOf(read.model, part.id);

						// A lollipop's interface is declared by its relation, and read back from it.
						const lollipop =
							read.model.type === "classDiagram" && box.shape !== "classBox"
								? read.model.arrows.find((arrow) => arrow.to === box.id || arrow.from === box.id)
								: undefined;

						const written =
							lollipop === undefined
								? read.writer.writeStatement({ kind: "box", box }, "")
								: read.writer.writeStatement({ kind: "arrow", arrow: lollipop }, "");

						const back = await readUnder(read, placed(read, written, box.group));

						expect(
							keyedBox(
								back,
								back.boxes.find((each) => each.id === box.id),
							),
							written,
						).toEqual(keyedBox(read.model, box));
						break;
					}

					case "arrow": {
						const arrow = arrowOf(read.model, part.from, part.to, part.nth);
						const written = read.writer.writeStatement({ kind: "arrow", arrow }, "");

						// An architecture edge joins services that come before it.
						const ends =
							read.model.type === "architecture"
								? [...new Set([arrow.from, arrow.to])].map((id) =>
										placed(
											read,
											read.writer.writeStatement({ kind: "box", box: boxOf(read.model, id) }, ""),
											boxOf(read.model, id).group,
										),
									)
								: [];

						const back = await readUnder(
							read,
							[...new Set(ends.flatMap((each) => each.split("\n")))].concat(written).join("\n"),
						);

						expect(
							back.arrows.find((each) => each.from === arrow.from && each.to === arrow.to),
							written,
						).toEqual({ ...arrow, nth: 0 });
						break;
					}

					case "group": {
						const group = groupOf(read.model, part.id);

						const written = read.writer.writeStatement(
							{ kind: "group", group, inside: insideOf(read, group) },
							"",
						);

						const back = await readUnder(read, placed(read, written, group.parent));

						const found =
							back.groups.find((each) => each.id === group.id) ??
							back.groups.find((each) => GENERATED.test(each.id) && each.name === group.name);

						expect(keyedGroup(back, found), written).toEqual(keyedGroup(read.model, group));
						break;
					}

					default:
						throw new Error(`A canvas statement declared a ${part.kind}.`);
				}

				expect(statement.declares.length).toBeGreaterThan(0);
				checked += 1;
			}

			expect(checked).toBeGreaterThan(0);
		},
		60_000,
	);

	it('quotes a label Mermaid would refuse plain: a["Retry (6)"]', async () => {
		// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
		const box: Box = { id: "a", name: "Retry (6)", lines: [], shape: "squareRect" };
		const written = flowWriter.writeStatement({ kind: "box", box }, "  ");

		expect(written).toBe('  a["Retry (6)"]');

		const back = await canvasOf(`flowchart LR\n${written}`);

		expect(back.boxes).toEqual([box]);
	});

	it("writes an architecture edge's title between its dashes, and reads it back", async () => {
		const arrow: Arrow = {
			from: "a",
			to: "b",
			nth: 0,
			label: "both (6)",
			stroke: "normal",
			kind: "<-->",
			sides: { from: "L", to: "R" },
		};

		const written = architectureWriter.writeStatement({ kind: "arrow", arrow }, "  ");

		expect(written).toBe('  a:L <-["both (6)"]-> R:b');

		const back = await canvasOf(
			`architecture-beta\n  service a(server)[A]\n  service b(server)[B]\n${written}`,
		);

		expect(back.arrows).toEqual([arrow]);
	});

	it("writes a new box and arrow as the spec's board 1 does, its # left as it is", () => {
		expect(
			flowWriter.writeStatement(
				{
					kind: "box",
					box: {
						id: "alert_on_call",
						name: "Alert on-call",
						second: "Slack #billing-ops",
						lines: [],
						// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
						shape: "squareRect",
					},
				},
				"  ",
			),
		).toBe('  alert_on_call["Alert on-call<br>Slack #billing-ops"]');

		expect(
			flowWriter.writeStatement(
				{
					kind: "arrow",
					arrow: {
						from: "dead_letters",
						to: "alert_on_call",
						nth: 0,
						stroke: "normal",
						kind: "arrow_point",
					},
				},
				"  ",
			),
		).toBe("  dead_letters --> alert_on_call");
	});

	it("writes a group's block at its indent, what it holds a step in", () => {
		const written = classWriter.writeStatement(
			{
				kind: "group",
				group: { id: "Billing", name: "Billing" },
				inside: [
					classWriter.writeStatement(
						{
							kind: "box",
							// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
							box: { id: "Retrier", name: "Retrier", lines: ["+run() void"], shape: "classBox" },
						},
						"",
					),
				],
			},
			"  ",
		);

		expect(written).toBe(
			"  namespace Billing {\n    class Retrier {\n      +run() void\n    }\n  }",
		);
	});
});

/** An edit to one statement of a source, as a writer makes it, and the model Mermaid should read after it. */
interface SpanEdit {
	readonly name: string;
	readonly source: string;
	/** The statement edited, as the source writes it. */
	readonly statement: string;
	readonly edit: (
		writer: GraphWriter,
		text: string,
		model: CanvasModel,
	) => { readonly text: string | null; readonly model: CanvasModel };
	/** The statement after the edit, byte for byte. */
	readonly becomes: string;
	/** What the model holds no field for, which must still be in the source after the edit. */
	readonly kept: ReadonlyArray<string>;
}

/** An edit of a box: `change` gives the box after it. */
const rebox =
	(id: string, change: (box: Box) => Box): SpanEdit["edit"] =>
	(writer, text, model) => {
		const box = boxOf(model, id);
		const after = change(box);

		return {
			text: writer.editStatement(text, { kind: "box", box }, { kind: "box", box: after }),
			model: { ...model, boxes: model.boxes.map((each) => (each.id === id ? after : each)) },
		};
	};

/** A box renamed, its second line set to `second`, or taken away where none is given. */
const renameBox = (id: string, name: string, second?: string): SpanEdit["edit"] =>
	rebox(id, (box) => {
		const { second: _left, ...rest } = box;

		return second === undefined ? { ...rest, name } : { ...rest, name, second };
	});

/** An edit of the first arrow between two ends: `change` gives the arrow after it. */
const rearrow =
	(from: string, to: string, change: (arrow: Arrow) => Arrow): SpanEdit["edit"] =>
	(writer, text, model) => {
		const arrow = arrowOf(model, from, to, 0);
		const after = change(arrow);

		return {
			text: writer.editStatement(text, { kind: "arrow", arrow }, { kind: "arrow", arrow: after }),
			model: { ...model, arrows: model.arrows.map((each) => (each === arrow ? after : each)) },
		};
	};

const relabelArrow = (from: string, to: string, label: string | undefined): SpanEdit["edit"] =>
	rearrow(from, to, (arrow) => {
		const { label: _left, ...rest } = arrow;

		return label === undefined ? rest : { ...rest, label };
	});

const restroke = (
	from: string,
	to: string,
	stroke: Arrow["stroke"],
	kind: string,
): SpanEdit["edit"] => rearrow(from, to, (arrow) => ({ ...arrow, stroke, kind }));

/** An edit of a group: `change` gives the group after it. */
const regroup =
	(id: string, change: (group: Group) => Group): SpanEdit["edit"] =>
	(writer, text, model) => {
		const group = groupOf(model, id);
		const after = change(group);

		return {
			text: writer.editStatement(text, { kind: "group", group }, { kind: "group", group: after }),
			model: { ...model, groups: model.groups.map((each) => (each.id === id ? after : each)) },
		};
	};

const relabelGroup = (id: string, name: string): SpanEdit["edit"] =>
	regroup(id, (group) => ({ ...group, name }));

/**
 * One case for each thing Mermaid parses that the model holds no field for (task-U2-report.md's
 * list, in the box-and-arrow families): an edit to a part, beside or inside it, changes only the span
 * it edits, the thing's text is still there, and Mermaid still reads it.
 */
const SPAN_EDITS: ReadonlyArray<SpanEdit> = [
	{
		name: "every type: accTitle and accDescr; kept only in the source, front matter title, displayMode, config and positions, a directive and a comment",
		source: [
			"---",
			"title: Billing",
			"displayMode: compact",
			"config:",
			"  flowchart:",
			"    curve: basis",
			"positions:",
			"  a: [0, 170]",
			"---",
			'%%{init: {"flowchart": {"htmlLabels": false}}}%%',
			"flowchart LR",
			"  accTitle: Billing flow",
			"  accDescr: How a payment moves",
			"  %% the agent's own comment",
			'  a["Stripe"] --> b',
		].join("\n"),
		statement: 'a["Stripe"] --> b',
		edit: renameBox("a", "Stripe (6)"),
		becomes: 'a["Stripe (6)"] --> b',
		kept: [
			"title: Billing",
			"displayMode: compact",
			"    curve: basis",
			"  a: [0, 170]",
			'%%{init: {"flowchart": {"htmlLabels": false}}}%%',
			"accTitle: Billing flow",
			"accDescr: How a payment moves",
			"%% the agent's own comment",
		],
	},
	{
		name: "canvas: classDef, class, style, :::name, click and a tooltip",
		source: [
			"flowchart LR",
			'  a["A"]:::hot --> b',
			"  classDef hot fill:#f96",
			"  class b hot",
			"  style a fill:#f00",
			'  click a "https://example.com" "A tooltip"',
			'  click b callback "Another tooltip"',
		].join("\n"),
		statement: 'a["A"]:::hot --> b',
		edit: renameBox("a", "Apply (6)"),
		becomes: 'a["Apply (6)"]:::hot --> b',
		kept: [
			":::hot",
			"classDef hot fill:#f96",
			"class b hot",
			"style a fill:#f00",
			'click a "https://example.com" "A tooltip"',
			'click b callback "Another tooltip"',
		],
	},
	{
		name: "class: cssClass, click, link, callback and :::name",
		source: [
			"classDiagram",
			"  class A:::hot",
			"  class B",
			'  cssClass "B" hot',
			'  click A href "https://example.com" "tip"',
			'  link B "https://example.com" "tip"',
			'  callback A "fn" "tip"',
			"  A --> B : uses",
			"  classDef hot fill:#f00",
		].join("\n"),
		statement: "class A:::hot",
		edit: renameBox("A", "Account (6)"),
		becomes: 'class A["Account (6)"]:::hot',
		kept: [":::hot", 'cssClass "B" hot', 'link B "https://example.com" "tip"', 'callback A "fn"'],
	},
	{
		name: "state: :::name, classDef, class and style",
		source: [
			"stateDiagram-v2",
			"  A:::hot --> B : go",
			"  classDef hot fill:#f00",
			"  class B hot",
			"  style A fill:#f00",
		].join("\n"),
		statement: "A:::hot --> B : go",
		edit: relabelArrow("A", "B", "go on (6)"),
		becomes: "A:::hot --> B : go on (6)",
		kept: ["A:::hot", "classDef hot fill:#f00", "class B hot", "style A fill:#f00"],
	},
	{
		name: "er: :::name, classDef, class and style",
		source: [
			"erDiagram",
			"  A:::hot ||--o{ B : x",
			"  classDef hot fill:#f00",
			"  class B hot",
			"  style A fill:#f00",
		].join("\n"),
		statement: "A:::hot ||--o{ B : x",
		edit: relabelArrow("A", "B", "places (6)"),
		becomes: 'A:::hot ||--o{ B : "places (6)"',
		kept: ["A:::hot", "classDef hot fill:#f00"],
	},
	{
		name: "flowchart: an edge's length",
		source: "flowchart LR\n  a --->|go| b\n  a -..-> b",
		statement: "a --->|go| b",
		edit: relabelArrow("a", "b", "go on (6)"),
		becomes: 'a --->|"go on (6)"| b',
		kept: ["--->", "-..->"],
	},
	{
		name: "flowchart: an edge's id, its @{} properties and linkStyle",
		source: [
			"flowchart LR",
			"  a e1@--> b",
			"  e1@{ animate: true }",
			"  linkStyle 0 stroke:#f00",
		].join("\n"),
		statement: "a e1@--> b",
		edit: relabelArrow("a", "b", "retry"),
		becomes: "a e1@-->|retry| b",
		kept: ["e1@-->", "e1@{ animate: true }", "linkStyle 0 stroke:#f00"],
	},
	{
		name: "flowchart: restroking an edge keeps its id and its label",
		source: "flowchart LR\n  a e1@-->|go| b\n  e1@{ animate: true }",
		statement: "a e1@-->|go| b",
		edit: restroke("a", "b", "dotted", "arrow_point"),
		becomes: "a e1@-.->|go| b",
		kept: ["e1@", "|go|"],
	},
	{
		name: "flowchart: restroking an edge written round its text",
		source: "flowchart LR\n  a -- go on --> b",
		statement: "a -- go on --> b",
		edit: restroke("a", "b", "thick", "arrow_point"),
		becomes: "a == go on ==> b",
		kept: ["go on"],
	},
	{
		name: "flowchart: a box's @{} properties other than shape, label and icon",
		source:
			'flowchart LR\n  a@{ img: "https://example.com/a.png", label: "A", pos: "t", w: 60, h: 60, constraint: "on" }',
		statement:
			'a@{ img: "https://example.com/a.png", label: "A", pos: "t", w: 60, h: 60, constraint: "on" }',
		edit: renameBox("a", "Avatar (6)"),
		becomes:
			'a@{ img: "https://example.com/a.png", label: "Avatar (6)", pos: "t", w: 60, h: 60, constraint: "on" }',
		kept: ['img: "https://example.com/a.png"', 'pos: "t"', "w: 60", "h: 60", 'constraint: "on"'],
	},
	{
		name: "flowchart: a markdown label",
		source: 'flowchart LR\n  a["`**Bold** text`"]',
		statement: 'a["`**Bold** text`"]',
		edit: renameBox("a", "**Bolder** text"),
		becomes: 'a["`**Bolder** text`"]',
		kept: ['"`', '`"'],
	},
	{
		name: "flowchart: a subgraph's own direction",
		source: "flowchart LR\n  subgraph g [Group]\n    direction TB\n    a\n  end",
		statement: "subgraph g [Group]",
		edit: relabelGroup("g", "Group (6)"),
		becomes: 'subgraph g ["Group (6)"]',
		kept: ["direction TB"],
	},
	{
		name: "flowchart: <br/> as the source spells it, when only the name changes",
		source: 'flowchart LR\n  a["One<br/>Two"]',
		statement: 'a["One<br/>Two"]',
		edit: renameBox("a", "Uno", "Two"),
		becomes: 'a["Uno<br/>Two"]',
		kept: ["<br/>"],
	},
	{
		name: "flowchart: a third line inside the second, when only the name changes",
		source: 'flowchart LR\n  a["One<br>Two<br />Three"]',
		statement: 'a["One<br>Two<br />Three"]',
		edit: renameBox("a", "Uno", "Two<br>Three"),
		becomes: 'a["Uno<br>Two<br />Three"]',
		kept: ["<br />Three"],
	},
	{
		name: "flowchart: an outline by the name the source gives it (cyl, not cylinder)",
		source: 'flowchart LR\n  a@{ shape: cyl, label: "Ledger" }',
		statement: 'a@{ shape: cyl, label: "Ledger" }',
		edit: renameBox("a", "Ledger (D1)"),
		becomes: 'a@{ shape: cyl, label: "Ledger (D1)" }',
		kept: ["shape: cyl"],
	},
	{
		name: "class: generics on a class",
		source: "classDiagram\n  class Gen~T~ {\n    +T value\n  }\n  Gen~T~ --> Other : uses",
		statement: "class Gen~T~ {",
		edit: renameBox("Gen", "Generic (6)"),
		becomes: 'class Gen~T~["Generic (6)"] {',
		kept: ["Gen~T~"],
	},
	{
		name: "class: generics on a relation's end",
		source: "classDiagram\n  class Gen~T~\n  Gen~T~ --> Other : uses",
		statement: "Gen~T~ --> Other : uses",
		edit: relabelArrow("Gen", "Other", "uses (6)"),
		becomes: "Gen~T~ --> Other : uses (6)",
		kept: ["Gen~T~ -->"],
	},
	{
		name: "class: notes",
		source: [
			"classDiagram",
			"  class Webhook",
			'  note for Webhook "Retried six times"',
			'  note "A free note"',
		].join("\n"),
		statement: "class Webhook",
		edit: renameBox("Webhook", "Web hook"),
		becomes: 'class Webhook["Web hook"]',
		kept: ['note for Webhook "Retried six times"', 'note "A free note"'],
	},
	{
		name: "class: annotations after the first",
		source: [
			"classDiagram",
			"  class A {",
			"    <<interface>>",
			"    <<service>>",
			"    +run() void",
			"  }",
			"  <<entity>> A",
		].join("\n"),
		statement: "class A {",
		edit: renameBox("A", "Account"),
		becomes: 'class A["Account"] {',
		kept: ["<<interface>>", "<<service>>", "<<entity>> A"],
	},
	{
		name: "class: kept only in the source, the order of members against methods",
		source: "classDiagram\n  class A {\n    +run() void\n    +String id\n  }",
		statement: "class A {",
		edit: renameBox("A", "Account"),
		becomes: 'class A["Account"] {',
		kept: ["    +run() void\n    +String id"],
	},
	{
		name: "class: lollipops, two to one interface",
		source: "classDiagram\n  A --() I : serves\n  B --() I",
		statement: "A --() I : serves",
		edit: relabelArrow("A", "I", "serves (6)"),
		becomes: "A --() I : serves (6)",
		kept: ["A --() I", "B --() I"],
	},
	{
		name: "class: restroking a relation keeps its cardinalities' place",
		source: 'classDiagram\n  Port "1" --> "*" Queue : feeds',
		statement: 'Port "1" --> "*" Queue : feeds',
		edit: restroke("Port", "Queue", "dotted", '"1" ..> "*"'),
		becomes: 'Port "1" ..> "*" Queue : feeds',
		kept: [": feeds"],
	},
	{
		name: "state: notes",
		source: [
			"stateDiagram-v2",
			'  state "Applied" as A',
			"  A --> B",
			"  note right of A : a note",
			"  note left of B",
			"    two lines",
			"  end note",
		].join("\n"),
		statement: 'state "Applied" as A',
		edit: renameBox("A", "Applied (6)"),
		becomes: 'state "Applied (6)" as A',
		kept: ["note right of A : a note", "note left of B\n    two lines\n  end note"],
	},
	{
		name: "state: a composite state's own direction",
		source: "stateDiagram-v2\n  state Comp {\n    direction LR\n    A --> B\n  }",
		statement: "state Comp {",
		edit: relabelGroup("Comp", "Composite (6)"),
		becomes: 'state "Composite (6)" as Comp {',
		kept: ["direction LR"],
	},
	{
		name: "state: a start and an end, [*]",
		source: "stateDiagram-v2\n  [*] --> A : begin\n  A --> [*]",
		statement: "[*] --> A : begin",
		edit: relabelArrow("[*]", "A", "begin (6)"),
		becomes: "[*] --> A : begin (6)",
		kept: ["[*] --> A", "A --> [*]"],
	},
	{
		name: "state: a description gives the name",
		source: "stateDiagram-v2\n  Received : arrived\n  Received : signed",
		statement: "Received : arrived",
		edit: renameBox("Received", "came in (6)"),
		becomes: "Received : came in (6)",
		kept: ["Received : signed"],
	},
	{
		name: "state: concurrent regions, named by their place in their state",
		source: [
			"stateDiagram-v2",
			"  state Active {",
			'    state "Waiting" as A',
			"    A --> B",
			"    --",
			"    C --> D",
			"  }",
		].join("\n"),
		statement: 'state "Waiting" as A',
		edit: renameBox("A", "Waiting (6)"),
		becomes: 'state "Waiting (6)" as A',
		kept: ["    --\n"],
	},
	{
		name: "er: cardinalities written as words",
		source: "erDiagram\n  p one or more to zero or one CARD : holds",
		statement: "p one or more to zero or one CARD : holds",
		edit: relabelArrow("p", "CARD", "holds (6)"),
		becomes: 'p one or more to zero or one CARD : "holds (6)"',
		kept: ["one or more to zero or one"],
	},
	{
		name: "er: restroking a relationship",
		source: "erDiagram\n  A ||--o{ B : places",
		statement: "A ||--o{ B : places",
		edit: restroke("A", "B", "dotted", "||..o{"),
		becomes: "A ||..o{ B : places",
		kept: [": places"],
	},
	{
		name: "architecture: a group's icon",
		source: "architecture-beta\n  group api(cloud)[Billing]\n  service a(server)[A] in api",
		statement: "group api(cloud)[Billing]",
		edit: relabelGroup("api", "Payments"),
		becomes: "group api(cloud)[Payments]",
		kept: ["(cloud)"],
	},
	{
		name: "architecture: an edge's title, in place",
		source: [
			"architecture-beta",
			"  service a(server)[A]",
			"  service b(server)[B]",
			"  a:R -[apply]-> L:b",
		].join("\n"),
		statement: "a:R -[apply]-> L:b",
		edit: relabelArrow("a", "b", "apply (6)"),
		becomes: 'a:R -["apply (6)"]-> L:b',
		kept: ["a:R -[", "]-> L:b"],
	},
	{
		name: "architecture: an edge's sides and a group's edge",
		source: [
			"architecture-beta",
			"  group api(cloud)[Billing]",
			"  service a(server)[A] in api",
			"  service b(server)[B]",
			"  a{group}:R --> L:b",
		].join("\n"),
		statement: "a{group}:R --> L:b",
		edit: relabelArrow("a", "b", "calls (6)"),
		becomes: 'a{group}:R -["calls (6)"]-> L:b',
		kept: ["a{group}:R", "L:b"],
	},
	{
		name: "c4: the diagram's own type",
		source: 'C4Deployment\n  Deployment_Node(n, "Node", "Workers") {\n    Container(a, "API")\n  }',
		statement: 'Container(a, "API")',
		edit: renameBox("a", "API (6)"),
		becomes: 'Container(a, "API (6)")',
		kept: ["C4Deployment", 'Deployment_Node(n, "Node", "Workers")'],
	},
	{
		name: "c4: a boundary's type and description",
		source: [
			"C4Context",
			'  Enterprise_Boundary(y, "Y") {',
			'    System_Boundary(z, "Z") {',
			'      Boundary(x, "X", "domain") {',
			'        Person(a, "A")',
			"      }",
			"    }",
			"  }",
		].join("\n"),
		statement: 'Boundary(x, "X", "domain") {',
		edit: relabelGroup("x", "Domain (6)"),
		becomes: 'Boundary(x, "Domain (6)", "domain") {',
		kept: ['Enterprise_Boundary(y, "Y")', 'System_Boundary(z, "Z")', '"domain"'],
	},
	{
		name: "c4: a system boundary's macro",
		source: 'C4Context\n  System_Boundary(z, "Z") {\n    Person(a, "A")\n  }',
		statement: 'System_Boundary(z, "Z") {',
		edit: relabelGroup("z", "Zone"),
		becomes: 'System_Boundary(z, "Zone") {',
		kept: ["System_Boundary("],
	},
	{
		name: "c4: a relation's technology and description",
		source: [
			"C4Context",
			'  Person(a, "A")',
			'  System(b, "B")',
			'  Rel(a, b, "Uses", "HTTPS", "Every payment", $tags="v1")',
		].join("\n"),
		statement: 'Rel(a, b, "Uses", "HTTPS", "Every payment", $tags="v1")',
		edit: relabelArrow("a", "b", "Pays (6)"),
		becomes: 'Rel(a, b, "Pays (6)", "HTTPS", "Every payment", $tags="v1")',
		kept: ['"HTTPS"', '"Every payment"', '$tags="v1"'],
	},
	{
		name: "c4: an element's sprite, tags, link and $-named arguments",
		source:
			'C4Context\n  Person(a, "A", "Pays", $sprite="users", $tags="v1", $link="https://example.com")',
		statement: 'Person(a, "A", "Pays", $sprite="users", $tags="v1", $link="https://example.com")',
		edit: renameBox("a", "Account (6)", "Pays twice"),
		becomes:
			'Person(a, "Account (6)", "Pays twice", $sprite="users", $tags="v1", $link="https://example.com")',
		kept: ['$sprite="users"', '$tags="v1"', '$link="https://example.com"'],
	},
	{
		name: "c4: a description given by name",
		source: 'C4Context\n  Person(a, "A", $descr="Pays")',
		statement: 'Person(a, "A", $descr="Pays")',
		edit: renameBox("a", "A", "Pays twice"),
		becomes: 'Person(a, "A", $descr="Pays twice")',
		kept: ["$descr="],
	},
	{
		name: "c4: UpdateElementStyle, UpdateRelStyle and UpdateLayoutConfig; kept only in the source, RelIndex's number",
		source: [
			"C4Dynamic",
			'  Person(a, "A")',
			'  Person(b, "B")',
			'  RelIndex(1, a, b, "Calls", "HTTPS")',
			'  UpdateElementStyle(a, $fontColor="red")',
			'  UpdateRelStyle(a, b, $textColor="blue", $offsetY="-10")',
			'  UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")',
		].join("\n"),
		statement: 'RelIndex(1, a, b, "Calls", "HTTPS")',
		edit: relabelArrow("a", "b", "Calls (6)"),
		becomes: 'RelIndex(1, a, b, "Calls (6)", "HTTPS")',
		kept: [
			"RelIndex(1, a, b,",
			'UpdateElementStyle(a, $fontColor="red")',
			'UpdateRelStyle(a, b, $textColor="blue", $offsetY="-10")',
			'UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")',
		],
	},
	{
		name: "flowchart: restroking an edge keeps its length",
		source: "flowchart LR\n  a --->|go| b",
		statement: "a --->|go| b",
		edit: restroke("a", "b", "dotted", "arrow_point"),
		becomes: "a -..->|go| b",
		kept: ["|go|"],
	},
	{
		name: "flowchart: restroking an open edge keeps its length",
		source: "flowchart LR\n  a ---- b",
		statement: "a ---- b",
		edit: restroke("a", "b", "thick", "arrow_open"),
		becomes: "a ==== b",
		kept: [],
	},
	{
		name: "flowchart: restroking an edge written round its text keeps its length",
		source: "flowchart LR\n  a -- go ---> b",
		statement: "a -- go ---> b",
		edit: restroke("a", "b", "dotted", "arrow_point"),
		becomes: "a -. go ..-> b",
		kept: [" go "],
	},
	{
		name: "flowchart: an edge's @{ curve }",
		source: "flowchart LR\n  a e1@--> b\n  e1@{ curve: linear }",
		statement: "a e1@--> b",
		edit: relabelArrow("a", "b", "retry, then give up"),
		becomes: "a e1@-->|retry, then give up| b",
		kept: ["e1@{ curve: linear }"],
	},
	{
		name: "flowchart: a title-only subgraph renamed to one word keeps its id",
		source: "flowchart LR\n  subgraph Payment services\n    a\n  end\n  b --> a",
		statement: "subgraph Payment services",
		edit: relabelGroup("subGraph0", "Payments"),
		becomes: "subgraph subGraph0 [Payments]",
		kept: ["b --> a"],
	},
	{
		name: "flowchart: a title-only subgraph renamed end keeps its id",
		source: 'flowchart LR\n  subgraph "Payment services"\n    a\n  end',
		statement: 'subgraph "Payment services"',
		edit: relabelGroup("subGraph0", "end"),
		becomes: 'subgraph subGraph0 ["end"]',
		kept: [],
	},
	{
		name: "flowchart: a title-only subgraph renamed with a space keeps its form",
		source: "flowchart LR\n  subgraph Payment services\n    a\n  end",
		statement: "subgraph Payment services",
		edit: relabelGroup("subGraph0", "Payment hub (EU)"),
		becomes: 'subgraph "Payment hub (EU)"',
		kept: [],
	},
	{
		name: "flowchart: #42; in a label is written so it reads as typed",
		source: 'flowchart LR\n  a["Issue"]',
		statement: 'a["Issue"]',
		edit: renameBox("a", "Issue #42; still open"),
		becomes: 'a["Issue #35;42; still open"]',
		kept: [],
	},
	{
		name: "flowchart: a label in backticks keeps them, and is no markdown string",
		source: 'flowchart LR\n  a["A"]',
		statement: 'a["A"]',
		edit: renameBox("a", "`retry`"),
		becomes: 'a["#96;retry`"]',
		kept: [],
	},
	{
		name: "state: a ; in a transition's label",
		source: "stateDiagram-v2\n  S --> T : retry",
		statement: "S --> T : retry",
		edit: relabelArrow("S", "T", "retry; give up after 6"),
		becomes: "S --> T : retry#59; give up after 6",
		kept: [],
	},
	{
		name: "state: a ; in a description that gives the name",
		source: "stateDiagram-v2\n  S : wait",
		statement: "S : wait",
		edit: renameBox("S", "wait; then go"),
		becomes: "S : wait#59; then go",
		kept: [],
	},
	{
		name: "class: a ; and a : in a relation's label",
		source: "classDiagram\n  A --> B : uses",
		statement: "A --> B : uses",
		edit: relabelArrow("A", "B", "reads; then writes: twice"),
		becomes: "A --> B : reads#59; then writes#58; twice",
		kept: [],
	},
	{
		name: "er: an alias written unquoted",
		source: "erDiagram\n  p[Person]:::hot\n  classDef hot fill:#f00",
		statement: "p[Person]:::hot",
		edit: renameBox("p", "People (6)"),
		becomes: 'p["People (6)"]:::hot',
		kept: [":::hot"],
	},
	{
		name: "er: the alias of a block on one line",
		source: 'erDiagram\n  p["Person"] { string name }',
		statement: 'p["Person"] { string name }',
		edit: renameBox("p", "People"),
		becomes: 'p["People"] { string name }',
		kept: ["{ string name }"],
	},
	{
		name: "er: an alias with %% and a backslash",
		source: 'erDiagram\n  p["Person"]',
		statement: 'p["Person"]',
		edit: renameBox("p", String.raw`50%% off \ now`),
		becomes: 'p["50#37;#37; off #92; now"]',
		kept: [],
	},
	{
		name: "er: a label written as a word, renamed to one of er's keywords",
		source: "erDiagram\n  A ||--o{ B : places",
		statement: "A ||--o{ B : places",
		edit: relabelArrow("A", "B", "to"),
		becomes: 'A ||--o{ B : "to"',
		kept: [],
	},
	{
		name: "c4: a boundary's $tags and $link",
		source: [
			"C4Context",
			'  System_Boundary(b, "Billing", $tags="v1", $link="https://example.com") {',
			'    Person(a, "A")',
			"  }",
		].join("\n"),
		statement: 'System_Boundary(b, "Billing", $tags="v1", $link="https://example.com") {',
		edit: relabelGroup("b", "Payments, EU"),
		becomes: 'System_Boundary(b, "Payments, EU", $tags="v1", $link="https://example.com") {',
		kept: ['$tags="v1"', '$link="https://example.com"'],
	},
	{
		name: "c4: a deployment node's type and description, the node renamed",
		source: [
			"C4Deployment",
			'  Deployment_Node(n, "Node", "Workers", "Runs the API") {',
			'    Container(a, "API")',
			"  }",
		].join("\n"),
		statement: 'Deployment_Node(n, "Node", "Workers", "Runs the API") {',
		edit: relabelGroup("n", "Edge (6)"),
		becomes: 'Deployment_Node(n, "Edge (6)", "Workers", "Runs the API") {',
		kept: ['"Workers"', '"Runs the API"'],
	},
	{
		name: "c4: an element's technology",
		source: 'C4Container\n  Container(api, "API", "Hono", "Takes payments")',
		statement: 'Container(api, "API", "Hono", "Takes payments")',
		edit: rebox("api", (box) => ({ ...box, lines: ["Hono, on Workers"] })),
		becomes: 'Container(api, "API", "Hono, on Workers", "Takes payments")',
		kept: ['"Takes payments"'],
	},
	{
		name: "c4: a relation's kind",
		source: 'C4Context\n  Person(a, "A")\n  Person(b, "B")\n  Rel(a, b, "Uses", "HTTPS")',
		statement: 'Rel(a, b, "Uses", "HTTPS")',
		edit: rearrow("a", "b", (arrow) => ({ ...arrow, kind: "birel" })),
		becomes: 'BiRel(a, b, "Uses", "HTTPS")',
		kept: ['"HTTPS"'],
	},
	{
		name: "architecture: a service moved to another group",
		source: [
			"architecture-beta",
			"  group api(cloud)[Billing]",
			"  group core(cloud)[Core]",
			"  service a(server)[A] in api",
		].join("\n"),
		statement: "service a(server)[A] in api",
		edit: rebox("a", (box) => ({ ...box, group: "core" })),
		becomes: "service a(server)[A] in core",
		kept: ["(server)"],
	},
	{
		name: "architecture: a service out of its group",
		source: "architecture-beta\n  group api(cloud)[Billing]\n  service a(server)[A] in api",
		statement: "service a(server)[A] in api",
		edit: rebox("a", (box) => {
			const { group: _left, ...rest } = box;

			return rest;
		}),
		becomes: "service a(server)[A]",
		kept: [],
	},
	{
		name: "architecture: a service's icon",
		source: "architecture-beta\n  service a(server)[A]",
		statement: "service a(server)[A]",
		edit: rebox("a", (box) => ({ ...box, icon: "database" })),
		becomes: "service a(database)[A]",
		kept: ["[A]"],
	},
	{
		name: "architecture: an edge's sides",
		source: "architecture-beta\n  service a(server)[A]\n  service b(server)[B]\n  a:R --> L:b",
		statement: "a:R --> L:b",
		edit: rearrow("a", "b", (arrow) => ({ ...arrow, sides: { from: "B", to: "T" } })),
		becomes: "a:B --> T:b",
		kept: ["-->"],
	},
	{
		name: "architecture: a group's parent",
		source: [
			"architecture-beta",
			"  group core(cloud)[Core]",
			"  group api(cloud)[Billing]",
			"  service a(server)[A] in api",
		].join("\n"),
		statement: "group api(cloud)[Billing]",
		edit: regroup("api", (group) => ({ ...group, parent: "core" })),
		becomes: "group api(cloud)[Billing] in core",
		kept: ["(cloud)"],
	},
];

describe("an edit to a statement the source has changes only the span it edits", () => {
	it.each(SPAN_EDITS.map((each) => [each.name, each] as const))(
		"%s",
		async (_name, each) => {
			const read = await readAll(each.source);

			const statement = read.map.statements.find(
				(found) => textOf(each.source, found) === each.statement,
			);

			expect(statement, each.statement).toBeDefined();

			if (statement === undefined) {
				return;
			}

			const { text, model } = each.edit(read.writer, each.statement, read.model);

			expect(text).toBe(each.becomes);

			const after = spliced(each.source, statement, text ?? "");

			for (const kept of each.kept) {
				expect(after, kept).toContain(kept);
			}

			const back = await canvasOf(after);

			expect(sameDiagram(back, model), JSON.stringify(back)).toBe(true);
		},
		30_000,
	);
});

/**
 * Labels a person may type, each with what has bitten a writer before: a `;` (which ends a
 * statement), a `#42;` (which Mermaid reads as an entity), a double quote, `%%` and a backslash, a
 * name with no space (which a title-only subgraph takes for its id), a keyword, brackets and a pipe,
 * and backticks (which make a markdown string).
 */
const LABELS = [
	"Slack #billing-ops",
	"Retry (6); give up",
	"Issue #42; still open",
	'Say "hi" twice',
	String.raw`50%% off \ now`,
	"Payments",
	"end",
	"a | b [c] {d}",
	"`retry`",
];

/** The types whose boxes have a second line: a flowchart's after its label's line break, a c4 element's description. */
const SECOND_LINES = new Set(["flowchart-v2", "flowchart-elk", "swimlane", "c4"]);

/** A change a person made, and the model Mermaid should read once it is written. */
interface LabelEdit {
	readonly was: Declared;
	readonly now: Declared;
	readonly model: CanvasModel;
}

describe("every label edit over the corpus reads back as the edit", () => {
	it.each(SOURCES)(
		"%s",
		async (_name, source) => {
			const read = await readAll(source);
			let checked = 0;

			const expectRead = async (statement: Statement, edit: LabelEdit) => {
				const text = read.writer.editStatement(textOf(source, statement), edit.was, edit.now);

				expect(text, textOf(source, statement)).not.toBeNull();

				const edited = spliced(source, statement, text ?? "");
				const back = await canvasOf(edited);

				expect(sameDiagram(back, edit.model), `${edited}\n${JSON.stringify(back)}`).toBe(true);
				checked += 1;
			};

			for (const box of read.model.boxes) {
				const statements = statementsOf(read.map, { kind: "box", id: box.id });

				const giving = statements.filter((each) =>
					read.writer.labels(textOf(source, each), box.id),
				);

				const giver = read.writer.labelledBy === "first" ? giving[0] : giving.at(-1);

				// Where no statement gives the label, it goes on the first mention that can hold one.
				const at =
					giver ??
					statements.find(
						(each) =>
							read.writer.editStatement(
								textOf(source, each),
								{ kind: "box", box },
								{ kind: "box", box: { ...box, name: "x y" } },
							) !== null,
					);

				if (at === undefined) {
					// Only a box named in relations, transitions or edges alone has no statement to hold a
					// label (the patch adds one), and a junction has no label at all. Either way the box has
					// no name of its own: one that had would have a statement giving it.
					expect(LABELLED_ELSEWHERE.has(read.model.type), box.id).toBe(true);
					expect([box.id, ""], box.id).toContain(box.name);
					continue;
				}

				// A flowchart's and a c4 element's boxes have a second line too: each label goes there as
				// well, the name kept, so only the second line's span changes.
				const seconds = SECOND_LINES.has(read.model.type)
					? LABELS.map((second): Box => ({ ...box, second }))
					: [];

				for (const after of [...LABELS.map((name): Box => ({ ...box, name })), ...seconds]) {
					await expectRead(at, {
						was: { kind: "box", box },
						now: { kind: "box", box: after },
						model: {
							...read.model,
							boxes: read.model.boxes.map((each) => (each.id === box.id ? after : each)),
						},
					});
				}
			}

			for (const [statement, part] of declared(read.map)) {
				if (part.kind !== "arrow") {
					continue;
				}

				const arrow = arrowOf(read.model, part.from, part.to, part.nth);
				const index = indexIn(statement, part.from, part.to, part.nth);

				// An invisible link (`~~~`) can have no label: Mermaid refuses one.
				if (arrow.kind === "invisible") {
					expect(
						read.writer.editStatement(
							textOf(source, statement),
							{ kind: "arrow", arrow, index },
							{ kind: "arrow", arrow: { ...arrow, label: "x y" }, index },
						),
					).toBeNull();
					continue;
				}

				// The arrows of an `&` list share their link and its label: the patch splits the list.
				if (statement.declares.filter((each) => each.kind === "arrow").length > 1) {
					const shared = read.writer.editStatement(
						textOf(source, statement),
						{ kind: "arrow", arrow, index },
						{ kind: "arrow", arrow: { ...arrow, label: "x y" }, index },
					);

					if (shared === null) {
						expect(textOf(source, statement), "a shared link").toContain("&");
						continue;
					}
				}

				for (const label of [...LABELS, undefined]) {
					const { label: _left, ...rest } = arrow;
					const after: Arrow = label === undefined ? rest : { ...rest, label };

					await expectRead(statement, {
						was: { kind: "arrow", arrow, index },
						now: { kind: "arrow", arrow: after, index },
						model: {
							...read.model,
							arrows: read.model.arrows.map((each) => (each === arrow ? after : each)),
						},
					});
				}
			}

			for (const [statement, part] of declared(read.map)) {
				if (part.kind !== "group") {
					continue;
				}

				const group = groupOf(read.model, part.id);

				// A class namespace has no name but its id, so a new name for it can't be written.
				if (read.model.type === "classDiagram") {
					expect(
						read.writer.editStatement(
							textOf(source, statement),
							{ kind: "group", group },
							{ kind: "group", group: { ...group, name: "x y" } },
						),
					).toBeNull();
					continue;
				}

				for (const name of LABELS) {
					const after = { ...group, name };

					await expectRead(statement, {
						was: { kind: "group", group },
						now: { kind: "group", group: after },
						model: {
							...read.model,
							groups: read.model.groups.map((each) => (each.id === group.id ? after : each)),
						},
					});
				}
			}

			expect(checked).toBeGreaterThan(0);
		},
		120_000,
	);
});

/** The ids each type's grammar reads as keywords, and its header. */
const KEYWORDS: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
	[
		"flowchart-v2",
		[
			"end",
			"graph",
			"flowchart",
			"subgraph",
			"style",
			"class",
			"classDef",
			"linkStyle",
			"interpolate",
		],
	],
	["stateDiagram", ["note", "class", "classDef", "style", "click", "scale"]],
	[
		"classDiagram",
		["class", "namespace", "note", "classDef", "style", "click", "link", "callback", "cssClass"],
	],
	["er", ["to", "one", "many", "style", "classDef", "class", "end"]],
	["architecture", ["service", "group", "junction", "in"]],
];

const HEADERS = new Map([
	["flowchart-v2", "flowchart LR"],
	["stateDiagram", "stateDiagram-v2"],
	["classDiagram", "classDiagram"],
	["er", "erDiagram"],
	["architecture", "architecture-beta"],
]);

/** An arrow's kind, by type, for an arrow whose end is a keyword. */
const RELATION_KINDS = new Map([
	["stateDiagram", "transition"],
	["classDiagram", "-->"],
	["er", "||--o{"],
]);

/** What `writeStatement` is asked for, which it must refuse by name. */
const refuses = (writer: GraphWriter, declared: Declared): void => {
	expect(() => writer.writeStatement(declared, "")).toThrow(Unwritable);
};

describe("what Mermaid can't read back is refused, by name", () => {
	it("refuses a flowchart image box: its picture is not in the model", () => {
		refuses(flowWriter, {
			kind: "box",
			// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
			box: { id: "a", name: "A", lines: [], shape: "imageSquare" },
		});
	});

	it.each(KEYWORDS)(
		"refuses an id %s's grammar reads as a keyword, and Mermaid refuses too",
		async (type, ids) => {
			const writer = writerOf(type);
			const header = HEADERS.get(type) ?? "";

			for (const id of ids) {
				const box: Box =
					type === "architecture"
						? // oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
							{ id, name: "X", lines: [], shape: "service", icon: "server" }
						: // oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
							{ id, name: "X", lines: [], shape: "rect" };

				const arrow: Arrow = {
					from: id,
					to: "b",
					nth: 0,
					stroke: "normal",
					kind: "-->",
					sides: { from: "R", to: "L" },
				};

				// The id as Mermaid would get it, to show the refusal is Mermaid's own.
				const written =
					type === "flowchart-v2"
						? `${id}["X"]`
						: type === "stateDiagram" || type === "classDiagram"
							? `${id} --> b`
							: type === "er"
								? `${id} ||--o{ b : x`
								: `service ${id}(server)[X]`;

				expect((await read(`${header}\n  ${written}`)).ok, written).toBe(false);

				if (type === "flowchart-v2" || type === "architecture") {
					refuses(writer, { kind: "box", box });
				} else {
					refuses(writer, {
						kind: "arrow",
						arrow: {
							...arrow,
							kind: RELATION_KINDS.get(type) ?? "",
						},
					});
				}
			}

			expect(RESERVED_IDS.get(type.startsWith("flowchart") ? "flowchart" : type)).toEqual(
				new Set(ids),
			);
		},
	);

	it("refuses a line break in a label that runs to the line's end, or sits in quotes", () => {
		refuses(stateWriter, {
			kind: "arrow",
			arrow: {
				from: "S",
				to: "T",
				nth: 0,
				label: "retry\nlater",
				stroke: "normal",
				kind: "transition",
			},
		});
		refuses(classWriter, {
			kind: "arrow",
			arrow: { from: "A", to: "B", nth: 0, label: "uses\nmore", stroke: "normal", kind: "-->" },
		});
		refuses(flowWriter, {
			kind: "box",
			// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
			box: { id: "a", name: "one\ntwo", lines: [], shape: "squareRect" },
		});
	});

	it("refuses what a type can't hold: an er group, a lollipop's interface alone, an edge with no sides, a c4 kind with no macro", () => {
		refuses(erWriter, { kind: "group", group: { id: "g", name: "G" } });
		refuses(classWriter, {
			kind: "box",
			// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
			box: { id: "I", name: "I", lines: [], shape: "rect" },
		});
		refuses(architectureWriter, {
			kind: "arrow",
			arrow: { from: "a", to: "b", nth: 0, stroke: "normal", kind: "-->" },
		});
		refuses(c4Writer, {
			kind: "arrow",
			arrow: { from: "a", to: "b", nth: 0, stroke: "normal", kind: "rel_sideways" },
		});
		refuses(c4Writer, {
			kind: "box",
			// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
			box: { id: "a", name: "A", lines: [], shape: "external_gadget" },
		});
	});

	it("writes a title-only subgraph's group with Mermaid's own id, which it reads back", async () => {
		const group = { id: "subGraph1", name: "Payments" };
		const written = flowWriter.writeStatement({ kind: "group", group, inside: ["a"] }, "  ");

		expect(written).toBe("  subgraph subGraph1 [Payments]\n    a\n  end");

		const back = await canvasOf(`flowchart LR\n  subgraph first [First]\n    b\n  end\n${written}`);

		expect(back.groups).toContainEqual(group);
	});
});

/** Text that Mermaid's YAML reads as no string, or as another kind of value, unless it is in double quotes. */
const SCALARS = ["null", "Null", "true", "123", "1e3", "0x1F", "1.5", "007"];

describe("a box's @{ label }, which Mermaid reads as YAML", () => {
	it.each(
		SCALARS.flatMap((name) => [
			[name, "a@{ shape: rect, label: Foo }"],
			[name, "a@{ shape: rect, label: 'Foo' }"],
		]),
	)(
		"renamed %s from %s, is written in double quotes and reads back as that text",
		async (name, statement) => {
			const before = await canvasOf(`flowchart LR\n  ${statement}`);
			const box = boxOf(before, "a");
			const after: Box = { ...box, name };

			const text = flowWriter.editStatement(
				statement,
				{ kind: "box", box },
				{ kind: "box", box: after },
			);

			expect(text).toBe(`a@{ shape: rect, label: "${name}" }`);

			const back = await read(`flowchart LR\n  ${text ?? ""}`);

			expect(back.ok && back.value.family === "canvas" ? back.value.boxes : back).toEqual([after]);
		},
	);
});

describe("an architecture edge's sides", () => {
	it("refuses to take its sides away: Mermaid reads no edge without them", async () => {
		const source =
			"architecture-beta\n  service a(server)[A]\n  service b(server)[B]\n  a:R --> L:b";

		const model = await canvasOf(source);
		const arrow = arrowOf(model, "a", "b", 0);
		const { sides: _left, ...sideless } = arrow;

		expect((await read(source.replace("a:R --> L:b", "a --> b"))).ok).toBe(false);
		expect(() =>
			architectureWriter.editStatement(
				"a:R --> L:b",
				{ kind: "arrow", arrow },
				{ kind: "arrow", arrow: sideless },
			),
		).toThrow(Unwritable);
	});
});
