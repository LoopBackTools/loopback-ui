import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cut, partsAt, statementMap, statementsOf } from "../src/diagram/statements.ts";
import type { Parse, Part, Statement } from "../src/diagram/statements.ts";
import { parsed, read } from "../src/diagram/mermaid.ts";

/** `parsed`, counting its calls: a cost as a count of parses, which a loaded machine does not move. */
const counting = () => {
	const counter = { parses: 0 };

	const parse: Parse = (source, copy) => {
		counter.parses += 1;

		return parsed(source, copy);
	};

	return { counter, parse };
};

const corpus = join(import.meta.dirname, "diagram-corpus");

const files = readdirSync(corpus)
	.flatMap((name) => (name.endsWith(".mmd") ? [name] : []))
	.sort();

/** What each statement says, as `kind:text`, for a source cut by the scanner. */
const cuts = (source: string, family: Parameters<typeof cut>[1]) =>
	cut(source, family).map((each) => `${each.kind}:${source.slice(each.from, each.to)}`);

const mapOf = async (source: string) => {
	const result = await parsed(source, () => undefined);

	if (!result.ok) {
		throw new Error(result.message);
	}

	return statementMap(source, result.type);
};

/** What each statement of a map declares, by the text of the statement. */
const declared = (source: string, statements: ReadonlyArray<Statement>) =>
	statements.flatMap((each) =>
		each.declares.length > 0 ? [[source.slice(each.from, each.to), each.declares] as const] : [],
	);

describe("cut", () => {
	it("cuts lines, with the line each is on counted from 1", () => {
		const source = "flowchart LR\n  a --> b\n\n  b --> c\n";
		const statements = cut(source, "canvas");

		expect(cuts(source, "canvas")).toEqual([
			"header:flowchart LR",
			"statement:a --> b",
			"blank:",
			"statement:b --> c",
		]);
		expect(statements.map(({ line, endLine }) => [line, endLine])).toEqual([
			[1, 1],
			[2, 2],
			[3, 3],
			[4, 4],
		]);
	});

	it("cuts `;`-separated statements on one line, and not a `;` in a quoted string", () => {
		const source = 'flowchart LR\n  a --> b; b --> c;  c["x; y"] --> d\n';

		expect(cuts(source, "canvas")).toEqual([
			"header:flowchart LR",
			"statement:a --> b",
			"statement:b --> c",
			'statement:c["x; y"] --> d',
		]);
	});

	it("holds a quoted string that runs over lines in one statement", () => {
		const source = 'flowchart LR\n  a["one\n  two"] --> b\n  b --> c\n';
		const statements = cut(source, "canvas");

		expect(cuts(source, "canvas")).toEqual([
			"header:flowchart LR",
			'statement:a["one\n  two"] --> b',
			"statement:b --> c",
		]);
		expect(statements[1]).toMatchObject({ line: 2, endLine: 3 });
	});

	it("does not run a lone quote on over the lines after it", () => {
		const source = 'flowchart LR\n  a --> b["it"s\n  b --> c\n';

		expect(cuts(source, "canvas")).toEqual([
			"header:flowchart LR",
			'statement:a --> b["it"s',
			"statement:b --> c",
		]);
	});

	it("cuts the front matter, each `positions` line a statement of its own", () => {
		const source =
			'---\ntitle: T\npositions:\n  stripe: [0, 170]\n  "billing.retrier": [750, 170]\nconfig:\n  x: 1\n---\nflowchart LR\n  a --> b\n';

		const statements = cut(source, "canvas");

		expect(cuts(source, "canvas")).toEqual([
			"front-matter:---\ntitle: T\npositions:",
			"position:stripe: [0, 170]",
			'position:"billing.retrier": [750, 170]',
			"front-matter:config:\n  x: 1\n---",
			"header:flowchart LR",
			"statement:a --> b",
		]);
		expect(statements.flatMap(({ position }) => position ?? [])).toEqual([
			"stripe",
			"billing.retrier",
		]);
		expect(statements.map(({ line }) => line)).toEqual([1, 4, 5, 6, 9, 10]);
	});

	it("takes a front matter with no `positions` as one statement", () => {
		const source = "---\ntitle: T\n---\nflowchart LR\n  a --> b\n";

		expect(cuts(source, "canvas")).toEqual([
			"front-matter:---\ntitle: T\n---",
			"header:flowchart LR",
			"statement:a --> b",
		]);
	});

	it("cuts `%%` comments and `%%{…}%%` directives, which may run over lines", () => {
		const source =
			'%%{init: {"flowchart": {"curve": "basis"}}}%%\nflowchart LR\n  %% a comment\n  a --> b\n  %%{\n  init: {}\n  }%%\n  b --> c\n';

		expect(cuts(source, "canvas")).toEqual([
			'directive:%%{init: {"flowchart": {"curve": "basis"}}}%%',
			"header:flowchart LR",
			"comment:%% a comment",
			"statement:a --> b",
			"directive:%%{\n  init: {}\n  }%%",
			"statement:b --> c",
		]);
	});

	it("cuts a flowchart's subgraphs, nested, with their ends", () => {
		const source =
			"flowchart LR\n  subgraph a [A]\n    subgraph b\n      x\n    end\n    y\n  end\n  z\n";

		const statements = cut(source, "canvas");

		expect(statements.map(({ kind, parent }) => [kind, parent])).toEqual([
			["header", null],
			["open", null],
			["open", 1],
			["statement", 2],
			["close", 2],
			["statement", 1],
			["close", 1],
			["statement", null],
		]);
	});

	it("cuts a class diagram's classes and namespaces", () => {
		const source =
			"classDiagram\n  class A {\n    +int x\n    +go()\n  }\n  namespace N {\n    class B\n  }\n  A --> B\n";

		expect(cut(source, "canvas").map(({ kind, parent }) => [kind, parent])).toEqual([
			["header", null],
			["open", null],
			["statement", 1],
			["statement", 1],
			["close", 1],
			["open", null],
			["statement", 5],
			["close", 5],
			["statement", null],
		]);
	});

	it("cuts a state diagram's states, its dividers and its multi-line notes", () => {
		const source =
			"stateDiagram-v2\n  state S {\n    a --> b\n    --\n    c --> d\n  }\n  note right of S\n    text\n  end note\n  S --> e\n";

		expect(cut(source, "canvas").map(({ kind, parent }) => [kind, parent])).toEqual([
			["header", null],
			["open", null],
			["statement", 1],
			["divider", 1],
			["statement", 1],
			["close", 1],
			["open", null],
			["statement", 6],
			["close", 6],
			["statement", null],
		]);
	});

	it("cuts an entity's and a c4 boundary's braces, and an architecture diagram's lines", () => {
		const er = "erDiagram\n  A {\n    string x\n  }\n  A ||--o{ B : has\n";
		const c4 = 'C4Context\n  System_Boundary(b, "B") {\n    System(x, "X")\n  }\n';
		const architecture = "architecture-beta\n  group g(cloud)[G]\n  service s(server)[S] in g\n";

		expect(cut(er, "canvas").map(({ kind }) => kind)).toEqual([
			"header",
			"open",
			"statement",
			"close",
			"statement",
		]);
		expect(cut(c4, "canvas").map(({ kind }) => kind)).toEqual([
			"header",
			"open",
			"statement",
			"close",
		]);
		expect(cut(architecture, "canvas").map(({ kind }) => kind)).toEqual([
			"header",
			"statement",
			"statement",
		]);
	});

	it("cuts a sequence diagram's blocks, dividers and notes", () => {
		const source =
			"sequenceDiagram\n  box Purple Clients\n    participant U\n  end\n  alt ok\n    U->>W: hi\n  else not\n    Note over U: hm\n  end\n";

		expect(cut(source, "sequence").map(({ kind, parent }) => [kind, parent])).toEqual([
			["header", null],
			["open", null],
			["statement", 1],
			["close", 1],
			["open", null],
			["statement", 4],
			["divider", 4],
			["statement", 4],
			["close", 4],
		]);
	});

	it("cuts a gantt chart's sections, which have no end", () => {
		const source =
			"gantt\n  title T\n  section A\n  t1 :a, 2026-01-01, 1d\n  section B\n  t2 :b, after a, 1d\n";

		expect(cut(source, "gantt").map(({ kind, parent }) => [kind, parent])).toEqual([
			["header", null],
			["statement", null],
			["open", null],
			["statement", 2],
			["open", null],
			["statement", 4],
		]);
	});

	it("cuts a chart's rows, and any other type's lines, one statement each", () => {
		expect(cuts('pie\n  "A" : 1\n  "B" : 2\n', "chart")).toEqual([
			"header:pie",
			'statement:"A" : 1',
			'statement:"B" : 2',
		]);
		expect(cuts("mindmap\n  root\n    a\n    b\n", "source")).toEqual([
			"header:mindmap",
			"statement:root",
			"statement:a",
			"statement:b",
		]);
	});

	it("never parses, and declares nothing", () => {
		const source = "flowchart LR\n  a --> b\n";

		expect(cut(source, "canvas").every(({ declares }) => declares.length === 0)).toBe(true);
	});

	it("gives a source with no trailing newline, or none at all, the same statements", () => {
		expect(cuts("flowchart LR\n  a --> b", "canvas")).toEqual([
			"header:flowchart LR",
			"statement:a --> b",
		]);
		expect(cut("", "canvas")).toEqual([]);
	});
});

