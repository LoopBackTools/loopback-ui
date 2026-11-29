import { diagramPositions } from "@loopbacktools/client";
import { Predicate } from "effect";
import type { Change, DiagramPosition } from "@loopbacktools/client";
import type {
	Arrow,
	Box,
	CanvasModel,
	ChartModel,
	GanttModel,
	GanttTask,
	Group,
	SequenceModel,
	SequenceRow,
} from "./model.ts";
import { movePositions, positionChanges } from "./positions.ts";
import { cut, statementsOf } from "./statements.ts";
import type { Part, Statement, StatementMap } from "./statements.ts";
import { familyOf } from "./types.ts";
import { architectureWriter } from "./write/architecture.ts";
import { c4Writer } from "./write/c4.ts";
import {
	editStatement as editChartStatement,
	writeStatement as writeChartStatement,
} from "./write/charts.ts";
import type { ChartDeclared } from "./write/charts.ts";
import { classWriter } from "./write/class.ts";
import { erWriter } from "./write/er.ts";
import { flowWriter, propertiesOf } from "./write/flow.ts";
import {
	editStatement as editGanttStatement,
	writeStatement as writeGanttStatement,
} from "./write/gantt.ts";
import type { GanttDeclared } from "./write/gantt.ts";
import { RESERVED_IDS } from "./write/graph.ts";
import { descriptionLine, stateWriter } from "./write/state.ts";
import type { ArrowPiece, Declared, GraphWriter, NodePiece, Pieces } from "./write/graph.ts";
import {
	editStatement as editSequenceStatement,
	writeStatement as writeSequenceStatement,
} from "./write/sequence.ts";
import type { SequenceColumn, SequenceDeclared } from "./write/sequence.ts";
import { insideQuotes, splice } from "./write/text.ts";

/**
 * Each edit an editor makes, as a change to the statements it touches (spec §4.3): every other
 * statement stays as the agent wrote it, byte for byte. An edit names the model it was made on, as
 * the editor holds it, and what it changes; `patch` finds the statements in the map and has the
 * family's writer print what changed.
 */

/** A box an editor adds: what it shows, and the group it is dropped in. Its id is made from its name. */
export type NewBox = Omit<Box, "id">;

/** An arrow an editor draws: its ends, and how it is drawn. Its place among those between its ends is the next. */
export type NewArrow = Omit<Arrow, "nth">;

/** Which arrow: its ends, and its place among the arrows between them. */
export interface ArrowRef {
	readonly from: string;
	readonly to: string;
	readonly nth: number;
}

/** A canvas edit (flowcharts, swimlanes, class, state, er, architecture, c4). */
export type CanvasEdit = { readonly model: CanvasModel } & (
	| { readonly kind: "add-box"; readonly box: NewBox; readonly at?: DiagramPosition }
	| {
			readonly kind: "rename-box";
			readonly id: string;
			readonly name: string;
			readonly second?: string;
	  }
	| { readonly kind: "duplicate-box"; readonly id: string }
	| { readonly kind: "delete-box"; readonly id: string }
	/** A new group round boxes that share a group, named `name`. */
	| { readonly kind: "group"; readonly ids: ReadonlyArray<string>; readonly name: string }
	/** A group taken away: what is in it goes to the group it is in. */
	| { readonly kind: "ungroup"; readonly id: string }
	/** A box moved into a group, or out of every group where `group` is undefined. */
	| { readonly kind: "regroup"; readonly id: string; readonly group?: string }
	| { readonly kind: "connect"; readonly arrow: NewArrow }
	/** An arrow's end dragged to another box: it leaves its statement, and joins its new ends last. */
	| {
			readonly kind: "reconnect";
			readonly arrow: ArrowRef;
			readonly from: string;
			readonly to: string;
	  }
	| { readonly kind: "relabel-arrow"; readonly arrow: ArrowRef; readonly label?: string }
	| { readonly kind: "delete-arrow"; readonly arrow: ArrowRef }
	| { readonly kind: "move-boxes"; readonly moved: ReadonlyMap<string, DiagramPosition> }
	/** A class's members, an entity's attributes, a state's further descriptions, a c4 element's technology. */
	| { readonly kind: "edit-lines"; readonly id: string; readonly lines: ReadonlyArray<string> }
);

/** A sequence edit. Rows are counted from 0, in the model's order. */
export type SequenceEdit = { readonly model: SequenceModel } &
	/** A message or a note moved, so that it is row `to` once moved. */
	(
		| { readonly kind: "move-row"; readonly from: number; readonly to: number }
		/** The participants in a new order: every one, by id. */
		| { readonly kind: "order-columns"; readonly order: ReadonlyArray<string> }
		/** A message's from or to changed. */
		| {
				readonly kind: "retarget";
				readonly row: number;
				readonly from: string;
				readonly to: string;
		  }
		| { readonly kind: "edit-row"; readonly row: number; readonly text: string }
		/** A message, so that it is row `at`. */
		| {
				readonly kind: "add-message";
				readonly at: number;
				readonly message: Omit<Extract<SequenceRow, { kind: "message" }>, "kind">;
		  }
		| {
				readonly kind: "add-note";
				readonly at: number;
				readonly note: Omit<Extract<SequenceRow, { kind: "note" }>, "kind">;
		  }
		/** A participant, last; its id is made from its name. */
		| { readonly kind: "add-participant"; readonly name: string; readonly type?: string }
		| { readonly kind: "rename-participant"; readonly id: string; readonly alias: string }
		| { readonly kind: "duplicate-row"; readonly row: number }
		/** A message or a note; for a block's opening or closing line, the block's lines, what was in it kept. */
		| { readonly kind: "delete-row"; readonly row: number }
		| { readonly kind: "delete-participant"; readonly id: string }
	);

/** A gantt edit. Sections are counted from 0, in the model's order; dates are the model's ISO dates. */
export type GanttEdit = { readonly model: GanttModel } &
	/** A bar dragged: it starts on `start`, its length kept. */
	(
		| { readonly kind: "move-start"; readonly id: string; readonly start: string }
		/** A bar's end dragged: it ends on `end`, a length where it had one. */
		| { readonly kind: "move-end"; readonly id: string; readonly end: string }
		/** A task moved under section `section`, so that it is the section's task `at`. */
		| {
				readonly kind: "move-task";
				readonly id: string;
				readonly section: number;
				readonly at: number;
		  }
		| { readonly kind: "rename-task"; readonly id: string; readonly name: string }
		| { readonly kind: "rename-section"; readonly section: number; readonly name: string }
		/** A task, last in its section, from `start` for `duration` (`1d`). Its id is the next `t<n>`. */
		| {
				readonly kind: "add-task";
				readonly section: number;
				readonly name: string;
				readonly start: string;
				readonly duration: string;
		  }
		| { readonly kind: "duplicate-task"; readonly id: string }
		| { readonly kind: "delete-task"; readonly id: string }
	);

/** A chart edit. Rows are counted from 0; a cell's column is its value's place, or the row's label. */
export type ChartEdit = { readonly model: ChartModel } & (
	| {
			readonly kind: "set-cell";
			readonly row: number;
			readonly column: number | "label";
			readonly value: number | string;
	  }
	/** A row, last (in a treemap, last of its section; in a journey, last of its section). */
	| { readonly kind: "add-row"; readonly row: ChartModel["rows"][number] }
	| { readonly kind: "delete-row"; readonly row: number }
	/** An xychart's y axis. */
	| { readonly kind: "set-range"; readonly min: number; readonly max: number }
);

/** One edit an editor makes, by family: one member for each row of spec §4.3. */
export type DiagramEdit = CanvasEdit | SequenceEdit | GanttEdit | ChartEdit;

/**
 * An edit as text: the changes to the source (offsets into it before the edit, sorted, not
 * overlapping), a plain phrase of what it did (at most 140 characters), and whether it only moved
 * boxes. Or why it can't be made on the drawing.
 */
export type Patched =
	| { readonly changes: ReadonlyArray<Change>; readonly says: string; readonly move: boolean }
	| { readonly refused: string };

// ---------------------------------------------------------------------------------------------
// Words.
// ---------------------------------------------------------------------------------------------

/** A name as a phrase says it: its first line, cut short past 48 characters. */
const said = (name: string): string => {
	const line = name.split(/\r?\n|<br\s*\/?>/i)[0]?.trim() ?? "";

	return line.length > 48 ? line.slice(0, 48).trimEnd() : line;
};

const phrase = (text: string): string => (text.length > 140 ? text.slice(0, 140).trimEnd() : text);

const ordinal = (row: number): string => `row ${row + 1}`;

// ---------------------------------------------------------------------------------------------
// The text: where statements are, and the changes made to them.
// ---------------------------------------------------------------------------------------------

/** What an edit was refused for, thrown inside a patch and answered as its refusal. */
class Refusal extends Error {
	override readonly name = "Refusal";
}

const refuse = (reason: string): never => {
	throw new Refusal(reason);
};

/**
 * A change an edit makes, in the order it was made. `arrows` names the arrows the text it puts in
 * draws, as they were before the edit and in order, where it draws any (`linkStyle` numbers them);
 * a change that rewrites exactly one statement and names none draws what that statement drew.
 */
interface Made extends Change {
	readonly order: number;
	readonly arrows?: ReadonlyArray<ArrowRef>;
}

/** How a change is made: the arrows its text draws, and whether it goes before others at its place. */
interface Making {
	readonly arrows?: ReadonlyArray<ArrowRef>;
	readonly first?: boolean;
}

/** The source an edit is made on, and the changes it gathers. */
class Text {
	readonly eol: string;
	private readonly gathered: Array<Made> = [];

	constructor(
		readonly source: string,
		readonly map: StatementMap,
	) {
		this.eol = source.includes("\r\n") ? "\r\n" : "\n";
	}

	get statements(): ReadonlyArray<Statement> {
		return this.map.statements;
	}

	textOf(statement: Statement): string {
		return this.source.slice(statement.from, statement.to);
	}

	lineStart(offset: number): number {
		return this.source.lastIndexOf("\n", offset - 1) + 1;
	}

	lineEnd(offset: number): number {
		const newline = this.source.indexOf("\n", offset);
		const end = newline === -1 ? this.source.length : newline;

		return end > 0 && this.source.charAt(end - 1) === "\r" ? end - 1 : end;
	}

	/** The spaces a statement's line starts with. */
	indentOf(statement: Statement): string {
		return /^[ \t]*/.exec(this.source.slice(this.lineStart(statement.from)))?.[0] ?? "";
	}

	/** The indent one step in from `indent`: a tab, or two spaces. */
	inner(indent: string): string {
		return `${indent}${indent.startsWith("\t") ? "\t" : "  "}`;
	}

	/** Whether a statement is the only one on its lines. */
	alone(statement: Statement): boolean {
		return (
			this.source.slice(this.lineStart(statement.from), statement.from).trim() === "" &&
			/^[\s;]*$/.test(this.source.slice(statement.to, this.lineEnd(statement.to)))
		);
	}

	/** The changes made so far, in the order they were made. */
	get made(): ReadonlyArray<Made> {
		return this.gathered;
	}

	change(from: number, to: number, insert: string, making: Making = {}): void {
		const order = making.first === true ? -1 - this.gathered.length : this.gathered.length;

		this.gathered.push(
			making.arrows === undefined
				? { from, to, insert, order }
				: { from, to, insert, order, arrows: making.arrows },
		);
	}

	replace(statement: Statement, text: string, arrows?: ReadonlyArray<ArrowRef>): void {
		this.change(statement.from, statement.to, text, arrows === undefined ? {} : { arrows });
	}

	/** A statement taken away: its lines where it is alone on them, else it and its `;`. */
	remove(statement: Statement): void {
		const { source } = this;

		if (this.alone(statement)) {
			const start = this.lineStart(statement.from);
			const end = this.lineEnd(statement.to);
			const newline = source.indexOf("\n", end);

			if (newline !== -1) {
				this.change(start, newline + 1, "");
			} else {
				this.change(start > 0 ? start - 1 : start, source.length, "");
			}

			return;
		}

		const after = /^[ \t]*;?[ \t]*/.exec(source.slice(statement.to))?.[0] ?? "";
		const rest = source.slice(statement.to + after.length, this.lineEnd(statement.to));

		if (rest.trim() !== "") {
			this.change(statement.from, statement.to + after.length, "");

			return;
		}

		const before =
			/[ \t]*;?[ \t]*$/.exec(source.slice(this.lineStart(statement.from), statement.from))?.[0] ??
			"";

		this.change(statement.from - before.length, statement.to, "");
	}

	/** Lines put on their own after a statement's line, as `lines` are written (with their indent). */
	after(statement: Statement, lines: string, making: Making = {}): void {
		const at = this.lineEnd(statement.to);

		this.change(at, at, `${this.eol}${lines}`, making);
	}

	/** Lines put on their own before a statement's line. */
	before(statement: Statement, lines: string, making: Making = {}): void {
		const at = this.lineStart(statement.from);

		this.change(at, at, `${lines}${this.eol}`, making);
	}

	/** Lines put at the end of the source, after its last line. */
	end(lines: string, making: Making = {}): void {
		const at = this.source.length;
		const ends = this.source.endsWith("\n") || at === 0;

		this.change(at, at, ends ? `${lines}${this.eol}` : `${this.eol}${lines}`, making);
	}

	extend(changes: ReadonlyArray<Change>): void {
		for (const each of changes) {
			this.change(each.from, each.to, each.insert);
		}
	}

	/** The changes, sorted; two that overlap would corrupt the source, so they refuse the edit. */
	changes(): Array<Change> {
		const sorted = [...this.gathered].sort((a, b) => a.from - b.from || a.order - b.order);
		const result: Array<Change> = [];

		for (const each of sorted) {
			const last = result.at(-1);

			if (last !== undefined && each.from < last.to) {
				return refuse("The edit would change one statement twice.");
			}

			if (
				last !== undefined &&
				last.from === each.from &&
				last.to === each.from &&
				each.to === each.from
			) {
				result[result.length - 1] = { ...last, insert: `${last.insert}${each.insert}` };
				continue;
			}

			result.push({ from: each.from, to: each.to, insert: each.insert });
		}

		return result.filter((each) => each.from !== each.to || each.insert !== "");
	}
}

/**
 * The source with changes made: for the checks a patch makes of its own result. Each change's
 * offsets are into the source before any is made, and where one puts text in at the place another
 * starts to take text away, the text put in stays, before what is left.
 */
