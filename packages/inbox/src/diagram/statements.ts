import type { Target } from "@loopbacktools/client";
import { Option, Predicate, Schema } from "effect";
import { parsed } from "./mermaid.ts";
import { isDb } from "./read/db.ts";
import type { Db } from "./read/db.ts";
import { UNLISTED } from "./read/sequence.ts";
import { treemapLeaves, treemapNodes } from "./read/charts.ts";
import { familyOf } from "./types.ts";
import type { Family } from "./types.ts";

/**
 * What a statement declares: a box, an arrow, a row, a task, and the rest of what an editor shows.
 * It is what the room's pointers and selections name (`Target`), but a run of lines, which no
 * statement declares.
 */
export type Part = Exclude<Target, { readonly kind: "lines" }>;

export type StatementKind =
	| "header"
	| "front-matter"
	| "position"
	| "comment"
	| "directive"
	| "blank"
	| "open"
	| "divider"
	| "close"
	| "statement";

/**
 * One statement of a source: `source.slice(from, to)` is its text, from its first character (its
 * indent is left out) to its last (a trailing `;`, spaces and the line's end are left out). `line` and
 * `endLine` count from 1, as Mermaid's errors do. `parent` is the index of the `open` statement of the
 * block it is in (a `divider` or `close` names the block it belongs to). A `position` statement is a
 * line under `positions:` in the front matter: a box's place and size, where `position` is the box id
 * that line is keyed by, or a line's sides (`"push->plan#0": [right, left]`), which has none. It
 * declares nothing, since Mermaid does not read it.
 *
 * A block's `close` declares what its `open` declares (its group, or its box for a class or an
 * entity), so that `statementsOf` finds the two together: a writer that rewrites a block prints its
 * open and its close from one call, not one for each statement `statementsOf` returns. What is in a
 * block is found by `parent`. A class's or entity's member lines and a note's text declare nothing
 * (alone they mean nothing to Mermaid), so `partsAt` on one gives `[]`; the lines of a state or
 * subgraph block declare their own boxes and arrows.
 */
export interface Statement {
	readonly from: number;
	readonly to: number;
	readonly line: number;
	readonly endLine: number;
	readonly kind: StatementKind;
	readonly parent: number | null;
	readonly declares: ReadonlyArray<Part>;
	readonly position?: string;
}

/**
 * `whole`: what the statements declare, together, is what Mermaid's parse of the whole source gives.
 * `refused`: Mermaid refused the source, in its parse or after it (a gantt's date it can't read), as
 * `read` answers it: the line it names, where it names one, and its message. A refused map is never
 * whole.
 */
export interface StatementMap {
	readonly type: string;
	readonly statements: ReadonlyArray<Statement>;
	readonly whole: boolean;
	readonly refused?: { readonly line: number | null; readonly message: string };
}

// ---------------------------------------------------------------------------------------------
// The scanner: cuts, never parses Mermaid.
// ---------------------------------------------------------------------------------------------

/** What a family's scanner knows of the diagram it cuts. */
interface Rules {
	/** A `;` ends a statement. */
	readonly semicolons: boolean;
	/** A quoted string may run over lines, and holds a `;`. */
	readonly quotes: boolean;
	/** A statement that opens a block. */
	readonly open: (text: string) => boolean;
	/** A block that has no end: a new one ends the last (gantt's `section`). */
	readonly flat: boolean;
	/** A statement that divides a block (`else`, `and`, state's `--`). */
	readonly divider: (text: string) => boolean;
	/** A statement that closes the block `opener` opened. */
	readonly close: (text: string, opener: string) => boolean;
}

const never = () => false;

const NONE: Rules = {
	semicolons: false,
	quotes: false,
	open: never,
	flat: false,
	divider: never,
	close: never,
};

const BRACES: Rules = {
	...NONE,
	open: (text) => text.endsWith("{"),
	close: (text) => text === "}",
};

const FLOWCHART: Rules = {
	...NONE,
	semicolons: true,
	quotes: true,
	open: (text) => /^subgraph(\s|$)/.test(text),
	close: (text) => text === "end",
};

const CLASS: Rules = { ...BRACES, semicolons: true, quotes: true };

const STATE: Rules = {
	...BRACES,
	semicolons: true,
	quotes: true,
	open: (text) => text.endsWith("{") || (/^note(\s|$)/.test(text) && !text.includes(":")),
	divider: (text) => /^--+$/.test(text),
	close: (text, opener) => (/^note(\s|$)/.test(opener) ? /^end\s+note$/.test(text) : text === "}"),
};

const BRACED_QUOTED: Rules = { ...BRACES, quotes: true };

const SEQUENCE: Rules = {
	...NONE,
	semicolons: true,
	open: (text) => /^(loop|alt|opt|par|par_over|critical|break|rect|box)(\s|$)/.test(text),
	divider: (text) => /^(else|and|option)(\s|$)/.test(text),
	close: (text) => text === "end",
};

const GANTT: Rules = { ...NONE, open: (text) => /^section(\s|$)/.test(text), flat: true };

const CHART: Rules = { ...NONE, quotes: true };

/** The word a diagram's header line begins with. */
const headerWord = (text: string): string => /^[^\s;]*/.exec(text)?.[0] ?? "";

/** The rules of the diagram a source's first statement names. */
const rulesFor = (family: Family, header: string): Rules => {
	const word = headerWord(header);

	switch (family) {
		case "sequence":
			return SEQUENCE;
		case "gantt":
			return GANTT;
		case "chart":
			return CHART;
		case "source":
			return NONE;
		case "canvas":
			if (/^(flowchart|graph|swimlane)/.test(word)) {
				return FLOWCHART;
			}

			if (/^classDiagram/.test(word)) {
				return CLASS;
			}

			if (/^stateDiagram/.test(word)) {
				return STATE;
			}

			if (/^(erDiagram|C4)/.test(word)) {
				return BRACED_QUOTED;
			}

			return { ...NONE, quotes: true };
	}
};

/** A line of the source: where its text starts, and where it ends (before its newline). */
interface Line {
	readonly start: number;
	readonly end: number;
}