describe("what a statement declares in a canvas diagram", () => {
	it("is read from Mermaid's parse of the statement alone, under the header", async () => {
		const source =
			'flowchart LR\n  stripe -->|POST| webhooks\n  a --> b --> c\n  d & e --> f\n  g[("G")]\n';

		const map = await mapOf(source);

		expect(declared(source, map.statements)).toEqual([
			[
				"stripe -->|POST| webhooks",
				[
					{ kind: "box", id: "stripe" },
					{ kind: "box", id: "webhooks" },
					{ kind: "arrow", from: "stripe", to: "webhooks", nth: 0 },
				],
			],
			[
				"a --> b --> c",
				[
					{ kind: "box", id: "a" },
					{ kind: "box", id: "b" },
					{ kind: "box", id: "c" },
					{ kind: "arrow", from: "a", to: "b", nth: 0 },
					{ kind: "arrow", from: "b", to: "c", nth: 0 },
				],
			],
			[
				"d & e --> f",
				[
					{ kind: "box", id: "d" },
					{ kind: "box", id: "e" },
					{ kind: "box", id: "f" },
					{ kind: "arrow", from: "d", to: "f", nth: 0 },
					{ kind: "arrow", from: "e", to: "f", nth: 0 },
				],
			],
			['g[("G")]', [{ kind: "box", id: "g" }]],
		]);
		expect(map.whole).toBe(true);
	});

	it("numbers a repeated arrow by the order of the source", async () => {
		const source = "flowchart LR\n  a --> b\n  a -->|again| b\n";
		const map = await mapOf(source);

		expect(
			map.statements.flatMap(({ declares }) => declares.filter((part) => part.kind === "arrow")),
		).toEqual([
			{ kind: "arrow", from: "a", to: "b", nth: 0 },
			{ kind: "arrow", from: "a", to: "b", nth: 1 },
		]);
	});

	it("gives a statement in a block to the block, and the block's lines the group", async () => {
		const source =
			"flowchart LR\n  subgraph billing [Billing]\n    retrier\n    direction TB\n  end\n  x --> billing\n  classDef hot fill:#f00\n  class retrier hot\n  style x fill:#fff\n";

		const map = await mapOf(source);
		const group: Part = { kind: "group", id: "billing" };

		expect(declared(source, map.statements)).toEqual([
			["subgraph billing [Billing]", [group]],
			["retrier", [{ kind: "box", id: "retrier" }]],
			["end", [group]],
			[
				"x --> billing",
				[
					{ kind: "box", id: "x" },
					{ kind: "arrow", from: "x", to: "billing", nth: 0 },
				],
			],
		]);
		expect(map.statements[2]?.parent).toBe(1);
		expect(map.whole).toBe(true);
	});

	it("reads a class, a namespace, a state, an entity, a service and a c4 shape", async () => {
		const classes =
			"classDiagram\n  class A {\n    +int x\n  }\n  namespace N {\n    class B\n  }\n  A --> B : uses\n";

		const classMap = await mapOf(classes);

		expect(declared(classes, classMap.statements)).toEqual([
			["class A {", [{ kind: "box", id: "A" }]],
			["}", [{ kind: "box", id: "A" }]],
			["namespace N {", [{ kind: "group", id: "N" }]],
			["class B", [{ kind: "box", id: "B" }]],
			["}", [{ kind: "group", id: "N" }]],
			[
				"A --> B : uses",
				[
					{ kind: "box", id: "A" },
					{ kind: "box", id: "B" },
					{ kind: "arrow", from: "A", to: "B", nth: 0 },
				],
			],
		]);
		expect(classMap.whole).toBe(true);

		const state = "stateDiagram-v2\n  [*] --> S\n  state S {\n    [*] --> t\n  }\n  S --> [*]\n";
		const stateMap = await mapOf(state);

		expect(declared(state, stateMap.statements).map(([text]) => text)).toEqual([
			"[*] --> S",
			"state S {",
			"[*] --> t",
			"}",
			"S --> [*]",
		]);
		expect(stateMap.statements[2]?.declares).toEqual([{ kind: "group", id: "S" }]);
		expect(stateMap.whole).toBe(true);

		const er = "erDiagram\n  A ||--o{ B : has\n  A {\n    string x\n  }\n";
		const erMap = await mapOf(er);

		expect(declared(er, erMap.statements)[0]).toEqual([
			"A ||--o{ B : has",
			[
				{ kind: "box", id: "A" },
				{ kind: "box", id: "B" },
				{ kind: "arrow", from: "A", to: "B", nth: 0 },
			],
		]);
		expect(erMap.whole).toBe(true);

		const architecture =
			"architecture-beta\n  group g(cloud)[G]\n  service s(server)[S] in g\n  service t(server)[T]\n  s:R --> L:t\n";

		const architectureMap = await mapOf(architecture);

		expect(declared(architecture, architectureMap.statements).map(([, parts]) => parts)).toEqual([
			[{ kind: "group", id: "g" }],
			[{ kind: "box", id: "s" }],
			[{ kind: "box", id: "t" }],
			[{ kind: "arrow", from: "s", to: "t", nth: 0 }],
		]);
		expect(architectureMap.whole).toBe(true);

		const c4 =
			'C4Context\n  System_Boundary(b, "B") {\n    System(x, "X")\n  }\n  Rel(x, y, "uses")\n';

		const c4Map = await mapOf(c4);

		expect(c4Map.whole).toBe(true);

		expect(declared(c4, c4Map.statements).map(([, parts]) => parts)).toEqual([
			[{ kind: "group", id: "b" }],
			[{ kind: "box", id: "x" }],
			[{ kind: "group", id: "b" }],
			[{ kind: "arrow", from: "x", to: "y", nth: 0 }],
		]);
	});
});