export const applyChanges = (source: string, changes: ReadonlyArray<Change>): string =>
	[...changes]
		.sort((a, b) => b.from - a.from || b.to - a.to)
		.reduce((made, each) => made.slice(0, each.from) + each.insert + made.slice(each.to), source);

const samePart = (a: Part, b: Part): boolean => JSON.stringify(a) === JSON.stringify(b);

const declaring = (statement: Statement, part: Part): boolean =>
	statement.declares.some((each) => samePart(each, part));

// ---------------------------------------------------------------------------------------------
// Ids.
// ---------------------------------------------------------------------------------------------

/** The grammar each canvas type's keywords are read in (`write/graph.ts`'s `RESERVED_IDS`). */
const RESERVED_FOR = new Map([
	["flowchart-v2", "flowchart"],
	["flowchart-elk", "flowchart"],
	["swimlane", "flowchart"],
	["classDiagram", "classDiagram"],
	["stateDiagram", "stateDiagram"],
	["er", "er"],
	["architecture", "architecture"],
]);

/** A label as an id: its letters and digits, lowercase, with `_` between (spec §4.3). */
const slugOf = (label: string): string => {
	const slug = label
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "_")
		.replaceAll(/^_+|_+$/g, "");

	return slug === "" ? "box" : /^\d/.test(slug) ? `_${slug}` : slug;
};

/**
 * A new box's (or group's) id: its name as a slug, made unique (`alert_on_call`, `alert_on_call_2`).
 * Every id the diagram has, every id under `positions` from an earlier round, and every id the
 * type's grammar refuses as a keyword (`end`) count as taken.
 */
export const newId = (name: string, type: string, taken: Iterable<string>, source = ""): string => {
	const used = new Set([
		...taken,
		...diagramPositions(source).keys(),
		...(RESERVED_IDS.get(RESERVED_FOR.get(type) ?? "") ?? []),
	]);

	const base = slugOf(name);

	if (!used.has(base)) {
		return base;
	}

	for (let n = 2; ; n += 1) {
		if (!used.has(`${base}_${n}`)) {
			return `${base}_${n}`;
		}
	}
};

/** Every id a canvas model holds: its boxes' and its groups'. */
const canvasIds = (model: CanvasModel): Array<string> => [
	...model.boxes.map((box) => box.id),
	...model.groups.map((group) => group.id),
];

/** The id a new box of a model gets (spec §4.3), as `patch` gives it. */
export const newBoxId = (source: string, model: CanvasModel, name: string): string =>
	newId(name, model.type, canvasIds(model), source);

/** The id a new task of a gantt gets: the next `t<n>` no task has. */
export const newTaskId = (model: GanttModel): string => {
	const ids = new Set(model.sections.flatMap((section) => section.tasks.map((task) => task.id)));
	let n = ids.size + 1;

	while (ids.has(`t${n}`)) {
		n += 1;
	}

	return `t${n}`;
};

// ---------------------------------------------------------------------------------------------
// Canvas.
// ---------------------------------------------------------------------------------------------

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

const FLOWCHARTS = new Set(["flowchart-v2", "flowchart-elk", "swimlane"]);

/** A state's concurrent region, named by its place in its state. */
const REGION = /^(.*)\/region-(\d+)$/;

/** Where statements of a group go: the top of the diagram, or a group's block (or one region of a state's). */
interface Container {
	/** The block's open statement, or null for the top. */
	readonly open: number | null;
	/** A state's region, counted from 1, where the block is divided. */
	readonly region?: number;
}

/** The canvas side of a patch: the model, its type's writer, and the statements of each part. */
class Canvas {
	readonly writer: GraphWriter;
	readonly type: string;

	constructor(
		readonly text: Text,
		readonly model: CanvasModel,
	) {
		this.type = model.type;

		const writer = WRITERS.get(model.type);

		if (writer === undefined) {
			throw new Refusal(`A ${model.type} diagram has no editor on the drawing.`);
		}

		this.writer = writer;
	}

	get statements(): ReadonlyArray<Statement> {
		return this.text.statements;
	}

	box(id: string): Box {
		return this.model.boxes.find((each) => each.id === id) ?? refuse(`No box ${id}.`);
	}

	groupOf(id: string): Group {
		return this.model.groups.find((each) => each.id === id) ?? refuse(`No group ${id}.`);
	}

	arrow(ref: ArrowRef): Arrow {
		return (
			this.model.arrows.find(
				(each) => each.from === ref.from && each.to === ref.to && each.nth === ref.nth,
			) ?? refuse(`No arrow from ${ref.from} to ${ref.to}.`)
		);
	}

	indexOf(statement: Statement): number {
		return this.statements.indexOf(statement);
	}

	/** The close of the block an open opens. */
	closeOf(open: number): Statement | undefined {
		return this.statements.find((each) => each.kind === "close" && each.parent === open);
	}

	/** The last statement of a statement's own block, where it opens one: its close, or itself. */
	endOf(statement: Statement): Statement {
		return statement.kind === "open"
			? (this.closeOf(this.indexOf(statement)) ?? statement)
			: statement;
	}

	/** The open of the block a statement is in, at the top of the diagram. */
	outermost(statement: Statement): Statement {
		let at = statement;

		while (at.parent !== null) {
			at = this.statements[at.parent] ?? at;
		}

		return at;
	}

	/** The block a group is, by its open statement, and its region where it is one. */
	containerOf(group: string | undefined): Container {
		if (group === undefined) {
			return { open: null };
		}

		const region = REGION.exec(group);
		const id = region === null ? group : (region[1] ?? group);

		const open = this.statements.findIndex(
			(each) =>
				each.kind === "open" &&
				each.declares.some((part) => part.kind === "group" && part.id === id),
		);

		if (open === -1) {
			return refuse(`The group ${group} has no block to put a box in.`);
		}

		return region === null ? { open } : { open, region: Number(region[2]) };
	}

	/** The container a statement is in: the top, its block, or its region of a divided state. */
	placeOf(statement: Statement): Container {
		if (statement.parent === null) {
			return { open: null };
		}

		const dividers = this.dividers(statement.parent);

		return dividers.length === 0
			? { open: statement.parent }
			: {
					open: statement.parent,
					region: 1 + dividers.filter((each) => each.from < statement.from).length,
				};
	}

	/**
	 * Whether taking statements away leaves a container Mermaid refuses empty: a class namespace, a
	 * c4 boundary, a state's region.
	 */
	emptied(gone: ReadonlyArray<Statement>): boolean {
		return gone.some((statement) => {
			const place = this.placeOf(statement);

			const refused =
				place.open !== null &&
				(this.type === "classDiagram" || this.type === "c4" || place.region !== undefined);

			return (
				refused &&
				this.inside(place).every(
					(each) =>
						gone.some((taken) => taken.from <= each.from && each.to <= taken.to) ||
						each.kind === "blank" ||
						each.kind === "comment" ||
						each.kind === "directive",
				)
			);
		});
	}

	/** The dividers of a block, in order. */
	dividers(open: number): Array<Statement> {
		return this.statements.filter((each) => each.kind === "divider" && each.parent === open);
	}

	/** The statements directly in a container, in order. */
	inside(container: Container): Array<Statement> {
		const { open, region } = container;
		const dividers = open === null ? [] : this.dividers(open);
		const from = region === undefined || region === 1 ? -1 : (dividers[region - 2]?.from ?? -1);
		const to = region === undefined ? Infinity : (dividers[region - 1]?.from ?? Infinity);

		return this.statements.filter(
			(each) =>
				each.parent === open &&
				each.kind !== "close" &&
				each.kind !== "divider" &&
				each.kind !== "header" &&
				each.kind !== "front-matter" &&
				each.kind !== "position" &&
				each.from > from &&
				each.from < to,
		);
	}

	/** Where a container ends, for lines put at its end: before its close (or its region's divider). */
	containerEnd(container: Container): Statement | undefined {
		const { open, region } = container;

		if (open === null) {
			return undefined;
		}

		return region === undefined
			? this.closeOf(open)
			: (this.dividers(open)[region - 1] ?? this.closeOf(open));
	}

	/** The indent of what is in a container. */
	indentIn(container: Container): string {
		const [first] = this.inside(container).filter((each) => each.kind !== "blank");

		if (first !== undefined) {
			return this.text.indentOf(first);
		}

		if (container.open === null) {
			const header = this.statements.find((each) => each.kind === "header");

			const next = this.statements.find(
				(each) =>
					each.parent === null &&
					each.kind !== "header" &&
					each.kind !== "front-matter" &&
					each.kind !== "position" &&
					each.kind !== "blank" &&
					(header === undefined || each.from > header.from),
			);

			return next === undefined ? "  " : this.text.indentOf(next);
		}

		const open = this.statements[container.open];

		return open === undefined ? "  " : this.text.inner(this.text.indentOf(open));
	}

	/** Lines put at the end of a container: before its close, or after the diagram's last line. */
	putAtEnd(container: Container, lines: string, making: Making = {}): void {
		const end = this.containerEnd(container);

		if (end === undefined) {
			this.text.end(lines, making);
		} else {
			this.text.before(end, lines, making);
		}
	}

	/**
	 * A new box's statement, put after the last statement in its container that declares a box (a box
	 * alone where there is one, else any), indented as that statement is; at the container's end where
	 * none does.
	 */
	putBox(container: Container, write: (indent: string) => string): void {
		const inside = this.inside(container).filter((each) => each.declares.length > 0);

		const boxOnly = inside.filter(
			(each) =>
				each.declares.some((part) => part.kind === "box") &&
				!each.declares.some((part) => part.kind === "arrow"),
		);

		const last =
			boxOnly.at(-1) ??
			inside.filter((each) => each.declares.some((part) => part.kind === "box")).at(-1);

		if (last !== undefined) {
			this.text.after(this.endOf(last), write(this.text.indentOf(last)));

			return;
		}

		if (container.open === null) {
			const header = this.statements.find((each) => each.kind === "header");

			if (header !== undefined) {
				this.text.after(header, write(this.indentIn(container)));

				return;
			}
		}

		this.putAtEnd(container, write(this.indentIn(container)));
	}

	/** Whether a box is declared by a statement other than those given. */
	declaredElsewhere(id: string, but: ReadonlyArray<Statement>): boolean {
		// Where a group is a block, a box is in the group whose block declares it: only a statement
		// there keeps it where it is.
		const group = this.model.boxes.find((box) => box.id === id)?.group;

		const there =
			group === undefined || this.type === "architecture"
				? undefined
				: this.inside(this.containerOf(group));

		return this.statements.some(
			(each) =>
				!but.includes(each) &&
				each.kind !== "close" &&
				declaring(each, { kind: "box", id }) &&
				(there === undefined || there.includes(each)),
		);
	}

	/** The statements that give a box its label, the one Mermaid draws first. */
	labelling(id: string): Array<Statement> {
		const giving = statementsOf(this.text.map, { kind: "box", id }).filter(
			(each) => each.kind !== "close" && this.writer.labels(this.text.textOf(each), id),
		);

		return this.writer.labelledBy === "first" ? giving : [...giving].reverse();
	}

	/** An arrow's place among a statement's arrows between its two ends. */
	arrowIndex(statement: Statement, ref: ArrowRef): number {
		return statement.declares
			.filter((part) => part.kind === "arrow" && part.from === ref.from && part.to === ref.to)
			.findIndex((part) => part.kind === "arrow" && part.nth === ref.nth);
	}

	/** Every arrow in source order, as linkStyle numbers them. */
	arrowOrder(): Array<ArrowRef> {
		return this.statements.flatMap((each) =>
			each.kind === "close"
				? []
				: each.declares.flatMap((part) =>
						part.kind === "arrow" ? [{ from: part.from, to: part.to, nth: part.nth }] : [],
					),
		);
	}

	/** The arrows a statement draws, in the order Mermaid reads them. */
	arrowsIn(statement: Statement): Array<ArrowRef> {
		return statement.kind === "close"
			? []
			: statement.declares.flatMap((part) =>
					part.kind === "arrow" ? [{ from: part.from, to: part.to, nth: part.nth }] : [],
				);
	}

	/** Where a statement names each box and draws each arrow, or a refusal where its writer can't tell. */
	piecesOf(statement: Statement): Pieces {
		const pieces = this.writer.pieces(this.text.textOf(statement));

		if (pieces === undefined || pieces.arrows.length !== this.arrowsIn(statement).length) {
			return refuse(
				`The line \`${said(this.text.textOf(statement))}\` can't be changed on the drawing: edit it in the source.`,
			);
		}

		return pieces;
	}

	/** Whether a box's text where a statement names it carries more than its id: an outline, a label, a class. */
	carries(text: string, node: NodePiece): boolean {
		const written = text.slice(node.span.from, node.span.to);

		if (written === node.id) {
			return false;
		}

		try {
			return written !== this.writer.end(node.id);
		} catch {
			return true;
		}
	}

	/**
	 * An arrow of a statement as a line of its own, from its own text there (spec §4.4): its link as
	 * written (its line, its length, its label, its edge id where the link gives it this arrow), and
	 * each end as `end` gives it. An arrow that changed (its label, its line, its heads) is edited in
	 * that line by its writer, so the rest stays as written.
	 */
	arrowLine(
		text: string,
		piece: ArrowPiece,
		was: Arrow,
		now: Arrow,
		end: (at: number, id: string) => string,
	): string {
		const link =
			piece.otherId === undefined
				? text.slice(piece.link.from, piece.link.to)
				: `${text.slice(piece.link.from, piece.otherId.from)}${text.slice(piece.otherId.to, piece.link.to)}`;

		const line = `${end(piece.from, now.from)}${link}${end(piece.to, now.to)}${text.slice(piece.tail.from, piece.tail.to)}`;

		if (was.label === now.label && was.kind === now.kind && was.stroke === now.stroke) {
			return line;
		}

		const moved: Arrow = { ...was, from: now.from, to: now.to, nth: 0 };

		return (
			this.writer.editStatement(
				line,
				{ kind: "arrow", arrow: moved, index: 0 },
				{ kind: "arrow", arrow: { ...now, nth: 0 }, index: 0 },
			) ??
			refuse(`The arrow from ${now.from} to ${now.to} can't be changed that way on the drawing.`)
		);
	}