const linesOf = (source: string): Array<Line> => {
	const lines: Array<Line> = [];
	let start = 0;

	for (;;) {
		const newline = source.indexOf("\n", start);

		if (newline === -1) {
			lines.push({ start, end: source.length });

			return lines;
		}

		lines.push({ start, end: newline });
		start = newline + 1;
	}
};

/** The first character of `text` that is not a space or tab, from `from`. */
const skipSpace = (text: string, from: number): number => {
	let at = from;

	while (text[at] === " " || text[at] === "\t") {
		at += 1;
	}

	return at;
};

/** `to`, moved back over the spaces, tabs and returns before it, no further back than `from`. */
const trimEnd = (text: string, from: number, to: number): number => {
	let at = to;

	while (at > from && /[ \t\r]/.test(text.charAt(at - 1))) {
		at -= 1;
	}

	return at;
};

/**
 * A line under `positions:`, as `  stripe: [0, 170]`, `  "billing.retrier": [750, 170, 220, 80]` or a
 * line's sides, `  "push->plan#0": [right, left]`; the third group is what its brackets hold.
 */
const POSITION = /^[ \t]+(?:"([^"]+)"|([A-Za-z0-9_-]+))[ \t]*:[ \t]*\[([^\]]*)\][ \t]*$/;

/** What a box's line holds in its brackets: numbers. A line's sides hold words. */
const PLACE = /^[\d\s,-]*$/;

/**
 * A source cut into statements, by lines and what the family's diagrams say of their blocks. It never
 * parses Mermaid, so it declares nothing: `statementMap` says what each statement declares.
 */
export const cut = (source: string, family: Family): Array<Statement> => {
	const lines = linesOf(source);

	// The line an offset is on, counted from 1.
	const lineAt = (offset: number): number => {
		let low = 0;
		let high = lines.length - 1;

		while (low < high) {
			const middle = Math.ceil((low + high) / 2);

			if ((lines[middle]?.start ?? 0) <= offset) {
				low = middle;
			} else {
				high = middle - 1;
			}
		}

		return low + 1;
	};

	const statements: Array<Statement> = [];

	const push = (
		from: number,
		to: number,
		kind: StatementKind,
		parent: number | null,
		position?: string,
	) => {
		const added: Statement = {
			from,
			to,
			line: lineAt(from),
			endLine: lineAt(to),
			kind,
			parent,
			declares: [],
		};

		statements.push(position === undefined ? added : { ...added, position });
	};

	let next = 0;

	// The front matter: the lines of one statement run until a `positions` line, which is a statement
	// of its own, so that two people moving different boxes never touch the same statement.
	if (lines[0] !== undefined && source.slice(lines[0].start, lines[0].end).trim() === "---") {
		const closing = lines.findIndex(
			({ start, end }, index) => index > 0 && source.slice(start, end).trim() === "---",
		);

		if (closing !== -1) {
			let runStart = 0;
			let inPositions = false;

			const flush = (upTo: number) => {
				if (upTo >= runStart) {
					const first = lines[runStart];
					const last = lines[upTo];

					if (first !== undefined && last !== undefined) {
						push(first.start, trimEnd(source, first.start, last.end), "front-matter", null);
					}
				}
			};

			for (let index = 1; index < closing; index += 1) {
				const { start, end } = lines[index] ?? { start: 0, end: 0 };
				const text = source.slice(start, end);

				if (/^positions[ \t]*:/.test(text)) {
					inPositions = true;
				} else if (/^\S/.test(text)) {
					inPositions = false;
				}

				const match = inPositions ? POSITION.exec(text.trimEnd()) : null;

				if (match !== null) {
					flush(index - 1);
					runStart = index + 1;
					push(
						skipSpace(source, start),
						trimEnd(source, start, end),
						"position",
						null,
						PLACE.test(match[3] ?? "") ? (match[1] ?? match[2]) : undefined,
					);
				}
			}

			flush(closing);
			next = closing + 1;
		}
	}

	let rules: Rules | undefined;
	let headed = false;
	const stack: Array<number> = [];

	// The statement text from `from` to `to`, and what kind of statement it is.
	const statement = (from: number, to: number, active: Rules) => {
		const text = source.slice(from, to);

		if (!headed) {
			headed = true;
			push(from, to, "header", null);

			return;
		}

		const top = stack.at(-1);
		const opener = top === undefined ? "" : textOf(statements[top]);

		if (stack.length > 0 && active.close(text, opener)) {
			stack.pop();
			push(from, to, "close", top ?? null);
		} else if (stack.length > 0 && active.divider(text)) {
			push(from, to, "divider", top ?? null);
		} else if (active.open(text)) {
			if (active.flat && top !== undefined) {
				stack.pop();
			}

			const parent = stack.at(-1) ?? null;

			stack.push(statements.length);
			push(from, to, "open", parent);
		} else {
			push(from, to, "statement", top ?? null);
		}
	};

	const textOf = (each: Statement | undefined): string =>
		each === undefined ? "" : source.slice(each.from, each.to);

	let pos = lines[next]?.start ?? source.length;

	while (pos < source.length) {
		const index = lineAt(pos) - 1;
		const { start, end } = lines[index] ?? { start: pos, end: source.length };
		const first = skipSpace(source, start);

		// A line with nothing on it.
		if (first >= end || source.slice(first, end).trim() === "") {
			push(start, end, "blank", stack.at(-1) ?? null);
			pos = end + 1;

			continue;
		}

		if (source.startsWith("%%{", first)) {
			// A directive may run over lines, to the `}%%` that ends it.
			const closing = source.indexOf("}%%", first);

			const stop =
				closing === -1
					? end
					: source.indexOf("\n", closing) === -1
						? source.length
						: source.indexOf("\n", closing);

			push(first, trimEnd(source, first, stop), "directive", stack.at(-1) ?? null);
			pos = stop + 1;

			continue;
		}

		if (source.startsWith("%%", first)) {
			push(first, trimEnd(source, first, end), "comment", stack.at(-1) ?? null);
			pos = end + 1;

			continue;
		}

		// A statement, or several `;` apart; a quoted string may hold the lines between. The first line's
		// rules come from the diagram it names, so `graph TD; a --> b` is a header and a statement.
		rules ??= rulesFor(family, source.slice(first, end));

		let at = first;

		for (;;) {
			let cursor = at;
			let quoted = false;

			while (cursor < source.length) {
				const character = source[cursor];

				if (character === "\n" && !quoted) {
					break;
				}

				if (
					character === '"' &&
					rules.quotes &&
					(quoted ||
						(!/\w/.test(source.charAt(cursor - 1)) && source.indexOf('"', cursor + 1) !== -1))
				) {
					quoted = !quoted;
				} else if (
					character === ";" &&
					!quoted &&
					rules.semicolons &&
					// The `;` of an entity (`#35;`), which Mermaid reads before it reads a line, ends nothing.
					!/#\w+$/.test(source.slice(start, cursor))
				) {
					break;
				}

				cursor += 1;
			}

			statement(at, trimEnd(source, at, cursor), rules);
			at = skipSpace(source, cursor);

			while (rules.semicolons && source[at] === ";") {
				at = skipSpace(source, at + 1);
			}

			if (at >= source.length || source[at] === "\n" || source[at] === "\r") {
				break;
			}
		}

		const newline = source.indexOf("\n", at);

		pos = newline === -1 ? source.length : newline + 1;
	}

	return statements;
};

