import type { ChangeSet, Line, Text } from "@codemirror/state";
import { foldNotes } from "@loopbacktools/client";
import type { Anchor } from "@loopbacktools/client";
import type { DiagramAsk } from "../asks.ts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { carriedOn } from "../asks.ts";
import type { DraftNote, ReviewDrafting } from "../review/draft.ts";
import { blockNumber, contentOf, shownAt, shownOn } from "../review/place.ts";
import { read } from "./mermaid.ts";
import type { DiagramModel } from "./model.ts";
import { samePart } from "./pins.tsx";
import { partsAt, statementMap, statementsOf } from "./statements.ts";
import type { Part, Statement } from "./statements.ts";
import type { StatementMap } from "./statements.ts";
import type { WorkingDocument } from "./working.ts";

/**
 * Notes on a diagram's parts (spec §7.3 to §7.7, §5.2): the anchor a note on a part takes, the part
 * a note's anchor is on, and where it is in words, each read from the diagram as Mermaid reads the
 * source the note's lines are counted in.
 *
 * A box, a group and a participant are named by their id (`region`), which an edit never moves. An
 * arrow, a sequence's row, a gantt's task and a chart's row have no id of their own, so a note on one
 * is on its statement's lines (`lines`), counted in the source the person sees: the working source,
 * front matter and its `positions` included.
 */

/** A source as Mermaid read it: its model, and the statement map that says which lines say what. */
export interface Reading {
	readonly source: string;
	readonly model: DiagramModel;
	readonly map: StatementMap;
}

/** The parts a note is on by id: what the source names. */
const NAMED: ReadonlySet<Part["kind"]> = new Set(["box", "group", "column"]);

/** Whether a note on `part` is on it by its id (`region`), rather than by its statement's lines. */
export const byId = (
	part: Part,
): part is Extract<Part, { readonly kind: "box" | "group" | "column" }> => NAMED.has(part.kind);

/** The parts a note is on by lines: what joins two others, or a row of a list. */
const LINED: ReadonlySet<Part["kind"]> = new Set(["arrow", "row", "task", "cell"]);

/** A statement's lines, as a note on them names them. */
const linesOf = (statement: Statement) => ({ start: statement.line, end: statement.endLine });

/**
 * The anchor of a note on `part` of diagram `block`, as `map` (the working source's) says where its
 * statement is: a box's, a group's or a participant's id; an arrow's, a row's, a task's or a cell's
 * statement's lines. `undefined` where the map has no statement for it.
 */
export const anchorOn = (block: number, part: Part, map: StatementMap): Anchor | undefined => {
	if (byId(part)) {
		return { block, region: part.id };
	}

	const [statement] = statementsOf(map, part);

	return statement === undefined ? undefined : { block, lines: linesOf(statement) };
};

/**
 * The part a note is on, of the diagram as `reading` has it: the box, group or participant its id
 * names; or the arrow, row, task or chart row whose statement's lines are exactly its lines.
 * `undefined` for a note on the whole diagram, on lines that are no one part's, or on what the
 * diagram doesn't have.
 */
export const partOn = (on: Anchor, reading: Reading | undefined): Part | undefined => {
	if (reading === undefined) {
		return undefined;
	}

	const { model, map } = reading;

	if (on.region !== undefined) {
		const id = on.region;

		switch (model.family) {
			case "canvas":
				return model.boxes.some((box) => box.id === id)
					? { kind: "box", id }
					: model.groups.some((group) => group.id === id)
						? { kind: "group", id }
						: undefined;
			case "sequence":
				return model.columns.some((column) => column.id === id)
					? { kind: "column", id }
					: undefined;
			default:
				return undefined;
		}
	}

	const { lines } = on;

	if (lines === undefined) {
		return undefined;
	}

	const statement = map.statements.find(
		(each) => each.line === lines.start && each.endLine === lines.end,
	);

	return statement?.declares.find((part) => LINED.has(part.kind));
};

/** "line 26", "lines 3 to 5". */
const linesWords = (start: number, end: number): string =>
	start === end ? `on line ${start}` : `on lines ${start} to ${end}`;

/** A box by its name, the first line of what it shows, or its id where it shows none. */
const boxName = (model: Extract<DiagramModel, { family: "canvas" }>, id: string): string => {
	const name = model.boxes.find((box) => box.id === id)?.name ?? "";

	return name === "" ? id : name;
};

/** A participant by what its header shows: its alias, else its id. */
const columnName = (model: Extract<DiagramModel, { family: "sequence" }>, id: string): string =>
	model.columns.find((column) => column.id === id)?.alias ?? id;

