import { ChangeSet } from "@codemirror/state";
import type { Change, DiagramPosition } from "@loopbacktools/client";
import type { Types } from "effect";
import { read } from "../mermaid.ts";
import type { Arrow, Box, CanvasModel, Side } from "../model.ts";
import { applyChanges, patch } from "../patch.ts";
import type { CanvasEdit, NewArrow, NewBox } from "../patch.ts";
import type { Who } from "../room.ts";
import { statementMap, statementsOf } from "../statements.ts";
import type { Part, StatementMap } from "../statements.ts";
import { diffOf } from "../working.ts";
import type { Author } from "../working.ts";
import type { Placed, Rect } from "./layout.ts";
import { OFFERED, outlineOf, writtenOutline } from "./outlines.ts";
import type { Outline } from "./outlines.ts";

/**
 * What the canvas makes of the person's moves (spec §7.3): each one an edit of U6's `patch`, or a
 * few made in turn and sent as one change, so that one move is one step of the history (§4.7). The
 * rest is what the canvas reads off the diagram to make them: the type's plain arrow, a new box,
 * the group a box is dropped in, the boxes a frame holds, and what the person changed since the
 * agent sent it.
 */

/** What the canvas says of an edit it can't make while the source doesn't parse. */
export const HELD = "Fix the source to edit the drawing";

/** The arrow the person draws, by type (spec §7.3): every other kind is changed in the source. */
const PLAIN = new Map([
	["flowchart-v2", "arrow_point"],
	["flowchart-elk", "arrow_point"],
	["swimlane", "arrow_point"],
	["classDiagram", "-->"],
	["stateDiagram", "transition"],
	["er", "||--o{"],
	["c4", "rel"],
	["architecture", "--"],
]);

/**
 * A type's plain arrow from `from` to `to`: flowchart and class `-->`, state `-->`, er `||--o{`, c4
 * `Rel`, and architecture an edge between the sides of the handles used (`sides`), the facing ones
 * where none were.
 */
export const plainArrow = (
	type: string,
	from: string,
	to: string,
	sides?: { readonly from: Side; readonly to: Side },
): NewArrow => {
	const arrow = { from, to, stroke: "normal", kind: PLAIN.get(type) ?? "arrow_point" } as const;

	return type === "architecture" ? { ...arrow, sides: sides ?? { from: "R", to: "L" } } : arrow;
};

/** The types whose boxes are flowchart nodes, in Mermaid's outlines. */
const FLOWCHARTS = new Set(["flowchart-v2", "flowchart-elk", "swimlane"]);

/** A plain box's outline, by type, as Mermaid reads the one its writer prints. */
const OUTLINES = new Map([
	["flowchart-v2", "squareRect"],
	["flowchart-elk", "squareRect"],
	["swimlane", "squareRect"],
	["classDiagram", "classBox"],
	["stateDiagram", "rect"],
	["er", "erBox"],
	["architecture", "service"],
]);

/**
 * A c4 element's kind for a new one: the kind most of the diagram's own elements are (a person
 * aside), so a new box in a container diagram is a container; a system where there is none.
 */
const c4Kind = (model: CanvasModel): string => {
	const counted = new Map<string, number>();

	for (const box of model.boxes) {
		if (box.external !== true && box.kind !== undefined && box.kind !== "person") {
			counted.set(box.kind, (counted.get(box.kind) ?? 0) + 1);
		}
	}

	return [...counted].toSorted(([, a], [, b]) => b - a).at(0)?.[0] ?? "system";
};

/**
 * What a new box of a diagram shows, the group it is put in, and its outline: in a flowchart the one
 * the Add tool chose (`chosen`), written as its writer prints it, else the type's own plain box.
 */
export const newBox = (
	model: CanvasModel,
	words: { readonly name: string; readonly second?: string | undefined },
	group: string | undefined,
	chosen?: Outline,
): NewBox => {
	const c4 = model.type === "c4" ? c4Kind(model) : undefined;
	const flowchart = FLOWCHARTS.has(model.type) && chosen !== undefined;

	const outline = flowchart
		? writtenOutline(chosen)
		: (c4 ?? OUTLINES.get(model.type) ?? "squareRect");

	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
	const box: Types.Mutable<NewBox> = { name: words.name, lines: [], shape: outline };

	if (words.second !== undefined && words.second !== "") {
		box.second = words.second;
	}

	if (c4 !== undefined) {
		box.kind = c4;
	}

	if (group !== undefined) {
		box.group = group;
	}

	return box;
};