// ---------------------------------------------------------------------------------------------
// What Mermaid's parse says: the facts read out of a db, copied before the next call.
// ---------------------------------------------------------------------------------------------

type Arrow = readonly [string, string];

/** What a canvas diagram's db holds, by the names the source gives. */
interface CanvasFacts {
	readonly boxes: ReadonlyArray<string>;
	readonly groups: ReadonlyArray<string>;
	readonly arrows: ReadonlyArray<Arrow>;
	/** A flowchart's edge ids (`e1@-->`): a statement giving one its properties (`e1@{ … }`) is no box. */
	readonly edges?: ReadonlyArray<string>;
	/** Boxes a note names, which a source may name nowhere else. */
	readonly mentions?: ReadonlyArray<string>;
	/** An architecture diagram's own lists, in source order. */
	readonly ordered?: {
		readonly services: ReadonlyArray<string>;
		readonly junctions: ReadonlyArray<string>;
		readonly groups: ReadonlyArray<string>;
		readonly edges: ReadonlyArray<Arrow>;
	};
}

/** What a sequence diagram's db holds: its columns, and the ends of each row, in source order. */
interface SequenceFacts {
	readonly columns: ReadonlyArray<string>;
	readonly rows: ReadonlyArray<{
		readonly from?: string | null | undefined;
		readonly to?: string | null | undefined;
	}>;
	/** What the db lists that is no row (activations, `autonumber`), which can still name a column. */
	readonly unlisted: ReadonlyArray<{
		readonly from?: string | null | undefined;
		readonly to?: string | null | undefined;
	}>;
}

interface GanttFacts {
	readonly tasks: ReadonlyArray<string>;
}

interface ChartFacts {
	readonly rows: number;
	/** A treemap's nodes in source order, each true where the model makes it a row (a leaf). */
	readonly leaves?: ReadonlyArray<boolean>;
}

type Facts =
	| { readonly family: "canvas"; readonly value: CanvasFacts }
	| { readonly family: "sequence"; readonly value: SequenceFacts }
	| { readonly family: "gantt"; readonly value: GanttFacts }
	| { readonly family: "chart"; readonly value: ChartFacts }
	| { readonly family: "source" };

/** What each db method answers that is read here, decoded at the boundary. */
const Aliases = Schema.Array(Schema.Struct({ alias: Schema.String }));
const Names = Schema.ReadonlyMap(Schema.String, Schema.Unknown);
const Entities = Schema.ReadonlyMap(Schema.String, Schema.Struct({ id: Schema.String }));
const Texts = Schema.Array(Schema.String);
const Many = Schema.Array(Schema.Unknown);

const StateData = Schema.Struct({
	nodes: Schema.Array(
		Schema.Struct({
			id: Schema.String,
			isGroup: Schema.optional(Schema.Boolean),
			parentId: Schema.optional(Schema.NullOr(Schema.String)),
			// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the name of the field Mermaid's state db gives each node
			shape: Schema.optional(Schema.NullOr(Schema.String)),
		}),
	),
	edges: Schema.Array(Schema.Struct({ start: Schema.String, end: Schema.String })),
});

const ClassData = Schema.Struct({
	nodes: Schema.Array(
		Schema.Struct({
			id: Schema.String,
			label: Schema.optional(Schema.NullOr(Schema.String)),
			isGroup: Schema.optional(Schema.Boolean),
			// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the name of the field Mermaid's class db gives each node
			shape: Schema.optional(Schema.NullOr(Schema.String)),
		}),
	),
});

const Rows = Schema.Array(
	Schema.Struct({
		type: Schema.Number,
		from: Schema.optional(Schema.NullOr(Schema.String)),
		to: Schema.optional(Schema.NullOr(Schema.String)),
	}),
);

/** What one of a db's methods answers, if it answers what the schema says. */
const ask = <S extends Schema.Decoder<unknown>>(
	db: Db,
	method: string,
	schema: S,
	...args: ReadonlyArray<string>
): S["Type"] | undefined => {
	const found = db[method];

	return Predicate.isFunction(found)
		? Option.getOrUndefined(Schema.decodeUnknownOption(schema)(found.call(db, ...args)))
		: undefined;
};

/** The names of what a db method answers as a map. */
const keysOf = (db: Db, method: string): Array<string> => [
	...(ask(db, method, Names)?.keys() ?? []),
];

/** The pairs a db method answers, by the two fields that name their ends. */
const pairsOf = <A extends string, B extends string>(
	db: Db,
	method: string,
	from: A,
	to: B,
	rename: (id: string) => string = (id) => id,
): Array<Arrow> =>
	(
		ask(db, method, Schema.Array(Schema.Struct({ [from]: Schema.String, [to]: Schema.String }))) ??
		[]
	).map((each): Arrow => [rename(String(each[from])), rename(String(each[to]))]);

/** The ids of what a db method answers as a list. */
const idsOf = (db: Db, method: string, field = "id"): Array<string> =>
	(ask(db, method, Schema.Array(Schema.Struct({ [field]: Schema.String }))) ?? []).map((each) =>
		String(each[field]),
	);

