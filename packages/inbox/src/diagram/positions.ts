import { diagramPositions } from "@loopbacktools/client";
import { Predicate } from "effect";
import type { Change, DiagramPosition } from "@loopbacktools/client";

/**
 * Where each box of a canvas diagram sits, kept in the source's front matter under `positions`, a
 * line a box (spec §4.6): `  stripe: [0, 170]`, the id quoted where it isn't `[A-Za-z0-9_-]+`, the
 * top left in whole canvas pixels. The contract reads them (`diagramPositions`); this writes them,
 * as changes to the source, so they travel with every other edit.
 */

/** An id as a position line keys it: as it is, or as a JSON string. */
const keyOf = (id: string): string => (/^[A-Za-z0-9_-]+$/.test(id) ? id : JSON.stringify(id));

/** A box's line under `positions`, at whole pixels. */
export const positionLine = (id: string, at: DiagramPosition): string =>
	`  ${keyOf(id)}: [${Math.round(at.x)}, ${Math.round(at.y)}]`;

/** One position line as the contract reads it, with its id: the same form `positionLine` writes. */
const POSITION =
	/^ {2}(?:([A-Za-z0-9_-]+)|"((?:[^"\\]|\\.)*)"): [ \t]*\[[ \t]*-?\d+[ \t]*,[ \t]*-?\d+[ \t]*\][ \t]*$/;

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

/** The id a position line is keyed by, or undefined for a line that is none. */
const idOf = (text: string): string | undefined => {
	const found = POSITION.exec(text);

	if (found === null) {
		return undefined;
	}

	if (found[1] !== undefined) {
		return found[1];
	}

	try {
		const parsed: unknown = JSON.parse(`"${found[2] ?? ""}"`);

		return Predicate.isString(parsed) ? parsed : undefined;
	} catch {
		return undefined;
	}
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

/**
 * The changes that put boxes where `set` says and take away the lines of `drop`, in the source's
 * front matter. A source with no `positions` gains the block, after the agent's own front matter
 * keys, or a front matter at the very top where it has none. A line that is there is rewritten in
 * place; a new one goes after the block's last line. Every other line stays as it is.
 */
export const positionChanges = (
	source: string,
	set: ReadonlyMap<string, DiagramPosition>,
	drop: ReadonlySet<string> = new Set(),
): Array<Change> => {
	const lines = linesOf(source);
	const front = frontOf(lines);
	const eol = source.includes("\r\n") ? "\r\n" : "\n";
	const changes: Array<Change> = [];
	const written = new Set<string>();

	if (front.block !== undefined) {
		const { block } = front;

		// The `positions:` line itself, where it holds anything after its colon (`positions: {}`).
		const head = lines[block.head];

		if (head !== undefined && !/^positions:[ \t]*$/.test(head.text)) {
			changes.push({ from: head.from, to: head.to, insert: "positions:" });
		}

		for (let index = block.from; index < block.to; index += 1) {
			const line = lines[index];
			const id = line === undefined ? undefined : idOf(line.text);

			if (line === undefined || id === undefined) {
				continue;
			}

			const at = set.get(id);

			if (drop.has(id) || written.has(id)) {
				changes.push({ from: line.from, to: line.next, insert: "" });
			} else if (at !== undefined) {
				const text = positionLine(id, at);

				written.add(id);

				if (text !== line.text) {
					changes.push({ from: line.from, to: line.to, insert: text });
				}
			}
		}
	}

	const added = [...set].flatMap(([id, at]) =>
		written.has(id) || drop.has(id) ? [] : [positionLine(id, at)],
	);

	if (added.length === 0) {
		return changes;
	}

	if (front.block !== undefined) {
		// After the block's last position line, or its head where it has none.
		const last = lines
			.slice(front.block.from, front.block.to)
			.reverse()
			.find((line) => idOf(line.text) !== undefined);

		const after = last ?? lines[front.block.head];
		const at = after?.next ?? 0;

		changes.push({ from: at, to: at, insert: `${added.join(eol)}${eol}` });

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
 * The changes that move boxes (spec §4.6). While the source has no `positions`, the first move
 * writes a line for every box, where it is drawn (`drawn`), the moved ones where they were moved to.
 * From then on, a move changes only the moved boxes' lines. A line for an id the diagram no longer
 * draws goes with it.
 */
export const movePositions = (
	source: string,
	moved: ReadonlyMap<string, DiagramPosition>,
	drawn: ReadonlyMap<string, DiagramPosition>,
): ReadonlyArray<Change> => {
	const given = diagramPositions(source);
	const gone = new Set([...given.keys()].filter((id) => !drawn.has(id) && !moved.has(id)));

	if (given.size === 0) {
		return positionChanges(source, new Map([...drawn, ...moved]), gone);
	}

	return positionChanges(source, moved, gone);
};