/**
 * A field of a part's editor: what it holds, its label, and whether it holds a line each. An
 * outline's holds an outline's short name, picked from its `choices`.
 */
export interface Field {
	readonly key: "name" | "second" | "lines" | "label" | "outline";
	readonly label: string;
	readonly value: string;
	readonly many: boolean;
	readonly choices?: ReadonlyArray<Outline>;
}

/**
 * A flowchart box's outline field: the outlines the canvas offers, the box's own chosen, and kept
 * among them where it is one the canvas doesn't offer, so saving never changes it unasked. None for
 * a box whose outline is no flowchart shape (an image).
 */
const outlineField = (written: string): Field | undefined => {
	const own = outlineOf(written);

	if (own === undefined) {
		return undefined;
	}

	return {
		key: "outline",
		label: "Outline",
		value: own.id,
		many: false,
		choices: own.offered ? OFFERED : [...OFFERED, own],
	};
};

/** What each type's lines are called in its editor. */
const LINES = new Map([
	["classDiagram", "Members"],
	["stateDiagram", "Description"],
	["er", "Attributes"],
	["c4", "Technology"],
]);

/**
 * A box's editor's fields, by type (spec §7.3, what a box shows): its name; a flowchart's second
 * line, or a c4 element's description; the lines a class, a state, an entity or a c4 element has, a
 * line each; and a flowchart box's outline. A new box has its name and second line only: the Add
 * tool chose its outline.
 */
export const boxFields = (
	type: string,
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
	box: Pick<Box, "name" | "second" | "lines"> & { readonly shape?: string },
	fresh: boolean,
): ReadonlyArray<Field> => {
	const fields: Array<Field> = [{ key: "name", label: "Name", value: box.name, many: false }];

	if (FLOWCHARTS.has(type) || type === "c4") {
		fields.push({
			key: "second",
			label: type === "c4" ? "Description" : "Second line",
			value: box.second ?? "",
			many: false,
		});
	}

	const lines = LINES.get(type);

	if (!fresh && lines !== undefined) {
		fields.push({ key: "lines", label: lines, value: box.lines.join("\n"), many: type !== "c4" });
	}

	const outline =
		fresh || !FLOWCHARTS.has(type) || box.shape === undefined ? undefined : outlineField(box.shape);

	if (outline !== undefined) {
		fields.push(outline);
	}

	return fields;
};

/** What an editor's fields hold once the person saves them. */
export type Values = Readonly<Partial<Record<Field["key"], string>>>;

/** A value's lines, without the blank ones. */
const linesOf = (value: string): Array<string> =>
	value
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line !== "");

/** What the canvas's model gives a step: the source as it is, its model and its statement map. */
export interface Now {
	readonly source: string;
	readonly model: CanvasModel;
	readonly map: StatementMap;
}

/** One edit of a move, made on the source as the steps before it left it. */
export type Step = (now: Now) => CanvasEdit;

/**
 * The steps that save a box's editor: its name and second line renamed where either changed, then
 * its lines where they changed, then its outline where another was picked. None where nothing did.
 */
export const boxSteps = (id: string, box: Box, values: Values): Array<Step> => {
	const steps: Array<Step> = [];
	const name = (values.name ?? box.name).trim();
	const second = values.second === undefined ? box.second : values.second.trim() || undefined;

	if (name !== box.name || second !== box.second) {
		steps.push(({ model }) =>
			second === undefined
				? { kind: "rename-box", model, id, name }
				: { kind: "rename-box", model, id, name, second },
		);
	}

	if (values.lines !== undefined) {
		const lines = linesOf(values.lines);

		if (lines.join("\n") !== box.lines.join("\n")) {
			steps.push(({ model }) => ({ kind: "edit-lines", model, id, lines }));
		}
	}

	const outline = values.outline;

	if (outline !== undefined && outline !== outlineOf(box.shape)?.id) {
		steps.push(({ model }) => ({ kind: "reshape-box", model, id, outline }));
	}

	return steps;
};

/** What a move made: its change to the source and what it says, or why it can't be made. */
export type Made =
	| { readonly changes: ReadonlyArray<Change>; readonly says: string; readonly move: boolean }
	| { readonly refused: string };

/**
 * Changes made one after another, each on the source the ones before it left, as one change to
 * `source`: offsets into it, sorted, not overlapping.
 */