/** The c4 boundaries inside the one named, and inside each of those: Mermaid keeps them as a tree. */
const boundariesOf = (db: Db, parent: string): Array<string> =>
	(ask(db, "getBoundaries", Aliases, parent) ?? []).flatMap((each) => [
		each.alias,
		...boundariesOf(db, each.alias),
	]);

/**
 * A state diagram's concurrent regions, by Mermaid's id for each, named as the model names them: by
 * their place in their state, counting from 1 in source order (`Active/region-2`), since Mermaid
 * names one of them at random.
 */
const regionsOf = (nodes: (typeof StateData)["Type"]["nodes"]): ReadonlyMap<string, string> => {
	const counted = new Map<string, number>();

	return new Map(
		nodes.flatMap((node) => {
			if (node.isGroup !== true || node.shape !== "divider" || !Predicate.isString(node.parentId)) {
				return [];
			}

			const place = (counted.get(node.parentId) ?? 0) + 1;

			counted.set(node.parentId, place);

			return [[node.id, `${node.parentId}/region-${place}`] as const];
		}),
	);
};

/** The canvas types' facts, each from its own db. */
const canvasFacts = (type: string, db: Db): CanvasFacts | undefined => {
	switch (type) {
		case "flowchart-v2":
		case "flowchart-elk":
		case "swimlane":
			return {
				boxes: keysOf(db, "getVertices"),
				groups: idsOf(db, "getSubGraphs"),
				arrows: pairsOf(db, "getEdges", "start", "end"),
				edges: idsOf(db, "getEdges"),
			};
		case "classDiagram": {
			const found = keysOf(db, "getClasses");

			// A lollipop's interface (`A --() I`) is a node Mermaid numbers (`interface0`): the source names it.
			const interfaces = new Map(
				(ask(db, "getData", ClassData)?.nodes ?? []).flatMap((node) =>
					node.isGroup !== true && node.shape !== "note" && !found.includes(node.id)
						? [[node.id, node.label ?? node.id] as const]
						: [],
				),
			);

			return {
				boxes: [...found, ...interfaces.values()],
				groups: keysOf(db, "getNamespaces"),
				arrows: pairsOf(db, "getRelations", "id1", "id2", (id) => interfaces.get(id) ?? id),
			};
		}

		case "stateDiagram": {
			const data = ask(db, "getData", StateData);

			if (data === undefined) {
				return undefined;
			}

			// `[*]` is a node of its own at each level: it is the same box everywhere. A note is a group with
			// a node in it, hung on the state it names.
			const generated = new Set(
				data.nodes
					.filter((node) => node.shape === "stateStart" || node.shape === "stateEnd")
					.map((node) => node.id),
			);

			const notes = new Set(
				data.nodes
					.filter((node) => node.shape === "note" || node.shape === "noteGroup")
					.map((node) => node.id),
			);

			const named = data.nodes.filter((node) => !generated.has(node.id) && !notes.has(node.id));
			const regions = regionsOf(data.nodes);

			return {
				boxes: named.filter((node) => node.isGroup !== true).map((node) => node.id),
				groups: named
					.filter((node) => node.isGroup === true)
					.map((node) => regions.get(node.id) ?? node.id),
				arrows: data.edges
					.filter((edge) => !notes.has(edge.start) && !notes.has(edge.end))
					.map((edge): Arrow => [
						generated.has(edge.start) ? "[*]" : edge.start,
						generated.has(edge.end) ? "[*]" : edge.end,
					]),
				mentions: data.edges.filter((edge) => notes.has(edge.end)).map((edge) => edge.start),
			};
		}

		case "er": {
			// A relationship names its entities by the ids Mermaid made, not by name.
			const entities = ask(db, "getEntities", Entities) ?? new Map<string, { id: string }>();
			const names = new Map([...entities].map(([name, entity]) => [entity.id, name]));

			return {
				boxes: [...entities.keys()],
				groups: [],
				arrows: pairsOf(db, "getRelationships", "entityA", "entityB", (id) => names.get(id) ?? id),
			};
		}

		case "architecture": {
			const services = idsOf(db, "getServices");
			const junctions = idsOf(db, "getJunctions");
			const groups = idsOf(db, "getGroups");
			const edges = pairsOf(db, "getEdges", "lhsId", "rhsId");

			return {
				boxes: [...services, ...junctions],
				groups,
				arrows: edges,
				ordered: { services, junctions, groups, edges },
			};
		}

		case "c4":
			return {
				boxes: idsOf(db, "getC4ShapeArray", "alias"),
				groups: boundariesOf(db, "global"),
				arrows: pairsOf(db, "getRels", "from", "to"),
			};
		default:
			return undefined;
	}
};

/**
 * How many rows a chart type's db holds, and which of its statements are those rows: those `row`
 * matches, outside an `inside` block. Where `nodes` is given, `row` matches every statement that is
 * one of the db's nodes, and `nodes` says, in order, which of those nodes are rows.
 */
interface ChartRows {
	readonly row: RegExp;
	readonly count: (db: Db) => number;
	readonly nodes?: (db: Db) => ReadonlyArray<boolean>;
	readonly inside?: { readonly open: RegExp; readonly close: RegExp };
}