/** The row of a chart a part is: a row, or a cell's row. */
const chartRowOf = (part: Part): number | undefined => {
	switch (part.kind) {
		case "row":
			return part.nth;
		case "cell":
			return part.row;
		default:
			return undefined;
	}
};

/** What `part` of `model` is, in a note's words. */
const partWords = (part: Part, model: DiagramModel): string | undefined => {
	switch (model.family) {
		case "canvas":
			switch (part.kind) {
				case "box":
					return `on the box ${boxName(model, part.id)}`;
				case "group":
					return `on the group ${model.groups.find((group) => group.id === part.id)?.name ?? part.id}`;
				case "arrow":
					return `on the arrow ${boxName(model, part.from)} → ${boxName(model, part.to)}`;
				default:
					return undefined;
			}

		case "sequence": {
			if (part.kind === "column") {
				return `on ${columnName(model, part.id)}`;
			}

			if (part.kind !== "row") {
				return undefined;
			}

			const row = model.rows[part.nth];

			return row?.kind === "message"
				? `on row ${part.nth + 1}, ${columnName(model, row.from)} → ${columnName(model, row.to)}`
				: `on row ${part.nth + 1}`;
		}

		case "gantt": {
			if (part.kind !== "task") {
				return undefined;
			}

			const task = model.sections
				.flatMap((section) => section.tasks)
				.find((each) => each.id === part.id);

			return task === undefined ? undefined : `on the task ${task.name}`;
		}

		case "chart": {
			const row = model.rows[chartRowOf(part) ?? -1];

			return row === undefined ? undefined : `on the row ${row.label}`;
		}

		case "source":
			return undefined;
	}
};

/**
 * Where a note is on a diagram, in words, as the card lists it (d1, d2): "on the arrow retrier →
 * DEAD_LETTERS", "on the box Alert on-call", "on row 6, RETRIES → retrier", "on the task Contract";
 * "on lines 3 to 5" for lines that are no one part's; "on the diagram" for the whole of it. A part
 * `reading` doesn't have, or before it is read, is said by its id or its lines.
 */
export const placeWords = (on: Anchor, reading: Reading | undefined): string => {
	const part = partOn(on, reading);

	const named =
		part === undefined || reading === undefined ? undefined : partWords(part, reading.model);

	if (named !== undefined) {
		return named;
	}

	if (on.region !== undefined) {
		return `on ${on.region}`;
	}

	return on.lines === undefined ? "on the diagram" : linesWords(on.lines.start, on.lines.end);
};

// ---------------------------------------------------------------------------------------------
// Reading the sources notes are counted in.
// ---------------------------------------------------------------------------------------------

/** Each source read, as `readingOf` read it: `null` where Mermaid refused it. */
const readings = new Map<string, Promise<Reading | null>>();

/** How many readings are kept: the working source as it changes, and each round's that has notes. */
const KEPT = 12;

/**
 * A source as Mermaid reads it, its model and its statement map (`Reading`), read once for each
 * source while it is among the last few read: `null` where Mermaid refuses it.
 */
export const readingOf = (source: string): Promise<Reading | null> => {
	const kept = readings.get(source);

	if (kept !== undefined) {
		return kept;
	}

	const reading = (async (): Promise<Reading | null> => {
		const answer = await read(source);

		if (!answer.ok) {
			return null;
		}

		const map = await statementMap(source, answer.type);

		return map.refused === undefined ? { source, model: answer.value, map } : null;
	})().catch(() => {
		// Mermaid didn't answer (its chunk didn't load): the next ask reads it again.
		readings.delete(source);

		return null;
	});

	readings.set(source, reading);

	if (readings.size > KEPT) {
		readings.delete(readings.keys().next().value ?? source);
	}

	return reading;
};

/**
 * Each of `sources` as Mermaid reads it (`readingOf`), by source, as each is read: one not read yet,
 * or that Mermaid refuses, is not in it.
 */
export const useReadings = (sources: ReadonlyArray<string>): ReadonlyMap<string, Reading> => {
	const wanted = useMemo(() => [...new Set(sources)], [sources]);
	const [read, setRead] = useState<ReadonlyMap<string, Reading>>(() => new Map());

	useEffect(() => {
		let current = true;

		void Promise.all(wanted.map(readingOf)).then((each) => {
			if (current) {
				setRead(
					new Map(
						each.flatMap((reading) =>
							reading === null ? [] : [[reading.source, reading] as const],
						),
					),
				);
			}
		});

		return () => {
			current = false;
		};
	}, [wanted]);

	return read;
};