describe("what a statement declares in the list types", () => {
	it("gives a sequence diagram's rows and columns, by order", async () => {
		const source =
			"sequenceDiagram\n  autonumber\n  participant U as User\n  U->>+W: hi\n  activate U\n  alt ok\n    W-->>U: yes\n  else no\n    Note right of W: hm\n  end\n  W->>V: x\n";

		const map = await mapOf(source);

		expect(declared(source, map.statements)).toEqual([
			["participant U as User", [{ kind: "column", id: "U" }]],
			["U->>+W: hi", [{ kind: "row", nth: 0 }]],
			["alt ok", [{ kind: "row", nth: 1 }]],
			["W-->>U: yes", [{ kind: "row", nth: 2 }]],
			["else no", [{ kind: "row", nth: 3 }]],
			["Note right of W: hm", [{ kind: "row", nth: 4 }]],
			["end", [{ kind: "row", nth: 5 }]],
			["W->>V: x", [{ kind: "row", nth: 6 }]],
		]);
		expect(map.whole).toBe(true);
	});

	it("gives a gantt chart's tasks by order, with the ids Mermaid read", async () => {
		const source =
			"gantt\n  dateFormat YYYY-MM-DD\n  section A\n  One :a, 2026-01-01, 1d\n  Two :after a, 2d\n  section B\n  Three :c, 2026-02-01, 1d\n";

		const map = await mapOf(source);

		expect(
			declared(source, map.statements).map(([text, parts]) => [
				text,
				parts[0]?.kind === "task" ? parts[0].id : "",
			]),
		).toEqual([
			["One :a, 2026-01-01, 1d", "a"],
			["Two :after a, 2d", "task1"],
			["Three :c, 2026-02-01, 1d", "c"],
		]);
		expect(map.whole).toBe(true);
	});

	it("gives a chart's rows by order", async () => {
		const pie = 'pie title T\n  "A" : 1\n  "B" : 2\n';
		const pieMap = await mapOf(pie);

		expect(declared(pie, pieMap.statements).map(([, parts]) => parts)).toEqual([
			[{ kind: "row", nth: 0 }],
			[{ kind: "row", nth: 1 }],
		]);
		expect(pieMap.whole).toBe(true);
	});

	it("declares nothing for a type edited as source, and calls it whole", async () => {
		const source = "mindmap\n  root\n    a\n";
		const map = await mapOf(source);

		expect(declared(source, map.statements)).toEqual([]);
		expect(map.whole).toBe(true);
	});
});