	/**
	 * A statement printed again, plainly, as what it declares less what an edit took away (spec §4.4),
	 * each kept box and arrow from its own text in the source, never from the model: an arrow a line,
	 * each box's text where it was named (its outline, label, classes and properties) the first time
	 * it is printed, and a box no kept arrow names on a line of its own where its text there carries
	 * more than its id, or nothing else declares it. `keepArrow` gives each arrow as it is after the
	 * edit (its label, or its ends, changed), or undefined where it goes. Its lines are in the order
	 * the statement had them, and it says which arrows they draw, in order.
	 */
	reprint(
		statement: Statement,
		keepBox: (id: string) => boolean,
		keepArrow: (ref: ArrowRef) => Arrow | undefined,
		/**
		 * Every statement the edit rewrites or takes away, and the boxes a rewritten one keeps already:
		 * a box none of the others declares is kept once, by the first that declared it.
		 */
		context: { readonly affected: ReadonlyArray<Statement>; readonly kept: Set<string> } = {
			affected: [statement],
			kept: new Set(),
		},
	): { readonly text: string; readonly arrows: ReadonlyArray<ArrowRef> } | undefined {
		const text = this.text.textOf(statement);
		const indent = this.text.indentOf(statement);
		const pieces = this.piecesOf(statement);
		const refs = this.arrowsIn(statement);
		const printed = new Set<number>();
		const named = new Set<string>();
		const lines: Array<{ readonly at: number; readonly line: string }> = [];
		const arrows: Array<ArrowRef> = [];

		// An end as the line names it: the box's whole text there, the first time it is printed.
		const end = (at: number, id: string): string => {
			named.add(id);

			if (pieces.nodes[at]?.id === id && !printed.has(at)) {
				printed.add(at);

				const node = pieces.nodes[at];

				return node === undefined ? this.writer.end(id) : text.slice(node.span.from, node.span.to);
			}

			return this.writer.end(id);
		};

		for (const [index, piece] of pieces.arrows.entries()) {
			const ref = refs[index];
			const now = ref === undefined ? undefined : keepArrow(ref);

			if (ref === undefined || now === undefined) {
				continue;
			}

			lines.push({
				at: piece.link.from,
				line: this.arrowLine(text, piece, this.arrow(ref), now, end),
			});
			arrows.push(ref);
		}

		for (const [at, node] of pieces.nodes.entries()) {
			if (
				printed.has(at) ||
				!keepBox(node.id) ||
				!declaring(statement, { kind: "box", id: node.id })
			) {
				continue;
			}

			const carries = this.carries(text, node);

			if (
				carries ||
				!(
					named.has(node.id) ||
					this.declaredElsewhere(node.id, context.affected) ||
					context.kept.has(node.id)
				)
			) {
				printed.add(at);
				named.add(node.id);
				context.kept.add(node.id);
				lines.push({
					at: node.span.from,
					line: this.writer.alone(text.slice(node.span.from, node.span.to)),
				});
			}
		}

		if (lines.length === 0) {
			return undefined;
		}

		return {
			text: [...lines]
				.sort((a, b) => a.at - b.at)
				.map(({ line }, index) => (index === 0 ? line : `${indent}${line}`))
				.join(this.text.eol),
			arrows,
		};
	}

	/** An arrow's end: a box, or a group where the type draws an arrow to one; else a refusal. */
	arrowEnd(id: string): void {
		if (id === "[*]" && this.type === "stateDiagram") {
			return;
		}

		if (this.model.boxes.some((box) => box.id === id)) {
			return;
		}

		const group = this.model.groups.find((each) => each.id === id);

		if (group !== undefined && GROUP_ENDS.has(this.type) && !REGION.test(group.id)) {
			return;
		}

		refuse(`No box ${id}.`);
	}
}

/** The types whose arrows may join a group: a flowchart's subgraph, a state diagram's composite state. */
const GROUP_ENDS = new Set(["flowchart-v2", "flowchart-elk", "swimlane", "stateDiagram"]);

/** The c4 macros and other statements that name a box without declaring one, by type. */
const NAMING = new Map<string, ReadonlyArray<RegExp>>([
	["flowchart", [/^style\s/, /^click\s/]],
	["classDiagram", [/^style\s/, /^click\s/, /^link\s/, /^callback\s/, /^note\s+for\s/]],
	["stateDiagram", [/^style\s/, /^click\s/, /^note\s/]],
	["er", [/^style\s/]],
	["c4", [/^UpdateElementStyle\s*\(/]],
]);

/** The `class a,b hot` statements of each type, whose list of ids loses one: the span of the list. */
const LISTS = new Map<string, RegExp>([
	["flowchart", /^(class\s+)([^\s]+)(\s+\S+)/d],
	["stateDiagram", /^(class\s+)([^\s]+)(\s+\S+)/d],
	["er", /^(class\s+)([^\s]+)(\s+\S+)/d],
	["classDiagram", /^(cssClass\s+)"([^"]*)"(\s+\S+)/d],
]);

const familyKey = (type: string): string => (FLOWCHARTS.has(type) ? "flowchart" : type);

/** The first id a naming statement names, as its type writes it: `style a`, `note for A`, `note right of A`. */
const namedBy = (text: string, type: string): ReadonlyArray<string> => {
	if (type === "c4") {
		const call = /^\w+\s*\(\s*([^,\s)]+)(?:\s*,\s*([^,\s)]+))?/.exec(text);

		return call === null ? [] : [call[1] ?? ""];
	}

	const note = /^note\s+(?:for|(?:left|right)\s+of|over)\s+([^\s:"]+)/i.exec(text);

	if (note !== null) {
		return [note[1] ?? ""];
	}

	const found = /^\w+\s+([^\s]+)/.exec(text);

	return found === null ? [] : [found[1] ?? ""];
};

/** The statements that name a box without declaring it (its style, its click, its class list). */
const namingEdits = (canvas: Canvas, ids: ReadonlySet<string>): void => {
	const key = familyKey(canvas.type);
	const naming = NAMING.get(key) ?? [];
	const list = LISTS.get(key);

	for (const statement of canvas.statements) {
		if (
			statement.declares.length > 0 ||
			(statement.kind !== "statement" && statement.kind !== "open")
		) {
			continue;
		}

		const text = canvas.text.textOf(statement);

		if (
			naming.some((pattern) => pattern.test(text)) &&
			namedBy(text, canvas.type).some((id) => ids.has(id))
		) {
			if (statement.kind === "open") {
				const close = canvas.closeOf(canvas.indexOf(statement));

				canvas.text.change(
					canvas.text.lineStart(statement.from),
					close === undefined
						? statement.to
						: canvas.text.source.indexOf("\n", close.to) + 1 || canvas.text.source.length,
					"",
				);
			} else {
				canvas.text.remove(statement);
			}

			continue;
		}

		const listed = list?.exec(text);

		if (listed === null || listed === undefined) {
			continue;
		}

		const span = listed.indices?.[2];
		const names = (listed[2] ?? "").split(",").map((each) => each.trim());
		const kept = names.filter((each) => !ids.has(each));

		if (span === undefined || kept.length === names.length) {
			continue;
		}

		if (kept.length === 0) {
			canvas.text.remove(statement);
		} else {
			canvas.text.change(statement.from + span[0], statement.from + span[1], kept.join(","));
		}
	}

	// A c4 relation's style names both its ends.
	if (canvas.type === "c4") {
		for (const statement of canvas.statements) {
			const text = canvas.text.textOf(statement);
			const rel = /^UpdateRelStyle\s*\(\s*([^,\s)]+)\s*,\s*([^,\s)]+)/.exec(text);

			if (rel !== null && (ids.has(rel[1] ?? "") || ids.has(rel[2] ?? ""))) {
				canvas.text.remove(statement);
			}
		}
	}
};

const sameArrow = (a: ArrowRef, b: ArrowRef): boolean =>
	a.from === b.from && a.to === b.to && a.nth === b.nth;

/** Two sort keys compared a part at a time, the first that differs deciding. */
const byKey = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): number => {
	for (const [index, value] of a.entries()) {
		const other = b[index] ?? 0;

		if (value !== other) {
			return value - other;
		}
	}

	return 0;
};

/**
 * Every arrow the source drew before the edit, in the order it draws them after it, as `linkStyle`
 * numbers them: an arrow where a statement no change touches has it, or where a change puts the text
 * that draws it (a statement moved, or printed again). One no change puts back is gone.
 */
const arrowsAfter = (canvas: Canvas): Array<ArrowRef> => {
	const { made } = canvas.text;
	const placed: Array<{ readonly key: ReadonlyArray<number>; readonly ref: ArrowRef }> = [];

	for (const statement of canvas.statements) {
		const refs = canvas.arrowsIn(statement);

		if (refs.length === 0) {
			continue;
		}

		const covering = made.find(
			(each) => each.from !== each.to && each.from <= statement.from && statement.to <= each.to,
		);

		// Untouched, or rewritten in place with what it drew: its arrows stay where it is.
		if (
			covering === undefined ||
			(covering.arrows === undefined &&
				covering.from === statement.from &&
				covering.to === statement.to)
		) {
			for (const [index, ref] of refs.entries()) {
				placed.push({ key: [statement.from, 1, 0, index], ref });
			}
		}
	}

	for (const each of made) {
		for (const [index, ref] of (each.arrows ?? []).entries()) {
			placed.push({ key: [each.from, 0, each.order, index], ref });
		}
	}

	return placed.sort((a, b) => byKey(a.key, b.key)).map((each) => each.ref);
};

/**
 * A flowchart's `linkStyle` lines numbered again once the edit's changes are made (spec §4.3): each
 * number is its arrow's place in the order the arrows are drawn after the edit, a line loses the
 * number of an arrow that went, and a line left with none goes.
 */
const restyleLinks = (canvas: Canvas): void => {
	if (!FLOWCHARTS.has(canvas.type)) {
		return;
	}

	const before = canvas.arrowOrder();
	const after = arrowsAfter(canvas);
	const { made } = canvas.text;

	const placeOf = (number: number): number | undefined => {
		const ref = before[number];
		const at = ref === undefined ? -1 : after.findIndex((each) => sameArrow(each, ref));

		return at === -1 ? undefined : at;
	};

	for (const statement of canvas.statements) {
		const text = canvas.text.textOf(statement);
		const found = /^(linkStyle\s+)([\d\s,]+?)(\s+\S)/d.exec(text);
		const span = found?.indices?.[2];

		// A line an edit already takes away or rewrites is left to it.
		if (
			found === null ||
			span === undefined ||
			made.some((each) => each.from < statement.to && statement.from < each.to)
		) {
			continue;
		}

		const numbers = (found[2] ?? "").split(",").map((each) => Number(each.trim()));

		const kept = numbers.flatMap((each) => {
			const at = placeOf(each);

			return at === undefined ? [] : [at];
		});

		if (kept.length === 0) {
			canvas.text.remove(statement);
		} else if (kept.join(",") !== numbers.join(",")) {
			canvas.text.change(statement.from + span[0], statement.from + span[1], kept.join(","));
		}
	}
};

/** An edge's own `e1@{ … }` statements, which go with it: alone, Mermaid reads `e1` as a box. */
const dropEdgeProperties = (canvas: Canvas, ids: ReadonlySet<string>): void => {
	if (!FLOWCHARTS.has(canvas.type) || ids.size === 0) {
		return;
	}

	for (const statement of canvas.statements) {
		const edge =
			statement.declares.length === 0 ? propertiesOf(canvas.text.textOf(statement)) : undefined;

		if (edge !== undefined && ids.has(edge)) {
			canvas.text.remove(statement);
		}
	}
};

/** The edge ids a statement's link gives the arrows that go. */
const edgeIdsOf = (
	canvas: Canvas,
	statement: Statement,
	going: (ref: ArrowRef) => boolean,
): Array<string> => {
	const pieces = canvas.writer.pieces(canvas.text.textOf(statement));
	const refs = canvas.arrowsIn(statement);

	return (pieces?.arrows ?? []).flatMap((piece, index) => {
		const ref = refs[index];

		return ref !== undefined && going(ref) && piece.id !== undefined ? [piece.id.name] : [];
	});
};

/** A flowchart's subgraphs, in the order their blocks end, as Mermaid numbers `subGraphN`. */
const subgraphOrder = (canvas: Canvas): Array<number> =>
	canvas.statements.flatMap((each) =>
		each.kind === "close" &&
		each.parent !== null &&
		canvas.statements[each.parent]?.declares.some((part) => part.kind === "group") === true
			? [each.parent]
			: [],
	);

/**
 * A flowchart subgraph that gives only its title takes `subGraphN` from its place among every
 * subgraph (in the order their blocks end), so a subgraph added or taken away before it would give
 * it another id, and perhaps one the source writes out for another. Each whose place changes keeps
 * its id, written out: `subgraph subGraph1 ["Billing Area"]`.
 */
const keepSubgraphIds = (
	canvas: Canvas,
	before: ReadonlyArray<number>,
	after: ReadonlyArray<number | "new">,
): void => {
	if (!FLOWCHARTS.has(canvas.type)) {
		return;
	}

	for (const [rank, open] of before.entries()) {
		const statement = canvas.statements[open];
		const group = statement?.declares.find((part) => part.kind === "group");

		if (statement === undefined || group === undefined || !/^subGraph\d+$/.test(group.id)) {
			continue;
		}

		const text = canvas.text.textOf(statement);
		const title = /^subgraph\s+(.*)$/s.exec(text)?.[1]?.trim() ?? "";

		// Only a subgraph that gives a title alone has a number for an id.
		if (new RegExp(String.raw`^${group.id}(\s|\[|$)`).test(title) || after.indexOf(open) === rank) {
			continue;
		}

		const quoted = /^".*"$/s.test(title) ? title : `"${insideQuotes(title, "flowchart")}"`;

		canvas.text.replace(statement, `subgraph ${group.id} [${quoted}]`);
	}
};

/**
 * A flowchart box's copy from its own text, with a new id: where a statement names it with more than
 * its id (its outline, label, `:::name` and `@{…}`), the last such text, as Mermaid draws the last.
 * Undefined where none does, or for another type, whose writer prints the copy.
 */
