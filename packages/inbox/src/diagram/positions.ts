import { diagramPositions } from "@loopbacktools/client";
import { Predicate } from "effect";
import type { Change, DiagramPosition } from "@loopbacktools/client";
import type { Side } from "./model.ts";

/**
 * The layout of a canvas diagram, kept in the source's front matter under `positions`, a line each
 * (spec §4.6), for what Mermaid can't hold. A box's line is where it sits and, once the person
 * resizes it, its size: `  stripe: [0, 170]` or `  stripe: [0, 170, 220, 80]`, x, y, width and
 * height in whole canvas pixels, the id quoted where it isn't `[A-Za-z0-9_-]+`. A line's sides are
 * the sides of its two boxes it leaves and meets: `  "push->plan#0": [right, left]`, keyed by
 * `sidesKey`, always quoted. The contract reads the boxes' places (`diagramPositions`) and strips
 * the whole block from what the agent reads; this reads the rest and writes it all, as changes to
 * the source, so it travels with every other edit.
 */

/** A box's size in whole canvas pixels. */
export interface Size {
	readonly width: number;
	readonly height: number;
}

/** The least and the most a person can make a box, its handles' limits: the least has room for a word. */
export const LEAST_SIZE = { width: 80, height: 40 } as const;
export const MOST_SIZE = 10_000;

/** Whether a stored size is one a person could have given: any other is a mistake, not a size. */
const given = ({ width, height }: Size): boolean =>
	width >= LEAST_SIZE.width &&
	width <= MOST_SIZE &&
	height >= LEAST_SIZE.height &&
	height <= MOST_SIZE;

/**
 * The furthest from the middle a box is drawn, in canvas pixels either way: past anything a person
 * drags to, and well short of where a browser stops placing things (2^25).
 */
const FURTHEST = 1_000_000;

/**
 * Where the source puts its boxes, by id. A place past `FURTHEST` is a mistake (a digit held down, a
 * number with no end) and counts as none: its box goes where one without a place does.
 */
export const placesOf = (source: string): Map<string, DiagramPosition> =>
	new Map(
		[...diagramPositions(source)].filter(
			([, { x, y }]) => Math.abs(x) <= FURTHEST && Math.abs(y) <= FURTHEST,
		),
	);

/** The sides of its two ends a line leaves (`from`) and meets (`to`). */
export interface Joins {
	readonly from: Side;
	readonly to: Side;
}

/** What the layout block holds beyond the boxes' places: their sizes by id, and lines' sides by `sidesKey`. */
export interface Layout {
	readonly sizes: ReadonlyMap<string, Size>;
	readonly sides: ReadonlyMap<string, Joins>;
}

/**
 * The key a line's sides are kept under: its ends and its place among the lines between them in
 * source order (the model's `Arrow.nth`), `push->plan#0`.
 */
export const sidesKey = (arrow: {
	readonly from: string;
	readonly to: string;
	readonly nth: number;
}): string => `${arrow.from}->${arrow.to}#${arrow.nth}`;

/**
 * The ends a sides key names, or undefined for a key that is none: before its first `->`, and from
 * there to its last `#`, which digits end. Found by index, in time linear in the key: a regex with a
 * lazy and a greedy group tried every split of a key with no ending, 13.7 s for 240 KB.
 */
const endsOf = (key: string): { readonly from: string; readonly to: string } | undefined => {
	const arrow = key.indexOf("->", 1);
	const hash = key.lastIndexOf("#");

	if (arrow === -1 || hash <= arrow + 2 || !/^\d+$/.test(key.slice(hash + 1))) {
		return undefined;
	}

	return { from: key.slice(0, arrow), to: key.slice(arrow + 2, hash) };
};

/** Each side as the block writes it. */
const WORDS: Readonly<Record<Side, string>> = { T: "top", R: "right", B: "bottom", L: "left" };

const SIDES: ReadonlyMap<string, Side> = new Map([
	["top", "T"],
	["right", "R"],
	["bottom", "B"],
	["left", "L"],
]);

