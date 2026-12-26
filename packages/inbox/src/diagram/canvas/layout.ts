import type { DiagramPosition } from "@loopbacktools/client";
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk.bundled.js";
import type { Arrow, Box, CanvasModel } from "../model.ts";
import { tileOf } from "./icons.ts";
import { labelSize, wordsOf, wrapped } from "./label.ts";
import { freeSpot, middleOf, NO_SIDES, runsOf } from "./lines.ts";
import type { KeptSides } from "./lines.ts";
import { labelInset, lookOf, outlineOf } from "./outlines.ts";
import type { Outline } from "./outlines.ts";
import { TITLE_LINE, titleLines } from "./title.ts";

/**
 * Where each box of a box-and-arrow diagram is drawn (spec §4.6, §7.3), in canvas pixels, absolute:
 * as the source's `positions` say where they say it, and otherwise laid out here. With no box
 * positioned, ELK lays the diagram out, as Mermaid's own layout would; with some, those stay where
 * they are and each other box goes beside the box it is joined to, so a box the agent adds lands
 * by its neighbours and nothing the person placed moves.
 */

/** A box's top left and size. */
export interface Rect {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

/** A state diagram's start or end (`[*]`), drawn as a dot at the state its arrow joins. */
export interface End {
	/** The React Flow node's id: the arrow's place among the model's arrows. */
	readonly id: string;
	/** The arrow's index in the model. */
	readonly arrow: number;
	readonly kind: "start" | "end";
	readonly rect: Rect;
	/** The group the state it joins is drawn in. */
	readonly group?: string;
}

/**
 * Where everything is drawn: each box by its id, each group's frame by its id, the starts and ends, and
 * each arrow's label by the arrow's index in the model.
 */
export interface Placed {
	readonly boxes: ReadonlyMap<string, Rect>;
	readonly groups: ReadonlyMap<string, Rect>;
	readonly ends: ReadonlyArray<End>;
	readonly labels: ReadonlyMap<number, Rect>;
}

/** The part of ELK the canvas uses. */
export interface Elk {
	readonly layout: (graph: ElkNode) => Promise<ElkNode>;
}

/** Spec §4.6 and §7.3's distances, in canvas pixels. */
export const SPACING = {
	/** Between two boxes ELK sets side by side. */
	boxes: 40,
	/** Between ELK's layers. */
	layers: 70,
	/** How far beside the box it is joined to a box without a position goes, along the direction. */
	on: 260,
	/** How far it steps across from there until it overlaps nothing. */
	across: 88,
	/** Round a group's boxes, and at its top for its label, on one line. */
	frame: 24,
	label: 40,
	/** Below the diagram, for a row of boxes joined to nothing. */
	row: 70,
} as const;

/**
 * What a box shows: the outline it is drawn in, then top to bottom its name, a second line, and a
 * line each.
 */
export interface Rows {
	/**
	 * A flowchart box's outline, which the canvas draws as Mermaid does (`outlines.ts`); undefined for
	 * one it doesn't offer and for every box of another type, drawn as the board's box.
	 */
	readonly outline: Outline | undefined;
	readonly name: string;
	readonly second: string | undefined;
	readonly lines: ReadonlyArray<string>;
}

/** The types whose boxes are flowchart nodes, drawn in Mermaid's outlines. */
const FLOWCHARTS = new Set(["flowchart-v2", "flowchart-elk", "swimlane"]);

/** A box's outline as the canvas draws it: a flowchart's where it is one the canvas offers. */
const drawnOutline = (type: string, box: Box): Outline | undefined => {
	const outline = FLOWCHARTS.has(type) ? outlineOf(box.shape) : undefined;

	return outline?.offered === true ? outline : undefined;
};

/** A label's line breaks as Mermaid reads them, which a second line shows as spaces. */
const BREAK = /<br\s*\/?>/gi;

/**
 * What a box of a diagram of `type` shows: a class its annotation (`interface`) under its name and
 * its members after; a c4 element its description, then its technology; the rest their second line
 * and lines.
 */
export const rowsOf = (type: string, box: Box): Rows => {
	const second = type === "classDiagram" ? box.kind : box.second;

	return {
		outline: drawnOutline(type, box),
		name: box.name,
		second: second === undefined || second === "" ? undefined : second.replaceAll(BREAK, " "),
		lines: box.lines,
	};
};

/** How big a box is drawn. */
export interface Size {
	readonly width: number;
	readonly height: number;
}

/** The sizes the source's layout block stores, each box's by its id. */
export type Sizes = ReadonlyMap<string, Size>;

const NO_SIZES: Sizes = new Map();

/** How many lines a group's label takes in a frame of a width. */
export type LabelLines = (name: string, width: number) => number;

/** The lines of each group's label, by the group's id: one where it isn't there. */
type Labels = ReadonlyMap<string, number>;

const ONE_LINE: Labels = new Map();

/** How large each arrow's label is drawn, by the arrow's index in the model: none for one without. */
type Pills = ReadonlyMap<number, Size>;

const pillsOf = (model: CanvasModel): Pills =>
	new Map(
		model.arrows.flatMap(({ label, kind }, index) =>
			label === undefined || kind === "invisible" ? [] : [[index, labelSize(label)] as const],
		),
	);

/** The room at a group's top for a label of so many lines. */
const labelHigh = (lines: number): number => SPACING.label + TITLE_LINE * (lines - 1);

/** A box's sizes (spec §7.3, §7.9): 200 wide, its words 20 a line, 12 above and below them. */
const BOX = { width: 200, least: 64, line: 20, tile: 32, beside: 12, gap: 8 } as const;

/**
 * How wide a letter of a box's words is reckoned, in pixels: its name's at 15px and 600, the rest at
 * 14px. Generous, as they are reckoned without a browser's layout, so a box is tall enough for its
 * words in any face it is drawn in.
 */
const LETTER = { name: 9, rest: 8 } as const;

/** An architecture junction: a point arrows meet at. */
const JUNCTION = 24;

/** A start or an end's dot. */
const END = 20;

const isJunction = (box: Box): boolean => box.shape === "junction";

/** What of a box's size its words decide. */
interface Needs {
	/** How tall its words are at a width. */
	readonly height: (width: number) => number;
	/** How wide its longest word is, beside its tile where it has one: at that width, none breaks. */
	readonly longest: number;
}

/**
 * What a box's words need: its name and second line beside its tile, if it has one, as tall as the
 * tile at least; its lines under them, 8 below. Each wraps to as many lines as it takes.
 */
const needsOf = (type: string, box: Box): Needs => {
	const rows = rowsOf(type, box);
	const tiled = tileOf(type, box) !== undefined;
	const beside = tiled ? BOX.tile + BOX.beside : 0;
	const name = wordsOf(rows.name);
	const second = rows.second === undefined ? undefined : wordsOf(rows.second);
	const lines = rows.lines.map(wordsOf);

	return {
		height: (width) => {
			const words =
				BOX.line *
				(wrapped(name, width - beside, LETTER.name) +
					(second === undefined ? 0 : wrapped(second, width - beside, LETTER.rest)));

			return lines.reduce(
				(sum, line) => sum + BOX.line * wrapped(line, width, LETTER.rest),
				(tiled ? Math.max(BOX.tile, words) : words) + (lines.length === 0 ? 0 : BOX.gap),
			);
		},
		longest: lines.reduce(
			(most, line) => Math.max(most, line.longest * LETTER.rest),
			beside + Math.max(name.longest * LETTER.name, (second?.longest ?? 0) * LETTER.rest),
		),
	};
};

/**
 * How wide a box grows for a word too long for it, and by how much at a time: past it, the word breaks.
 * It grows so too where its words would make it `tall`; at its widest it is as tall as they need.
 */
const GROWN = { widest: 480, by: 8, tall: 4000 } as const;

/**
 * The least height, 64 or more, that a box's words fit at one width, `short` saying by how much they
 * don't. A box one pixel taller has at most one more inside, and is never wider there, so its words
 * never need less: it can be made taller by all it is short of at once, and passes no height that fits.
 */
const heightAt = (short: (height: number) => number): number => {
	let height: number = BOX.least;

	for (let by = short(height); by > 0; by = short(height)) {
		height += Math.ceil(by);
	}

	return height;
};

/** The least square, 64 or more, that `fits`: one larger than a square that fits does too. */
const squareOf = (fits: (side: number) => boolean): Size => {
	let most: number = BOX.least;

	while (!fits(most)) {
		most *= 2;
	}

	let least = most === BOX.least ? most : most / 2 + 1;

	while (least < most) {
		const middle = Math.floor((least + most) / 2);

		if (fits(middle)) {
			most = middle;
		} else {
			least = middle + 1;
		}
	}

	return { width: most, height: most };
};

/**
 * A box's size. One the source stores (`stored`, once the person resized it) is kept, its words
 * wrapping inside it. Otherwise it is 200 wide, or as wide as its longest word needs (`needsOf`) or
 * as keeps it from being very tall (`GROWN`), and as tall as its words need where its outline puts
 * them (`labelInset`), at least 64: a diamond's words sit in its middle half, so a diamond grows for
 * the same words. A circle and a triangle stay square, as wide as tall; a state's dot, an hourglass
 * and a bolt are drawn at the size Mermaid draws them, with no words.
 */
export const sizeOf = (type: string, box: Box, stored?: Size): Size => {
	if (stored !== undefined) {
		return { width: stored.width, height: stored.height };
	}

	if (isJunction(box)) {
		return { width: JUNCTION, height: JUNCTION };
	}

	const { outline } = rowsOf(type, box);
	const look = lookOf(outline);

	if (look.fixed !== undefined) {
		return look.fixed;
	}

	const needs = needsOf(type, box);

	/** Whether the label is wide enough that no word of it breaks. */
	const whole = (width: number, height: number): boolean =>
		labelInset(outline, width, height).width >= needs.longest;

	/** How much taller the label's room would have to be for its words: 0 or less where they fit. */
	const short = (width: number, height: number): number => {
		const inset = labelInset(outline, width, height);

		return needs.height(inset.width) - inset.height;
	};

	if (look.square) {
		return squareOf(
			(side) => short(side, side) <= 0 && (whole(side, side) || side >= GROWN.widest),
		);
	}

	for (let width: number = BOX.width; ; width += GROWN.by) {
		// The last width there is takes the words as they are: one that long breaks.
		const last = width + GROWN.by > GROWN.widest;

		// A taller box is never wider inside, so where a word breaks in the least one, it breaks in all;
		// and none is as wide inside as out, so where its words are too tall for that, they are in it.
		if (last || (whole(width, BOX.least) && needs.height(width) < GROWN.tall)) {
			const height = heightAt((side) => short(width, side));

			if (last || (height < GROWN.tall && whole(width, height))) {
				return { width, height };
			}
		}
	}
};

/** A start or an end (`[*]`), as a state diagram's arrow names it. */
export const TERMINAL = "[*]";

/** ELK's names for the source's directions. */
const DIRECTIONS: Readonly<Record<CanvasModel["direction"], string>> = {
	LR: "RIGHT",
	TD: "DOWN",
	RL: "LEFT",
	BT: "UP",
};

/** The React Flow and ELK ids of a box and a group: apart, so a box and a group may share a name. */
export const boxNode = (id: string): string => `box:${id}`;
export const groupNode = (id: string): string => `group:${id}`;

/** What ELK lays out with, at every level of the diagram. */
const optionsOf = (model: CanvasModel) => ({
	"elk.algorithm": "layered",
	"elk.direction": DIRECTIONS[model.direction],
	"elk.spacing.nodeNode": String(SPACING.boxes),
	"elk.layered.spacing.nodeNodeBetweenLayers": String(SPACING.layers),
});

/** Each group's parent, and each id's group, to walk a diagram's nesting. */
const nesting = (model: CanvasModel) => {
	const parents = new Map(model.groups.map((group) => [group.id, group.parent]));

	/** The groups `group` is in, itself first, out to the outermost. */
	const chain = (group: string | undefined): Array<string> => {
		const found: Array<string> = [];

		for (let at = group; at !== undefined && !found.includes(at); at = parents.get(at)) {
			found.push(at);
		}

		return found;
	};

	return { parents, chain };
};

/**
 * The graph ELK lays a diagram out from (spec §4.6): layered, in the source's direction, 40 between
 * boxes and 70 between layers; each group a compound node with 24 round its boxes and 40 at its top
 * for its label, and 20 for each line more of it (`labels`), laid out with the rest (`INCLUDE_CHILDREN`). Every arrow between two boxes or
 * groups is an edge, the invisible ones too, since they place what they join, and a label goes with
 * its arrow at the size it is drawn, so ELK leaves room for it beside the boxes rather than under
 * them; an arrow into the group a box is in is not, since ELK can't lay out an edge to what holds it.
 */
export const elkGraph = (
	model: CanvasModel,
	sizes: Sizes = NO_SIZES,
	labels: Labels = ONE_LINE,
	pills: Pills = pillsOf(model),
): ElkNode => {
	const options = optionsOf(model);
	const { chain } = nesting(model);
	const groups = new Set(model.groups.map((group) => group.id));
	const boxes = new Map(model.boxes.map((box) => [box.id, box]));

	const childrenOf = (parent: string | undefined): Array<ElkNode> => [
		...model.groups
			.filter((group) => group.parent === parent)
			.map((group) => ({
				id: groupNode(group.id),
				layoutOptions: {
					...options,
					"elk.padding": `[top=${labelHigh(labels.get(group.id) ?? 1)},left=${SPACING.frame},bottom=${SPACING.frame},right=${SPACING.frame}]`,
				},
				children: childrenOf(group.id),
			})),
		...model.boxes
			.filter((box) => box.group === parent)
			.map((box) => ({ id: boxNode(box.id), ...sizeOf(model.type, box, sizes.get(box.id)) })),
	];

	/** An arrow's end as ELK knows it, and the groups it is drawn in, itself among them for a group. */
	const endOf = (id: string) => {
		const box = boxes.get(id);

		if (box !== undefined) {
			return { node: boxNode(id), within: chain(box.group) };
		}

		return groups.has(id) ? { node: groupNode(id), within: chain(id) } : undefined;
	};

	const edges = model.arrows.flatMap((arrow, index): Array<ElkExtendedEdge> => {
		const from = endOf(arrow.from);
		const to = endOf(arrow.to);

		if (
			from === undefined ||
			to === undefined ||
			(arrow.to !== arrow.from &&
				(from.within.includes(arrow.to) || to.within.includes(arrow.from)))
		) {
			return [];
		}

		const edge: ElkExtendedEdge = { id: `e${index}`, sources: [from.node], targets: [to.node] };

		const pill = pills.get(index);

		if (arrow.label !== undefined && pill !== undefined) {
			edge.labels = [{ text: arrow.label, ...pill }];
		}

		return [edge];
	});

	return {
		id: "root",
		layoutOptions: { ...options, "elk.hierarchyHandling": "INCLUDE_CHILDREN" },
		children: childrenOf(undefined),
		edges,
	};
};

/** ELK, loaded the first time a canvas needs it, as Mermaid is: the inbox carries it only then. */
let elk: Promise<Elk> | undefined;

export const loadElk = (): Promise<Elk> => {
	if (elk === undefined) {
		const attempt = import("elkjs/lib/elk.bundled.js").then(({ default: ELK }): Elk => {
			const made = new ELK();

			return { layout: (graph) => made.layout(graph) };
		});

		elk = attempt;

		// A failed load is forgotten, so the next canvas tries again.
		attempt.catch(() => {
			if (elk === attempt) {
				elk = undefined;
			}
		});
	}

	return elk;
};

/** Each box ELK laid out, at its top left on the canvas, in whole pixels. */
const laidOut = async (
	model: CanvasModel,
	sizes: Sizes,
	labels: Labels,
	pills: Pills,
	load: () => Promise<Elk>,
): Promise<Map<string, Rect>> => {
	const graph = await (await load()).layout(elkGraph(model, sizes, labels, pills));
	const ids = new Map(model.boxes.map((box) => [boxNode(box.id), box]));
	const found = new Map<string, Rect>();

	// ELK places each node within the one that holds it.
	const walk = (node: ElkNode, left: number, top: number) => {
		const x = left + (node.x ?? 0);
		const y = top + (node.y ?? 0);
		const box = ids.get(node.id);

		if (box !== undefined) {
			found.set(box.id, {
				x: Math.round(x),
				y: Math.round(y),
				...sizeOf(model.type, box, sizes.get(box.id)),
			});
		}

		for (const child of node.children ?? []) {
			walk(child, x, y);
		}
	};

	for (const child of graph.children ?? []) {
		walk(child, 0, 0);
	}

	return new Map(
		model.boxes.flatMap((box) => {
			const rect = found.get(box.id);

			return rect === undefined ? [] : [[box.id, rect] as const];
		}),
	);
};

/** Layouts at most until each group has the room its label takes: the second is nearly always the last. */
const MOST_LAYOUTS = 4;

/**
 * The boxes ELK laid out, each group's label with the room it takes. How wide a group is, and so how
 * many lines its label goes over, is known once it is laid out: where one needs more, ELK does it again.
 */
const laidOutUnder = async (
	model: CanvasModel,
	sizes: Sizes,
	pills: Pills,
	load: () => Promise<Elk>,
	linesIn: LabelLines,
): Promise<Map<string, Rect>> => {
	const labels = new Map(model.groups.map((group) => [group.id, 1]));
	let boxes = await laidOut(model, sizes, labels, pills, load);

	for (let layouts = 1; layouts < MOST_LAYOUTS; layouts += 1) {
		const frames = framesOf(model, boxes, [], linesIn);

		const short = model.groups.filter((group) => {
			const frame = frames.get(group.id);
			const lines = frame === undefined ? 1 : linesIn(group.name, frame.width);

			if (lines <= (labels.get(group.id) ?? 1)) {
				return false;
			}

			labels.set(group.id, lines);

			return true;
		});

		if (short.length === 0) {
			break;
		}

		boxes = await laidOut(model, sizes, labels, pills, load);
	}

	return boxes;
};

const overlaps = (a: Rect, b: Rect): boolean =>
	a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** What holds all of `rects`, or nothing for none. */
const boundsOf = (rects: Iterable<Rect>): Rect | undefined => {
	let left = Infinity;
	let top = Infinity;
	let right = -Infinity;
	let bottom = -Infinity;

	for (const rect of rects) {
		left = Math.min(left, rect.x);
		top = Math.min(top, rect.y);
		right = Math.max(right, rect.x + rect.width);
		bottom = Math.max(bottom, rect.y + rect.height);
	}

	return left === Infinity
		? undefined
		: { x: left, y: top, width: right - left, height: bottom - top };
};

/**
 * Each group's frame (spec §7.3): what it holds, its boxes, its starts and ends and the frames of
 * the groups in it, plus 24 round them, and 40 at the top for its label or 20 more for each line more
 * it takes at that width. A group that holds nothing drawn has no frame.
 */
const framesOf = (
	model: CanvasModel,
	boxes: ReadonlyMap<string, Rect>,
	ends: ReadonlyArray<End>,
	linesIn: LabelLines,
): Map<string, Rect> => {
	const frames = new Map<string, Rect>();
	const names = new Map(model.groups.map((group) => [group.id, group.name]));
	const groupOf = new Map(model.boxes.map((box) => [box.id, box.group]));

	const frame = (id: string, seen: ReadonlySet<string>): Rect | undefined => {
		if (frames.has(id)) {
			return frames.get(id);
		}

		const within = new Set([...seen, id]);

		const held = boundsOf([
			...[...boxes].flatMap(([box, rect]) => (groupOf.get(box) === id ? [rect] : [])),
			...ends.flatMap((end) => (end.group === id ? [end.rect] : [])),
			...model.groups.flatMap((group) => {
				const inner =
					group.parent === id && !within.has(group.id) ? frame(group.id, within) : undefined;

				return inner === undefined ? [] : [inner];
			}),
		]);

		if (held === undefined) {
			return undefined;
		}

		const width = held.width + SPACING.frame * 2;
		const label = labelHigh(linesIn(names.get(id) ?? "", width));

		const framed = {
			x: held.x - SPACING.frame,
			y: held.y - label,
			width,
			height: held.height + label + SPACING.frame,
		};

		frames.set(id, framed);

		return framed;
	};

	for (const group of model.groups) {
		frame(group.id, new Set());
	}

	return frames;
};

/** A step along the source's direction, and one across it. */
const STEPS: Readonly<
	Record<
		CanvasModel["direction"],
		{ readonly on: DiagramPosition; readonly across: DiagramPosition }
	>
> = {
	LR: { on: { x: SPACING.on, y: 0 }, across: { x: 0, y: SPACING.across } },
	RL: { on: { x: -SPACING.on, y: 0 }, across: { x: 0, y: SPACING.across } },
	TD: { on: { x: 0, y: SPACING.on }, across: { x: SPACING.across, y: 0 } },
	BT: { on: { x: 0, y: -SPACING.on }, across: { x: SPACING.across, y: 0 } },
};

/**
 * `rect` moved across by whole steps of `by`, down or to the right, to the first place it overlaps
 * none of `taken`. From each one it overlaps it steps past that one's end at once, which it never
 * comes back to, so it is there within as many moves as `taken` holds, however large those are.
 */
const clearOf = (rect: Rect, by: DiagramPosition, taken: ReadonlyArray<Rect>): Rect => {
	const { width, height } = rect;
	let { x, y } = rect;

	for (;;) {
		const at = { x, y, width, height };
		const over = taken.find((other) => overlaps(at, other));

		if (over === undefined) {
			return at;
		}

		const steps =
			by.x > 0
				? Math.ceil((over.x + over.width - x) / by.x)
				: Math.ceil((over.y + over.height - y) / by.y);

		x += by.x * steps;
		y += by.y * steps;
	}
};

/**
 * Boxes placed around those the source positions (spec §4.6): each box without a position goes 260
 * on, along the source's direction, from the first box its arrows join it to that has one (in the
 * arrows' order), then steps 88 across until it overlaps no box, nor the frame of a group it isn't
 * in. A box placed so counts as positioned for those after it. A box joined to no box that has a
 * place goes in a row under the diagram, 40 apart.
 */
const beside = (
	model: CanvasModel,
	kept: ReadonlyMap<string, DiagramPosition>,
	stored: Sizes,
	linesIn: LabelLines,
): Map<string, Rect> => {
	const placed = new Map<string, Rect>();

	const sizes = new Map(
		model.boxes.map((box) => [box.id, sizeOf(model.type, box, stored.get(box.id))]),
	);

	const { chain } = nesting(model);
	const steps = STEPS[model.direction];

	for (const box of model.boxes) {
		const at = kept.get(box.id);

		if (at !== undefined) {
			placed.set(box.id, { ...at, ...(sizes.get(box.id) ?? sizeOf(model.type, box)) });
		}
	}

	/** What `box` may not overlap: each placed box, and the frame of each group it isn't in. */
	const takenFor = (box: Box): Array<Rect> => {
		const own = new Set(chain(box.group));
		const frames = framesOf(model, placed, [], linesIn);

		return [
			...placed.values(),
			...[...frames].flatMap(([group, frame]) => (own.has(group) ? [] : [frame])),
		];
	};

	/** Where `box` goes beside the first placed box it is joined to, or nowhere yet. */
	const besideOne = (box: Box): Rect | undefined => {
		const size = sizes.get(box.id) ?? sizeOf(model.type, box);

		const anchor = model.arrows
			.map((arrow) =>
				arrow.from === box.id && arrow.to !== box.id
					? placed.get(arrow.to)
					: arrow.to === box.id && arrow.from !== box.id
						? placed.get(arrow.from)
						: undefined,
			)
			.find((rect) => rect !== undefined);

		if (anchor === undefined) {
			return undefined;
		}

		return clearOf(
			{ x: anchor.x + steps.on.x, y: anchor.y + steps.on.y, ...size },
			steps.across,
			takenFor(box),
		);
	};

	let waiting = model.boxes.filter((box) => !placed.has(box.id));

	for (let changed = true; changed;) {
		changed = false;

		waiting = waiting.filter((box) => {
			const rect = besideOne(box);

			if (rect === undefined) {
				return true;
			}

			placed.set(box.id, rect);
			changed = true;

			return false;
		});
	}

	if (waiting.length > 0) {
		const diagram = boundsOf([
			...placed.values(),
			...framesOf(model, placed, [], linesIn).values(),
		]);

		let x = diagram?.x ?? 0;
		const y = diagram === undefined ? 0 : diagram.y + diagram.height + SPACING.row;

		for (const box of waiting) {
			const size = sizes.get(box.id) ?? sizeOf(model.type, box);

			placed.set(box.id, { x, y, ...size });
			x += size.width + SPACING.boxes;
		}
	}

	return new Map(
		model.boxes.flatMap((box) => {
			const rect = placed.get(box.id);

			return rect === undefined ? [] : [[box.id, rect] as const];
		}),
	);
};

/**
 * A state diagram's starts and ends (`[*]`), each a dot beside the state its arrow joins: a start
 * before it along the direction, an end after it, 40 from it, stepping across until it overlaps
 * nothing. They have no line in `positions`, so they are placed here wherever the boxes are.
 */
const endsOf = (
	model: CanvasModel,
	boxes: ReadonlyMap<string, Rect>,
	frames: ReadonlyMap<string, Rect>,
): Array<End> => {
	const groups = new Map(model.groups.map((group) => [group.id, group]));
	const groupOf = new Map(model.boxes.map((box) => [box.id, box.group]));
	const ends: Array<End> = [];
	const steps = STEPS[model.direction];

	const along = (kind: End["kind"], rect: Rect): DiagramPosition => {
		const gap = SPACING.boxes;
		const middle = { x: rect.x + (rect.width - END) / 2, y: rect.y + (rect.height - END) / 2 };
		// A start goes before the state, against the direction; an end after it.
		const before = kind === "start";

		switch (model.direction) {
			case "LR":
				return { x: before ? rect.x - gap - END : rect.x + rect.width + gap, y: middle.y };
			case "RL":
				return { x: before ? rect.x + rect.width + gap : rect.x - gap - END, y: middle.y };
			case "TD":
				return { x: middle.x, y: before ? rect.y - gap - END : rect.y + rect.height + gap };
			case "BT":
				return { x: middle.x, y: before ? rect.y + rect.height + gap : rect.y - gap - END };
		}
	};

	model.arrows.forEach((arrow: Arrow, index) => {
		const kind = arrow.from === TERMINAL ? "start" : arrow.to === TERMINAL ? "end" : undefined;
		const other = kind === "start" ? arrow.to : arrow.from;

		if (kind === undefined || other === TERMINAL) {
			return;
		}

		const rect = boxes.get(other) ?? frames.get(other);

		if (rect === undefined) {
			return;
		}

		const group = boxes.has(other) ? groupOf.get(other) : groups.get(other)?.parent;
		const start = along(kind, rect);

		const across = {
			x: Math.sign(steps.across.x) * (END + 8),
			y: Math.sign(steps.across.y) * (END + 8),
		};

		const at = clearOf({ ...start, width: END, height: END }, across, [
			...boxes.values(),
			...ends.map((each) => each.rect),
		]);

		ends.push(
			group === undefined
				? { id: `end:${index}`, arrow: index, kind, rect: at }
				: { id: `end:${index}`, arrow: index, kind, rect: at, group },
		);
	});

	return ends;
};

/**
 * Where a copy of the box `id` goes, among the boxes where they are now (`rects`): beside it, across the
 * source's direction, so that it doesn't stand on the way to the next box, or along it where there is
 * room nearer there. It overlaps no box, and no group the box isn't in. The
 * frames of its own groups grow round it, over their whole width or height, so it goes the other way
 * where one would come to lie over what isn't in that group.
 */
export const roomBeside = (
	model: CanvasModel,
	rects: ReadonlyMap<string, Rect>,
	ends: ReadonlyArray<End>,
	id: string,
	linesIn: LabelLines = titleLines,
): DiagramPosition | undefined => {
	const box = model.boxes.find((each) => each.id === id);
	const rect = rects.get(id);

	if (box === undefined || rect === undefined) {
		return undefined;
	}

	const { chain } = nesting(model);
	const own = new Set(chain(box.group));
	const frames = framesOf(model, rects, ends, linesIn);

	const taken = [
		...model.boxes.flatMap((each) => {
			const at = rects.get(each.id);

			return at === undefined ? [] : [at];
		}),
		...ends.map((end) => end.rect),
		...[...frames].flatMap(([group, frame]) => (own.has(group) ? [] : [frame])),
	].map((at) => ({
		x: at.x - SPACING.frame,
		y: at.y - SPACING.frame,
		width: at.width + 2 * SPACING.frame,
		height: at.height + 2 * SPACING.frame,
	}));

	const right = { ...rect, x: rect.x + rect.width + SPACING.boxes };
	const below = { ...rect, y: rect.y + rect.height + SPACING.boxes };
	const toRight = clearOf(right, { x: 8, y: 0 }, taken);
	const toFoot = clearOf(below, { x: 0, y: 8 }, taken);

	const placeAt = (to: Rect): DiagramPosition => ({
		x: Math.round(to.x),
		y: Math.round(to.y),
	});

	/** Whether a frame round the copy would newly lie over a box, an end or a group that isn't in it. */
	const isInTheWay = (to: Rect): boolean => {
		const copy = { ...box, id: `${id}\u0000` };

		const grown = framesOf(
			{ ...model, boxes: [...model.boxes, copy] },
			new Map([...rects, [copy.id, { ...rect, ...placeAt(to) }]]),
			ends,
			linesIn,
		);

		return [...own].some((group) => {
			const was = frames.get(group);
			const is = grown.get(group);

			const isOutside = (held: string | undefined): boolean =>
				held === undefined || !chain(held).includes(group);

			const outside = [
				...model.boxes.flatMap((each) => {
					const at = rects.get(each.id);

					return at === undefined || !isOutside(each.group) ? [] : [at];
				}),
				...ends.flatMap((end) => (isOutside(end.group) ? [end.rect] : [])),
				...[...frames].flatMap(([other, frame]) =>
					isOutside(other) && !chain(group).includes(other) ? [frame] : [],
				),
			];

			return (
				is !== undefined &&
				outside.some((at) => overlaps(is, at) && (was === undefined || !overlaps(was, at)))
			);
		});
	};

	// Further on the same way a frame only grows, so each way has one place to try.
	const sideways = model.direction === "LR" || model.direction === "RL";

	const ways = [
		{ to: toFoot, past: toFoot.y - below.y },
		{ to: toRight, past: toRight.x - right.x },
	];

	const nearest = (sideways ? ways : ways.toReversed()).toSorted((a, b) => a.past - b.past);
	const found = nearest.find(({ to }) => !isInTheWay(to)) ?? nearest[0];

	return found === undefined ? undefined : placeAt(found.to);
};

/**
 * How many lines each name takes at a width, measured once: placing boxes beside others asks for every
 * group's at each step it tries.
 */
const once = (measure: LabelLines): LabelLines => {
	const known = new Map<string, number>();

	return (name, width) => {
		const key = `${width} ${name}`;
		const lines = known.get(key) ?? measure(name, width);
		known.set(key, lines);

		return lines;
	};
};

/** How wide a letter of a group's name is reckoned at most, at 14px and 600. */
const NAME_LETTER = 9;

/**
 * Where each arrow's label goes, by the arrow's index: on its line's middle, or as near it as there is
 * room, clear of every box, of each start and end, of the names of the groups' frames and of the labels
 * before it. So no label hides a word, however long it is.
 */
const labelsOf = (
	model: CanvasModel,
	placed: Omit<Placed, "labels">,
	sides: KeptSides,
	pills: Pills,
	linesIn: LabelLines,
): Map<number, Rect> => {
	const names = new Map(model.groups.map((group) => [group.id, group.name]));

	const taken: Array<Rect> = [
		...placed.boxes.values(),
		...placed.ends.map((end) => end.rect),
		...[...placed.groups].flatMap(([id, frame]) => {
			const name = names.get(id) ?? "";

			return name === ""
				? []
				: [
						{
							x: frame.x,
							y: frame.y,
							width: Math.min(frame.width, name.length * NAME_LETTER + SPACING.frame),
							height: labelHigh(linesIn(name, frame.width)) - SPACING.frame / 2,
						},
					];
		}),
	];

	return new Map(
		runsOf(model, placed, sides).flatMap((run, index) => {
			const pill = pills.get(index);

			if (run === undefined || pill === undefined) {
				return [];
			}

			const { x, y } = freeSpot(middleOf(run), pill, taken);
			const at = { x: x - pill.width / 2, y: y - pill.height / 2, ...pill };
			taken.push(at);

			return [[index, at] as const];
		}),
	);
};

/**
 * Where every part of a diagram is drawn (spec §4.6). `given` is the source's `positions`, and
 * `sizes` the sizes its layout block stores for the boxes the person resized; a line for an id the
 * diagram doesn't have is ignored. With no box positioned, ELK lays the diagram out (`load` gives
 * ELK, loaded the first time it is needed); with any, ELK is never called, those boxes stay exactly
 * where the source puts them, and the rest go beside them. A box with a stored size is that size. The
 * labels go by the lines, between the `sides` the layout block keeps for them.
 */
export const place = async (
	model: CanvasModel,
	given: ReadonlyMap<string, DiagramPosition>,
	sizes: Sizes = NO_SIZES,
	load: () => Promise<Elk> = loadElk,
	measure: LabelLines = titleLines,
	sides: KeptSides = NO_SIDES,
): Promise<Placed> => {
	const linesIn = once(measure);
	const pills = pillsOf(model);
	const ids = new Set(model.boxes.map((box) => box.id));
	const kept = new Map([...given].filter(([id]) => ids.has(id)));

	const boxes =
		kept.size === 0
			? await laidOutUnder(model, sizes, pills, load, linesIn)
			: beside(model, kept, sizes, linesIn);

	const ends = endsOf(model, boxes, framesOf(model, boxes, [], linesIn));

	const placed = { boxes, groups: framesOf(model, boxes, ends, linesIn), ends };

	return { ...placed, labels: labelsOf(model, placed, sides, pills, linesIn) };
};

/** Whether nothing has a place on the canvas, as where a diagram is of groups that hold nothing. */
export const placesNothing = ({ boxes, groups, ends }: Placed): boolean =>
	boxes.size === 0 && groups.size === 0 && ends.length === 0;

/** What holds everything drawn: the boxes, the frames, the starts and ends, the labels. */
export const extentOf = (placed: Placed): Rect =>
	boundsOf([
		...placed.boxes.values(),
		...placed.groups.values(),
		...placed.ends.map((end) => end.rect),
		...placed.labels.values(),
	]) ?? { x: 0, y: 0, width: 0, height: 0 };