/**
 * The source a sent note on a review's diagram `block`, made on round `round`, counts its lines in:
 * what the person's reply on that round carried of it, where it edited the diagram, else the round's
 * own (spec §5.2). `undefined` for a round the review no longer shows.
 */
export const linedSource = (ask: DiagramAsk, round: number, block: number): string | undefined => {
	const carried = carriedOn(ask.thread, round).get(block);

	if (carried !== undefined) {
		return carried;
	}

	const shown = shownAt(ask, round);
	const at = shown === undefined ? undefined : contentOf(shown)[block - 1];

	return at?.type === "diagram" ? at.source : undefined;
};

/** The sources the sent notes on a review's diagram `block` count their lines in, a source once. */
export const notedSources = (ask: DiagramAsk, block: number): ReadonlyArray<string> => {
	const rounds = new Set(
		foldNotes(ask.thread).notes.flatMap((note) =>
			blockNumber(note.on) === block ? [note.version] : [],
		),
	);

	return [...rounds].flatMap((round) => {
		const source = linedSource(ask, round, block);

		return source === undefined ? [] : [source];
	});
};

// ---------------------------------------------------------------------------------------------
// A draft note's lines, kept on what they were on as the working source changes.
// ---------------------------------------------------------------------------------------------

/**
 * A key for a source, the same for the same text: what a draft note's lines are counted in
 * (`Held["counted"]`), so a note is carried only through changes of that source. Its length and a
 * 32-bit FNV-1a hash of its characters.
 */
export const sourceKey = (source: string): string => {
	let hash = 2_166_136_261;

	for (let at = 0; at < source.length; at++) {
		hash = Math.imul(hash ^ source.charCodeAt(at), 16_777_619);
	}

	return `${source.length.toString(36)}.${(hash >>> 0).toString(36)}`;
};

/** A note fallen to the whole diagram, its lines gone from under it, marked so (`fell`), as an edit in place marks one. */
const fallen = (note: DraftNote, block: number): DraftNote => ({
	key: note.key,
	text: note.text,
	on: { block },
	fell: "lines",
});

/**
 * The part a statement declares that a held note is on: the held part itself, or failing that (its
 * number moved, its ends retargeted), an arrow between the same ends, or the first of its kind.
 */
const sameKind = (declares: ReadonlyArray<Part>, held: Part): Part | undefined =>
	declares.find((part) => samePart(part, held)) ??
	declares.find(
		(part) =>
			part.kind === "arrow" &&
			held.kind === "arrow" &&
			part.from === held.from &&
			part.to === held.to,
	) ??
	declares.find((part) => part.kind === held.kind);

/** Where a line's words start, past its indent. */
const pastIndent = (line: Line): number => line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0);

/** Where a note's lines are in `doc`: its first statement's start, past its indent, and its last line's end. */
const rangeOf = (
	doc: Text,
	lines: { readonly start: number; readonly end: number },
): { readonly from: number; readonly to: number } | undefined => {
	if (lines.start < 1 || lines.end > doc.lines || lines.start > lines.end) {
		return undefined;
	}

	return { from: pastIndent(doc.line(lines.start)), to: doc.line(lines.end).to };
};

/**
 * Where `change` set down again what it took from `range` of `before`: a row or a task that is moved
 * is taken out of its place and written, word for word, into another, all in one change. Only its
 * indent may differ, as in or out of a block. `undefined` where the change wrote those lines nowhere,
 * only as part of longer ones, or more than once, where nothing says which of them it went to.
 */
const setDown = (
	before: Text,
	range: { readonly from: number; readonly to: number },
	change: ChangeSet,
	after: Text,
): { readonly from: number; readonly to: number } | undefined => {
	const words = before.sliceString(range.from, range.to).trimEnd();
	const places: Array<{ readonly from: number; readonly to: number }> = [];

	if (words === "") {
		return undefined;
	}

	change.iterChanges((_fromA, _toA, fromB, toB) => {
		for (let at = fromB; at < toB; at = after.lineAt(at).to + 1) {
			const from = pastIndent(after.lineAt(at));
			const to = from + words.length;

			if (
				from >= fromB &&
				to <= toB &&
				after.sliceString(from, to) === words &&
				after.sliceString(to, after.lineAt(to).to).trim() === ""
			) {
				places.push({ from, to });
			}
		}
	});

	return places.length === 1 ? places[0] : undefined;
};

/** How long the source rests before a carried note's part is read again: as long as typing waits (spec §4.7). */
const SETTLE_MS = 300;