export const composeChanges = (
	source: string,
	sets: ReadonlyArray<ReadonlyArray<Change>>,
): Array<Change> => {
	const [only, ...rest] = sets;

	if (only === undefined) {
		return [];
	}

	if (rest.length === 0) {
		return [...only];
	}

	let composed = ChangeSet.empty(source.length);
	let text = source;

	for (const changes of sets) {
		const next = ChangeSet.of(
			changes.map(({ from, to, insert }) => ({ from, to, insert })),
			text.length,
			"\n",
		);

		composed = composed.compose(next);
		text = applyChanges(text, changes);
	}

	const made: Array<Change> = [];

	composed.iterChanges((from, to, _fromB, _toB, inserted) => {
		made.push({ from, to, insert: inserted.toString() });
	});

	return made;
};

/**
 * A move as one change to `source`: each step made in turn by `patch`, on the source, the model and
 * the statement map the steps before it left, with the boxes `drawn` where they are now; what it
 * says is its first step's. The first step a patch refuses refuses the whole.
 */
export const patchSteps = async (
	source: string,
	steps: ReadonlyArray<Step>,
	drawn: ReadonlyMap<string, DiagramPosition>,
): Promise<Made> => {
	let current = source;
	const sets: Array<ReadonlyArray<Change>> = [];
	let says: string | undefined;
	let move = true;

	for (const step of steps) {
		const answer = await read(current);

		if (!answer.ok || answer.value.family !== "canvas") {
			return { refused: HELD };
		}

		const map = await statementMap(current, answer.type);
		const patched = patch(current, map, step({ source: current, model: answer.value, map }), drawn);

		if ("refused" in patched) {
			return patched;
		}

		sets.push(patched.changes);
		says ??= patched.says;
		move &&= patched.move;
		current = applyChanges(current, patched.changes);
	}

	return { changes: composeChanges(source, sets), says: says ?? "", move };
};

/** An edit's phrase as the live region says it: "Added box Alert on-call". */
export const spoken = (says: string): string =>
	says === "" ? says : `${says.charAt(0).toUpperCase()}${says.slice(1)}`;

/** What someone changed of a part since the agent sent it: added it, or changed its words. */
export type Mark = "added" | "changed";

/** A part's mark, and who made the last change to its statements, as the canvas draws it. */
export interface Marked {
	readonly how: Mark;
	readonly who: Who;
}

export interface Marks {
	/** Each box by its id. */
	readonly boxes: ReadonlyMap<string, Marked>;
	/** Each arrow by `arrowKey`. */
	readonly arrows: ReadonlyMap<string, Marked>;
}

export const NO_MARKS: Marks = { boxes: new Map(), arrows: new Map() };

const ME: Who = { kind: "me" };

/** An arrow by its ends and its place among those between them. */
export const arrowKey = (arrow: Pick<Arrow, "from" | "to" | "nth">): string =>
	JSON.stringify([arrow.from, arrow.to, arrow.nth]);

/**
 * What changed of a diagram since the agent sent it (`sent`): each box and arrow added, and each
 * whose words changed, a box's name, second line or lines, an arrow's label. Each is the person's
 * until `attributed` says whose it is.
 */
export const marksOf = (sent: CanvasModel | undefined, now: CanvasModel): Marks => {
	if (sent === undefined) {
		return NO_MARKS;
	}

	const boxes = new Map(sent.boxes.map((box) => [box.id, box]));
	const arrows = new Map(sent.arrows.map((arrow) => [arrowKey(arrow), arrow]));
	const marked = { boxes: new Map<string, Marked>(), arrows: new Map<string, Marked>() };

	for (const box of now.boxes) {
		const was = boxes.get(box.id);

		if (was === undefined) {
			marked.boxes.set(box.id, { how: "added", who: ME });
		} else if (
			was.name !== box.name ||
			was.second !== box.second ||
			was.lines.join("\n") !== box.lines.join("\n")
		) {
			marked.boxes.set(box.id, { how: "changed", who: ME });
		}
	}

	for (const arrow of now.arrows) {
		const was = arrows.get(arrowKey(arrow));

		if (was === undefined) {
			marked.arrows.set(arrowKey(arrow), { how: "added", who: ME });
		} else if (was.label !== arrow.label) {
			marked.arrows.set(arrowKey(arrow), { how: "changed", who: ME });
		}
	}

	return marked;
};

/** Who changed what of a source: the working document's runs, as offsets into it. */
export type Runs = ReadonlyArray<{
	readonly from: number;
	readonly to: number;
	readonly author: Author;
}>;

/** Where several changed a part, another's shows before the person's own (spec §7.9). */
const RANK: Readonly<Record<Author["kind"], number>> = { me: 0, unknown: 1, peer: 2 };

/**
 * The working document's runs as offsets into the source drawn: the same where it is the working
 * source; mapped back to it while typing is drawn only after its pause. A run typing since has taken
 * away goes.
 */
