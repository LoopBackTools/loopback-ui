import type { Arrow, Box, CanvasModel, Group } from "../model.ts";
import { statementsOf } from "../statements.ts";
import type { Statement } from "../statements.ts";
import { architectureWriter } from "../write/architecture.ts";
import { c4Writer } from "../write/c4.ts";
import { classWriter } from "../write/class.ts";
import { erWriter } from "../write/er.ts";
import { flowWriter } from "../write/flow.ts";
import { stateWriter } from "../write/state.ts";
import type { ArrowPiece, GraphWriter, NodePiece, Pieces } from "../write/graph.ts";
import { declaring, refuse, Refusal, said } from "./text.ts";
import type { ArrowRef, Making, Text } from "./text.ts";

/**
 * A box-and-arrow diagram's statements, as its patches find and change them: which block a box is
 * in, where a new statement goes, a statement printed again from its own text, and the type's
 * writer. Every canvas patch (`canvas.ts`, `groups.ts`, `naming.ts`) works through it.
 */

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

export const FLOWCHARTS = new Set(["flowchart-v2", "flowchart-elk", "swimlane"]);

/** A state's concurrent region, named by its place in its state. */
export const REGION = /^(.*)\/region-(\d+)$/;

/** Where statements of a group go: the top of the diagram, or a group's block (or one region of a state's). */
export interface Container {
	/** The block's open statement, or null for the top. */
	readonly open: number | null;
	/** A state's region, counted from 1, where the block is divided. */
	readonly region?: number;
}

/** Where a new statement goes: after a statement, or where none is given, at its container's end; and its indent. */
interface Anchor {
	readonly after?: Statement;
	readonly indent: string;
}

/** The canvas side of a patch: the model, its type's writer, and the statements of each part. */
export class Canvas {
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
		const { after, indent } = this.boxAnchor(container);

		if (after !== undefined) {
			this.text.after(after, write(indent));

			return;
		}

		this.putAtEnd(container, write(indent));
	}

	/** The offset in the source a new box's statement goes in at (`putBox`). */
	boxPlace(container: Container): number {
		const { after } = this.boxAnchor(container);

		if (after !== undefined) {
			return this.text.lineEnd(after.to);
		}

		const end = this.containerEnd(container);

		return end === undefined ? this.text.source.length : this.text.lineStart(end.from);
	}

	/** Where `putBox` puts a new box's statement: after a statement, or at the container's end; and its indent. */
	private boxAnchor(container: Container): Anchor {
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
			return { after: this.endOf(last), indent: this.text.indentOf(last) };
		}

		const header =
			container.open === null ? this.statements.find((each) => each.kind === "header") : undefined;

		return header === undefined
			? { indent: this.indentIn(container) }
			: { after: header, indent: this.indentIn(container) };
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

				for (const line of this.writer.alone(text.slice(node.span.from, node.span.to))) {
					lines.push({ at: node.span.from, line });
				}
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

export const sameArrow = (a: ArrowRef, b: ArrowRef): boolean =>
	a.from === b.from && a.to === b.to && a.nth === b.nth;

/** A block taken away: its open, what is in it, and its close. */
export const removeBlock = (canvas: Canvas, open: Statement): void => {
	const close = canvas.closeOf(canvas.indexOf(open)) ?? open;
	const { text } = canvas;
	const start = text.lineStart(open.from);
	const newline = text.source.indexOf("\n", close.to);

	text.change(start, newline === -1 ? text.source.length : newline + 1, "");
};