describe("whole", () => {
	it.each(files)(
		"is true for the corpus diagram %s",
		async (name) => {
			const source = readFileSync(join(corpus, name), "utf8");
			const result = await parsed(source, () => undefined);

			expect(result.ok).toBe(true);

			if (result.ok) {
				const map = await statementMap(source, result.type);

				expect(map.whole).toBe(true);
				expect(map.type).toBe(result.type);
			}
		},
		60_000,
	);

	it("is false for a source Mermaid refuses", async () => {
		const map = await statementMap("flowchart LR\n  a -->|x b\n", "flowchart-v2");

		expect(map.whole).toBe(false);
		expect(map.statements.every(({ declares }) => declares.length === 0)).toBe(true);
	});

	it("is false for a source the map cannot account for", async () => {
		// Mermaid makes a box of `z` for the `style` line, which declares none of its own.
		const source = "flowchart LR\n  a --> b\n  style z fill:#f00\n";
		const result = await parsed(source, () => undefined);
		const map = await statementMap(source, "flowchart-v2");

		expect(result.ok).toBe(true);
		expect(map.whole).toBe(false);
	});
});

describe("partsAt and statementsOf", () => {
	const source = "flowchart LR\n  subgraph g\n    a --> b\n  end\n  a --> b\n  c\n";

	it("give the parts at an offset, and the statements of a part", async () => {
		const map = await mapOf(source);
		const first = source.indexOf("a --> b");
		const second = source.lastIndexOf("a --> b");

		expect(partsAt(map, first + 2)).toEqual([
			{ kind: "box", id: "a" },
			{ kind: "box", id: "b" },
			{ kind: "arrow", from: "a", to: "b", nth: 0 },
		]);
		expect(partsAt(map, second)).toContainEqual({ kind: "arrow", from: "a", to: "b", nth: 1 });
		expect(partsAt(map, 0)).toEqual([]);
		expect(partsAt(map, source.length + 10)).toEqual([]);

		expect(
			statementsOf(map, { kind: "arrow", from: "a", to: "b", nth: 1 }).map((each) => each.from),
		).toEqual([second]);
		expect(statementsOf(map, { kind: "box", id: "a" }).map((each) => each.from)).toEqual([
			first,
			second,
		]);
		expect(statementsOf(map, { kind: "group", id: "g" }).map((each) => each.kind)).toEqual([
			"open",
			"close",
		]);
		expect(statementsOf(map, { kind: "box", id: "nope" })).toEqual([]);
	});

	it("name a row's statement for its cell, and each part both ways", async () => {
		const pie = 'pie\n  "A" : 1\n  "B" : 2\n';
		const map = await mapOf(pie);
		const at = pie.indexOf('"B"');

		expect(partsAt(map, at)).toEqual([{ kind: "row", nth: 1 }]);
		expect(statementsOf(map, { kind: "row", nth: 1 })[0]?.from).toBe(at);
		expect(statementsOf(map, { kind: "cell", row: 1, column: "value" })[0]?.from).toBe(at);

		for (const each of map.statements) {
			for (const part of each.declares) {
				expect(statementsOf(map, part)).toContain(each);
				expect(partsAt(map, each.from)).toContainEqual(part);
			}
		}
	});

	it("find a position line by its id in the statement", async () => {
		const positioned = "---\npositions:\n  a: [0, 0]\n  b: [1, 1]\n---\nflowchart LR\n  a --> b\n";
		const map = await mapOf(positioned);

		expect(map.whole).toBe(true);
		expect(
			map.statements.filter(({ kind }) => kind === "position").map(({ position }) => position),
		).toEqual(["a", "b"]);
	});

	it("find a box's line by its id, and a line's sides by none, which is no box", async () => {
		const laid =
			'---\npositions:\n  a: [0, 0, 200, 80]\n  "a->b#0": [right, left]\n  b: [1, 1]\n---\nflowchart LR\n  a --> b\n';

		const map = await mapOf(laid);

		expect(map.whole).toBe(true);
		expect(
			map.statements.filter(({ kind }) => kind === "position").map(({ position }) => position),
		).toEqual(["a", undefined, "b"]);
	});
});

