import type { DiagramPosition } from "@loopbacktools/client";
import { MarkerType, Position } from "@xyflow/react";
import type { Edge, EdgeMarker, Node, NodeHandle } from "@xyflow/react";
import { markedText } from "../../unseen.tsx";
import type { Arrow, Box, CanvasModel, Group, Side } from "../model.ts";
import type { Joins } from "../positions.ts";
import { hexOf } from "../presence.tsx";
import type { Who } from "../room.ts";
import type { Part } from "../statements.ts";
import { arrowKey, NO_MARKS } from "./edits.ts";
import type { Marked, Marks } from "./edits.ts";
import { tileOf } from "./icons.ts";
import type { TileOf } from "./icons.ts";
import { boxNode, groupNode, rowsOf } from "./layout.ts";
import type { End, Placed, Rect, Rows, Size } from "./layout.ts";
import { middleOf, MIDDLES, NO_SIDES, POSITIONS, runsOf } from "./lines.ts";
import type { KeptSides, LineEnd, Point } from "./lines.ts";

/**
 * A diagram as React Flow draws it (spec §7.3): a node for each box, each group's frame and each
 * state diagram's start and end, and an edge for each arrow. The source keeps a box's position
 * absolute, on the canvas; React Flow keeps it relative to the group it is in. `flowOf` turns the
 * one into the other, and `positionsOf` turns them back.
 */

/** A box's node: what it shows, and the sides arrows meet it on. */
export type BoxNode = Node<
	{
		readonly part: Part;
		readonly box: Box;
		readonly rows: Rows;
		readonly tile: TileOf | undefined;
		readonly sides: ReadonlyArray<Side>;
		/** What was changed of it since the agent sent it, and by whom. */
		readonly mark?: Marked | undefined;
	},
	"box"
>;

/** A group's frame. */
export type FrameNode = Node<
	{ readonly part: Part; readonly group: Group; readonly sides: ReadonlyArray<Side> },
	"frame"
>;

/** A state diagram's start or end. */
export type EndNode = Node<
	{ readonly kind: End["kind"]; readonly sides: ReadonlyArray<Side> },
	"end"
>;

export type CanvasNode = BoxNode | FrameNode | EndNode;

/** An arrow's label: its words, and where they go. */
export interface ArrowLabel {
	readonly words: string;
	/** How large its pill was laid out. */
	readonly size: Size;
	/** How far from its line's middle its own is: nowhere, but where a box or another label is there. */
	readonly off: Point;
}

/** An arrow's edge: its label, its stroke, and which of its ends have a head. */
export type ArrowEdge = Edge<
	{
		readonly part: Part;
		readonly label: ArrowLabel | undefined;
		readonly stroke: Arrow["stroke"];
		/**
		 * How far its two ends sit from the middles of their sides, along them, in pixels: 0 for a line
		 * alone between its two parts, else apart from the others between the same two (`spreadOf`).
		 */
		readonly spread: number;
		/** What was changed of it since the agent sent it, and by whom. */
		readonly mark?: Marked | undefined;
	},
	"arrow"
>;

/** What React Flow draws of a diagram. */
export interface Flow {
	readonly nodes: Array<CanvasNode>;
	readonly edges: Array<ArrowEdge>;
}

/** A dot: 12px, centred on the middle of its side, half in the box and half out (design §1). */
const DOT = 12;

export const SIDES: ReadonlyArray<Side> = ["L", "R", "T", "B"];

/**
 * The handle that covers a whole box with the Connect tool: a drag from anywhere on it starts a line
 * (design §2). It is never a line's end: a line ends on a dot.
 */
export const COVER = "all";

/**
 * A node's handles: its four dots, each where a line starts or ends, and the cover the Connect tool
 * starts a line from. Each is given, as is the node's size (`measured`), so a line is drawn, and Fit
 * frames the diagram, from where the layout put each node, whether or not the page has measured it
 * since it changed.
 */
export const handlesOf = (width: number, height: number): Array<NodeHandle> => [
	...SIDES.map((side): NodeHandle => ({
		id: side,
		type: "source",
		position: POSITIONS[side],
		width: DOT,
		height: DOT,
		x: width * MIDDLES[side].x - DOT / 2,
		y: height * MIDDLES[side].y - DOT / 2,
	})),
	{ id: COVER, type: "source", position: Position.Top, width, height, x: 0, y: 0 },
];