const copyOf = (canvas: Canvas, id: string, to: string): string | undefined => {
	if (!FLOWCHARTS.has(canvas.type)) {
		return undefined;
	}

	const texts = statementsOf(canvas.text.map, { kind: "box", id }).flatMap((statement) => {
		const text = canvas.text.textOf(statement);
		const pieces = statement.kind === "close" ? undefined : canvas.writer.pieces(text);

		return (pieces?.nodes ?? []).flatMap((node) =>
			node.id === id && canvas.carries(text, node)
				? [text.slice(node.span.from, node.span.to)]
				: [],
		);
	});

	const last = texts.at(-1);

	return last === undefined ? undefined : `${canvas.writer.end(to)}${last.slice(id.length)}`;
};

const addBox = (canvas: Canvas, box: NewBox, id: string, copy?: string): void => {
	const made: Box = { ...box, id };

	if (
		made.group !== undefined &&
		canvas.model.groups.some((each) => each.parent === made.group && REGION.test(each.id))
	) {
		return refuse("Put it in one of the state's regions.");
	}

	const container =
		canvas.type === "architecture" ? { open: null } : canvas.containerOf(made.group);

	canvas.putBox(container, (indent) =>
		copy === undefined
			? canvas.writer.writeStatement({ kind: "box", box: made }, indent)
			: `${indent}${copy}`,
	);
};

const renameBox = (canvas: Canvas, id: string, name: string, second: string | undefined): void => {
	const box = canvas.box(id);
	const { second: _second, ...rest } = box;
	const renamed: Box = second === undefined ? { ...rest, name } : { ...rest, name, second };
	const was: Declared = { kind: "box", box };
	const now: Declared = { kind: "box", box: renamed };
	const [giver] = canvas.labelling(id);

	const tryEdit = (statement: Statement): string | null =>
		canvas.writer.editStatement(canvas.text.textOf(statement), was, now);

	if (giver !== undefined) {
		const edited = tryEdit(giver);

		if (edited !== null) {
			canvas.text.replace(giver, edited);

			return;
		}
	}

	// The label goes on the box's first mention that can hold one.
	for (const statement of statementsOf(canvas.text.map, { kind: "box", id })) {
		if (statement.kind === "close") {
			continue;
		}

		const edited = tryEdit(statement);

		if (edited !== null) {
			canvas.text.replace(statement, edited);

			return;
		}
	}

	// Named only where no label can go (a relation, a transition): a statement of its own gives it,
	// its label alone, since its members and annotation are statements of their own.
	const { kind: _kind, ...labelOnly } = renamed;
	const statement: Box = { ...(canvas.type === "classDiagram" ? labelOnly : renamed), lines: [] };

	canvas.putBox(
		canvas.containerOf(canvas.type === "architecture" ? undefined : box.group),
		(indent) => canvas.writer.writeStatement({ kind: "box", box: statement }, indent),
	);
};

/** The statements a box is in: those declaring it, and those declaring an arrow of it. */
const statementsWith = (canvas: Canvas, id: string): Array<Statement> =>
	canvas.statements.filter(
		(each) =>
			each.kind !== "close" &&
			each.declares.some(
				(part) =>
					(part.kind === "box" && part.id === id) ||
					(part.kind === "arrow" && (part.from === id || part.to === id)),
			),
	);

/** A block taken away: its open, what is in it, and its close. */
const removeBlock = (canvas: Canvas, open: Statement): void => {
	const close = canvas.closeOf(canvas.indexOf(open)) ?? open;
	const { text } = canvas;
	const start = text.lineStart(open.from);
	const newline = text.source.indexOf("\n", close.to);

	text.change(start, newline === -1 ? text.source.length : newline + 1, "");
};

const deleteBox = (canvas: Canvas, id: string): void => {
	const touches = (ref: ArrowRef) => ref.from === id || ref.to === id;

	const keepArrow = (ref: ArrowRef) =>
		touches(ref) ? undefined : canvas.model.arrows.find((each) => sameArrow(each, ref));

	const removed: Array<Statement> = [];
	const affected = statementsWith(canvas, id);
	const context = { affected, kept: new Set<string>() };
	const edges = new Set<string>();

	for (const statement of affected) {
		if (removed.some((each) => each.from <= statement.from && statement.to <= each.to)) {
			continue;
		}

		// A class's or an entity's block is the box: it goes whole.
		if (statement.kind === "open") {
			if (statement.declares.some((part) => part.kind === "box" && part.id === id)) {
				removeBlock(canvas, statement);
				removed.push({
					...statement,
					to: (canvas.closeOf(canvas.indexOf(statement)) ?? statement).to,
				});
			}

			continue;
		}

		for (const edge of edgeIdsOf(canvas, statement, touches)) {
			edges.add(edge);
		}

		const others = statement.declares.filter(
			(part) =>
				!(part.kind === "box" && part.id === id) &&
				!(part.kind === "arrow" && (part.from === id || part.to === id)),
		);

		if (others.length === 0) {
			canvas.text.remove(statement);
			removed.push(statement);
			continue;
		}

		const printed = canvas.reprint(statement, (each) => each !== id, keepArrow, context);

		if (printed === undefined) {
			canvas.text.remove(statement);
		} else {
			canvas.text.replace(statement, printed.text, printed.arrows);
		}
	}

	// Mermaid refuses a class namespace, a c4 boundary or a state's region with nothing in it.
	if (canvas.emptied(removed)) {
		return refuse(
			`Deleting ${said(canvas.box(id).name)} would leave its group empty, which Mermaid refuses: ungroup it first.`,
		);
	}

	namingEdits(canvas, new Set([id]));
	dropEdgeProperties(canvas, edges);
};

const deleteArrow = (canvas: Canvas, ref: ArrowRef): void => {
	canvas.arrow(ref);

	const [statement] = statementsOf(canvas.text.map, { kind: "arrow", ...ref });

	if (statement === undefined) {
		return refuse(`No statement draws the arrow from ${ref.from} to ${ref.to}.`);
	}

	const going = (each: ArrowRef) => sameArrow(each, ref);

	const printed = canvas.reprint(
		statement,
		() => true,
		(each) =>
			going(each) ? undefined : canvas.model.arrows.find((arrow) => sameArrow(arrow, each)),
	);

	// What is left is only boxes declared elsewhere too: the statement goes.
	if (printed === undefined) {
		canvas.text.remove(statement);
	} else {
		canvas.text.replace(statement, printed.text, printed.arrows);
	}

	dropEdgeProperties(canvas, new Set(edgeIdsOf(canvas, statement, going)));

	// A c4 relation's style goes with the last relation between its ends.
	if (
		canvas.type === "c4" &&
		!canvas.model.arrows.some(
			(each) => each.from === ref.from && each.to === ref.to && each.nth !== ref.nth,
		)
	) {
		for (const each of canvas.statements) {
			const rel = /^UpdateRelStyle\s*\(\s*([^,\s)]+)\s*,\s*([^,\s)]+)/.exec(
				canvas.text.textOf(each),
			);

			if (rel !== null && rel[1] === ref.from && rel[2] === ref.to) {
				canvas.text.remove(each);
			}
		}
	}
};

/** A c4 diagram keeps one relation between two elements, the last a source gives. */
const oneRelation = (canvas: Canvas, from: string, to: string, replacing?: ArrowRef): void => {
	if (
		canvas.type === "c4" &&
		canvas.model.arrows.some(
			(each) =>
				each.from === from &&
				each.to === to &&
				!(replacing !== undefined && sameArrow(each, replacing)),
		)
	) {
		refuse("A c4 diagram draws one relation between two elements: change the one there.");
	}
};

/** Where a new arrow goes: after the last arrow, at the top of the diagram (spec §4.3). */
const putArrow = (canvas: Canvas, line: (indent: string) => string, making: Making = {}): void => {
	const last = canvas.statements
		.filter((each) => each.kind !== "close" && each.declares.some((part) => part.kind === "arrow"))
		.at(-1);

	// After the last arrow, at the top of the diagram, so the ends stay in the groups they are in and
	// no arrow's number moves.
	if (last !== undefined) {
		const top = canvas.outermost(last);

		canvas.text.after(canvas.endOf(top), line(canvas.text.indentOf(top)), making);

		return;
	}

	canvas.text.end(line(canvas.indentIn({ open: null })), making);
};

const connect = (canvas: Canvas, arrow: Arrow): void => {
	oneRelation(canvas, arrow.from, arrow.to);
	putArrow(canvas, (indent) => canvas.writer.writeStatement({ kind: "arrow", arrow }, indent));
};

/**
 * Whether a box may be an arrow's end in a statement where it is: at the top, or in a block of the
 * group the box is in. Elsewhere, Mermaid would move the box into the statement's group (a
 * flowchart's subgraph and a state's composite take what their blocks name), and a group named in
 * a block would be put in it. A c4 or architecture diagram's groups take nothing by a mention.
 */
const fits = (canvas: Canvas, statement: Statement, id: string): boolean => {
	if (statement.parent === null || canvas.type === "c4" || canvas.type === "architecture") {
		return true;
	}

	if (id === "[*]") {
		return true;
	}

	const box = canvas.model.boxes.find((each) => each.id === id);
	const place = canvas.placeOf(statement);
	const open = place.open === null ? undefined : canvas.statements[place.open];
	const group = open?.declares.find((part) => part.kind === "group")?.id;

	const here =
		group === undefined
			? undefined
			: place.region === undefined
				? group
				: `${group.replace(REGION, "$1")}/region-${place.region}`;

	return box !== undefined && box.group === here;
};

/**
 * An arrow's end dragged to another box (spec §4.3, ruling U6-R2). Where its statement draws only
 * it, the two ends change in place, so its number, its `linkStyle`, its edge id, its label, its
 * line, a c4 relation's technology and the rest stay as written; the box it no longer names keeps a
 * line of its own where its text there carried more than its id, or nothing else declares it.
 * Where the statement draws more (a chain, an `&` list), the statement is printed again in place,
 * this arrow with its new ends on a line of its own where it was. Where a new end, named in the
 * statement's block, would move into that block's group, the arrow leaves its statement and goes
 * last, at the top, as a new arrow does, from its own text.
 */
const reconnect = (canvas: Canvas, ref: ArrowRef, from: string, to: string): void => {
	const arrow = canvas.arrow(ref);

	oneRelation(canvas, from, to, ref);

	const [statement] = statementsOf(canvas.text.map, { kind: "arrow", ...ref });

	if (statement === undefined) {
		return refuse(`No statement draws the arrow from ${ref.from} to ${ref.to}.`);
	}

	const moved: Arrow = { ...arrow, from, to };
	const text = canvas.text.textOf(statement);
	const pieces = canvas.piecesOf(statement);
	const piece = pieces.arrows[canvas.arrowsIn(statement).findIndex((each) => sameArrow(each, ref))];

	if (piece === undefined) {
		return refuse(`The arrow from ${ref.from} to ${ref.to} can't move on the drawing.`);
	}

	const others = (each: ArrowRef) => canvas.model.arrows.find((found) => sameArrow(found, each));

	const stays = [from, to].every(
		(id, index) => id === [arrow.from, arrow.to][index] || fits(canvas, statement, id),
	);

	if (!stays) {
		const printed = canvas.reprint(
			statement,
			() => true,
			(each) => (sameArrow(each, ref) ? undefined : others(each)),
		);

		if (printed === undefined) {
			canvas.text.remove(statement);
		} else {
			canvas.text.replace(statement, printed.text, printed.arrows);
		}

		const line = canvas.arrowLine(text, piece, arrow, moved, (_at, id) => canvas.writer.end(id));

		putArrow(canvas, (indent) => `${indent}${line}`, { arrows: [ref] });
	} else if (canvas.arrowsIn(statement).length > 1) {
		const printed = canvas.reprint(
			statement,
			() => true,
			(each) => (sameArrow(each, ref) ? moved : others(each)),
		);

		if (printed === undefined) {
			return refuse(`The arrow from ${ref.from} to ${ref.to} can't move on the drawing.`);
		}

		canvas.text.replace(statement, printed.text, printed.arrows);
	} else {
		const ends = [
			[piece.from, arrow.from, from],
			[piece.to, arrow.to, to],
		] as const;

		const changed = ends.filter(([, was, now]) => was !== now);
		const replaced = new Set(changed.map(([at]) => at));

		const lones = changed.flatMap(([at, was]) => {
			const node = pieces.nodes[at];

			if (node === undefined || !declaring(statement, { kind: "box", id: was })) {
				return [];
			}

			// The box stays named here where another end still names it.
			const still = pieces.nodes.some((each, index) => each.id === was && !replaced.has(index));

			return canvas.carries(text, node) || (!still && !canvas.declaredElsewhere(was, [statement]))
				? [canvas.writer.alone(text.slice(node.span.from, node.span.to))]
				: [];
		});

		const edited = splice(
			text,
			changed.flatMap(([at, , now]) => {
				const node = pieces.nodes[at];

				return node === undefined ? [] : [{ ...node.span, text: canvas.writer.end(now) }];
			}),
		);

		canvas.text.replace(
			statement,
			[edited, ...lones].join(`${canvas.text.eol}${canvas.text.indentOf(statement)}`),
		);
	}

	// A c4 relation's style follows it to its new ends.
	if (canvas.type === "c4") {
		for (const each of canvas.statements) {
			const body = canvas.text.textOf(each);
			const rel = /^UpdateRelStyle\s*\(\s*([^,\s)]+)\s*,\s*([^,\s)]+)/d.exec(body);
			const first = rel?.indices?.[1];
			const second = rel?.indices?.[2];

			if (
				rel !== null &&
				first !== undefined &&
				second !== undefined &&
				rel[1] === arrow.from &&
				rel[2] === arrow.to
			) {
				canvas.text.replace(
					each,
					splice(body, [
						{ from: first[0], to: first[1], text: canvas.writer.end(from) },
						{ from: second[0], to: second[1], text: canvas.writer.end(to) },
					]),
				);
			}
		}
	}
};

const relabelArrow = (canvas: Canvas, ref: ArrowRef, label: string | undefined): void => {
	const arrow = canvas.arrow(ref);
	const { label: _label, ...rest } = arrow;
	const after: Arrow = label === undefined ? rest : { ...rest, label };
	const [statement] = statementsOf(canvas.text.map, { kind: "arrow", ...ref });

	if (statement === undefined) {
		return refuse(`No statement draws the arrow from ${ref.from} to ${ref.to}.`);
	}

	const index = canvas.arrowIndex(statement, ref);

	const edited = canvas.writer.editStatement(
		canvas.text.textOf(statement),
		{ kind: "arrow", arrow, index },
		{ kind: "arrow", arrow: after, index },
	);

	if (edited !== null) {
		canvas.text.replace(statement, edited);

		return;
	}

	// One label for every arrow of an `&` list: the list is printed an arrow a line, this one relabelled.
	const printed = canvas.reprint(
		statement,
		() => true,
		(each) =>
			sameArrow(each, ref) ? after : canvas.model.arrows.find((found) => sameArrow(found, each)),
	);

	if (printed === undefined) {
		return refuse(`The arrow from ${ref.from} to ${ref.to} can't be relabelled on the drawing.`);
	}

	canvas.text.replace(statement, printed.text, printed.arrows);
};

