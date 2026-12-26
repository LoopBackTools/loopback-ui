import { diagramPositions } from "@loopbacktools/client";
import type { DiagramPosition } from "@loopbacktools/client";
import { outlineOf } from "../canvas/outlines.ts";
import type { Arrow, Box, CanvasModel } from "../model.ts";
import { layoutChanges, layoutOf, movePositions, placesOf, sidesKey } from "../positions.ts";
import type { Joins, LayoutEdit, Size } from "../positions.ts";
import { statementsOf } from "../statements.ts";
import type { Statement } from "../statements.ts";
import { isAnnotation } from "../write/class.ts";
import { outlines, reoutlined, withLabel } from "../write/flow.ts";
import { ownLine } from "../write/graph.ts";
import type { Declared } from "../write/graph.ts";
import { descriptionLine } from "../write/state.ts";
import { relationStyle } from "../write/c4.ts";
import { splice } from "../write/text.ts";
import { Canvas, FLOWCHARTS, REGION, removeBlock, sameArrow } from "./graph.ts";
import { groupBoxes, regroup, ungroup } from "./groups.ts";
import { newBoxId } from "./ids.ts";
import {
	arrowsAfter,
	copyStyles,
	dropEdgeProperties,
	edgeIdsOf,
	namingEdits,
	outside,
	restyleLinks,
} from "./naming.ts";
import { declaring, refuse, said } from "./text.ts";
import type { ArrowRef, Done, Making, Text } from "./text.ts";

/**
 * A canvas edit (flowcharts, swimlanes, class, state, er, architecture and c4) as a change to the
 * statements it touches (spec §4.3), and where its boxes sit (§4.6).
 */

/** A box an editor adds: what it shows, and the group it is dropped in. Its id is made from its name. */
export type NewBox = Omit<Box, "id">;

/** An arrow an editor draws: its ends, and how it is drawn. Its place among those between its ends is the next. */
export type NewArrow = Omit<Arrow, "nth">;

/** A canvas edit (flowcharts, swimlanes, class, state, er, architecture, c4). */
export type CanvasEdit = { readonly model: CanvasModel } & (
	| { readonly kind: "add-box"; readonly box: NewBox; readonly at?: DiagramPosition }
	| {
			readonly kind: "rename-box";
			readonly id: string;
			readonly name: string;
			readonly second?: string;
	  }
	/**
	 * A copy of a box, placed at `at`, at the size the box was given; without a place, it goes where a
	 * box without one does.
	 */
	| { readonly kind: "duplicate-box"; readonly id: string; readonly at?: DiagramPosition }
	| { readonly kind: "delete-box"; readonly id: string }
	/** A new group round boxes that share a group, named `name`. */
	| { readonly kind: "group"; readonly ids: ReadonlyArray<string>; readonly name: string }
	/** A group taken away: what is in it goes to the group it is in. */
	| { readonly kind: "ungroup"; readonly id: string }
	/** A group's name changed, its id kept. */
	| { readonly kind: "rename-group"; readonly id: string; readonly name: string }
	/** A box moved into a group, or out of every group where `group` is undefined. */
	| { readonly kind: "regroup"; readonly id: string; readonly group?: string }
	/**
	 * A new arrow, from a box or a group to a box or a group (the same one, for a loop), and the sides
	 * of its ends it is drawn from and to, where the canvas pins them.
	 */
	| { readonly kind: "connect"; readonly arrow: NewArrow; readonly sides?: Joins }
	/**
	 * An arrow's end dragged to another box: it changes in its statement, or leaves it and joins its
	 * new ends last; and the sides of its ends it is drawn from and to, where the canvas pins them.
	 */
	| {
			readonly kind: "reconnect";
			readonly arrow: ArrowRef;
			readonly from: string;
			readonly to: string;
			readonly sides?: Joins;
	  }
	| { readonly kind: "relabel-arrow"; readonly arrow: ArrowRef; readonly label?: string }
	| { readonly kind: "delete-arrow"; readonly arrow: ArrowRef }
	/**
	 * Boxes moved, and the sides of the arrows that touch them pinned, by `sidesKey`, so none is
	 * drawn from another side once they are dropped.
	 */
	| {
			readonly kind: "move-boxes";
			readonly moved: ReadonlyMap<string, DiagramPosition>;
			readonly sides?: ReadonlyMap<string, Joins>;
	  }
	/** A box resized: where it is once resized, and its size. */
	| {
			readonly kind: "resize-box";
			readonly id: string;
			readonly at: DiagramPosition;
			readonly size: Size;
	  }
	/** A flowchart box drawn in another outline, `outline` an `Outline.id` (`canvas/outlines.ts`). */
	| { readonly kind: "reshape-box"; readonly id: string; readonly outline: string }
	/** A class's members, an entity's attributes, a state's further descriptions, a c4 element's technology. */
	| { readonly kind: "edit-lines"; readonly id: string; readonly lines: ReadonlyArray<string> }
);

