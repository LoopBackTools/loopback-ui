import { getBezierPath, Position } from "@xyflow/react";
import type { Arrow, CanvasModel, Side } from "../model.ts";
import { sidesKey } from "../positions.ts";
import type { Joins } from "../positions.ts";
import type { End, Rect, Size } from "./layout.ts";

/**
 * Where a diagram's lines run between what they join, and where each line's label goes: on its line's
 * middle where that is free, and otherwise as near it as there is room, clear of every box and of every
 * other label.
 */

/** React Flow's word for each side. */
export const POSITIONS: Readonly<Record<Side, Position>> = {
	L: Position.Left,
	R: Position.Right,
	T: Position.Top,
	B: Position.Bottom,
};

/** Where on a part each side's middle is, in fractions of its width and height. */
export const MIDDLES: Readonly<Record<Side, { readonly x: number; readonly y: number }>> = {
	L: { x: 0, y: 0.5 },
	R: { x: 1, y: 0.5 },
	T: { x: 0.5, y: 0 },
	B: { x: 0.5, y: 1 },
};

/** A point of the canvas. */
export interface Point {
	readonly x: number;
	readonly y: number;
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

/** The two parts a line joins, whichever way it goes. */
const pairOf = (arrow: Arrow): string => JSON.stringify([arrow.from, arrow.to].toSorted());

/** How far apart two lines between one pair are drawn, along the sides they meet (design §5). */
const SPREAD = 18;

/**
 * Each line's spread, by its index in `arrows`: the lines between the same two parts, whichever way
 * each goes, set apart about the middle of their sides in source order (two lines at -9 and 9, three
 * at -18, 0 and 18); a line alone between its two parts at 0. Both its ends move by as much along
 * their sides, on the page, whichever way the line goes, so lines that meet the same sides stay apart.
 */
const spreadOf = (arrows: ReadonlyArray<Arrow>): Array<number> => {
	const counts = new Map<string, number>();

	for (const each of arrows) {
		counts.set(pairOf(each), (counts.get(pairOf(each)) ?? 0) + 1);
	}

	const seen = new Map<string, number>();

	return arrows.map((each) => {
		const pair = pairOf(each);
		const index = seen.get(pair) ?? 0;
		seen.set(pair, index + 1);
		const count = counts.get(pair) ?? 1;

		return (index - (count - 1) / 2) * SPREAD;
	});
};

/** An end of a line: a box, a group's frame, or a state diagram's start or end. */
export interface LineEnd {
	readonly kind: "box" | "group" | "end";
	/** The box's or the group's id, or the start's or end's own (`End`). */
	readonly id: string;
	readonly rect: Rect;
}

/** A line, as it runs between what it joins. */
export interface Line {
	readonly from: LineEnd;
	readonly to: LineEnd;
	readonly sides: Joins;
	/** How far its two ends sit from the middles of their sides, along them (`spreadOf`). */
	readonly spread: number;
}

/** What the lines run between: where each part is drawn. */
interface Parts {
	readonly boxes: ReadonlyMap<string, Rect>;
	readonly groups: ReadonlyMap<string, Rect>;
	readonly ends: ReadonlyArray<End>;
}

/** The sides the layout block keeps for each line it keeps any for, by `sidesKey`. */
export type KeptSides = ReadonlyMap<string, Joins>;

export const NO_SIDES: KeptSides = new Map();

/**
 * Each arrow's line, by its index in the model: `undefined` for one that joins a part that isn't drawn.
 * It is drawn between the sides of its ends that face each other, or those `kept` has for it.
 */
export const runsOf = (
	model: CanvasModel,
	{ boxes, groups, ends }: Parts,
	kept: KeptSides,
): ReadonlyArray<Line | undefined> => {
	const spreads = spreadOf(model.arrows);
	const terminals = new Map(ends.map((end) => [end.arrow, end]));

	const endOf = (arrow: Arrow, index: number, at: "from" | "to"): LineEnd | undefined => {
		const id = arrow[at];
		const terminal = terminals.get(index);

		if (terminal !== undefined && (terminal.kind === "start") === (at === "from")) {
			return { kind: "end", id: terminal.id, rect: terminal.rect };
		}

		const box = boxes.get(id);

		if (box !== undefined) {
			return { kind: "box", id, rect: box };
		}

		const frame = groups.get(id);

		return frame === undefined ? undefined : { kind: "group", id, rect: frame };
	};

	return model.arrows.map((arrow, index) => {
		const from = endOf(arrow, index, "from");
		const to = endOf(arrow, index, "to");

		return from === undefined || to === undefined
			? undefined
			: {
					from,
					to,
					sides: kept.get(sidesKey(arrow)) ?? sidesFor(arrow, from.rect, to.rect, model.direction),
					spread: spreads[index] ?? 0,
				};
	});
};

/**
 * A line's end moved `by` pixels along the side it meets: down a left or right side, across a top
 * or bottom one. Two lines between one pair are drawn apart so (design §5).
 */
const along = ({ x, y }: Point, side: Position, by: number): Point =>
	side === Position.Left || side === Position.Right ? { x, y: y + by } : { x: x + by, y };

/** A line as it is drawn: its path, and its middle, where its label goes. */
interface Curve {
	readonly path: string;
	readonly middle: Point;
}

/** The curve between two places a line meets, both moved by its `spread`. */
export const curveOf = (
	source: Point & { readonly side: Position },
	target: Point & { readonly side: Position },
	spread: number,
): Curve => {
	const from = along(source, source.side, spread);
	const to = along(target, target.side, spread);

	const [path, x, y] = getBezierPath({
		sourceX: from.x,
		sourceY: from.y,
		sourcePosition: source.side,
		targetX: to.x,
		targetY: to.y,
		targetPosition: target.side,
	});

	return { path, middle: { x, y } };
};

/** Where a line meets the middle of a side of a part. */
const meets = ({ x, y, width, height }: Rect, side: Side) => ({
	x: x + width * MIDDLES[side].x,
	y: y + height * MIDDLES[side].y,
	side: POSITIONS[side],
});

/** The middle of a line between parts that stand where they were placed. */
export const middleOf = ({ from, to, sides, spread }: Line): Point =>
	curveOf(meets(from.rect, sides.from), meets(to.rect, sides.to), spread).middle;

/** How near a label comes to a box or to another label, in canvas pixels. */
const CLEAR = 4;

/** More places than are ever tried for one label: a guard, past which it stays on its line. */
const MOST_PLACES = 2000;

/** A place a label may have: its middle, and how far that is from its line's. */
interface Spot extends Point {
	readonly off: number;
}

/**
 * The free place for something of `size` nearest to `middle`, clear of all of `taken`. From a place
 * something is in the way of, the next ones to try are those just past each of its four sides, the
 * nearest to `middle` first: so what is found first is as near as it goes.
 */
export const freeSpot = (middle: Point, size: Size, taken: ReadonlyArray<Rect>): Point => {
	const tried = new Set<string>();
	const spots: Array<Spot> = [{ ...middle, off: 0 }];

	for (let tries = 0; tries < MOST_PLACES; tries += 1) {
		let nearest = 0;

		for (const [index, spot] of spots.entries()) {
			nearest = spot.off < (spots[nearest]?.off ?? Infinity) ? index : nearest;
		}

		const [spot] = spots.splice(nearest, 1);

		if (spot === undefined) {
			break;
		}

		const wide = size.width / 2 + CLEAR;
		const high = size.height / 2 + CLEAR;

		const inTheWay = taken.find(
			({ x, y, width, height }) =>
				spot.x - wide < x + width &&
				spot.x + wide > x &&
				spot.y - high < y + height &&
				spot.y + high > y,
		);

		if (inTheWay === undefined) {
			return { x: spot.x, y: spot.y };
		}

		const { x, y, width, height } = inTheWay;

		for (const next of [
			{ x: spot.x, y: y - high },
			{ x: spot.x, y: y + height + high },
			{ x: x - wide, y: spot.y },
			{ x: x + width + wide, y: spot.y },
		]) {
			const place = `${next.x} ${next.y}`;

			if (!tried.has(place)) {
				tried.add(place);
				spots.push({ ...next, off: Math.hypot(next.x - middle.x, next.y - middle.y) });
			}
		}
	}

	return middle;
};