/** An id as a box's line keys it: as it is, or as a JSON string. */
const keyOf = (id: string): string => (/^[A-Za-z0-9_-]+$/.test(id) ? id : JSON.stringify(id));

/** A whole pixel count of at least one, for a size. */
const pixels = (value: number): number => Math.max(1, Math.round(value));

/** A box's line under `positions`, at whole pixels, with its size where it has one. */
export const positionLine = (id: string, at: DiagramPosition, size?: Size): string =>
	`  ${keyOf(id)}: [${Math.round(at.x)}, ${Math.round(at.y)}${
		size === undefined ? "" : `, ${pixels(size.width)}, ${pixels(size.height)}`
	}]`;

/** A line's sides under `positions`. */
export const sidesLine = (key: string, joins: Joins): string =>
	`  ${JSON.stringify(key)}: [${WORDS[joins.from]}, ${WORDS[joins.to]}]`;

/** A box's line as the contract reads it, with its id: the forms `positionLine` writes. */
const POSITION =
	/^ {2}(?:([A-Za-z0-9_-]+)|"((?:[^"\\]|\\.)*)"): [ \t]*\[[ \t]*(-?\d+)[ \t]*,[ \t]*(-?\d+)(?:[ \t]*,[ \t]*(\d+)[ \t]*,[ \t]*(\d+))?[ \t]*\][ \t]*$/;

/** A line's sides, as `sidesLine` writes them. */
const SIDES_LINE =
	/^ {2}"((?:[^"\\]|\\.)*)": [ \t]*\[[ \t]*(top|right|bottom|left)[ \t]*,[ \t]*(top|right|bottom|left)[ \t]*\][ \t]*$/;

/** A line of the source: its text, and where it starts and ends (before its line break). */
interface Line {
	readonly text: string;
	readonly from: number;
	readonly to: number;
	/** Where the next line starts: past this one's line break. */
	readonly next: number;
}

const linesOf = (source: string): Array<Line> => {
	const lines: Array<Line> = [];
	let from = 0;

	while (from < source.length) {
		const newline = source.indexOf("\n", from);
		const end = newline === -1 ? source.length : newline;
		const to = end > from && source.charAt(end - 1) === "\r" ? end - 1 : end;

		lines.push({ text: source.slice(from, to), from, to, next: newline === -1 ? end : end + 1 });
		from = newline === -1 ? source.length : newline + 1;
	}

	return lines;
};