/** Where a moved statement goes out of its block: after the block it was in, at the top of the diagram. */
const moveOut = (canvas: Canvas, statement: Statement, to: Container): void => {
	// The statement's text, its block's lines with it where it opens one.
	const block = canvas.text.source.slice(statement.from, canvas.endOf(statement).to);
	const indent = canvas.text.indentOf(statement);

	if (statement.kind === "open") {
		removeBlock(canvas, statement);
	} else {
		canvas.text.remove(statement);
	}

	// Its lines as written, moved to the indent of where they go.
	const target =
		to.open === null ? canvas.text.indentOf(canvas.outermost(statement)) : canvas.indentIn(to);

	const lines = block
		.split("\n")
		.map((line, index) =>
			index === 0
				? `${target}${line}`
				: line.startsWith(indent)
					? `${target}${line.slice(indent.length)}`
					: line,
		)
		.join("\n");

	// The arrows it draws go with it, in order: its own, and those of its block.
	const last = canvas.endOf(statement);

	const arrows = canvas.statements
		.filter((each) => each.from >= statement.from && each.to <= last.to)
		.flatMap((each) => canvas.arrowsIn(each));

	if (to.open === null) {
		canvas.text.after(canvas.endOf(canvas.outermost(statement)), lines, { arrows });
	} else {
		canvas.putAtEnd(to, lines, { arrows });
	}
};

/**
 * A box moved into a group, or out to the top (spec §4.3): every statement in another block that
 * declares it leaves that block (into the group it goes to where it is the box alone, else to the
 * top), what else such a statement declares keeps its group by a mention, and the group it goes
 * to gains a mention of it where nothing there declares it.
 */
const regroup = (canvas: Canvas, id: string, group: string | undefined): void => {
	const box = canvas.box(id);

	if (canvas.type === "architecture") {
		const [statement] = statementsOf(canvas.text.map, { kind: "box", id });
		const { group: _group, ...rest } = box;

		const edited =
			statement === undefined
				? null
				: canvas.writer.editStatement(
						canvas.text.textOf(statement),
						{ kind: "box", box },
						{ kind: "box", box: group === undefined ? rest : { ...rest, group } },
					);

		if (statement === undefined || edited === null) {
			return refuse(`The box ${id} can't move group on the drawing.`);
		}

		canvas.text.replace(statement, edited);

		return;
	}

	if (canvas.type === "er") {
		return refuse("An er diagram has no groups.");
	}

	if (
		group !== undefined &&
		canvas.model.groups.some((each) => each.parent === group && REGION.test(each.id))
	) {
		return refuse("Put it in one of the state's regions.");
	}

	const to = canvas.containerOf(group);
	const mention = canvas.writer.mention(id);
	const moved = new Set<Statement>();
	let placed = false;

	for (const statement of statementsOf(canvas.text.map, { kind: "box", id })) {
		// A box a block names is in it; where a type names none (c4), its own statement moves, from
		// the top as from a block.
		const top = statement.parent === null;

		if (
			(top && (mention !== undefined || to.open === null)) ||
			statement.kind === "close" ||
			moved.has(statement)
		) {
			continue;
		}

		const here = statement.parent === null ? undefined : canvas.statements[statement.parent];
		const hereGroup = here?.declares.find((part) => part.kind === "group");
		const target = group === undefined ? undefined : (REGION.exec(group)?.[1] ?? group);

		// Already in the block it goes to.
		if (
			hereGroup !== undefined &&
			hereGroup.id === target &&
			(to.region === undefined || canvas.inside(to).includes(statement))
		) {
			placed = true;
			continue;
		}

		const alone = statement.declares.every((part) => part.kind === "box" && part.id === id);

		moved.add(statement);
		moveOut(canvas, statement, alone && to.open !== null ? to : { open: null });

		if (alone && to.open !== null) {
			placed = true;
		}

		// What else it declares stays where it is: by a mention in its group.
		for (const part of statement.declares) {
			if (part.kind !== "box" || part.id === id) {
				continue;
			}

			const other = canvas.box(part.id);
			const stays = canvas.containerOf(other.group);
			const still = canvas.inside(stays).some((each) => !moved.has(each) && declaring(each, part));

			if (other.group !== undefined && !still) {
				const name = canvas.writer.mention(part.id);

				if (name !== undefined) {
					canvas.putAtEnd(stays, `${canvas.indentIn(stays)}${name}`);
				}
			}
		}
	}

	// Mermaid refuses a class namespace, a c4 boundary or a state's region with nothing in it.
	if (canvas.emptied([...moved])) {
		return refuse(
			`Moving ${said(box.name)} out would leave its group empty, which Mermaid refuses: ungroup it instead.`,
		);
	}

	if (to.open !== null && !placed) {
		if (mention === undefined) {
			return refuse(`A ${canvas.type} box moves group with its own statement.`);
		}

		canvas.putAtEnd(to, `${canvas.indentIn(to)}${mention}`);
	}
};

/**
 * A new group's id. A class diagram's namespace shows its id, so it is the name where Mermaid reads
 * the name as one and it is free; any other group's id is its name's slug, as a box's is.
 */
export const groupId = (
	type: string,
	model: CanvasModel,
	source: string,
	name: string,
	parent?: string,
): string => {
	const taken = canvasIds(model);

	if (type !== "classDiagram") {
		return newId(name, type, taken, source);
	}

	// A namespace in another is named by its path: `Billing.Retries`.
	const within = parent === undefined ? "" : `${parent}.`;

	if (/^[A-Za-z_]\w*$/.test(name) && !taken.includes(`${within}${name}`)) {
		return `${within}${name}`;
	}

	return `${within}${newId(
		name,
		type,
		taken.flatMap((id) => (id.startsWith(within) ? [id.slice(within.length)] : [])),
		source,
	)}`;
};

/** A new group's block round boxes that share a group, after the last statement of the group it is in. */
const groupBoxes = (canvas: Canvas, ids: ReadonlyArray<string>, name: string): string => {
	const boxes = ids.map((id) => canvas.box(id));
	const parents = new Set(boxes.map((box) => box.group));

	if (boxes.length === 0 || parents.size !== 1) {
		return refuse("Group boxes that are in the same group.");
	}

	if (canvas.type === "er") {
		return refuse("An er diagram has no groups.");
	}

	const [parent] = parents;
	const id = groupId(canvas.type, canvas.model, canvas.text.source, name, parent);

	// A class namespace's own name is the last part of its id (`Billing.Retries`).
	const group: Group =
		parent === undefined
			? { id, name: canvas.type === "classDiagram" ? id : name }
			: { id, name: canvas.type === "classDiagram" ? id.slice(parent.length + 1) : name, parent };

	if (canvas.type === "architecture") {
		const lastGroup = canvas.statements
			.filter((each) => each.declares.some((part) => part.kind === "group"))
			.at(-1);

		const line = canvas.writer.writeStatement(
			{ kind: "group", group },
			canvas.indentIn({ open: null }),
		);

		if (lastGroup === undefined) {
			const header = canvas.statements.find((each) => each.kind === "header");

			if (header === undefined) {
				return refuse("The diagram has no header.");
			}

			canvas.text.after(header, line);
		} else {
			canvas.text.after(lastGroup, line);
		}

		for (const box of boxes) {
			const [statement] = statementsOf(canvas.text.map, { kind: "box", id: box.id });

			const edited =
				statement === undefined
					? null
					: canvas.writer.editStatement(
							canvas.text.textOf(statement),
							{ kind: "box", box },
							{ kind: "box", box: { ...box, group: id } },
						);

			if (statement === undefined || edited === null) {
				return refuse(`The box ${box.id} can't move group on the drawing.`);
			}

			canvas.text.replace(statement, edited);
		}

		return id;
	}

	// A class namespace in another is a block of its own at the top, named by its whole id
	// (`namespace Billing.Retries`): Mermaid keeps a class in the last namespace that names it, and
	// a namespace written inside another doesn't take the classes the outer one names.
	const container = canvas.type === "classDiagram" ? { open: null } : canvas.containerOf(parent);

	const indent = canvas.indentIn(container);
	let inside: Array<string>;

	if (canvas.type === "c4") {
		// A c4 element is declared in its boundary's block: its statements move into the new one.
		inside = boxes.flatMap((box) =>
			statementsOf(canvas.text.map, { kind: "box", id: box.id }).flatMap((statement) => {
				canvas.text.remove(statement);

				return [canvas.text.textOf(statement)];
			}),
		);
	} else {
		inside = boxes.map((box) => canvas.writer.mention(box.id) ?? box.id);
	}

	const before = subgraphOrder(canvas);
	const end = canvas.containerEnd(container);

	const after =
		end === undefined
			? [...before, "new" as const]
			: (() => {
					// The new block ends just before the block it is in, so it comes before that block in the order.
					const at = before.indexOf(container.open ?? -1);

					return at === -1
						? [...before, "new" as const]
						: [...before.slice(0, at), "new" as const, ...before.slice(at)];
				})();

	keepSubgraphIds(canvas, before, after);
	canvas.putAtEnd(
		container,
		canvas.writer.writeStatement({ kind: "group", group, inside }, indent),
	);

	return id;
};

const ungroup = (canvas: Canvas, id: string): void => {
	const group = canvas.groupOf(id);

	if (
		REGION.test(id) ||
		canvas.model.groups.some((each) => each.parent === id && REGION.test(each.id))
	) {
		return refuse("A state with regions keeps its frame on the drawing.");
	}

	if (canvas.model.arrows.some((arrow) => arrow.from === id || arrow.to === id)) {
		return refuse(`Arrows join ${said(group.name)}, so it keeps its frame.`);
	}

	// Mermaid names a class namespace in another by its path (`Billing.Retries`), which keeps it there.
	if (canvas.type === "classDiagram" && canvas.model.groups.some((each) => each.parent === id)) {
		return refuse(
			`${said(group.name)} holds another namespace, which Mermaid names by its path through it: ungroup that one first.`,
		);
	}

	if (canvas.type === "architecture") {
		const [statement] = statementsOf(canvas.text.map, { kind: "group", id });

		if (statement === undefined) {
			return refuse(`No statement declares the group ${id}.`);
		}

		canvas.text.remove(statement);

		for (const box of canvas.model.boxes.filter((each) => each.group === id)) {
			const { group: _was, ...rest } = box;
			const moved = group.parent === undefined ? rest : { ...rest, group: group.parent };
			const [line] = statementsOf(canvas.text.map, { kind: "box", id: box.id });

			const edited =
				line === undefined
					? null
					: canvas.writer.editStatement(
							canvas.text.textOf(line),
							{ kind: "box", box },
							{ kind: "box", box: moved },
						);

			if (line === undefined || edited === null) {
				return refuse(`The box ${box.id} can't move group on the drawing.`);
			}

			canvas.text.replace(line, edited);
		}

		for (const child of canvas.model.groups.filter((each) => each.parent === id)) {
			const { parent: _was, ...rest } = child;
			const moved = group.parent === undefined ? rest : { ...rest, parent: group.parent };
			const [line] = statementsOf(canvas.text.map, { kind: "group", id: child.id });

			const edited =
				line === undefined
					? null
					: canvas.writer.editStatement(
							canvas.text.textOf(line),
							{ kind: "group", group: child },
							{ kind: "group", group: moved },
						);

			if (line === undefined || edited === null) {
				return refuse(`The group ${child.id} can't move on the drawing.`);
			}

			canvas.text.replace(line, edited);
		}

		return;
	}

	const { open } = canvas.containerOf(id);
	const opening = open === null ? undefined : canvas.statements[open];
	const close = open === null ? undefined : canvas.closeOf(open);

	if (opening === undefined || close === undefined) {
		return refuse(`The group ${id} has no block.`);
	}

	// A class's or an entity's block is a box, not a group.
	if (opening.declares.some((part) => part.kind === "box")) {
		return refuse(`The group ${id} is a box's block.`);
	}

	// A box another block names too would go to that block's group once this one's lines go.
	for (const box of canvas.model.boxes.filter((each) => each.group === id)) {
		const elsewhere = statementsOf(canvas.text.map, { kind: "box", id: box.id }).some(
			(each) => each.kind !== "close" && each.parent !== null && each.parent !== open,
		);

		if (elsewhere) {
			return refuse(
				`${said(box.name)} is named in another group's block too, which it would move to: move it out first.`,
			);
		}
	}

	const before = subgraphOrder(canvas);

	keepSubgraphIds(
		canvas,
		before,
		before.filter((each) => each !== open),
	);
	canvas.text.remove(opening);
	canvas.text.remove(close);

	// The block's own direction goes with it.
	for (const statement of canvas.inside({ open })) {
		if (/^direction\s/.test(canvas.text.textOf(statement))) {
			canvas.text.remove(statement);
		}
	}
};