describe("fix round 1", () => {
	it("cuts statements on the header line like any other line (C1)", async () => {
		const source = "graph TD; A-->B\n  C-->D\n";
		const statements = cut(source, "canvas");

		expect(statements.map((each) => source.slice(each.from, each.to))).toEqual([
			"graph TD",
			"A-->B",
			"C-->D",
		]);

		const map = await mapOf(source);

		expect(map.whole).toBe(true);
		expect(declared(source, map.statements)).toEqual([
			[
				"A-->B",
				[
					{ kind: "box", id: "A" },
					{ kind: "box", id: "B" },
					{ kind: "arrow", from: "A", to: "B", nth: 0 },
				],
			],
			[
				"C-->D",
				[
					{ kind: "box", id: "C" },
					{ kind: "box", id: "D" },
					{ kind: "arrow", from: "C", to: "D", nth: 0 },
				],
			],
		]);
		expect(map.statements[0]?.declares).toEqual([]);

		const boxed = "flowchart LR; start\n  a --> b\n";
		const boxedMap = await mapOf(boxed);

		expect(statementsOf(boxedMap, { kind: "box", id: "start" }).map((each) => each.line)).toEqual([
			1,
		]);
		expect(statementsOf(boxedMap, { kind: "box", id: "a" }).map((each) => each.line)).toEqual([2]);
	});

	it("takes a graph header's subgraphs as flowchart's own, nested (I1)", async () => {
		const source =
			"graph TD\n  subgraph outer\n    subgraph inner\n      a\n    end\n    b\n  end\n";

		const map = await mapOf(source);

		expect(declared(source, map.statements).map(([text, parts]) => [text, parts[0]])).toEqual([
			["subgraph outer", { kind: "group", id: "outer" }],
			["subgraph inner", { kind: "group", id: "inner" }],
			["a", { kind: "box", id: "a" }],
			["end", { kind: "group", id: "inner" }],
			["b", { kind: "box", id: "b" }],
			["end", { kind: "group", id: "outer" }],
		]);
		expect(map.whole).toBe(true);
	});

	it("accounts for a state diagram's notes, and reads no state in a note's text (I2)", async () => {
		const source =
			"stateDiagram-v2\n  s --> t\n  note right of s : waits\n  note left of t\n    T\n    Important\n  end note\n";

		const map = await mapOf(source);

		expect(map.whole).toBe(true);
		expect(declared(source, map.statements).map(([text]) => text)).toEqual(["s --> t"]);
		expect(statementsOf(map, { kind: "box", id: "T" })).toEqual([]);
		expect(statementsOf(map, { kind: "box", id: "Important" })).toEqual([]);
	});

	it("maps a 100-statement architecture diagram with the one parse of the whole (I3)", async () => {
		const lines = ["architecture-beta", "  group g(cloud)[G]"];

		for (let index = 0; index < 50; index += 1) {
			lines.push(`  service s${index}(server)[S${index}] in g`);
		}

		for (let index = 1; index < 50; index += 1) {
			lines.push(`  s${index - 1}:R --> L:s${index}`);
		}

		const source = `${lines.join("\n")}\n`;
		const { counter, parse } = counting();
		const map = await statementMap(source, "architecture", parse);

		expect(map.whole).toBe(true);
		expect(map.statements.filter((each) => each.declares.length > 0)).toHaveLength(100);
		expect(counter.parses).toBe(1);
	}, 30_000);

	it("maps a canvas diagram with a parse for the whole and one for each statement that declares", async () => {
		const source =
			"flowchart LR\n  a --> b\n  %% note\n  classDef x fill:#f00\n  b --> c\n  subgraph g\n    d\n  end\n";

		const { counter, parse } = counting();

		await statementMap(source, "flowchart-v2", parse);

		// The whole, and `a --> b`, `b --> c`, the subgraph's open and `d`: the comment, `classDef` and `end` take none.
		expect(counter.parses).toBe(1 + 4);
	});

	it("holds a comment, a blank line and a directive inside a block to its block (M2)", () => {
		const source =
			"flowchart LR\n  subgraph g\n    %% inside\n\n    %%{ init: {} }%%\n    a\n  end\n  %% outside\n";

		const statements = cut(source, "canvas");

		expect(statements.map(({ kind, parent }) => [kind, parent])).toEqual([
			["header", null],
			["open", null],
			["comment", 1],
			["blank", 1],
			["directive", 1],
			["statement", 1],
			["close", 1],
			["comment", null],
		]);
	});

	it("opens a quoted string only at a quote that is not inside a word (M3)", () => {
		const source = 'flowchart LR\n  a --> b[it"s]\n  c["x"] --> d\n';

		expect(cuts(source, "canvas")).toEqual([
			"header:flowchart LR",
			'statement:a --> b[it"s]',
			'statement:c["x"] --> d',
		]);
	});

	it("cuts each sequence block with its dividers and its end (M5)", () => {
		const source =
			"sequenceDiagram\n  loop l\n    A->>B: x\n  end\n  opt o\n    A->>B: x\n  end\n  par p\n    A->>B: x\n  and q\n    A->>B: y\n  end\n  critical c\n    A->>B: x\n  option z\n    A->>B: y\n  end\n  break b\n    A->>B: x\n  end\n  rect rgb(1, 2, 3)\n    A->>B: x\n  end\n";

		expect(cut(source, "sequence").map(({ kind }) => kind)).toEqual([
			"header",
			"open",
			"statement",
			"close",
			"open",
			"statement",
			"close",
			"open",
			"statement",
			"divider",
			"statement",
			"close",
			"open",
			"statement",
			"divider",
			"statement",
			"close",
			"open",
			"statement",
			"close",
			"open",
			"statement",
			"close",
		]);
	});

	it("takes a class diagram's note as one line, and the diagram whole (M5)", async () => {
		const source = 'classDiagram\n  class A\n  note for A "hello"\n  note "free"\n';
		const map = await mapOf(source);

		expect(cut(source, "canvas").map(({ kind }) => kind)).toEqual([
			"header",
			"statement",
			"statement",
			"statement",
		]);
		expect(map.whole).toBe(true);
		expect(declared(source, map.statements).map(([text]) => text)).toEqual(["class A"]);
	});

	it("reads an architecture edge's ends line by line, group ends included", async () => {
		const source =
			"architecture-beta\n  group g1(cloud)[One]\n  group g2(cloud)[Two]\n  service a(server)[A] in g1\n  service b(server)[B] in g2\n  junction j\n  a{group}:R --> L:b{group}\n  a:B -- T:j\n";

		const map = await mapOf(source);

		expect(map.whole).toBe(true);
		expect(declared(source, map.statements).map(([, parts]) => parts)).toEqual([
			[{ kind: "group", id: "g1" }],
			[{ kind: "group", id: "g2" }],
			[{ kind: "box", id: "a" }],
			[{ kind: "box", id: "b" }],
			[{ kind: "box", id: "j" }],
			[{ kind: "arrow", from: "a", to: "b", nth: 0 }],
			[{ kind: "arrow", from: "a", to: "j", nth: 0 }],
		]);
	});
});

