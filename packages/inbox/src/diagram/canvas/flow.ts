import type { DiagramPosition } from "@loopbacktools/client";
import { MarkerType, Position } from "@xyflow/react";
import type { Edge, EdgeMarker, Node, NodeHandle, XYPosition } from "@xyflow/react";
import { markedText } from "../../unseen.tsx";
import type { Arrow, Box, CanvasModel, Group, Side } from "../model.ts";
import { hexOf } from "../presence.tsx";
import type { Who } from "../room.ts";
import type { Part } from "../statements.ts";
import { arrowKey, NO_MARKS } from "./edits.ts";
import type { Marked, Marks } from "./edits.ts";
import { tileOf } from "./icons.ts";
import type { TileOf } from "./icons.ts";
import { boxNode, groupNode, rowsOf } from "./layout.ts";
import type { End, Placed, Rect, Rows } from "./layout.ts";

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

/** An arrow's edge: its label, its stroke, and which of its ends have a head. */
export type ArrowEdge = Edge<
	{
		readonly part: Part;
		readonly label: string | undefined;
		readonly stroke: Arrow["stroke"];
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

/** A handle's ring: 10px, centred on its side of the node (spec §7.9). */
const RING = 10;

/** React Flow's word for each side. */
export const POSITIONS: Readonly<Record<Side, Position>> = {
	L: Position.Left,
	R: Position.Right,
	T: Position.Top,
	B: Position.Bottom,
};

const SIDES: ReadonlyArray<Side> = ["L", "R", "T", "B"];

/** Where on a node each side's ring is centred, in fractions of its width and height. */
const MIDDLES: Readonly<Record<Side, { readonly x: number; readonly y: number }>> = {
	L: { x: 0, y: 0.5 },
	R: { x: 1, y: 0.5 },
	T: { x: 0.5, y: 0 },
	B: { x: 0.5, y: 1 },
};

/**
 * The handle that covers a whole box: with the Connect tool an arrow starts anywhere on it, and while
 * an arrow is being drawn it is dropped anywhere on it.
 */
export const COVER = "all";

/** A grip's handle: a dot just outside the middle of a side, which an arrow is dragged from. */
export const gripOf = (side: Side): string => `grip-${side}`;

/** A grip's reach: 22px, from its side's edge outwards, the dot at its middle (spec §7.9). */
const GRIP = 22;

/** Where each side's grip sits, outside the node, by the node's width and height. */
const OUTSIDE: Readonly<Record<Side, (width: number, height: number) => XYPosition>> = {
	L: (_width, height) => ({ x: -GRIP, y: height / 2 - GRIP / 2 }),
	R: (width, height) => ({ x: width, y: height / 2 - GRIP / 2 }),
	T: (width) => ({ x: width / 2 - GRIP / 2, y: -GRIP }),
	B: (width, height) => ({ x: width / 2 - GRIP / 2, y: height }),
};

/**
 * A node's handles: a ring centred on the middle of each side, where its arrows join it, which takes
 * no pointer; a grip outside each side, which an arrow is dragged from; and one covering the node.
 * Each is given, as is the node's size (`measured`), so an arrow is drawn, and Fit frames the
 * diagram, from where the layout put each node, whether or not the page has measured it since it
 * changed.
 */
const handlesOf = (width: number, height: number): Array<NodeHandle> => [
	...SIDES.map((side): NodeHandle => ({
		id: side,
		type: "source",
		position: POSITIONS[side],
		width: RING,
		height: RING,
		x: width * MIDDLES[side].x - RING / 2,
		y: height * MIDDLES[side].y - RING / 2,
	})),
	...SIDES.map((side): NodeHandle => ({
		id: gripOf(side),
		type: "source",
		position: POSITIONS[side],
		width: GRIP,
		height: GRIP,
		...OUTSIDE[side](width, height),
	})),
	{ id: COVER, type: "source", position: Position.Top, width, height, x: 0, y: 0 },
];

/** The sides an arrow leaves and meets its two ends by. */
export interface Joins {
	readonly from: Side;
	readonly to: Side;
}

/**
 * The sides an arrow leaves and meets its ends by: architecture's own; else across the gap between
 * them along the source's direction, where there is one, and else across the gap the other way. A
 * box's arrow to itself leaves its far side for its top.
 */
const sidesFor = (
	arrow: Arrow,
	from: Rect,
	to: Rect,
	direction: CanvasModel["direction"],
): Joins => {
	if (arrow.sides !== undefined) {
		return arrow.sides;
	}

	if (from === to) {
		return { from: direction === "TD" || direction === "BT" ? "B" : "R", to: "T" };
	}

	const across = (): Joins | undefined =>
		from.x + from.width <= to.x
			? { from: "R", to: "L" }
			: to.x + to.width <= from.x
				? { from: "L", to: "R" }
				: undefined;

	const down = (): Joins | undefined =>
		from.y + from.height <= to.y
			? { from: "B", to: "T" }
			: to.y + to.height <= from.y
				? { from: "T", to: "B" }
				: undefined;

	const sideways = direction === "LR" || direction === "RL";

	return (
		(sideways ? (across() ?? down()) : (down() ?? across())) ??
		(from.y <= to.y ? { from: "B", to: "T" } : { from: "T", to: "B" })
	);
};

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

/** How the canvas draws a diagram beyond where its parts are: what changed, and the tool in use. */
export interface FlowOptions {
	/** What the person changed since the agent sent it. */
	readonly marks?: Marks;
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
	{ marks = NO_MARKS }: FlowOptions = {},
): Flow => {
	const chosen = new Set(selected.flatMap((part) => idOfPart(part) ?? []));
	const groups = new Map(model.groups.map((group) => [group.id, group]));
	const boxes = new Map(model.boxes.map((box) => [box.id, box]));
	const ends = new Map(placed.ends.map((end) => [end.arrow, end]));

	/** An arrow end's node and where it is drawn: a box, a group's frame, or a start or end. */
	const endOf = (arrow: Arrow, index: number, at: "from" | "to") => {
		const id = arrow[at];
		const terminal = ends.get(index);

		if (terminal !== undefined && (terminal.kind === "start") === (at === "from")) {
			return {
				node: terminal.id,
				rect: terminal.rect,
				name: terminal.kind === "start" ? "start" : "end",
			};
		}

		const box = placed.boxes.get(id);

		if (box !== undefined) {
			return { node: boxNode(id), rect: box, name: boxes.get(id)?.name || id };
		}

		const frame = placed.groups.get(id);

		return frame === undefined
			? undefined
			: { node: groupNode(id), rect: frame, name: groups.get(id)?.name || id };
	};

	const edges = model.arrows.flatMap((arrow, index): Array<ArrowEdge> => {
		const from = endOf(arrow, index, "from");
		const to = endOf(arrow, index, "to");

		if (from === undefined || to === undefined) {
			return [];
		}

		const id = arrowEdge(arrow);
		const on = chosen.has(id);
		const mark = marks.arrows.get(arrowKey(arrow));
		// The heads name their colour: a plain hex, as the token holds.
		const color = on ? SELECTED_WHITE : mark?.how === "added" ? hexOf(mark.who) : ARROW_GREY;
		const heads = headsOf(model.type, arrow);
		const sides = sidesFor(arrow, from.rect, to.rect, model.direction);

		const edge: ArrowEdge = {
			id,
			type: "arrow",
			source: from.node,
			target: to.node,
			sourceHandle: sides.from,
			targetHandle: sides.to,
			selected: on,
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
				label: arrow.label,
				stroke: arrow.stroke,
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
export const positionsOf = (nodes: ReadonlyArray<CanvasNode>): Map<string, DiagramPosition> => {
	const byId = new Map(nodes.map((node) => [node.id, node]));

	const absolute = (node: CanvasNode): DiagramPosition => {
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

	return new Map(
		nodes.flatMap((node) =>
			node.type === "box" ? [[node.data.box.id, absolute(node)] as const] : [],
		),
	);
};