export const runsIn = (runs: Runs, live: string, drawn: string): Runs => {
	if (live === drawn) {
		return runs;
	}

	const back = diffOf(live, drawn);

	return runs.flatMap((run) => {
		const from = back.mapPos(run.from, 1);
		const to = back.mapPos(run.to, -1);

		return from < to ? [{ ...run, from, to }] : [];
	});
};

/** What joins boxes: a statement of one names its ends too, which are not its own. */
const joins = (part: Part): boolean => part.kind === "arrow";

/**
 * Each mark by who made the last change to its part's statements (spec §11.6): a box's own (those
 * that join nothing, else the first that names it), an arrow's. Who that was is the room's to say
 * (`who`); a mark none of whose statements a run covers stays as it was.
 */
export const attributed = (
	marks: Marks,
	model: CanvasModel,
	map: StatementMap | undefined,
	runs: Runs,
	who: (author: Author) => Who,
): Marks => {
	if (map === undefined || runs.length === 0) {
		return marks;
	}

	const authorOf = (part: Part): Author | undefined => {
		const all = statementsOf(map, part);
		const own = joins(part) ? all : all.filter((each) => !each.declares.some(joins));
		let found: Author | undefined;

		for (const statement of own.length > 0 ? own : all.slice(0, 1)) {
			for (const run of runs) {
				if (
					run.from < statement.to &&
					run.to > statement.from &&
					(found === undefined || RANK[run.author.kind] > RANK[found.kind])
				) {
					found = run.author;
				}
			}
		}

		return found;
	};

	const by = (mark: Marked, part: Part): Marked => {
		const author = authorOf(part);

		return author === undefined ? mark : { how: mark.how, who: who(author) };
	};

	return {
		boxes: new Map(
			[...marks.boxes].map(([id, mark]) => [id, by(mark, { kind: "box", id })] as const),
		),
		arrows: new Map(
			model.arrows.flatMap((arrow) => {
				const key = arrowKey(arrow);
				const mark = marks.arrows.get(key);
				const part: Part = { kind: "arrow", from: arrow.from, to: arrow.to, nth: arrow.nth };

				return mark === undefined ? [] : [[key, by(mark, part)] as const];
			}),
		),
	};
};

const holds = (rect: Rect, point: { readonly x: number; readonly y: number }): boolean =>
	point.x >= rect.x &&
	point.x <= rect.x + rect.width &&
	point.y >= rect.y &&
	point.y <= rect.y + rect.height;

/** The middle of a rectangle. */
export const middleOf = (rect: Rect) => ({
	x: rect.x + rect.width / 2,
	y: rect.y + rect.height / 2,
});

/** The group whose frame holds `point`, the innermost where frames nest, or undefined for none. */
export const groupAt = (
	model: CanvasModel,
	placed: Placed,
	point: { readonly x: number; readonly y: number },
): string | undefined => {
	let found: { readonly id: string; readonly area: number } | undefined;

	for (const group of model.groups) {
		const frame = placed.groups.get(group.id);

		if (frame !== undefined && holds(frame, point)) {
			const area = frame.width * frame.height;

			if (found === undefined || area < found.area) {
				found = { id: group.id, area };
			}
		}
	}

	return found?.id;
};

/** The boxes a frame drawn on the canvas holds whole, in the model's order. */
export const framed = (model: CanvasModel, placed: Placed, frame: Rect): Array<string> =>
	model.boxes.flatMap((box) => {
		const rect = placed.boxes.get(box.id);

		return rect !== undefined &&
			holds(frame, rect) &&
			holds(frame, { x: rect.x + rect.width, y: rect.y + rect.height })
			? [box.id]
			: [];
	});

/** Every group within `id`, and it, the innermost first. */
export const groupsWithin = (model: CanvasModel, id: string): Array<string> => {
	const inner = model.groups.filter((group) => group.parent === id);

	return [...inner.flatMap((group) => groupsWithin(model, group.id)), id];
};

/** The steps that take a group away with what it holds: its groups undone, then its boxes deleted. */
export const deleteGroupSteps = (model: CanvasModel, id: string): Array<Step> => {
	const groups = groupsWithin(model, id);
	const within = new Set(groups);
	const boxes = model.boxes.filter((box) => box.group !== undefined && within.has(box.group));

	return [
		...groups.map((group): Step => ({ model: now }) => ({
			kind: "ungroup",
			model: now,
			id: group,
		})),
		...boxes.map((box): Step => ({ model: now }) => ({
			kind: "delete-box",
			model: now,
			id: box.id,
		})),
	];
};