const editLines = (canvas: Canvas, id: string, lines: ReadonlyArray<string>): void => {
	const box = canvas.box(id);
	const now: Box = { ...box, lines };

	if (canvas.type === "c4") {
		const [statement] = canvas.labelling(id);

		const edited =
			statement === undefined
				? null
				: canvas.writer.editStatement(
						canvas.text.textOf(statement),
						{ kind: "box", box },
						{ kind: "box", box: now },
					);

		if (statement === undefined || edited === null) {
			return refuse(`The technology of ${said(box.name)} can't change on the drawing.`);
		}

		canvas.text.replace(statement, edited);

		return;
	}

	if (canvas.type !== "classDiagram" && canvas.type !== "er" && canvas.type !== "stateDiagram") {
		return refuse(`A ${canvas.type} box has no lines to edit on the drawing.`);
	}

	const declared = statementsOf(canvas.text.map, { kind: "box", id }).filter(
		(each) => each.kind !== "close",
	);

	// Its lines as statements of their own: a class's `A : +member`, a state's `A : description`.
	const own = declared.filter(
		(each) =>
			each.kind === "statement" &&
			new RegExp(
				String.raw`^${id.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}\s*:(?!::)`,
			).test(canvas.text.textOf(each)),
	);

	if (canvas.type === "stateDiagram") {
		// A state's descriptions, in source order, are its name and then its lines: the statement that
		// gives the first (its `state "…" as`, or its first `Id : …`) stays, every other goes, and the
		// lines follow it. A state named by its id alone says its name first.
		const named = canvas.labelling(id).at(0);

		for (const each of own.filter((statement) => statement !== named)) {
			canvas.text.remove(each);
		}

		if (lines.length === 0) {
			return;
		}

		const anchor = named ?? declared.at(0);

		if (anchor === undefined) {
			return refuse(`No statement names ${id}.`);
		}

		const indent = canvas.text.indentOf(anchor);

		// Each line as the state writer prints a description, which refuses a line break.
		const written = [...(named === undefined ? [box.name] : []), ...lines]
			.map((line) => `${indent}${descriptionLine(id, line)}`)
			.join(canvas.text.eol);

		canvas.text.after(canvas.endOf(anchor), written);

		return;
	}

	// A class or an entity: its block holds its lines, printed anew; lines written apart go.
	const block = declared.find((each) => each.kind === "open");

	for (const each of own) {
		canvas.text.remove(each);
	}

	const kept: Box = now;

	// Its lines as the writer prints them, a step in from `indent`: a class's annotation then its
	// members, an entity's attributes (the writer's block, less its head and its close).
	const body = (indent: string): Array<string> => {
		const printed = canvas.writer
			.writeStatement({ kind: "box", box: { ...kept, name: kept.id } }, indent)
			.split("\n");

		return printed.length > 2 ? printed.slice(1, -1) : [];
	};

	if (block !== undefined) {
		const close = canvas.closeOf(canvas.indexOf(block));

		if (close === undefined) {
			return refuse(`The block of ${id} has no end.`);
		}

		// The block's head stays as written (its label, its generics, its `:::name`), and what is in it
		// is printed anew: its annotations as they are, then its lines.
		const indent = canvas.text.indentOf(block);

		const annotations = canvas.statements.filter(
			(each) => each.parent === canvas.indexOf(block) && /^<<.*>>$/.test(canvas.text.textOf(each)),
		);

		const inner = [
			...annotations.map((each) => `${canvas.text.indentOf(each)}${canvas.text.textOf(each)}`),
			...body(indent).filter((line) => annotations.length === 0 || !/^\s*<<.*>>$/.test(line)),
		];

		const head = canvas.text.textOf(block);

		canvas.text.change(
			block.from,
			close.to,
			inner.length === 0
				? head.replace(/\s*\{$/, "")
				: [head, ...inner, `${indent}${canvas.text.textOf(close)}`].join(canvas.text.eol),
		);

		return;
	}

	if (lines.length === 0 && canvas.type === "classDiagram" && box.kind === undefined) {
		return;
	}

	// No block: one is added to its last declaration of its own, as written, or a new box statement.
	const plain = declared.filter(
		(each) =>
			each.declares.every((part) => part.kind === "box" && part.id === id) && !own.includes(each),
	);

	const anchor = plain.at(-1);

	if (anchor !== undefined) {
		const indent = canvas.text.indentOf(anchor);
		const inner = body(indent);

		if (inner.length > 0) {
			canvas.text.replace(
				anchor,
				[`${canvas.text.textOf(anchor)} {`, ...inner, `${indent}}`].join(canvas.text.eol),
			);
		}

		return;
	}

	canvas.putBox(canvas.containerOf(box.group), (indent) =>
		canvas.writer.writeStatement(
			{
				kind: "box",
				box: { ...kept, name: canvas.labelling(id).length === 0 ? box.name : kept.id },
			},
			indent,
		),
	);
};

/** The positions an edit writes (spec §4.6), for the model after it. */
const placeEdits = (
	text: Text,
	boxes: ReadonlyArray<string>,
	drawn: ReadonlyMap<string, DiagramPosition> | undefined,
	added: ReadonlyMap<string, DiagramPosition>,
): void => {
	const given = diagramPositions(text.source);
	const kept = new Set(boxes);
	const gone = new Set([...given.keys()].filter((id) => !kept.has(id)));

	if (given.size === 0) {
		if (drawn === undefined) {
			return;
		}

		const all = new Map<string, DiagramPosition>();

		for (const id of boxes) {
			const at = added.get(id) ?? drawn.get(id);

			if (at !== undefined) {
				all.set(id, at);
			}
		}

		text.extend(positionChanges(text.source, all));

		return;
	}

	text.extend(positionChanges(text.source, added, gone));
};

/** What a canvas edit did: its phrase, and whether it only moved boxes. */
interface Done {
	readonly says: string;
	readonly move: boolean;
}

const patchCanvas = (
	text: Text,
	edit: CanvasEdit,
	drawn: ReadonlyMap<string, DiagramPosition> | undefined,
): Done => {
	const canvas = new Canvas(text, edit.model);
	const { model } = edit;
	let boxes = model.boxes.map((box) => box.id);
	const added = new Map<string, DiagramPosition>();
	let says: string;

	switch (edit.kind) {
		case "move-boxes": {
			const known = new Set(boxes);

			for (const id of edit.moved.keys()) {
				if (!known.has(id)) {
					return refuse(`No box ${id}.`);
				}
			}

			text.extend(movePositions(text.source, edit.moved, drawn ?? diagramPositions(text.source)));

			const [first] = edit.moved.keys();

			return {
				says:
					edit.moved.size === 1 && first !== undefined
						? `moved box ${said(canvas.box(first).name)}`
						: `moved ${edit.moved.size} boxes`,
				move: true,
			};
		}

		case "add-box": {
			const id = newBoxId(text.source, model, edit.box.name);

			addBox(canvas, edit.box, id);
			boxes = [...boxes, id];

			if (edit.at !== undefined) {
				added.set(id, edit.at);
			}

			says = `added box ${said(edit.box.name)}`;
			break;
		}

		case "duplicate-box": {
			const box = canvas.box(edit.id);
			const { id: _id, ...copy } = box;
			const id = newBoxId(text.source, model, box.name);
			const at = diagramPositions(text.source).get(edit.id) ?? drawn?.get(edit.id);

			addBox(canvas, copy, id, copyOf(canvas, edit.id, id));
			boxes = [...boxes, id];

			if (at !== undefined) {
				added.set(id, { x: at.x + 24, y: at.y + 24 });
			}

			says = `duplicated box ${said(box.name)}`;
			break;
		}

		case "rename-box": {
			const box = canvas.box(edit.id);

			renameBox(canvas, edit.id, edit.name, edit.second);
			says =
				edit.name === box.name
					? `changed the second line of ${said(box.name)}`
					: `renamed box ${said(box.name)} to ${said(edit.name)}`;
			break;
		}

		case "delete-box": {
			const box = canvas.box(edit.id);

			deleteBox(canvas, edit.id);
			boxes = boxes.filter((id) => id !== edit.id);
			says = `deleted box ${said(box.name)}`;
			break;
		}

		case "group": {
			groupBoxes(canvas, edit.ids, edit.name);
			says = `grouped ${edit.ids.length === 1 ? said(canvas.box(edit.ids[0] ?? "").name) : `${edit.ids.length} boxes`} as ${said(edit.name)}`;
			break;
		}

		case "ungroup": {
			const group = canvas.groupOf(edit.id);

			ungroup(canvas, edit.id);
			says = `ungrouped ${said(group.name)}`;
			break;
		}

		case "regroup": {
			const box = canvas.box(edit.id);

			if (box.group === edit.group) {
				return refuse(`${said(box.name)} is in that group already.`);
			}

			regroup(canvas, edit.id, edit.group);

			says =
				edit.group === undefined
					? `moved box ${said(box.name)} out of ${said(canvas.groupOf(box.group ?? "").name)}`
					: `moved box ${said(box.name)} into ${said(canvas.groupOf(edit.group).name || edit.group)}`;
			break;
		}

		case "connect": {
			const nth = model.arrows.filter(
				(each) => each.from === edit.arrow.from && each.to === edit.arrow.to,
			).length;

			canvas.arrowEnd(edit.arrow.from);
			canvas.arrowEnd(edit.arrow.to);
			connect(canvas, { ...edit.arrow, nth });
			says = `connected ${said(nameOf(model, edit.arrow.from))} to ${said(nameOf(model, edit.arrow.to))}`;
			break;
		}

		case "reconnect": {
			const arrow = canvas.arrow(edit.arrow);

			canvas.arrowEnd(edit.from);
			canvas.arrowEnd(edit.to);

			if (edit.from === arrow.from && edit.to === arrow.to) {
				return refuse("The arrow joins those boxes already.");
			}

			reconnect(canvas, edit.arrow, edit.from, edit.to);
			says = `moved the arrow from ${said(nameOf(model, arrow.from))} to join ${said(nameOf(model, edit.from))} to ${said(nameOf(model, edit.to))}`;
			break;
		}

		case "relabel-arrow":
			relabelArrow(canvas, edit.arrow, edit.label);
			says = `relabelled the arrow from ${said(nameOf(model, edit.arrow.from))} to ${said(nameOf(model, edit.arrow.to))}`;
			break;
		case "delete-arrow":
			deleteArrow(canvas, edit.arrow);
			says = `deleted the arrow from ${said(nameOf(model, edit.arrow.from))} to ${said(nameOf(model, edit.arrow.to))}`;
			break;
		case "edit-lines":
			editLines(canvas, edit.id, edit.lines);
			says = `changed the lines of ${said(canvas.box(edit.id).name)}`;
			break;
	}

	restyleLinks(canvas);
	placeEdits(text, boxes, drawn, added);

	return { says, move: false };
};

const nameOf = (model: CanvasModel, id: string): string =>
	model.boxes.find((box) => box.id === id)?.name ?? id;

// ---------------------------------------------------------------------------------------------
// Sequence.
// ---------------------------------------------------------------------------------------------

/** The statement that declares a part, the first: for a row, a block's `end` too, which is one. */
const statementOf = (text: Text, part: Part): Statement =>
	statementsOf(text.map, part).find((each) => each.kind !== "close" || part.kind === "row") ??
	refuse(
		`No statement declares ${part.kind} ${"nth" in part ? part.nth + 1 : "id" in part ? part.id : ""}.`,
	);

const rowOf = (model: SequenceModel, row: number): SequenceRow =>
	model.rows[row] ?? refuse(`No ${ordinal(row)}.`);

/** A row moved or written so that it follows the row before it in the new order, at that row's place. */
const putRow = (
	text: Text,
	model: SequenceModel,
	before: number,
	lines: (indent: string) => string,
): void => {
	if (before < 0) {
		const first = statementsOf(text.map, { kind: "row", nth: 0 })[0];

		if (first === undefined) {
			const last = text.statements
				.filter((each) => each.kind !== "blank" && each.parent === null)
				.at(-1);

			if (last === undefined) {
				return refuse("The diagram has no line to put a row after.");
			}

			text.after(last, lines(text.inner("")));

			return;
		}

		text.before(first, lines(text.indentOf(first)));

		return;
	}

	const previous = statementOf(text, { kind: "row", nth: before });
	const was = rowOf(model, before);

	if (was.kind === "open" || was.kind === "divider") {
		// The first row of the block: indented as the block's rows are.
		const index = text.statements.indexOf(previous);
		const open = previous.kind === "divider" ? (previous.parent ?? index) : index;

		const inside = text.statements.find(
			(each) => each.parent === open && each.from > previous.from && each.kind === "statement",
		);

		text.after(
			previous,
			lines(inside === undefined ? text.inner(text.indentOf(previous)) : text.indentOf(inside)),
		);

		return;
	}

	text.after(previous, lines(text.indentOf(previous)));
};

const MOVABLE = new Set(["message", "note"]);

/** The participants a row names: a message's ends, the ones a note is over. */
const endsOf = (row: SequenceDeclared): ReadonlyArray<string> => {
	switch (row.kind) {
		case "message":
			return [row.from, row.to];
		case "note":
			return row.over;
		default:
			return [];
	}
};

/** A sequence edit's changes, and its phrase; `wrote` keeps each statement it writes, with whom it names. */
const editSequence = (
	text: Text,
	edit: SequenceEdit,
	wrote: (line: string, names: ReadonlyArray<string>) => string,
): string => {
	const { model } = edit;
	const shown = (id: string): string => said(columnName(model, id));

	switch (edit.kind) {
		case "move-row": {
			const row = rowOf(model, edit.from);

			if (!MOVABLE.has(row.kind)) {
				return refuse("Only a message or a note moves on its own.");
			}

			if (edit.to < 0 || edit.to >= model.rows.length) {
				return refuse(`No ${ordinal(edit.to)}.`);
			}

			if (edit.to === edit.from) {
				return refuse(`${ordinal(edit.from)} is there already.`);
			}

			const statement = statementOf(text, { kind: "row", nth: edit.from });
			const written = text.textOf(statement);

			// The row before it once moved, counted in the rows as they are now.
			const order = model.rows.map((_row, index) => index).filter((index) => index !== edit.from);
			const before = edit.to === 0 ? -1 : (order[edit.to - 1] ?? -1);

			text.remove(statement);
			putRow(text, model, before, (indent) => `${indent}${written}`);

			return `moved ${ordinal(edit.from)} to ${ordinal(edit.to)}`;
		}

		case "order-columns": {
			const ids = model.columns.map((column) => column.id);

			if (edit.order.length !== ids.length || !ids.every((id) => edit.order.includes(id))) {
				return refuse("Give every participant once to reorder them.");
			}

			if (model.boxes.length > 0) {
				return refuse("Participants in boxes keep their order on the drawing.");
			}

			const declared = new Map<string, Statement>();

			for (const statement of text.statements) {
				const column = statement.declares.find((part) => part.kind === "column");

				if (column?.kind === "column" && !declared.has(column.id)) {
					if (/^create\b/.test(text.textOf(statement))) {
						return refuse("A participant made partway down keeps its place.");
					}

					declared.set(column.id, statement);
				}
			}

			const first = statementsOf(text.map, { kind: "row", nth: 0 })[0];
			const anchor = first ?? [...declared.values()].at(0);

			if (anchor === undefined) {
				return refuse("The diagram has no row to put the participants before.");
			}

			const indent = text.indentOf(first ?? anchor);

			for (const statement of declared.values()) {
				text.remove(statement);
			}

			const lines = edit.order.map((id) => {
				const statement = declared.get(id);
				const column = model.columns.find((each) => each.id === id);

				return statement === undefined
					? writeSequenceStatement(
							{ kind: "column", column: column ?? { id, kind: "participant" } },
							indent,
						)
					: `${indent}${text.textOf(statement)}`;
			});

			if (first !== undefined && ![...declared.values()].includes(first)) {
				text.before(first, lines.join(text.eol));
			} else {
				text.end(lines.join(text.eol));
			}

			return "reordered the participants";
		}

		case "retarget": {
			const row = rowOf(model, edit.row);

			if (row.kind !== "message") {
				return refuse("Only a message has ends to change.");
			}

			for (const id of [edit.from, edit.to]) {
				if (!model.columns.some((column) => column.id === id)) {
					return refuse(`No participant ${id}.`);
				}
			}

			const statement = statementOf(text, { kind: "row", nth: edit.row });

			const edited = editSequenceStatement(text.textOf(statement), row, {
				...row,
				from: edit.from,
				to: edit.to,
			});

			if (edited === null) {
				return refuse(`${ordinal(edit.row)} can't change its ends on the drawing.`);
			}

			text.replace(statement, wrote(edited, [edit.from, edit.to]));

			return `changed ${ordinal(edit.row)} to go from ${shown(edit.from)} to ${shown(edit.to)}`;
		}

		case "edit-row": {
			const row = rowOf(model, edit.row);

			if (row.kind === "close") {
				return refuse("A block's end has no text.");
			}

			const statement = statementOf(text, { kind: "row", nth: edit.row });

			const edited = editSequenceStatement(text.textOf(statement), row, {
				...row,
				text: edit.text,
			});

			if (edited === null) {
				return refuse(`${ordinal(edit.row)} can't change its text on the drawing.`);
			}

			text.replace(statement, wrote(edited, endsOf(row)));

			return `edited ${ordinal(edit.row)}`;
		}

		case "add-message":
		case "add-note": {
			const row: SequenceDeclared =
				edit.kind === "add-message"
					? { kind: "message", ...edit.message }
					: { kind: "note", ...edit.note };

			const ends = endsOf(row);

			for (const id of ends) {
				if (!model.columns.some((column) => column.id === id)) {
					return refuse(`No participant ${id}: add it first.`);
				}
			}

			if (edit.at < 0 || edit.at > model.rows.length) {
				return refuse(`No ${ordinal(edit.at)}.`);
			}

			putRow(text, model, edit.at - 1, (indent) =>
				wrote(writeSequenceStatement(row, indent), ends),
			);

			return row.kind === "message"
				? `added a message from ${shown(row.from)} to ${shown(row.to)}`
				: `added a note over ${ends.map(shown).join(" and ")}`;
		}

		case "add-participant": {
			const id = newId(
				edit.name,
				"sequence",
				model.columns.map((column) => column.id),
			);

			const column: SequenceColumn =
				id === edit.name
					? { id, kind: edit.type ?? "participant" }
					: { id, alias: edit.name, kind: edit.type ?? "participant" };

			// Last, after every line: Mermaid orders participants by where each is first named.
			const indent = text.statements.find(
				(each) => each.kind === "statement" && each.parent === null,
			);

			text.end(
				wrote(
					writeSequenceStatement(
						{ kind: "column", column },
						indent === undefined ? "  " : text.indentOf(indent),
					),
					[id],
				),
			);

			return `added participant ${said(edit.name)}`;
		}

		case "rename-participant": {
			const column =
				model.columns.find((each) => each.id === edit.id) ?? refuse(`No participant ${edit.id}.`);

			const renamed: SequenceColumn = { ...column, alias: edit.alias };
			const [statement] = statementsOf(text.map, { kind: "column", id: edit.id });

			if (statement !== undefined) {
				const edited = editSequenceStatement(
					text.textOf(statement),
					{ kind: "column", column },
					{ kind: "column", column: renamed },
				);

				if (edited === null) {
					return refuse(`${said(column.alias ?? column.id)} can't be renamed on the drawing.`);
				}

				text.replace(statement, wrote(edited, [edit.id]));
			} else {
				// Named only by its rows: a line of its own gives the name, where it is first named.
				const firstRow = model.rows.findIndex(
					(row) =>
						(row.kind === "message" && (row.from === edit.id || row.to === edit.id)) ||
						(row.kind === "note" && row.over.includes(edit.id)),
				);

				const at =
					firstRow === -1 ? undefined : statementsOf(text.map, { kind: "row", nth: firstRow })[0];

				if (at === undefined) {
					return refuse(`${edit.id} is named nowhere it can be renamed.`);
				}

				// After it: the participant is first named there still, so the participants keep their order.
				text.after(
					at,
					wrote(writeSequenceStatement({ kind: "column", column: renamed }, text.indentOf(at)), [
						edit.id,
					]),
				);
			}

			return `renamed participant ${said(column.alias ?? column.id)} to ${said(edit.alias)}`;
		}

		case "duplicate-row": {
			const row = rowOf(model, edit.row);

			if (!MOVABLE.has(row.kind)) {
				return refuse("Only a message or a note is duplicated on its own.");
			}

			const statement = statementOf(text, { kind: "row", nth: edit.row });

			text.after(statement, `${text.indentOf(statement)}${text.textOf(statement)}`);

			return `duplicated ${ordinal(edit.row)}`;
		}

		case "delete-row": {
			const row = rowOf(model, edit.row);
			const statement = statementOf(text, { kind: "row", nth: edit.row });

			if (row.kind === "open" || row.kind === "close") {
				const index = text.statements.indexOf(statement);
				const open = row.kind === "open" ? index : (statement.parent ?? index);

				for (const each of text.statements) {
					if (
						(each.parent === open && (each.kind === "divider" || each.kind === "close")) ||
						text.statements.indexOf(each) === open
					) {
						text.remove(each);
					}
				}

				return `took away the ${row.block} block at ${ordinal(edit.row)}`;
			}

			text.remove(statement);

			return `deleted ${ordinal(edit.row)}`;
		}

		case "delete-participant": {
			const column =
				model.columns.find((each) => each.id === edit.id) ?? refuse(`No participant ${edit.id}.`);

			for (const statement of text.statements) {
				const body = text.textOf(statement);

				const declares = statement.declares.some(
					(part) => part.kind === "column" && part.id === edit.id,
				);

				const id = escapedId(edit.id);

				// Its activations and its end, and its links and properties, which alone would make it again.
				const names =
					new RegExp(String.raw`^(?:activate|deactivate|destroy)\s+${id}\s*$`).test(body) ||
					new RegExp(String.raw`^(?:link|links|properties|details)\s+${id}\s*:`).test(body);

				const row = statement.declares.find((part) => part.kind === "row");
				const read = row?.kind === "row" ? model.rows[row.nth] : undefined;
				const ends = read === undefined ? [] : endsOf(read);

				if (declares || names || ends.includes(edit.id)) {
					text.remove(statement);
				}
			}

			return `deleted participant ${said(column.alias ?? column.id)}`;
		}
	}
};

/** Whom a part of a sequence names: a participant itself, or a row's participants. */
const participantsOf = (model: SequenceModel, part: Part): ReadonlyArray<string> => {
	if (part.kind === "column") {
		return [part.id];
	}

	const row = part.kind === "row" ? model.rows[part.nth] : undefined;

	return row === undefined ? [] : endsOf(row);
};

/** A participant as the drawing shows it: its alias, else its id. */
const columnName = (model: SequenceModel, id: string): string =>
	model.columns.find((column) => column.id === id)?.alias ?? id;

/** An id as a pattern matches it, as written. */
const escapedId = (id: string): string => id.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** A participant's `link`, `links`, `properties` or `details` line, which names it: Mermaid adds it there. */
const OWN_LINE = /^(?:link|links|properties|details)\s+(.+?)\s*:/;

/**
 * The participants a sequence's statements name, in the order Mermaid adds them: where each is first
 * named, by a `participant` line, a row, or a line of its own. `names` says whom each statement names,
 * by its text.
 */
const columnOrder = (
	source: string,
	names: (text: string) => ReadonlyArray<string>,
): Array<string> => {
	const order: Array<string> = [];

	for (const statement of cut(source, "sequence")) {
		for (const id of names(source.slice(statement.from, statement.to))) {
			if (!order.includes(id)) {
				order.push(id);
			}
		}
	}

	return order;
};

/**
 * A sequence edit, keeping the participants in their order (spec §4.3, ruling U6-R5). Mermaid
 * orders a participant no line declares by where a row first names it, so an edit that would change
 * which is named first declares, in their order, every participant no line before the first row
 * declares, before that row; and only then. A participant made partway down (`create`) can't be
 * declared before its line: where only it is out of place, the edit is refused.
 */
const patchSequence = (text: Text, edit: SequenceEdit): string => {
	const { model } = edit;
	const known = new Map<string, ReadonlyArray<string>>();

	for (const statement of text.statements) {
		const body = text.textOf(statement);
		const own = OWN_LINE.exec(body)?.[1];

		known.set(body, [
			...statement.declares.flatMap((part) => participantsOf(model, part)),
			...(own === undefined ? [] : [own]),
		]);
	}

	const wrote = (line: string, names: ReadonlyArray<string>): string => {
		known.set(line.trimStart(), names);

		return line;
	};

	const says = editSequence(text, edit, wrote);

	if (edit.kind === "order-columns") {
		return says;
	}

	const orderOf = () =>
		columnOrder(applyChanges(text.source, text.changes()), (body) => known.get(body) ?? []);

	const order = orderOf();

	const expected = [
		...model.columns.map((column) => column.id).filter((id) => order.includes(id)),
		...order.filter((id) => !model.columns.some((column) => column.id === id)),
	];

	if (order.join("\n") === expected.join("\n")) {
		return says;
	}

	const first = statementsOf(text.map, { kind: "row", nth: 0 })[0];

	if (first === undefined) {
		return says;
	}

	// Who is declared before the first row already, and who is made partway down.
	const top = new Set<string>();
	const made = new Set<string>();

	for (const statement of text.statements) {
		const column = statement.declares.find((part) => part.kind === "column");

		if (column?.kind !== "column") {
			continue;
		}

		if (/^create\b/.test(text.textOf(statement))) {
			made.add(column.id);
		} else if (statement.from < first.from) {
			top.add(column.id);
		}
	}

	const indent = text.indentOf(first);

	const lines = expected.flatMap((id) =>
		top.has(id) || made.has(id)
			? []
			: [
					wrote(
						writeSequenceStatement(
							{
								kind: "column",
								column: model.columns.find((column) => column.id === id) ?? {
									id,
									kind: "participant",
								},
							},
							indent,
						),
						[id],
					),
				],
	);

	text.before(first, lines.join(text.eol), { first: true });

	const fixed = orderOf();

	if (fixed.join("\n") !== expected.join("\n")) {
		const moved = [...made].find((id) => fixed.indexOf(id) !== expected.indexOf(id)) ?? "one";

		return refuse(
			`The edit would reorder the participants, and ${said(columnName(model, moved))} is made partway down, where it must stay.`,
		);
	}

	return says;
};

// ---------------------------------------------------------------------------------------------
// Gantt.
// ---------------------------------------------------------------------------------------------

/** Whether a gantt's source says `inclusiveEndDates`, which Mermaid reads in any case. */
export const inclusiveEndDates = (source: string): boolean =>
	/^[ \t]*inclusiveenddates[ \t]*(?:%%.*)?$/im.test(source);

const ISO = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?$/;

const millisOf = (iso: string): number => {
	const found = ISO.exec(iso) ?? refuse(`A date like 2026-12-03, not ${iso}.`);

	const [year, month, day, hour, minute] = found
		.slice(1)
		.map((part) => (part === undefined ? 0 : Number(part)));

	return Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1, hour ?? 0, minute ?? 0);
};