/**
 * The stack, from the bottom (design §1): a group's frame, then the lines, then the boxes, the dots
 * on them and a state's start and end, so no line takes a press meant for a box or a dot. A line's
 * label is over the boxes, so no box hides words the person is approving; it
 * takes no press, so it hides no dot either. A selected line alone is lifted over the boxes
 * (`chosen`), for its two ends to be dragged to other dots (design §4), and takes no press but at
 * its ends (`ArrowView`). React Flow is told to leave the stack as given (`zIndexMode: "manual"`);
 * the labels are drawn in a layer of their own, stacked with the lines and boxes, as none of React
 * Flow's layers stacks by itself.
 */
export const LAYERS = { frame: 0, line: 1, box: 2, chosen: 3, label: 4 } as const;

/** Which ends of an arrow have a head. */
interface Heads {
	readonly start: boolean;
	readonly end: boolean;
}

const headed = (start: boolean, end: boolean): Heads => ({ start, end });

const NO_HEADS = headed(false, false);

/** A class relation's heads, as its kind writes them, less the cardinalities quoted at either end. */
const classHeads = (kind: string): Heads => {
	const core = kind.replaceAll(/"[^"]*"/g, "").trim();

	return headed(/^(<\||<|\*|o|\(\))/.test(core), /(\|>|>|\*|o|\(\))$/.test(core));
};

/** Which ends of an arrow have a head, by its type and kind (spec §7.9: closed heads). */
const headsOf = (type: string, arrow: Arrow): Heads => {
	switch (type) {
		case "flowchart-v2":
		case "flowchart-elk":
		case "swimlane":
			return arrow.kind === "arrow_open" || arrow.kind === "invisible"
				? NO_HEADS
				: headed(arrow.kind.startsWith("double_"), true);
		case "classDiagram":
			return classHeads(arrow.kind);
		case "er":
			return NO_HEADS;
		case "architecture":
			return headed(arrow.kind.includes("<"), arrow.kind.includes(">"));
		case "c4":
			return headed(arrow.kind.startsWith("birel"), true);
		default:
			return headed(false, true);
	}
};

/** An arrow's grey, and the white of one selected (spec §7.9). */
export const ARROW_GREY = "#6B6B75";
export const SELECTED_WHITE = "#F5F5F5";

const head = (color: string): EdgeMarker => ({
	type: MarkerType.ArrowClosed,
	color,
	width: 22,
	height: 22,
	markerUnits: "userSpaceOnUse",
});

/**
 * A line the person has just drawn, from one node's dot to another's, as it is drawn until the
 * source with it in is read and laid out (design §12): plain, in the person's white, with a head.
 * It names no arrow of the model yet, so it can't be selected.
 */
export const drawnLine = (source: string, target: string, joins: Joins): ArrowEdge => ({
	id: `drawn:${JSON.stringify([source, target, joins.from, joins.to])}`,
	type: "arrow",
	source,
	target,
	sourceHandle: joins.from,
	targetHandle: joins.to,
	zIndex: LAYERS.line,
	selectable: false,
	markerEnd: head(SELECTED_WHITE),
	data: {
		part: { kind: "arrow", from: source, to: target, nth: -1 },
		label: undefined,
		stroke: "normal",
		spread: 0,
	},
});

/** An arrow's edge id: its ends and its place among the arrows between them. */
export const arrowEdge = (arrow: Pick<Arrow, "from" | "to" | "nth">): string =>
	`arrow:${JSON.stringify([arrow.from, arrow.to, arrow.nth])}`;

/** The React Flow id of what a selected part names, where the canvas draws it. */
export const idOfPart = (part: Part): string | undefined => {
	switch (part.kind) {
		case "box":
			return boxNode(part.id);
		case "group":
			return groupNode(part.id);
		case "arrow":
			return arrowEdge(part);
		default:
			return undefined;
	}
};

/**
 * Whose added part a screen reader hears: "you added", "Sam Rivera added", or that no one present
 * changed it.
 */
export const addedWords = (who: Who): string => {
	switch (who.kind) {
		case "me":
			return "you added";
		case "peer":
			return `${who.name} added`;
		case "unknown":
			return "changed before you opened it";
	}
};

/** "1 arrow", "2 arrows". */
const arrowsOf = (count: number): string => `${count} ${count === 1 ? "arrow" : "arrows"}`;

/** "2 arrows out, 1 in": what a box's arrows are, for a screen reader, or nothing where it has none. */
const arrowWords = (out: number, into: number): Array<string> => [
	...(out === 0 ? [] : [`${arrowsOf(out)} out`]),
	...(into === 0 ? [] : [out === 0 ? `${arrowsOf(into)} in` : `${into} in`]),
];

/** How large a label's pill is, and how far off its line's middle its own is. */
const labelAt = ({ x, y, width, height }: Rect, middle: Point): Omit<ArrowLabel, "words"> => ({
	size: { width, height },
	off: { x: x + width / 2 - middle.x, y: y + height / 2 - middle.y },
});