describe("the map joined to the model", () => {
	it.each(files)(
		"holds what the model holds, in %s",
		async (name) => {
			const source = readFileSync(join(corpus, name), "utf8");
			const modelled = await read(source);

			expect(modelled.ok).toBe(true);

			if (!modelled.ok) {
				return;
			}

			const model = modelled.value;
			const map = await statementMap(source, modelled.type);
			const parts = map.statements.flatMap((each) => each.declares);
			const rows = parts.flatMap((part) => (part.kind === "row" ? [part.nth] : []));

			expect(map.whole).toBe(true);

			if (model.family === "sequence" || model.family === "chart") {
				// Rows are joined to statements by order: the same count, and the n-th is the n-th.
				expect(rows).toEqual(model.rows.map((_row, index) => index));
			} else {
				expect(rows).toEqual([]);
			}

			if (model.family === "canvas") {
				const boxes = new Set(model.boxes.map((box) => box.id));
				const groups = new Set(model.groups.map((group) => group.id));

				const arrows = new Set(
					model.arrows.map((arrow) => `${arrow.from}>${arrow.to}#${arrow.nth}`),
				);

				// Both ways: what the model holds is declared by some statement.
				const declaredBoxes = new Set(
					parts.flatMap((part) => (part.kind === "box" ? [part.id] : [])),
				);

				const declaredGroups = new Set(
					parts.flatMap((part) => (part.kind === "group" ? [part.id] : [])),
				);

				const declaredArrows = new Set(
					parts.flatMap((part) =>
						part.kind === "arrow" ? [`${part.from}>${part.to}#${part.nth}`] : [],
					),
				);

				expect([...boxes].filter((id) => !declaredBoxes.has(id))).toEqual([]);
				expect([...groups].filter((id) => !declaredGroups.has(id))).toEqual([]);
				expect([...arrows].filter((key) => !declaredArrows.has(key))).toEqual([]);

				for (const part of parts) {
					if (part.kind === "box") {
						expect(boxes.has(part.id), `box ${part.id}`).toBe(true);
					} else if (part.kind === "group") {
						expect(groups.has(part.id), `group ${part.id}`).toBe(true);
					} else if (part.kind === "arrow") {
						expect(
							arrows.has(`${part.from}>${part.to}#${part.nth}`),
							`arrow ${part.from} ${part.to}`,
						).toBe(true);
					}
				}
			}

			if (model.family === "sequence") {
				const columns = new Set(model.columns.map((column) => column.id));

				for (const part of parts) {
					if (part.kind === "column") {
						expect(columns.has(part.id), `column ${part.id}`).toBe(true);
					}
				}
			}

			if (model.family === "gantt") {
				const tasks = new Set(
					model.sections.flatMap((section) => section.tasks.map((task) => task.id)),
				);

				const declared = parts.flatMap((part) => (part.kind === "task" ? [part.id] : []));

				expect(declared).toEqual([...tasks]);
			}
		},
		60_000,
	);

	it("names a class lollipop's interface as the source does, as the model does", async () => {
		const source = "classDiagram\n  class Port\n  Port --() I\n";
		const modelled = await read(source);
		const map = await mapOf(source);

		expect(
			modelled.ok && modelled.value.family === "canvas" ? modelled.value.arrows[0] : undefined,
		).toMatchObject({
			from: "Port",
			to: "I",
		});
		expect(declared(source, map.statements)[1]).toEqual([
			"Port --() I",
			[
				{ kind: "box", id: "Port" },
				{ kind: "box", id: "I" },
				{ kind: "arrow", from: "Port", to: "I", nth: 0 },
			],
		]);
		expect(map.whole).toBe(true);
	});
});

/** What each statement of a map declares, by its text: every statement, declaring or not. */
const texts = (source: string, statements: ReadonlyArray<Statement>) =>
	statements.map((each) => [source.slice(each.from, each.to), each.declares] as const);