/**
 * A flowchart box's copy from its own texts, with a new id (ruling U6-R12): each text a statement
 * names it with that carries more than its id (its outline, label, `:::name` and `@{…}`), a line
 * each, in order, so that Mermaid reads the copy's label, outline, classes and properties as it
 * reads the box's. Where none gives a label, the name the box shows goes in one, as its writer puts
 * a label on a box. Undefined where no text carries more, or for another type, whose writer prints
 * the copy.
 */
const copyOf = (canvas: Canvas, id: string, to: string): ReadonlyArray<string> | undefined => {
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

	return texts.length === 0
		? undefined
		: withLabel(
				texts.map((text) => `${canvas.writer.end(to)}${text.slice(id.length)}`),
				{ ...canvas.box(id), id: to },
			);
};

const addBox = (
	canvas: Canvas,
	box: NewBox,
	id: string,
	copy?: ReadonlyArray<string>,
	styles: ReadonlyArray<string> = [],
): void => {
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
		[
			copy === undefined
				? canvas.writer.writeStatement({ kind: "box", box: made }, indent)
				: copy.map((line) => `${indent}${line}`).join(canvas.text.eol),
			...styles.map((line) => `${indent}${line}`),
		].join(canvas.text.eol),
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

/**
 * A group's name, rewritten in the statement that opens it (a subgraph's title, a composite state's,
 * an architecture group's, a c4 boundary's). A class namespace's name is its id, which no edit on
 * the drawing changes.
 */
const renameGroup = (canvas: Canvas, id: string, name: string): void => {
	const group = canvas.groupOf(id);

	if (canvas.type === "classDiagram") {
		return refuse(`A namespace's name is its id: rename ${said(group.name || id)} in the source.`);
	}

	const [opening] = statementsOf(canvas.text.map, { kind: "group", id }).filter(
		(each) => each.kind !== "close",
	);

	const edited =
		opening === undefined
			? null
			: canvas.writer.editStatement(
					canvas.text.textOf(opening),
					{ kind: "group", group },
					{ kind: "group", group: { ...group, name } },
				);

	if (opening === undefined || edited === null) {
		return refuse(`The name of ${said(group.name || id)} can't change on the drawing.`);
	}

	canvas.text.replace(opening, edited);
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
			const style = relationStyle(canvas.text.textOf(each));

			if (style !== undefined && style.from.id === ref.from && style.to.id === ref.to) {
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
				? canvas.writer.alone(text.slice(node.span.from, node.span.to))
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
			const style = relationStyle(body);

			if (style !== undefined && style.from.id === arrow.from && style.to.id === arrow.to) {
				canvas.text.replace(
					each,
					splice(body, [
						{ ...style.from.span, text: canvas.writer.end(from) },
						{ ...style.to.span, text: canvas.writer.end(to) },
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
		(each) => each.kind === "statement" && ownLine(canvas.text.textOf(each), id),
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
			(each) => each.parent === canvas.indexOf(block) && isAnnotation(canvas.text.textOf(each)),
		);

		const inner = [
			...annotations.map((each) => `${canvas.text.indentOf(each)}${canvas.text.textOf(each)}`),
			...body(indent).filter((line) => annotations.length === 0 || !isAnnotation(line)),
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

/**
 * A flowchart box drawn in another outline, where Mermaid takes its outline from: its last mention
 * that gives one (brackets, or an `@{ … }`), else its first. Its id, label, classes and other
 * properties stay as written (`write/flow.ts`).
 */
const reoutline = (canvas: Canvas, id: string, outline: string): void => {
	const box = canvas.box(id);
	const target = outlineOf(outline);

	if (!FLOWCHARTS.has(canvas.type)) {
		return refuse(`A ${canvas.type} box keeps its outline on the drawing.`);
	}

	if (target?.id !== outline) {
		return refuse(`A flowchart has no outline ${said(outline)}.`);
	}

	if (box.icon !== undefined || box.shape.startsWith("image")) {
		return refuse(`${said(box.name)} is drawn as its picture, which keeps its outline.`);
	}

	if (outlineOf(box.shape)?.id === outline) {
		return refuse(`${said(box.name)} is a ${target.name.toLowerCase()} already.`);
	}

	const named = statementsOf(canvas.text.map, { kind: "box", id }).filter(
		(each) => each.kind !== "close",
	);

	const statement = named.findLast((each) => outlines(canvas.text.textOf(each), id)) ?? named.at(0);

	const edited =
		statement === undefined ? null : reoutlined(canvas.text.textOf(statement), box, target);

	if (statement === undefined || edited === null) {
		return refuse(`The outline of ${said(box.name)} can't change on the drawing.`);
	}

	canvas.text.replace(
		statement,
		edited.after === undefined
			? edited.text
			: `${edited.text}${canvas.text.eol}${canvas.text.indentOf(statement)}${edited.after}`,
	);
};

/** Two ends as one key, for the arrows between them. */
const pairOf = (ends: { readonly from: string; readonly to: string }): string =>
	JSON.stringify([ends.from, ends.to]);

/** The sides lines an edit keys anew, and the key of an arrow it moves to new ends. */
interface Renumbered {
	readonly rekey: Map<string, string | undefined>;
	readonly moved: string | undefined;
}

/**
 * The sides lines of the arrows between the pairs of ends `pairs`, keyed anew by each arrow's place
 * among those between its ends once the edit's changes are made (`arrowsAfter`): an arrow that goes
 * maps to undefined. An arrow `moved` to new ends maps to undefined too, its sides drawn anew there,
 * and `moved` gives its new key.
 */
const renumbered = (
	canvas: Canvas,
	pairs: ReadonlySet<string>,
	moved?: { readonly ref: ArrowRef; readonly from: string; readonly to: string },
): Renumbered => {
	const counts = new Map<string, number>();
	const now = new Map<string, string>();

	for (const ref of arrowsAfter(canvas)) {
		const ends = moved !== undefined && sameArrow(ref, moved.ref) ? moved : ref;
		const pair = pairOf(ends);
		const nth = counts.get(pair) ?? 0;

		counts.set(pair, nth + 1);
		now.set(sidesKey(ref), sidesKey({ from: ends.from, to: ends.to, nth }));
	}

	const rekey = new Map<string, string | undefined>();

	for (const ref of canvas.arrowOrder()) {
		if (pairs.has(pairOf(ref))) {
			const key = sidesKey(ref);

			rekey.set(key, moved !== undefined && sameArrow(ref, moved.ref) ? undefined : now.get(key));
		}
	}

	return { rekey, moved: moved === undefined ? undefined : now.get(sidesKey(moved.ref)) };
};

/**
 * The layout an edit writes (spec §4.6), for the model after it: the first edit of a diagram with no
 * box lines writes one for every box where it is `drawn`; later ones write the boxes added, and drop
 * the lines of boxes that went with every sides line that names them. `layout` gives the sizes and
 * sides the edit writes, and the sides lines it keys anew.
 */
const placeEdits = (
	text: Text,
	boxes: ReadonlyArray<string>,
	drawn: ReadonlyMap<string, DiagramPosition> | undefined,
	added: ReadonlyMap<string, DiagramPosition>,
	layout: Pick<LayoutEdit, "sizes" | "sides" | "rekey">,
): void => {
	const kept = new Set(boxes);
	const gone = new Set([...diagramPositions(text.source).keys()].filter((id) => !kept.has(id)));

	const at =
		placesOf(text.source).size > 0
			? added
			: new Map(
					drawn === undefined
						? []
						: boxes.flatMap((id) => {
								const where = added.get(id) ?? drawn.get(id);

								return where === undefined ? [] : [[id, where] as const];
							}),
				);

	text.extend(layoutChanges(text.source, { ...layout, at, drop: gone }));
};

/**
 * The sides an edit pins, each kept by `sidesKey`: none for architecture, whose source gives each
 * edge's sides itself; and a refusal for a key that names no arrow.
 */
const pinnable = (
	canvas: Canvas,
	sides: ReadonlyMap<string, Joins> | undefined,
): Map<string, Joins> => {
	if (sides === undefined || canvas.type === "architecture") {
		return new Map();
	}

	const keys = new Set(canvas.model.arrows.map(sidesKey));

	for (const key of sides.keys()) {
		if (!keys.has(key)) {
			return refuse(`No arrow ${key}.`);
		}
	}

	return new Map(sides);
};

export const patchCanvas = (
	text: Text,
	edit: CanvasEdit,
	drawn: ReadonlyMap<string, DiagramPosition> | undefined,
): Done => {
	const canvas = new Canvas(text, edit.model);
	const { model } = edit;
	let boxes = model.boxes.map((box) => box.id);
	const added = new Map<string, DiagramPosition>();
	const sizes = new Map<string, Size>();
	const sides = new Map<string, Joins>();
	let rekey = new Map<string, string | undefined>();
	let says: string;

	switch (edit.kind) {
		case "move-boxes": {
			const known = new Set(boxes);

			for (const id of edit.moved.keys()) {
				if (!known.has(id)) {
					return refuse(`No box ${id}.`);
				}
			}

			text.extend(
				movePositions(text.source, edit.moved, drawn ?? placesOf(text.source), {
					sides: pinnable(canvas, edit.sides),
				}),
			);

			const [first] = edit.moved.keys();

			return {
				says:
					edit.moved.size === 1 && first !== undefined
						? `moved box ${said(canvas.box(first).name)}`
						: `moved ${edit.moved.size} boxes`,
				move: true,
			};
		}

		case "resize-box": {
			const box = canvas.box(edit.id);

			text.extend(
				movePositions(text.source, new Map([[edit.id, edit.at]]), drawn ?? placesOf(text.source), {
					sizes: new Map([[edit.id, edit.size]]),
				}),
			);

			return { says: `resized box ${said(box.name)}`, move: true };
		}

		case "reshape-box": {
			const box = canvas.box(edit.id);

			reoutline(canvas, edit.id, edit.outline);
			says = `made box ${said(box.name)} a ${(outlineOf(edit.outline)?.name ?? edit.outline).toLowerCase()}`;
			break;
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

			const container =
				canvas.type === "architecture" ? { open: null } : canvas.containerOf(box.group);

			const place = canvas.boxPlace(container);
			const block = outside(canvas, container);
			const land = block === undefined ? place : canvas.text.lineEnd(block.to);
			const styles = copyStyles(canvas, edit.id, id, place, land);

			addBox(canvas, copy, id, copyOf(canvas, edit.id, id), block === undefined ? styles : []);

			if (block !== undefined && styles.length > 0) {
				const indent = canvas.text.indentOf(canvas.outermost(block));

				canvas.text.after(block, styles.map((line) => `${indent}${line}`).join(canvas.text.eol));
			}

			boxes = [...boxes, id];

			const size = layoutOf(text.source).sizes.get(edit.id);

			if (edit.at !== undefined) {
				added.set(id, edit.at);

				if (size !== undefined) {
					sizes.set(id, size);
				}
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
			rekey = renumbered(
				canvas,
				new Set(
					model.arrows.filter((each) => each.from === edit.id || each.to === edit.id).map(pairOf),
				),
			).rekey;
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

		case "rename-group": {
			const group = canvas.groupOf(edit.id);

			renameGroup(canvas, edit.id, edit.name);
			says = `renamed group ${said(group.name || edit.id)} to ${said(edit.name)}`;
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

			// Architecture writes an edge's sides in its source; every other type, in the layout.
			if (canvas.type === "architecture") {
				const joins = edit.arrow.sides ?? edit.sides;

				connect(
					canvas,
					joins === undefined ? { ...edit.arrow, nth } : { ...edit.arrow, sides: joins, nth },
				);
			} else {
				connect(canvas, { ...edit.arrow, nth });

				if (edit.sides !== undefined) {
					sides.set(sidesKey({ ...edit.arrow, nth }), edit.sides);
				}
			}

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

			const keyed = renumbered(canvas, new Set([pairOf(arrow), pairOf(edit)]), {
				ref: edit.arrow,
				from: edit.from,
				to: edit.to,
			});

			rekey = keyed.rekey;

			if (edit.sides !== undefined && keyed.moved !== undefined && canvas.type !== "architecture") {
				sides.set(keyed.moved, edit.sides);
			}

			says = `moved the arrow from ${said(nameOf(model, arrow.from))} to join ${said(nameOf(model, edit.from))} to ${said(nameOf(model, edit.to))}`;
			break;
		}

		case "relabel-arrow":
			relabelArrow(canvas, edit.arrow, edit.label);
			says = `relabelled the arrow from ${said(nameOf(model, edit.arrow.from))} to ${said(nameOf(model, edit.arrow.to))}`;
			break;
		case "delete-arrow":
			deleteArrow(canvas, edit.arrow);
			rekey = renumbered(canvas, new Set([pairOf(edit.arrow)])).rekey;
			says = `deleted the arrow from ${said(nameOf(model, edit.arrow.from))} to ${said(nameOf(model, edit.arrow.to))}`;
			break;
		case "edit-lines":
			editLines(canvas, edit.id, edit.lines);
			says = `changed the lines of ${said(canvas.box(edit.id).name)}`;
			break;
	}

	restyleLinks(canvas);
	placeEdits(text, boxes, drawn, added, { sizes, sides, rekey });

	return { says, move: false };
};

const nameOf = (model: CanvasModel, id: string): string =>
	model.boxes.find((box) => box.id === id)?.name ?? id;