/**
 * Keeps the person's draft notes on diagram `block`'s lines on what they were on as its working source
 * changes (spec §5.2: the lines sent are counted in the source the reply carries).
 *
 * - **While the tab is open,** each change the working document hears (`changes`: the person's own, a
 *   peer's, an Undo or a Redo) carries a note counted in the source before it, at once: its
 *   statement's start and its last line's end are mapped through the change, and its lines become
 *   the lines they land on. A statement the change moved, taken out and written elsewhere, has its
 *   note go with it (`setDown`). Once the source rests, a note held on a part (an arrow, a row, a
 *   task, a chart's row) has that part read again at its statement's start (`partsAt`), in the
 *   source as it is then, and takes that part and its statement's lines: so a row's number follows a
 *   row added above it, and Undo takes it back.
 * - **A note counted in a source the tab never had** (kept from an earlier visit, while others edited
 *   on) is found again by its part (`anchorOn`) in the working source.
 * - **A note whose lines or part are gone** (deleted; or, once the room has the working source in
 *   step, not found by its part) falls to the whole diagram, marked `fell: "lines"`.
 */
export const useCarriedNotes = (
	working: WorkingDocument | undefined,
	drafting: ReviewDrafting,
	block: number,
): void => {
	const now = useRef(drafting);
	useLayoutEffect(() => {
		now.current = drafting;
	});

	useEffect(() => {
		if (working === undefined) {
			return undefined;
		}

		let current = true;
		let resting: ReturnType<typeof setTimeout> | undefined;

		/** Whether a note is the person's draft on this diagram's lines, held. */
		const heldHere = (note: DraftNote) =>
			blockNumber(note.on) === block &&
			note.held !== undefined &&
			shownOn(note.on)?.lines !== undefined;

		/**
		 * Each note held on a part, read again in the source as it is: one counted in it, at its
		 * statement's start; one counted in another, by its part's identity.
		 */
		const settle = () => {
			const source = working.source();
			const key = sourceKey(source);

			if (
				!now.current.draft.notes.some((note) => heldHere(note) && note.held?.part !== undefined)
			) {
				return;
			}

			void readingOf(source).then((reading) => {
				// A source that doesn't parse leaves the lines as carried: the next change reads again.
				if (!current || reading === null || working.source() !== source) {
					return;
				}

				const doc = working.state().doc;
				// Not found is gone only once the room has the source in step: until then, it may be the
				// agent's source, which a part the person added isn't in yet.
				const inStep = working.rev() > 0;

				now.current.carry((note) => {
					const held = note.held;
					const lines = shownOn(note.on)?.lines;

					if (!heldHere(note) || held?.part === undefined || lines === undefined) {
						return note;
					}

					if (held.counted !== key) {
						const on = anchorOn(block, held.part, reading.map);

						if (on === undefined) {
							return inStep ? fallen(note, block) : note;
						}

						return { ...note, on, held: { counted: key, part: held.part } };
					}

					const range = rangeOf(doc, lines);

					const part =
						range === undefined ? undefined : sameKind(partsAt(reading.map, range.from), held.part);

					const [statement] = part === undefined ? [] : statementsOf(reading.map, part);

					if (part === undefined || statement === undefined) {
						return fallen(note, block);
					}

					const at = { start: statement.line, end: statement.endLine };

					return at.start === lines.start && at.end === lines.end && samePart(part, held.part)
						? note
						: { ...note, on: { block, lines: at }, held: { counted: key, part } };
				});
			});
		};

		/** Each held note counted in `before`, carried through `change` to the source now. */
		const carry = (before: Text, change: ChangeSet) => {
			if (!now.current.draft.notes.some(heldHere)) {
				return;
			}

			const after = working.state().doc;
			const was = sourceKey(before.toString());
			const is = sourceKey(after.toString());

			now.current.carry((note) => {
				const lines = shownOn(note.on)?.lines;
				const held = note.held;

				if (!heldHere(note) || held?.counted !== was || lines === undefined) {
					return note;
				}

				const range = rangeOf(before, lines);

				if (range === undefined) {
					return fallen(note, block);
				}

				const from = change.mapPos(range.from, 1);
				const to = change.mapPos(range.to, -1);

				// Its statement's text all deleted: moved elsewhere, or the lines it was on are gone.
				const at = to > from ? { from, to } : setDown(before, range, change, after);

				if (at === undefined) {
					return fallen(note, block);
				}

				return {
					...note,
					on: {
						block,
						lines: { start: after.lineAt(at.from).number, end: after.lineAt(at.to).number },
					},
					held: { ...held, counted: is },
				};
			});

			clearTimeout(resting);
			resting = setTimeout(settle, SETTLE_MS);
		};

		settle();
		const stop = working.changes(carry);

		return () => {
			current = false;
			clearTimeout(resting);
			stop();
		};
	}, [working, block]);
};