describe("the map as the model counts it (U6)", () => {
	it("answers a diagram Mermaid parses and then refuses as refused, with Mermaid's message", async () => {
		const map = await statementMap("gantt\n  dateFormat YYYY-MM-DD\n  T :t2, 1d\n", "gantt");

		expect(map.whole).toBe(false);
		expect(map.refused).toEqual({ line: null, message: "Invalid date:t2" });
	});

	it("answers a source Mermaid refuses as refused, with the line it names", async () => {
		const map = await statementMap("flowchart LR\n  a -->|x b\n", "flowchart-v2");

		expect(map.whole).toBe(false);
		expect(map.refused?.line).toBe(2);
		expect(map.refused?.message).toMatch(/^Parse error/);
	});

	it("gives a map Mermaid takes no refusal", async () => {
		expect((await mapOf("flowchart LR\n  a --> b\n")).refused).toBeUndefined();
	});

	it("counts a treemap's rows as the model's leaves, so a section named with a colon and a digit is none", async () => {
		const source = 'treemap-beta\n"Ratio: 5x"\n    "A": 3\n"B": 2\n';
		const modelled = await read(source);
		const map = await mapOf(source);

		expect(modelled.ok && modelled.value.family === "chart" ? modelled.value.rows : []).toEqual([
			{ label: "Ratio: 5x / A", values: [3] },
			{ label: "B", values: [2] },
		]);
		expect(map.whole).toBe(true);
		expect(declared(source, map.statements)).toEqual([
			['"A": 3', [{ kind: "row", nth: 0 }]],
			['"B": 2', [{ kind: "row", nth: 1 }]],
		]);
	});

	it("counts a treemap section line that gives a value as Mermaid reads it, the map and the model agreeing", async () => {
		const source = 'treemap-beta\n"Billing": 10\n    "Webhooks": 30\n"Other"\n    "Docs": 20\n';
		const modelled = await read(source);
		const map = await mapOf(source);

		// Mermaid makes a node with a value a leaf, and the lines under it its siblings.
		expect(modelled.ok && modelled.value.family === "chart" ? modelled.value.rows : []).toEqual([
			{ label: "Billing", values: [10] },
			{ label: "Webhooks", values: [30] },
			{ label: "Other / Docs", values: [20] },
		]);
		expect(map.whole).toBe(true);
		expect(declared(source, map.statements)).toEqual([
			['"Billing": 10', [{ kind: "row", nth: 0 }]],
			['"Webhooks": 30', [{ kind: "row", nth: 1 }]],
			['"Docs": 20', [{ kind: "row", nth: 2 }]],
		]);
	});

	it("cuts a quote glued to a word as Mermaid reads it, as no string: a `;` after it ends the statement", async () => {
		for (const source of ['flowchart LR\n  A"x;y" --> b\n', 'flowchart LR\n  A"x\n  y" --> b\n']) {
			const modelled = await read(source);
			const map = await mapOf(source);

			// Mermaid reads `A"x` and `y"` as two boxes: the quote opens no string.
			expect(
				modelled.ok && modelled.value.family === "canvas"
					? modelled.value.boxes.map((box) => box.id)
					: [],
			).toEqual(['A"x', 'y"', "b"]);
			expect(cuts(source, "canvas")).toEqual([
				"header:flowchart LR",
				'statement:A"x',
				'statement:y" --> b',
			]);
			expect(map.whole).toBe(true);
		}
	});

	it("counts a quadrant point with a class as a row", async () => {
		const source =
			"quadrantChart\n  Point A:::hot: [0.3, 0.6]\n  Point B: [0.4, 0.2]\n  classDef hot color:#f00\n";

		const map = await mapOf(source);

		expect(map.whole).toBe(true);
		expect(declared(source, map.statements)).toEqual([
			["Point A:::hot: [0.3, 0.6]", [{ kind: "row", nth: 0 }]],
			["Point B: [0.4, 0.2]", [{ kind: "row", nth: 1 }]],
		]);
	});

	it("declares a state's concurrent regions by its dividers, named as the model names them", async () => {
		const source =
			"stateDiagram-v2\n  state Active {\n    [*] --> A\n    --\n    [*] --> B\n    --\n    C\n  }\n";

		const modelled = await read(source);
		const map = await mapOf(source);

		expect(
			modelled.ok && modelled.value.family === "canvas"
				? modelled.value.groups.map((group) => group.id).sort()
				: [],
		).toEqual(["Active", "Active/region-1", "Active/region-2", "Active/region-3"]);
		expect(map.whole).toBe(true);
		expect(texts(source, map.statements).filter(([text]) => /^(state |--|\})/.test(text))).toEqual([
			[
				"state Active {",
				[
					{ kind: "group", id: "Active" },
					{ kind: "group", id: "Active/region-1" },
				],
			],
			["--", [{ kind: "group", id: "Active/region-2" }]],
			["--", [{ kind: "group", id: "Active/region-3" }]],
			[
				"}",
				[
					{ kind: "group", id: "Active" },
					{ kind: "group", id: "Active/region-1" },
				],
			],
		]);
	});

	it("counts a wardley map's rows as its components, not a pipeline's", async () => {
		const source =
			"wardley-beta\n  component A [0.9, 0.5]\n  pipeline A {\n    component B [0.4]\n  }\n  component C [0.2, 0.3]\n";

		const map = await mapOf(source);

		expect(map.whole).toBe(true);
		expect(declared(source, map.statements)).toEqual([
			["component A [0.9, 0.5]", [{ kind: "row", nth: 0 }]],
			["component C [0.2, 0.3]", [{ kind: "row", nth: 1 }]],
		]);
	});

	it("attributes an architecture edge with a title, and the edges after it, in order", async () => {
		const source =
			'architecture-beta\n  service a(server)[A]\n  service b(server)[B]\n  service c(server)[C]\n  a:R -[apply]-> L:b\n  b:R --> L:c\n  c{group}:B <-["x y"]- T:a\n';

		const map = await mapOf(source);

		expect(map.whole).toBe(true);
		expect(declared(source, map.statements).slice(3)).toEqual([
			["a:R -[apply]-> L:b", [{ kind: "arrow", from: "a", to: "b", nth: 0 }]],
			["b:R --> L:c", [{ kind: "arrow", from: "b", to: "c", nth: 0 }]],
			['c{group}:B <-["x y"]- T:a', [{ kind: "arrow", from: "c", to: "a", nth: 0 }]],
		]);
	});

	it("reads an edge's own properties as no box", async () => {
		const source = "flowchart LR\n  a e1@--> b\n  e1@{ animate: true }\n";
		const map = await mapOf(source);

		expect(map.whole).toBe(true);
		expect(texts(source, map.statements).slice(1)).toEqual([
			[
				"a e1@--> b",
				[
					{ kind: "box", id: "a" },
					{ kind: "box", id: "b" },
					{ kind: "arrow", from: "a", to: "b", nth: 0 },
				],
			],
			["e1@{ animate: true }", []],
		]);
	});
});