const CHARTS = new Map<string, ChartRows>([
	["pie", { row: /^("[^"]*"|'[^']*')\s*:/, count: (db) => keysOf(db, "getSections").length }],
	[
		"xychart",
		{
			row: /^(bar|line)(\s|\[|$)/,
			count: (db) => ask(db, "getXYChartData", Schema.Struct({ plots: Many }))?.plots.length ?? 0,
		},
	],
	[
		"quadrantChart",
		{
			// A point may have a class before its colon (`Point A:::hot: [0.3, 0.6]`).
			row: /^(?!(x-axis|y-axis|quadrant-\d|title)\b)[^:]+(?::::\s*[\w-]+\s*)?:\s*\[/,
			count: (db) =>
				ask(db, "getQuadrantData", Schema.Struct({ points: Many }))?.points.length ?? 0,
		},
	],
	["sankey", { row: /./, count: (db) => ask(db, "getLinks", Many)?.length ?? 0 }],
	["radar", { row: /^curve\b/, count: (db) => ask(db, "getCurves", Many)?.length ?? 0 }],
	[
		"treemap",
		{
			// Every other line is a node of Mermaid's tree, in order; which nodes are rows is the model's
			// own rule (a leaf), not how the line looks.
			row: /^(?!(classDef|title|accTitle|accDescr)\b)/,
			count: (db) => treemapLeaves(db),
			nodes: (db) => treemapNodes(db),
		},
	],
	[
		"packet",
		{
			row: /^\+?\d+(-\d+)?\s*:/,
			count: (db) =>
				(ask(db, "getPacket", Schema.Array(Many)) ?? []).reduce(
					(sum, each) => sum + each.length,
					0,
				),
		},
	],
	[
		"journey",
		{
			row: /^(?!(title|section|accTitle|accDescr)\b)[^:]+:\s*\d/,
			count: (db) => ask(db, "getTasks", Many)?.length ?? 0,
		},
	],
	["venn", { row: /^(set|union)\b/, count: (db) => ask(db, "getSubsetData", Many)?.length ?? 0 }],
	[
		"wardley",
		{
			// A row is a component; a link or an anchor is not, nor is a pipeline's component.
			row: /^component\b/,
			inside: { open: /^pipeline\b.*\{$/, close: /^\}$/ },
			count: (db) =>
				(
					ask(
						db,
						"getWardleyData",
						Schema.Struct({
							nodes: Schema.Array(Schema.Struct({ className: Schema.optional(Schema.String) })),
						}),
					)?.nodes ?? []
				).filter((node) => node.className === "component").length,
		},
	],
]);

/** What a parse says, copied out of its db at once. */
const factsOf = (family: Family, type: string, db: Db): Facts | undefined => {
	switch (family) {
		case "canvas": {
			const value = canvasFacts(type, db);

			return value === undefined ? undefined : { family, value };
		}

		case "sequence": {
			const messages = ask(db, "getMessages", Rows) ?? [];

			return {
				family,
				value: {
					columns: ask(db, "getActorKeys", Texts) ?? [],
					rows: messages.filter((each) => !UNLISTED.has(each.type)),
					unlisted: messages.filter((each) => UNLISTED.has(each.type)),
				},
			};
		}

		case "gantt":
			return { family, value: { tasks: idsOf(db, "getTasks") } };
		case "chart": {
			const rows = CHARTS.get(type);
			const leaves = rows?.nodes?.(db);

			return {
				family,
				value: { rows: rows?.count(db) ?? 0, ...(leaves === undefined ? undefined : { leaves }) },
			};
		}

		case "source":
			return { family };
	}
};

/** The call into Mermaid that parses a source (`parsed`); a test gives its own to count the parses. */
export type Parse = typeof parsed;

/**
 * What a parse says: its facts, or Mermaid's refusal, with the line it names where it names one.
 * `threw` marks a call that failed rather than answered (Mermaid's chunk not loaded, a db method
 * that threw): no answer to keep.
 */
type Read =
	| { readonly ok: true; readonly facts: Facts | undefined }
	| {
			readonly ok: false;
			readonly line: number | null;
			readonly message: string;
			readonly threw?: true;
	  };

/**
 * `factsOf`, as a call into Mermaid. A source Mermaid refuses, in its parse or in a db method that
 * fails after it (a gantt's `getTasks` on a date it can't read), is refused, as `read` answers.
 */
const readFacts = async (source: string, family: Family, parse: Parse): Promise<Read> => {
	try {
		const result = await parse(source, ({ type, db }) =>
			isDb(db) ? factsOf(family, type, db) : undefined,
		);

		return result.ok
			? { ok: true, facts: result.value }
			: { ok: false, line: result.line, message: result.message };
	} catch (error) {
		return {
			ok: false,
			line: null,
			message: Predicate.isError(error) ? error.message : "Mermaid refused the source.",
			threw: true,
		};
	}
};

/**
 * How many statements' facts are kept. Mermaid draws at most 50,000 characters of source (its
 * `maxTextSize`), which holds about 6,000 statements at their shortest (`a-->b` and its line): every
 * statement of the largest diagram it can draw, with room for another diagram open beside it.
 */
const KEPT_STATEMENTS = 8192;

/**
 * What a statement alone declares, kept by the text parsed: the diagram's header, the statement and,
 * for a block, what closes or fills it. A map is rebuilt after every edit (the room's included), and
 * an edit changes a few statements, so a rebuild parses only those again, and the whole once. The
 * facts are Mermaid's for that text alone, whatever else the source holds, so they are kept across
 * sources and diagrams: the last `KEPT_STATEMENTS` used, each parse function its own (a test that
 * counts its parses starts with none). A call that failed rather than answered is not kept, so the
 * next build asks again.
 */
const statementFacts = new WeakMap<Parse, Map<string, Promise<Facts | undefined>>>();

const factsAlone = (text: string, parse: Parse): Promise<Facts | undefined> => {
	let kept = statementFacts.get(parse);

	if (kept === undefined) {
		kept = new Map();
		statementFacts.set(parse, kept);
	}

	const known = kept.get(text);

	// Used again, it moves to the end, the last to go.
	kept.delete(text);

	const facts =
		known ??
		readFacts(text, "canvas", parse).then((result) => {
			if (!result.ok && result.threw === true && kept.get(text) === facts) {
				kept.delete(text);
			}

			return result.ok ? result.facts : undefined;
		});

	kept.set(text, facts);

	for (const oldest of kept.keys()) {
		if (kept.size <= KEPT_STATEMENTS) {
			break;
		}

		kept.delete(oldest);
	}

	return facts;
};

// ---------------------------------------------------------------------------------------------
// The map.
// ---------------------------------------------------------------------------------------------

/** Mermaid's id for a flowchart subgraph that gives only a title. */
const GENERATED_SUBGRAPH = /^subGraph\d+$/;

/** Statements no canvas diagram of that type takes a box or an arrow from. */
const FLOWCHART_SKIPPED =
	/^(classDef|class|style|linkStyle|click|direction|accTitle|accDescr|callback|href)(\s|:|$)/;

const SKIPPED = new Map<string, RegExp>([
	["flowchart-v2", FLOWCHART_SKIPPED],
	["flowchart-elk", FLOWCHART_SKIPPED],
	["swimlane", FLOWCHART_SKIPPED],
	[
		"classDiagram",
		/^(classDef|style|click|link|callback|cssClass|direction|note|accTitle|accDescr|title)(\s|:|$)/,
	],
	["stateDiagram", /^(classDef|class|style|click|direction|note|accTitle|accDescr|title|--+$)/],
	["er", /^(classDef|class|style|direction|accTitle|accDescr|title)(\s|:|$)/],
	["architecture", /^(title|accTitle|accDescr)(\s|:|$)/],
	["c4", /^(title|accTitle|accDescr|Update\w+|LAYOUT_\w+|SHOW_\w+|HIDE_\w+)(\s|\(|:|$)/],
]);

/** The statements of a diagram, each with what it declares, and whether those make up the whole parse. */
interface Attributed {
	readonly statements: Array<Statement>;
	readonly whole: boolean;
}

/** The multiset of arrows, as sorted keys. */
const arrowKeys = (arrows: ReadonlyArray<Arrow>): Array<string> =>
	arrows.map(([from, to]) => JSON.stringify([from, to])).sort();

const sameList = (a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean =>
	a.length === b.length && a.every((each, index) => each === b[index]);

const unique = (values: ReadonlyArray<string>): Array<string> => [...new Set(values)].sort();

/** The text of every statement the source holds, whole: the front matter and comments included. */
const textAt = (source: string, each: Statement): string => source.slice(each.from, each.to);

const withDeclares = (each: Statement, declares: ReadonlyArray<Part>): Statement => ({
	...each,
	declares,
});

/** The statements that can declare, in order: everything but front matter, comments, blanks and the header. */
const declaring = (each: Statement): boolean =>
	each.kind !== "header" &&
	each.kind !== "front-matter" &&
	each.kind !== "position" &&
	each.kind !== "comment" &&
	each.kind !== "directive" &&
	each.kind !== "blank";

/**
 * The canvas statements, each with the boxes, groups and arrows Mermaid's parse of it alone, under the
 * diagram's header, declares; and whether those together are the whole parse's.
 */
const attributeCanvas = async (
	source: string,
	type: string,
	statements: ReadonlyArray<Statement>,
	whole: CanvasFacts,
	parse: Parse,
): Promise<Attributed> => {
	const header = statements.find((each) => each.kind === "header");
	const headerText = header === undefined ? "" : textAt(source, header);
	const skipped = SKIPPED.get(type) ?? /^$/;
	const wholeGroups = new Set(whole.groups);
	const close = /^(flowchart|graph|swimlane)/.test(headerText) ? "end" : "}";

	// The text of the statement with its block, up to the close, for a block Mermaid wants filled.
	const blockOf = (index: number): string => {
		const open = statements[index];

		if (open === undefined) {
			return "";
		}

		const end = statements.findIndex(
			(each, at) => at > index && each.kind === "close" && each.parent === index,
		);

		const last = end === -1 ? open : statements[end];

		return source.slice(open.from, (last ?? open).to);
	};

	/** What Mermaid says one statement declares. */
	const declared = async (index: number): Promise<CanvasFacts | undefined> => {
		const each = statements[index];

		if (each === undefined) {
			return undefined;
		}

		const body = textAt(source, each);

		if (each.kind === "close" || (each.kind !== "open" && skipped.test(body))) {
			return undefined;
		}

		// Inside a class's or an entity's braces, a line is a member, and inside a note its text: neither
		// has a meaning alone.
		const parent = each.parent === null ? undefined : statements[each.parent];
		const inside = parent === undefined ? "" : textAt(source, parent);

		if (
			parent !== undefined &&
			(((type === "classDiagram" || type === "er") &&
				/\{$/.test(inside) &&
				!/^namespace\b/.test(inside)) ||
				/^note\b/.test(inside))
		) {
			return undefined;
		}

		if (each.kind === "divider") {
			return undefined;
		}

		if (each.kind === "open") {
			if (/^note\b/.test(body)) {
				return undefined;
			}

			const attempt = await factsAlone(`${headerText}\n${body}\n${close}`, parse);

			if (attempt?.family === "canvas") {
				return attempt.value;
			}

			// Mermaid refuses an empty block of some types (and a class's `class X:::hot {` read with its
			// close alone): it is read with what is in it. A class's or an entity's block declares that
			// box, which is all the block's own parse holds;
			const filled = await factsAlone(`${headerText}\n${blockOf(index)}`, parse);

			if (filled?.family !== "canvas") {
				return undefined;
			}

			if ((type === "classDiagram" && !/^namespace\b/.test(body)) || type === "er") {
				return { boxes: filled.value.boxes, groups: [], arrows: [] };
			}

			// any other block's group is the one the open names (the outermost of a nested block is not
			// the first Mermaid lists).

			const named = /^\w+\(\s*([^,\s)]+)|^\S+\s+([^\s({[]+)/.exec(body);
			const name = named?.[1] ?? named?.[2];

			return {
				boxes: [],
				groups: filled.value.groups
					.filter((id) => id === name)
					.concat(filled.value.groups)
					.slice(0, 1),
				arrows: [],
			};
		}

		const result = await factsAlone(`${headerText}\n${body}`, parse);

		return result?.family === "canvas" ? result.value : undefined;
	};

	const counts = new Map<string, number>();
	const boxes = new Set<string>();
	const groups = new Set<string>();
	const arrows: Array<Arrow> = [];
	const result: Array<Statement> = [];
	const wholeBoxes = new Set(whole.boxes);
	const edges = new Set(whole.edges ?? []);

	// A flowchart subgraph that gives only a title takes the id Mermaid numbers it by: its place
	// among every subgraph, in the order their blocks end. Alone, each would be the first.
	const ends = statements.flatMap((each) =>
		each.kind === "close" && each.parent !== null ? [each.parent] : [],
	);

	const generated = (index: number, id: string): string => {
		const open = statements[index];

		return open !== undefined &&
			/^(flowchart|swimlane)/.test(type) &&
			GENERATED_SUBGRAPH.test(id) &&
			!new RegExp(String.raw`^subgraph\s+${id}(\s|\[|$)`).test(textAt(source, open))
			? `subGraph${ends.indexOf(index)}`
			: id;
	};

	// A state's concurrent regions: a block's open declares its first, where it has dividers, and
	// each divider the next, named as the model names them (`Active/region-2`).
	const divided = new Set(
		type === "stateDiagram"
			? statements.flatMap((each) =>
					each.kind === "divider" && each.parent !== null ? [each.parent] : [],
				)
			: [],
	);

	const regions = new Map<number, number>();

	for (const [index, each] of statements.entries()) {
		if (!declaring(each)) {
			result.push(each);
			continue;
		}

		const facts = await declared(index);

		const parts: Array<Part> = [];

		if (each.kind === "divider" && each.parent !== null && divided.has(each.parent)) {
			const state = result[each.parent]?.declares.find((part) => part.kind === "group");
			const place = (regions.get(each.parent) ?? 1) + 1;

			regions.set(each.parent, place);

			if (state !== undefined) {
				const id = `${state.id}/region-${place}`;

				parts.push({ kind: "group", id });
				groups.add(id);
			}
		}

		if (facts !== undefined) {
			for (const found of facts.groups) {
				const id = each.kind === "open" ? generated(index, found) : found;

				parts.push({ kind: "group", id });
				groups.add(id);

				if (each.kind === "open" && divided.has(index) && parts.length === 1) {
					parts.push({ kind: "group", id: `${id}/region-1` });
					groups.add(`${id}/region-1`);
				}
			}

			for (const id of facts.boxes) {
				// A mention of a group, as in an arrow to a subgraph, declares nothing; nor does an edge's
				// own `e1@{ … }`, which alone reads as a box.
				if (!wholeGroups.has(id) && (wholeBoxes.has(id) || !edges.has(id))) {
					parts.push({ kind: "box", id });
					boxes.add(id);
				}
			}

			for (const [from, to] of facts.arrows) {
				const key = JSON.stringify([from, to]);
				const nth = counts.get(key) ?? 0;

				counts.set(key, nth + 1);
				parts.push({ kind: "arrow", from, to, nth });
				arrows.push([from, to]);
			}
		}

		// A block's close declares what its open declares, so that the two are found together.
		if (each.kind === "close" && each.parent !== null) {
			const open = result[each.parent];

			result.push(
				withDeclares(
					each,
					(open?.declares ?? []).filter((part) => part.kind === "group" || part.kind === "box"),
				),
			);
			continue;
		}

		result.push(withDeclares(each, parts));
	}

	return {
		statements: result,
		whole:
			sameList(
				unique([...boxes]),
				unique(
					whole.boxes.filter(
						(id) => !wholeGroups.has(id) && (boxes.has(id) || !whole.mentions?.includes(id)),
					),
				),
			) &&
			sameList(unique([...groups]), unique(whole.groups)) &&
			sameList(arrowKeys(arrows), arrowKeys(whole.arrows)),
	};
};

/**
 * An architecture edge, `from{group}:R <-[title]-> L:to{group}`: its ends, either side of its line,
 * which may have a title in brackets, plain or quoted.
 */
const ARCHITECTURE_EDGE =
	/^([\w-]+)(?:\{group\})?\s*:\s*[LRTB]\s*<?-(?:\[(?:"[^"]*"|[^\]]*)\])?->?\s*[LRTB]\s*:\s*([\w-]+)(?:\{group\})?\s*$/;

/**
 * An architecture diagram's statements, by order: Mermaid refuses a service or an edge alone, since
 * each names what an earlier statement declares, and keeps each kind in source order. The n-th
 * `service` line is the n-th service the db reads, and so on.
 */
const attributeArchitecture = (
	source: string,
	statements: ReadonlyArray<Statement>,
	ordered: NonNullable<CanvasFacts["ordered"]>,
): Attributed => {
	const next = { service: 0, junction: 0, group: 0, edge: 0 };
	const counts = new Map<string, number>();
	// Each line is held to what the db lists at its place: the same kind, and the same ids.
	let agreed = true;

	const result = statements.map((each): Statement => {
		if (!declaring(each)) {
			return each;
		}

		const body = textAt(source, each);

		const word = (["service", "junction", "group"] as const).find((each) =>
			body.startsWith(`${each} `),
		);

		if (word !== undefined) {
			const listed = new Map([
				["service", ordered.services],
				["junction", ordered.junctions],
				["group", ordered.groups],
			]).get(word);

			const id = listed?.[next[word]];
			const written = /^\S+\s+([^\s([]+)/.exec(body)?.[1];

			next[word] += 1;

			if (id === undefined || id !== written) {
				agreed = false;

				return each;
			}

			return withDeclares(each, [{ kind: word === "group" ? "group" : "box", id }]);
		}

		const ends = ARCHITECTURE_EDGE.exec(body);

		if (ends === null) {
			return each;
		}

		const edge = ordered.edges[next.edge];

		next.edge += 1;

		if (edge === undefined || ends[1] !== edge[0] || ends[2] !== edge[1]) {
			agreed = false;

			return each;
		}

		const key = JSON.stringify(edge);
		const nth = counts.get(key) ?? 0;

		counts.set(key, nth + 1);

		return withDeclares(each, [{ kind: "arrow", from: edge[0], to: edge[1], nth }]);
	});

	return {
		statements: result,
		whole:
			agreed &&
			next.service === ordered.services.length &&
			next.junction === ordered.junctions.length &&
			next.group === ordered.groups.length &&
			next.edge === ordered.edges.length,
	};
};

/** A sequence participant's id: `participant U as User`, `actor "Long name" as L`, `participant A@{ ... }`. */
const columnOf = (statement: string): string | undefined => {
	const match = /^(?:create\s+)?(?:participant|actor)\s+(.+?)(?:\s+as\s|\s*@\{|\s*$)/.exec(
		statement,
	);

	const id = match?.[1]?.trim();

	return id === undefined ? undefined : id.replace(/^"(.*)"$/, "$1");
};

/** The statements of a sequence diagram that are rows, by what Mermaid's db keeps of each. */
const rowsIn = (source: string, statements: ReadonlyArray<Statement>): ReadonlyArray<number> => {
	const counts = statements.map((each): number => {
		if (!declaring(each)) {
			return 0;
		}

		const body = textAt(source, each);

		if (each.kind === "open" || each.kind === "close") {
			const opener = each.kind === "open" ? each : statements[each.parent ?? -1];

			return opener !== undefined && /^box(\s|$)/.test(textAt(source, opener)) ? 0 : 1;
		}

		if (each.kind === "divider") {
			return 1;
		}

		if (
			/^(participant|actor|create|destroy|title|accTitle|accDescr|link|links|properties|details|autonumber|activate|deactivate)\b/.test(
				body,
			)
		) {
			return 0;
		}

		return 1;
	});

	return counts;
};

const attributeSequence = (
	source: string,
	statements: ReadonlyArray<Statement>,
	whole: SequenceFacts,
): Attributed => {
	const counts = rowsIn(source, statements);
	const columns = new Set<string>();
	const implied = new Set<string>();
	let nth = 0;

	const result = statements.map((each, index): Statement => {
		const rows = counts[index] ?? 0;

		if (rows === 0) {
			const id = declaring(each) ? columnOf(textAt(source, each)) : undefined;

			if (id === undefined) {
				return each;
			}

			columns.add(id);

			return withDeclares(each, [{ kind: "column", id }]);
		}

		const parts: Array<Part> = [];

		for (let extra = 0; extra < rows; extra += 1) {
			const row = whole.rows[nth + extra];

			parts.push({ kind: "row", nth: nth + extra });

			for (const id of [row?.from, row?.to]) {
				if (Predicate.isString(id)) {
					implied.add(id);
				}
			}
		}

		nth += rows;

		return withDeclares(each, parts);
	});

	for (const each of whole.unlisted) {
		for (const id of [each.from, each.to]) {
			if (Predicate.isString(id)) {
				implied.add(id);
			}
		}
	}

	return {
		statements: result,
		whole:
			nth === whole.rows.length &&
			[...columns].every((id) => whole.columns.includes(id)) &&
			whole.columns.every((id) => columns.has(id) || implied.has(id)),
	};
};

/** Statements a gantt chart's db holds no task for. */
const GANTT_SETTING =
	/^(title|dateFormat|axisFormat|tickInterval|todayMarker|excludes|includes|weekday|weekend|inclusiveEndDates|topAxis|section|click|accTitle|accDescr|displayMode|vert)(\s|:|$)/;

const attributeGantt = (
	source: string,
	statements: ReadonlyArray<Statement>,
	whole: GanttFacts,
): Attributed => {
	let nth = 0;

	const result = statements.map((each): Statement => {
		const body = textAt(source, each);

		if (
			!declaring(each) ||
			each.kind !== "statement" ||
			GANTT_SETTING.test(body) ||
			!body.includes(":")
		) {
			return each;
		}

		const id = whole.tasks[nth];

		nth += 1;

		return id === undefined ? each : withDeclares(each, [{ kind: "task", id }]);
	});

	return { statements: result, whole: nth === whole.tasks.length };
};

const attributeChart = (
	source: string,
	type: string,
	statements: ReadonlyArray<Statement>,
	whole: ChartFacts,
): Attributed => {
	const rules = CHARTS.get(type);
	let nth = 0;
	let node = 0;
	let depth = 0;

	const result = statements.map((each): Statement => {
		const text = textAt(source, each);

		if (rules === undefined || !declaring(each) || each.kind !== "statement") {
			return each;
		}

		if (rules.inside?.open.test(text) === true) {
			depth += 1;

			return each;
		}

		if (depth > 0) {
			depth -= rules.inside?.close.test(text) === true ? 1 : 0;

			return each;
		}

		if (!rules.row.test(text)) {
			return each;
		}

		// A node of the db's own, a row only where the model makes it one.
		if (whole.leaves !== undefined) {
			node += 1;

			if (whole.leaves[node - 1] !== true) {
				return each;
			}
		}

		nth += 1;

		return withDeclares(each, [{ kind: "row", nth: nth - 1 }]);
	});

	return {
		statements: result,
		whole:
			rules !== undefined &&
			nth === whole.rows &&
			(whole.leaves === undefined || node === whole.leaves.length),
	};
};

/**
 * A diagram's source cut into statements (`cut`), and what each declares: for the canvas types, by
 * Mermaid's own parse of the statement alone under the header (a statement in a block is read alone, and
 * belongs to its block); for rows and tasks, by order. `whole` says that what they declare together is
 * what the parse of the whole source gives: a source it is false for is edited as text only.
 */
export const statementMap = async (
	source: string,
	type: string,
	parse: Parse = parsed,
): Promise<StatementMap> => {
	const family = familyOf(type);
	const statements = cut(source, family);
	const result = await readFacts(source, family, parse);

	if (!result.ok) {
		return {
			type,
			statements,
			whole: false,
			refused: { line: result.line, message: result.message },
		};
	}

	const { facts } = result;

	if (facts === undefined) {
		return { type, statements, whole: false };
	}

	switch (facts.family) {
		case "canvas":
			return {
				type,
				...(facts.value.ordered === undefined
					? await attributeCanvas(source, type, statements, facts.value, parse)
					: attributeArchitecture(source, statements, facts.value.ordered)),
			};
		case "sequence":
			return { type, ...attributeSequence(source, statements, facts.value) };
		case "gantt":
			return { type, ...attributeGantt(source, statements, facts.value) };
		case "chart":
			return { type, ...attributeChart(source, type, statements, facts.value) };
		case "source":
			return { type, statements, whole: true };
	}
};

/** What the statement at `offset` declares. */
export const partsAt = (map: StatementMap, offset: number): Array<Part> => {
	const found = map.statements.find((each) => each.from <= offset && offset <= each.to);

	return found === undefined ? [] : [...found.declares];
};

const samePart = (a: Part, b: Part): boolean => {
	switch (a.kind) {
		case "box":
		case "group":
		case "column":
		case "task":
			return b.kind === a.kind && b.id === a.id;
		case "arrow":
			return b.kind === "arrow" && b.from === a.from && b.to === a.to && b.nth === a.nth;
		case "row":
			return b.kind === "row" && b.nth === a.nth;
		case "cell":
			return b.kind === "cell" && b.row === a.row && b.column === a.column;
	}
};

/** The statements that declare a part (a cell's, those of its row), in source order. */
export const statementsOf = (map: StatementMap, part: Part): Array<Statement> => {
	const wanted: Part = part.kind === "cell" ? { kind: "row", nth: part.row } : part;

	return map.statements.filter((each) =>
		each.declares.some((declared) => samePart(declared, wanted)),
	);
};