/** How the canvas draws a diagram beyond where its parts are: what changed, and the tool in use. */
export interface FlowOptions {
	/** What the person changed since the agent sent it. */
	readonly marks?: Marks;
	/**
	 * The sides the layout block keeps for each line it keeps any for, by `sidesKey`: the dots the
	 * person drew it to, reconnected it to, or left it on when they moved one of its boxes.
	 */
	readonly sides?: KeptSides;
}

/**
 * The nodes and edges React Flow draws for a diagram placed as `placed` says, with what `selected`
 * names selected. A parent comes before what it holds. An arrow is drawn between the sides of its
 * ends that face each other; one between parts the canvas doesn't draw is left out, and an invisible
 * one (`~~~`) is kept but hidden. A screen reader hears a box with its arrows, and whether the
 * person added it, or who did: "webhooks, Worker, 2 arrows out, 1 in, you added" (spec §7.8).
 */
export const flowOf = (
	model: CanvasModel,
	placed: Placed,
	selected: ReadonlyArray<Part> = [],
	{ marks = NO_MARKS, sides: kept = NO_SIDES }: FlowOptions = {},
): Flow => {
	const chosen = new Set(selected.flatMap((part) => idOfPart(part) ?? []));
	const groups = new Map(model.groups.map((group) => [group.id, group]));
	const boxes = new Map(model.boxes.map((box) => [box.id, box]));
	const starts = new Set(placed.ends.flatMap((end) => (end.kind === "start" ? [end.id] : [])));

	/** The React Flow node a line's end is drawn as, and what a screen reader calls it. */
	const nodeOf = ({ kind, id }: LineEnd) => {
		switch (kind) {
			case "box":
				return { node: boxNode(id), name: boxes.get(id)?.name || id };
			case "group":
				return { node: groupNode(id), name: groups.get(id)?.name || id };
			case "end":
				return { node: id, name: starts.has(id) ? "start" : "end" };
		}
	};

	const lines = runsOf(model, placed, kept);

	const edges = model.arrows.flatMap((arrow, index): Array<ArrowEdge> => {
		const line = lines[index];

		if (line === undefined) {
			return [];
		}

		const from = nodeOf(line.from);
		const to = nodeOf(line.to);
		const { sides, spread } = line;
		const pill = placed.labels.get(index);
		const id = arrowEdge(arrow);
		const on = chosen.has(id);
		const mark = marks.arrows.get(arrowKey(arrow));
		// The heads name their colour: a plain hex, as the token holds.
		const color = on ? SELECTED_WHITE : mark?.how === "added" ? hexOf(mark.who) : ARROW_GREY;
		const heads = headsOf(model.type, arrow);

		const edge: ArrowEdge = {
			id,
			type: "arrow",
			source: from.node,
			target: to.node,
			sourceHandle: sides.from,
			targetHandle: sides.to,
			selected: on,
			zIndex: on ? LAYERS.chosen : LAYERS.line,
			hidden: arrow.kind === "invisible",
			ariaLabel: markedText(
				[
					`${from.name} to ${to.name}`,
					...(arrow.label === undefined ? [] : [arrow.label]),
					...(mark?.how === "added" ? [addedWords(mark.who)] : []),
				].join(", "),
			),
			data: {
				part: { kind: "arrow", from: arrow.from, to: arrow.to, nth: arrow.nth },
				label:
					arrow.label === undefined || pill === undefined
						? undefined
						: { words: arrow.label, ...labelAt(pill, middleOf(line)) },
				stroke: arrow.stroke,
				spread,
				mark,
			},
		};

		if (heads.start) {
			edge.markerStart = head(color);
		}

		if (heads.end) {
			edge.markerEnd = head(color);
		}

		return [edge];
	});

	// The sides each node's arrows join it on: its rings show there.
	const joined = new Map<string, Set<Side>>();

	for (const edge of edges) {
		if (edge.hidden !== true) {
			for (const [node, side] of [
				[edge.source, edge.sourceHandle],
				[edge.target, edge.targetHandle],
			] as const) {
				const sides = joined.get(node) ?? new Set<Side>();

				if (side === "L" || side === "R" || side === "T" || side === "B") {
					sides.add(side);
				}

				joined.set(node, sides);
			}
		}
	}

	const sidesOf = (node: string): ReadonlyArray<Side> =>
		SIDES.filter((side) => joined.get(node)?.has(side));

	/** Where `rect` is within the frame of `group`, or on the canvas where it is in none drawn. */
	const within = (rect: Rect, group: string | undefined) => {
		const frame = group === undefined ? undefined : placed.groups.get(group);

		return frame === undefined || group === undefined
			? { position: { x: rect.x, y: rect.y } }
			: { position: { x: rect.x - frame.x, y: rect.y - frame.y }, parentId: groupNode(group) };
	};

	/** How deep a group is: its parents first. */
	const depth = (group: Group): number => {
		let found = 0;

		for (
			let at = group.parent;
			at !== undefined && found < model.groups.length;
			at = groups.get(at)?.parent
		) {
			found += 1;
		}

		return found;
	};

	const frames = [...model.groups]
		.sort((a, b) => depth(a) - depth(b))
		.flatMap((group): Array<FrameNode> => {
			const frame = placed.groups.get(group.id);

			if (frame === undefined) {
				return [];
			}

			const id = groupNode(group.id);

			return [
				{
					id,
					type: "frame",
					...within(frame, group.parent),
					width: frame.width,
					height: frame.height,
					measured: { width: frame.width, height: frame.height },
					handles: handlesOf(frame.width, frame.height),
					zIndex: LAYERS.frame,
					selected: chosen.has(id),
					ariaLabel: markedText(group.name || group.id),
					data: { part: { kind: "group", id: group.id }, group, sides: sidesOf(id) },
				},
			];
		});

	// Each box's arrows out and in, as drawn: an invisible one is no arrow to a reader.
	const outs = new Map<string, number>();
	const ins = new Map<string, number>();

	for (const arrow of model.arrows) {
		if (arrow.kind !== "invisible") {
			outs.set(arrow.from, (outs.get(arrow.from) ?? 0) + 1);
			ins.set(arrow.to, (ins.get(arrow.to) ?? 0) + 1);
		}
	}

	const drawn = model.boxes.flatMap((box): Array<BoxNode> => {
		const rect = placed.boxes.get(box.id);

		if (rect === undefined) {
			return [];
		}

		const id = boxNode(box.id);
		const rows = rowsOf(model.type, box);
		const mark = marks.boxes.get(box.id);

		return [
			{
				id,
				type: "box",
				...within(rect, box.group),
				width: rect.width,
				height: rect.height,
				measured: { width: rect.width, height: rect.height },
				handles: handlesOf(rect.width, rect.height),
				zIndex: LAYERS.box,
				selected: chosen.has(id),
				ariaLabel: markedText(
					[
						rows.name || box.id,
						...(rows.second === undefined ? [] : [rows.second]),
						...arrowWords(outs.get(box.id) ?? 0, ins.get(box.id) ?? 0),
						...(mark?.how === "added" ? [addedWords(mark.who)] : []),
					].join(", "),
				),
				data: {
					part: { kind: "box", id: box.id },
					box,
					rows,
					tile: tileOf(model.type, box),
					sides: sidesOf(id),
					mark,
				},
			},
		];
	});

	const dots = placed.ends.map((end): EndNode => ({
		id: end.id,
		type: "end",
		...within(end.rect, end.group),
		width: end.rect.width,
		height: end.rect.height,
		measured: { width: end.rect.width, height: end.rect.height },
		handles: handlesOf(end.rect.width, end.rect.height),
		zIndex: LAYERS.box,
		selectable: false,
		ariaLabel: end.kind === "start" ? "Start" : "End",
		data: { kind: end.kind, sides: sidesOf(end.id) },
	}));

	return { nodes: [...frames, ...drawn, ...dots], edges };
};

/**
 * Each box's position as the source keeps it, absolute on the canvas, from React Flow's nodes,
 * which keep it relative to the group each is in.
 */
export const positionsOf = (nodes: ReadonlyArray<CanvasNode>): Map<string, DiagramPosition> =>
	new Map(
		nodes.flatMap((node) =>
			node.type === "box" ? [[node.data.box.id, absoluteOf(nodes, node)] as const] : [],
		),
	);

/** Where `node` is on the canvas, from React Flow's place for it relative to the groups it is in. */
export const absoluteOf = (nodes: ReadonlyArray<CanvasNode>, node: CanvasNode): DiagramPosition => {
	const byId = new Map(nodes.map((each) => [each.id, each]));
	let { x, y } = node.position;
	const seen = new Set([node.id]);

	for (
		let parent = node.parentId === undefined ? undefined : byId.get(node.parentId);
		parent !== undefined && !seen.has(parent.id);
		parent = parent.parentId === undefined ? undefined : byId.get(parent.parentId)
	) {
		seen.add(parent.id);
		x += parent.position.x;
		y += parent.position.y;
	}

	return { x, y };
};