describe("subgraphs that give only a title (U6)", () => {
	it("names each by its place among every subgraph, in the order their blocks end, as Mermaid does", async () => {
		const source =
			"flowchart LR\n  subgraph Outer Area\n    subgraph Inner Area\n      a\n    end\n  end\n  subgraph Third Area\n    b\n  end\n";

		const modelled = await read(source);
		const map = await mapOf(source);

		expect(
			modelled.ok && modelled.value.family === "canvas"
				? modelled.value.groups.map((group) => `${group.id}: ${group.name}`).sort()
				: [],
		).toEqual(["subGraph0: Inner Area", "subGraph1: Outer Area", "subGraph2: Third Area"]);
		expect(map.whole).toBe(true);
		expect(
			map.statements.flatMap((each) =>
				each.kind === "open" ? [[source.slice(each.from, each.to), each.declares]] : [],
			),
		).toEqual([
			["subgraph Outer Area", [{ kind: "group", id: "subGraph1" }]],
			["subgraph Inner Area", [{ kind: "group", id: "subGraph0" }]],
			["subgraph Third Area", [{ kind: "group", id: "subGraph2" }]],
		]);
	});

	it("keeps a subgraph id the source writes out, even one in Mermaid's own form", async () => {
		const source =
			"flowchart LR\n  subgraph Billing Area\n    a\n  end\n  subgraph subGraph5 [Payments]\n    b\n  end\n";

		const modelled = await read(source);
		const map = await mapOf(source);

		expect(
			modelled.ok && modelled.value.family === "canvas"
				? modelled.value.groups.map((group) => group.id).sort()
				: [],
		).toEqual(["subGraph0", "subGraph5"]);
		expect(map.whole).toBe(true);
		expect(map.statements.flatMap((each) => (each.kind === "open" ? each.declares : []))).toEqual([
			{ kind: "group", id: "subGraph0" },
			{ kind: "group", id: "subGraph5" },
		]);
	});
});

describe("an entity's `;` (U6)", () => {
	it("ends no statement: Mermaid reads `#35;` and `#59;` as entities before it reads a line", async () => {
		for (const [source, family, statements] of [
			[
				"flowchart LR\n  a -->|x #35;1#59; y| b\n",
				"canvas",
				["flowchart LR", "a -->|x #35;1#59; y| b"],
			],
			[
				"sequenceDiagram\n  A->>B: Slack #35;billing-ops\n  B->>A: ok\n",
				"sequence",
				["sequenceDiagram", "A->>B: Slack #35;billing-ops", "B->>A: ok"],
			],
			[
				"stateDiagram-v2\n  a --> b : Issue #35;42#59; open\n  b --> c\n",
				"canvas",
				["stateDiagram-v2", "a --> b : Issue #35;42#59; open", "b --> c"],
			],
		] as const) {
			expect(cuts(source, family).map((each) => each.replace(/^\w+:/, ""))).toEqual(statements);
			expect((await mapOf(source)).whole, source).toBe(true);
		}
	});
});

describe("a class's block that gives it a class (U6 round 4)", () => {
	it("declares the class, though Mermaid refuses the block's open read alone with its close", async () => {
		const source =
			"classDiagram\n  class Webhook:::hot {\n    +String id\n  }\n  class Ledger\n  Webhook --> Ledger\n  classDef hot fill:#f96\n";

		const map = await mapOf(source);

		expect(declared(source, map.statements).slice(0, 2)).toEqual([
			["class Webhook:::hot {", [{ kind: "box", id: "Webhook" }]],
			["}", [{ kind: "box", id: "Webhook" }]],
		]);
	});
});

/** A flowchart of 100 statements that declare: 50 boxes, and 50 arrows round them. */
const hundred = () => {
	const lines = ["flowchart LR"];

	for (let index = 0; index < 50; index += 1) {
		lines.push(`  n${index}["Node ${index}"]`);
	}

	for (let index = 0; index < 50; index += 1) {
		lines.push(`  n${index} --> n${(index + 1) % 50}`);
	}

	return `${lines.join("\n")}\n`;
};

describe("the map rebuilt after an edit (U7)", () => {
	/*
	 * The map follows one edit of a 100-statement flowchart within the 100 ms an answer to a press may
	 * take because it parses only what changed: two parses (the whole, and the statement edited), 16 ms
	 * at a load of 4 to 5, where parsing every statement again is 101 parses, 165 ms. The parses are
	 * what the time is made of, and their count is what is checked: a loaded machine moves the time,
	 * never the count.
	 */
	it("parses again only the statement an edit changed, and the whole, on a 100-statement flowchart", async () => {
		const source = hundred();
		const edited = source.replace('n17["Node 17"]', 'n17["Node seventeen"]');
		const { counter, parse } = counting();

		// Mermaid and its flowchart parser loaded first, so neither build below pays for loading them.
		await parsed(source, () => undefined);

		const first = await statementMap(source, "flowchart-v2", parse);

		expect(first.whole).toBe(true);
		expect(counter.parses).toBe(1 + 100);

		counter.parses = 0;

		const rebuilt = await statementMap(edited, "flowchart-v2", parse);

		// The whole, and the one statement the edit changed: every other is known by its text.
		expect(counter.parses).toBe(2);
		// The same map a build that knows nothing gives.
		expect(rebuilt).toEqual(await statementMap(edited, "flowchart-v2", counting().parse));
	}, 30_000);

	it("keeps a statement's facts by its diagram's header too, so the same line under another is parsed again", async () => {
		const { counter, parse } = counting();

		await statementMap("flowchart LR\n  a --> b\n", "flowchart-v2", parse);
		counter.parses = 0;
		await statementMap("graph TD\n  a --> b\n", "flowchart-v2", parse);

		expect(counter.parses).toBe(2);
	});

	it("keeps none from a parse that failed to run, as a chunk that didn't load, only Mermaid's own answers", async () => {
		let failing = true;

		const parse: Parse = (source, copy) => {
			if (failing && source === "flowchart LR\na --> b") {
				failing = false;

				return Promise.reject(new Error("Failed to fetch a chunk."));
			}

			return parsed(source, copy);
		};

		const source = "flowchart LR\n  a --> b\n";

		expect((await statementMap(source, "flowchart-v2", parse)).whole).toBe(false);
		expect((await statementMap(source, "flowchart-v2", parse)).whole).toBe(true);
	});
});