const pad = (value: number) => String(value).padStart(2, "0");

const isoOf = (millis: number, withTime: boolean): string => {
	const date = new Date(millis);
	const day = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
	const time = `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;

	return withTime && time !== "00:00" ? `${day}T${time}` : day;
};

/** A date moved on by `delta` milliseconds, in the form the model gives dates. */
const shifted = (iso: string, delta: number): string =>
	isoOf(millisOf(iso) + delta, iso.includes("T"));

const DAY = 86_400_000;

/** A duration's units, in milliseconds, as Mermaid's durations read them. */
const UNITS = new Map([
	["ms", 1],
	["s", 1000],
	["m", 60_000],
	["h", 3_600_000],
	["d", DAY],
	["w", 7 * DAY],
]);

/** Whether a day is one a gantt's `excludes` leaves out: `weekends`, a weekday's name, or a date. */
const excludedOn = (model: GanttModel, millis: number): boolean => {
	const date = new Date(millis);

	const weekday =
		["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][
			date.getUTCDay()
		] ?? "";

	const day = isoOf(millis, false);

	return model.excludes.some((each) => {
		const word = each.trim().toLowerCase();

		return (
			(word === "weekends" && (weekday === "saturday" || weekday === "sunday")) ||
			word === weekday ||
			word === day
		);
	});
};

/** A length from `start` to `end`, in the unit `like` is in, where it comes out whole; else in days or hours. */
const durationBetween = (model: GanttModel, start: string, end: string, like: string): string => {
	const unit = /^\d+(?:\.\d+)?(ms|[smhdw])$/.exec(like)?.[1] ?? "d";
	const from = millisOf(start);
	const to = millisOf(end);

	if (to < from) {
		return refuse("A bar can't end before it starts.");
	}

	if (model.excludes.length > 0 && (unit === "d" || unit === "w")) {
		// Mermaid adds a day to a length's end for each day it excludes after the start, up to the end.
		let days = Math.round((to - from) / DAY);

		for (let at = from + DAY; at <= to; at += DAY) {
			days -= excludedOn(model, at) ? 1 : 0;
		}

		return `${Math.max(days, 0)}d`;
	}

	const size = UNITS.get(unit) ?? DAY;
	const count = (to - from) / size;

	if (Number.isInteger(count)) {
		return `${count}${unit}`;
	}

	return (to - from) % DAY === 0
		? `${(to - from) / DAY}d`
		: `${Math.round((to - from) / 3_600_000)}h`;
};

const tasksOf = (model: GanttModel): Array<GanttTask> =>
	model.sections.flatMap((section) => section.tasks);

const taskOf = (model: GanttModel, id: string): GanttTask =>
	tasksOf(model).find((task) => task.id === id) ?? refuse(`No task ${id}.`);

/** The section statements, by the model's sections: a leading `""` section has none. */
const sectionStatements = (text: Text, model: GanttModel): Array<Statement | undefined> => {
	const opens = text.statements.filter((each) => each.kind === "open");
	const leading = model.sections[0]?.name === "" && model.sections.length === opens.length + 1;

	if (!leading && model.sections.length !== opens.length) {
		return refuse(
			"The chart's sections can't be told apart on the drawing (two in a row share a name).",
		);
	}

	return leading ? [undefined, ...opens] : opens;
};

const patchGantt = (text: Text, edit: GanttEdit): string => {
	const { model } = edit;
	const inclusive = inclusiveEndDates(text.source);

	const declared = (task: GanttTask): GanttDeclared => ({
		kind: "task",
		task,
		dateFormat: model.dateFormat,
		inclusiveEndDates: inclusive,
	});

	const editTask = (id: string, change: (task: GanttTask) => GanttTask): void => {
		const task = taskOf(model, id);
		const statement = statementOf(text, { kind: "task", id });

		const edited = editGanttStatement(
			text.textOf(statement),
			declared(task),
			declared(change(task)),
		);

		if (edited === null) {
			return refuse(`The task ${said(task.name)} can't change that way on the drawing.`);
		}

		text.replace(statement, edited);
	};

	switch (edit.kind) {
		case "move-start": {
			const task = taskOf(model, edit.id);
			const delta = millisOf(edit.start) - millisOf(task.start);

			editTask(edit.id, (was) => {
				const { startsAfter: _after, ...rest } = was;

				return was.duration === undefined
					? { ...rest, start: edit.start, end: shifted(was.end, delta) }
					: { ...rest, start: edit.start };
			});

			return `moved bar ${said(task.name)}`;
		}

		case "move-end": {
			const task = taskOf(model, edit.id);

			editTask(edit.id, (was) =>
				was.duration === undefined
					? { ...was, end: edit.end }
					: {
							...was,
							end: edit.end,
							duration: durationBetween(model, was.start, edit.end, was.duration),
						},
			);

			return `changed the end of ${said(task.name)}`;
		}

		case "rename-task": {
			const task = taskOf(model, edit.id);

			editTask(edit.id, (was) => ({ ...was, name: edit.name }));

			return `renamed task ${said(task.name)} to ${said(edit.name)}`;
		}

		case "rename-section": {
			const section = model.sections[edit.section] ?? refuse(`No section ${edit.section + 1}.`);

			if (
				[model.sections[edit.section - 1], model.sections[edit.section + 1]].some(
					(next) => next?.name === edit.name,
				)
			) {
				return refuse(
					"Two sections side by side can't share a name: the chart would read them as one.",
				);
			}

			const statement =
				sectionStatements(text, model)[edit.section] ??
				refuse("The tasks before the first section have no heading to rename.");

			const edited = editGanttStatement(
				text.textOf(statement),
				{ kind: "section", name: section.name },
				{ kind: "section", name: edit.name },
			);

			if (edited === null) {
				return refuse(`The section ${said(section.name)} can't be renamed on the drawing.`);
			}

			text.replace(statement, edited);

			return `renamed section ${said(section.name)} to ${said(edit.name)}`;
		}

		case "move-task": {
			const task = taskOf(model, edit.id);
			const sections = sectionStatements(text, model);
			const target = model.sections[edit.section] ?? refuse(`No section ${edit.section + 1}.`);
			const statement = statementOf(text, { kind: "task", id: edit.id });
			const written = text.textOf(statement);
			const left = target.tasks.filter((each) => each.id !== edit.id);

			if (edit.at < 0 || edit.at > left.length) {
				return refuse(`No place ${edit.at + 1} in the section ${said(target.name)}.`);
			}

			const before = left[edit.at - 1];

			text.remove(statement);

			if (before !== undefined) {
				const anchor = statementOf(text, { kind: "task", id: before.id });

				text.after(anchor, `${text.indentOf(anchor)}${written}`);
			} else {
				const heading = sections[edit.section];
				const next = left[0];

				const indent =
					next === undefined
						? text.indentOf(statement)
						: text.indentOf(statementOf(text, { kind: "task", id: next.id }));

				if (heading !== undefined) {
					text.after(heading, `${indent}${written}`);
				} else if (next !== undefined) {
					text.before(statementOf(text, { kind: "task", id: next.id }), `${indent}${written}`);
				} else {
					return refuse("The tasks before the first section have no heading to go under.");
				}
			}

			return `moved ${said(task.name)} to ${said(target.name || `section ${edit.section + 1}`)}`;
		}

		case "add-task":
		case "duplicate-task": {
			const id = newTaskId(model);
			const copied = edit.kind === "duplicate-task" ? taskOf(model, edit.id) : undefined;

			const section =
				copied === undefined
					? (model.sections[edit.kind === "add-task" ? edit.section : 0] ??
						refuse("No such section."))
					: (model.sections.find((each) => each.tasks.some((task) => task.id === copied.id)) ??
						refuse("No such section."));

			const task: GanttTask =
				copied === undefined && edit.kind === "add-task"
					? {
							id,
							name: edit.name,
							start: edit.start,
							end: edit.start,
							duration: edit.duration,
							tags: [],
						}
					: { ...(copied ?? refuse("No task.")), id };

			const last = copied ?? section.tasks.at(-1);
			const line = (indent: string) => writeGanttStatement(declared(task), indent);

			if (last !== undefined) {
				const anchor = statementOf(text, { kind: "task", id: last.id });

				text.after(anchor, line(text.indentOf(anchor)));
			} else {
				const heading = sectionStatements(text, model)[model.sections.indexOf(section)];

				if (heading === undefined) {
					return refuse("The section has no heading to put a task under.");
				}

				text.after(heading, line(text.indentOf(heading)));
			}

			return copied === undefined
				? `added task ${said(task.name)}`
				: `duplicated ${said(copied.name)}`;
		}

		case "delete-task": {
			const task = taskOf(model, edit.id);

			if (
				tasksOf(model).some(
					(each) =>
						each.id !== edit.id &&
						(each.startsAfter ?? "").split(" ").includes(edit.id) &&
						new RegExp(String.raw`\bafter\b[^,]*\b${edit.id}\b`).test(
							text.textOf(statementOf(text, { kind: "task", id: each.id })),
						),
				)
			) {
				return refuse(`Another task starts after ${said(task.name)}: change it first.`);
			}

			text.remove(statementOf(text, { kind: "task", id: edit.id }));

			return `deleted ${said(task.name)}`;
		}
	}
};