/** A JSON string's text, as a quoted key writes it, or undefined where it is none. */
const unquoted = (quoted: string): string | undefined => {
	try {
		const parsed: unknown = JSON.parse(`"${quoted}"`);

		return Predicate.isString(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
};

/** One line of the block, read: a box's place and size, or a line's sides. */
type Entry =
	| {
			readonly kind: "box";
			readonly id: string;
			readonly at: DiagramPosition;
			readonly size?: Size;
	  }
	| { readonly kind: "sides"; readonly key: string; readonly joins: Joins };

/** A line of the block as what it holds, or undefined for a line that holds none of it. */
const entryOf = (text: string): Entry | undefined => {
	const box = POSITION.exec(text);

	if (box !== null) {
		const id = box[1] ?? unquoted(box[2] ?? "");

		if (id === undefined) {
			return undefined;
		}

		const at = { x: Number(box[3]), y: Number(box[4]) };

		const size = { width: Number(box[5]), height: Number(box[6]) };

		return given(size) ? { kind: "box", id, at, size } : { kind: "box", id, at };
	}

	const sides = SIDES_LINE.exec(text);
	const key = sides === null ? undefined : unquoted(sides[1] ?? "");
	const from = SIDES.get(sides?.[2] ?? "");
	const to = SIDES.get(sides?.[3] ?? "");

	return key === undefined || from === undefined || to === undefined
		? undefined
		: { kind: "sides", key, joins: { from, to } };
};

/** Where a source's front matter and its `positions` block are, by line. */
interface Front {
	/** The closing `---` line's index, or undefined where the source has no front matter. */
	readonly close: number | undefined;
	/** The `positions:` line's index, and the lines of its block after it (from, past the last). */
	readonly block: { readonly head: number; readonly from: number; readonly to: number } | undefined;
}

const frontOf = (lines: ReadonlyArray<Line>): Front => {
	if (lines[0]?.text.trimEnd() !== "---") {
		return { close: undefined, block: undefined };
	}

	const close = lines.findIndex((line, index) => index > 0 && line.text.trimEnd() === "---");

	if (close === -1) {
		return { close: undefined, block: undefined };
	}

	const head = lines.findIndex(
		(line, index) => index > 0 && index < close && /^positions[ \t]*:/.test(line.text),
	);

	if (head === -1) {
		return { close, block: undefined };
	}

	let to = head + 1;

	while (to < close && /^([ \t]+\S|[ \t]*$)/.test(lines[to]?.text ?? "")) {
		to += 1;
	}

	return { close, block: { head, from: head + 1, to } };
};

/** What the block's lines hold, in order. */
const entriesOf = (source: string): Array<Entry> => {
	const lines = linesOf(source);
	const { block } = frontOf(lines);

	return block === undefined
		? []
		: lines.slice(block.from, block.to).flatMap((line) => {
				const entry = entryOf(line.text);

				return entry === undefined ? [] : [entry];
			});
};

/**
 * The sizes and sides a source's layout block gives: each box's size by its id, where it was
 * resized to a size it can have (`given`), and each line's sides by its `sidesKey`, where the canvas
 * pinned them. The first line of an id or a key is the one read.
 */
export const layoutOf = (source: string): Layout => {
	const sizes = new Map<string, Size>();
	const sides = new Map<string, Joins>();
	const seen = new Set<string>();

	for (const entry of entriesOf(source)) {
		if (entry.kind === "box") {
			if (!seen.has(entry.id) && entry.size !== undefined) {
				sizes.set(entry.id, entry.size);
			}

			seen.add(entry.id);
		} else if (!sides.has(entry.key)) {
			sides.set(entry.key, entry.joins);
		}
	}

	return { sizes, sides };
};

/** What an edit changes in the layout block. */
export interface LayoutEdit {
	/** Boxes put where given, each keeping the size its line gives. */
	readonly at?: ReadonlyMap<string, DiagramPosition>;
	/** Boxes given a size, at the place `at` gives or their line gives. */
	readonly sizes?: ReadonlyMap<string, Size>;
	/** Boxes whose lines go, and with them every sides line that names them. */
	readonly drop?: ReadonlySet<string>;
	/** Lines' sides written, by `sidesKey`. */
	readonly sides?: ReadonlyMap<string, Joins>;
	/**
	 * Sides lines keyed anew, where an edit moved lines among those between the same two boxes: a
	 * line under a key given here is kept under the key it maps to, or goes where that is undefined.
	 * A key not given stays as it is.
	 */
	readonly rekey?: ReadonlyMap<string, string | undefined>;
}

/**
 * The changes an edit makes to the source's layout block. A source with none gains the block,
 * after the agent's own front matter keys, or a front matter at the very top where it has none. A
 * line that is there is rewritten in place; a new one goes after the block's last line. Every
 * other line stays as it is, byte for byte.
 */
export const layoutChanges = (source: string, edit: LayoutEdit): Array<Change> => {
	const at = edit.at ?? new Map<string, DiagramPosition>();
	const sizes = edit.sizes ?? new Map<string, Size>();
	const drop = edit.drop ?? new Set<string>();
	const sides = edit.sides ?? new Map<string, Joins>();
	const rekey = edit.rekey ?? new Map<string, string | undefined>();
	const lines = linesOf(source);
	const front = frontOf(lines);
	const eol = source.includes("\r\n") ? "\r\n" : "\n";
	const changes: Array<Change> = [];
	const placed = new Set<string>();
	const pinned = new Set<string>();

	// A sides line that names a box going goes with it.
	const naming = (key: string): boolean => {
		const ends = endsOf(key);

		return ends !== undefined && (drop.has(ends.from) || drop.has(ends.to));
	};

	if (front.block !== undefined) {
		const { block } = front;

		// The `positions:` line itself, where it holds anything after its colon (`positions: {}`).
		const head = lines[block.head];

		if (head !== undefined && !/^positions:[ \t]*$/.test(head.text)) {
			changes.push({ from: head.from, to: head.to, insert: "positions:" });
		}

		for (let index = block.from; index < block.to; index += 1) {
			const line = lines[index];
			const entry = line === undefined ? undefined : entryOf(line.text);

			if (line === undefined || entry === undefined) {
				continue;
			}

			const write = (text: string) => {
				if (text !== line.text) {
					changes.push({ from: line.from, to: line.to, insert: text });
				}
			};

			const remove = () => changes.push({ from: line.from, to: line.next, insert: "" });

			if (entry.kind === "box") {
				const { id } = entry;

				if (drop.has(id) || placed.has(id)) {
					remove();
				} else if (at.has(id) || sizes.has(id)) {
					placed.add(id);
					write(positionLine(id, at.get(id) ?? entry.at, sizes.get(id) ?? entry.size));
				}

				continue;
			}

			const key = rekey.has(entry.key) ? rekey.get(entry.key) : entry.key;

			if (key === undefined || naming(key) || pinned.has(key)) {
				remove();
				continue;
			}

			const joins = sides.get(key);

			pinned.add(key);

			// A line keyed anew or pinned anew is written again; one neither stays as written.
			if (joins !== undefined || key !== entry.key) {
				write(sidesLine(key, joins ?? entry.joins));
			}
		}
	}

	const added = [
		...[...at].flatMap(([id, where]) =>
			placed.has(id) || drop.has(id) ? [] : [positionLine(id, where, sizes.get(id))],
		),
		...[...sides].flatMap(([key, joins]) =>
			pinned.has(key) || naming(key) ? [] : [sidesLine(key, joins)],
		),
	];

	if (added.length === 0) {
		return changes;
	}

	if (front.block !== undefined) {
		// After the block's last line of the layout, or its head where it has none.
		const last = lines
			.slice(front.block.from, front.block.to)
			.reverse()
			.find((line) => entryOf(line.text) !== undefined);

		const after = last ?? lines[front.block.head];
		const where = after?.next ?? 0;

		changes.push({ from: where, to: where, insert: `${added.join(eol)}${eol}` });

		return changes;
	}

	const block = `positions:${eol}${added.join(eol)}${eol}`;
	const close = front.close === undefined ? undefined : lines[front.close];

	if (close !== undefined) {
		changes.push({ from: close.from, to: close.from, insert: block });
	} else {
		changes.push({ from: 0, to: 0, insert: `---${eol}${block}---${eol}` });
	}

	return changes;
};

/**
 * The changes that move boxes (spec §4.6), and resize them or pin their lines' sides with the move.
 * While the source has no box lines, the first move writes a line for every box, where it is drawn
 * (`drawn`), the moved ones where they were moved to. From then on, a move changes only the moved
 * boxes' lines, each keeping its size unless `layout` gives one. A line for an id the diagram no
 * longer draws goes with it.
 */
export const movePositions = (
	source: string,
	moved: ReadonlyMap<string, DiagramPosition>,
	drawn: ReadonlyMap<string, DiagramPosition>,
	layout: Pick<LayoutEdit, "sizes" | "sides"> = {},
): ReadonlyArray<Change> => {
	const lines = diagramPositions(source);
	const gone = new Set([...lines.keys()].filter((id) => !drawn.has(id) && !moved.has(id)));
	const at = placesOf(source).size === 0 ? new Map([...drawn, ...moved]) : moved;

	return layoutChanges(source, { ...layout, at, drop: gone });
};