// ---------------------------------------------------------------------------------------------
// Charts.
// ---------------------------------------------------------------------------------------------

const chartDeclared = (model: ChartModel, row: ChartModel["rows"][number]): ChartDeclared => ({
	kind: "row",
	type: model.type,
	columns: model.columns,
	row,
});

/** A treemap leaf's section: its path less its own name. */
const sectionOf = (label: string): string => label.split(" / ").slice(0, -1).join(" / ");

/** The chart types that keep one row of a name: a second of the same name takes the first's place. */
const NAMED_ONCE = new Set(["pie", "wardley", "venn", "radar"]);

/** A label a row may take: one no other row has, where its type keeps one row a name. */
const freeLabel = (model: ChartModel, label: string, except?: number): void => {
	if (
		NAMED_ONCE.has(model.type) &&
		model.rows.some((row, index) => index !== except && row.label === label)
	) {
		refuse(`Another row is named ${said(label)}: the chart would keep only one of them.`);
	}
};

const patchChart = (text: Text, edit: ChartEdit): string => {
	const { model } = edit;

	switch (edit.kind) {
		case "set-cell": {
			const row = model.rows[edit.row] ?? refuse(`No ${ordinal(edit.row)}.`);
			const statement = statementOf(text, { kind: "row", nth: edit.row });

			const changed =
				edit.column === "label"
					? { ...row, label: String(edit.value) }
					: {
							...row,
							values: row.values.map((value, index) =>
								index === edit.column ? edit.value : value,
							),
						};

			if (edit.column !== "label" && (edit.column < 0 || edit.column >= row.values.length)) {
				return refuse(`No column ${edit.column + 1}.`);
			}

			if (edit.column === "label") {
				freeLabel(model, String(edit.value), edit.row);
			}

			// An xychart's series is drawn as bars or as a line: its kind is one of those two words.
			if (
				model.type === "xychart" &&
				edit.column !== "label" &&
				model.columns[edit.column] === "type" &&
				edit.value !== "bar" &&
				edit.value !== "line"
			) {
				return refuse(
					`A series is drawn as bars or as a line: bar or line, not ${JSON.stringify(edit.value)}.`,
				);
			}

			const edited = editChartStatement(
				text.textOf(statement),
				chartDeclared(model, row),
				chartDeclared(model, changed),
			);

			if (edited === null) {
				return refuse(`${ordinal(edit.row)} can't change that way on the drawing.`);
			}

			text.replace(statement, edited);

			return edit.column === "label"
				? `renamed ${said(row.label || ordinal(edit.row))} to ${said(String(edit.value))}`
				: `changed ${said(model.columns[edit.column] ?? "")} for ${said(row.label || ordinal(edit.row))}`;
		}

		case "add-row": {
			freeLabel(model, edit.row.label);

			const rows = model.rows.map((_row, index) => index);
			const section = model.columns.indexOf("section");

			// A treemap leaf goes after the last of its section's; a journey step after its section's last.
			const near =
				model.type === "treemap"
					? rows
							.filter(
								(index) => sectionOf(model.rows[index]?.label ?? "") === sectionOf(edit.row.label),
							)
							.at(-1)
					: model.type === "journey" && section !== -1
						? rows
								.filter((index) => model.rows[index]?.values[section] === edit.row.values[section])
								.at(-1)
						: rows.at(-1);

			if (near === undefined) {
				return refuse(
					model.type === "treemap" || model.type === "journey"
						? "A new row goes in a section the chart has."
						: "The chart has no row to put one after.",
				);
			}

			const anchor = statementOf(text, { kind: "row", nth: near });

			text.after(
				anchor,
				writeChartStatement(chartDeclared(model, edit.row), text.indentOf(anchor)),
			);

			return `added row ${said(edit.row.label)}`;
		}

		case "delete-row": {
			const row = model.rows[edit.row] ?? refuse(`No ${ordinal(edit.row)}.`);

			text.remove(statementOf(text, { kind: "row", nth: edit.row }));

			return `deleted row ${said(row.label || ordinal(edit.row))}`;
		}

		case "set-range": {
			if (model.type !== "xychart") {
				return refuse("Only an xychart has a range.");
			}

			if (!(edit.min < edit.max)) {
				return refuse("A range's least must be under its most.");
			}

			const range = `${edit.min} --> ${edit.max}`;
			const axis = text.statements.find((each) => /^y-axis\b/.test(text.textOf(each)));

			if (axis !== undefined) {
				const body = text.textOf(axis);
				const found = /-?\d+(?:\.\d+)?\s*-->\s*-?\d+(?:\.\d+)?/.exec(body);

				text.replace(
					axis,
					found === null
						? `${body} ${range}`
						: `${body.slice(0, found.index)}${range}${body.slice(found.index + found[0].length)}`,
				);
			} else {
				const after =
					text.statements.find((each) => /^x-axis\b/.test(text.textOf(each))) ??
					text.statements.find((each) => each.kind === "header");

				if (after === undefined) {
					return refuse("The chart has no line to put its y axis after.");
				}

				const first = text.statements.find((each) => each.kind === "statement");

				text.after(after, `${first === undefined ? "  " : text.indentOf(first)}y-axis ${range}`);
			}

			return `changed the range to ${edit.min} to ${edit.max}`;
		}
	}
};

// ---------------------------------------------------------------------------------------------
// The patch.
// ---------------------------------------------------------------------------------------------

const isCanvasEdit = (edit: DiagramEdit): edit is CanvasEdit => edit.model.family === "canvas";

const isSequenceEdit = (edit: DiagramEdit): edit is SequenceEdit =>
	edit.model.family === "sequence";

const isGanttEdit = (edit: DiagramEdit): edit is GanttEdit => edit.model.family === "gantt";

const isChartEdit = (edit: DiagramEdit): edit is ChartEdit => edit.model.family === "chart";

/** An edit made by its family's patch. */
const run = (
	text: Text,
	edit: DiagramEdit,
	drawn: ReadonlyMap<string, DiagramPosition> | undefined,
): Done => {
	if (isCanvasEdit(edit)) {
		return patchCanvas(text, edit, drawn);
	}

	if (isSequenceEdit(edit)) {
		return { says: patchSequence(text, edit), move: false };
	}

	if (isGanttEdit(edit)) {
		return { says: patchGantt(text, edit), move: false };
	}

	if (isChartEdit(edit)) {
		return { says: patchChart(text, edit), move: false };
	}

	return refuse("A diagram of this kind is edited in its source.");
};

/**
 * An edit as a change to the statements it touches (spec §4.3), and where a canvas diagram's boxes
 * sit (§4.6): the first edit of a diagram with no `positions` writes a line for every box where it
 * is `drawn`, and later edits keep the lines in step with the boxes. A map that isn't `whole` can't
 * be patched, and is edited as text; an edit a writer can't print is refused with why.
 */
export const patch = (
	source: string,
	map: StatementMap,
	edit: DiagramEdit,
	drawn?: ReadonlyMap<string, DiagramPosition>,
): Patched => {
	if (map.refused !== undefined || !map.whole) {
		return {
			refused: "Edit this diagram in its source: the drawing can't tell which line says what.",
		};
	}

	if (
		familyOf(map.type) !== edit.model.family ||
		("type" in edit.model && edit.model.type !== map.type)
	) {
		return { refused: "The edit was made on another diagram." };
	}

	const text = new Text(source, map);

	try {
		const done = run(text, edit, drawn);

		return { changes: text.changes(), says: phrase(done.says), move: done.move };
	} catch (error) {
		// A refusal of the edit, or a writer's of what it can't print: either is the answer.
		if (Predicate.isError(error) && (error.name === "Refusal" || error.name === "Unwritable")) {
			return { refused: error.message };
		}

		throw error;
	}
};
