import type { Change, DiagramPosition } from "@loopbacktools/client";
import { MAX_WORDS } from "@loopbacktools/client";
import { Predicate } from "effect";
import { patchCanvas } from "./patch/canvas.ts";
import type { CanvasEdit } from "./patch/canvas.ts";
import { patchChart } from "./patch/charts.ts";
import type { ChartEdit } from "./patch/charts.ts";
import { patchGantt } from "./patch/gantt.ts";
import type { GanttEdit } from "./patch/gantt.ts";
import { patchSequence } from "./patch/sequence.ts";
import type { SequenceEdit } from "./patch/sequence.ts";
import { refuse, Text } from "./patch/text.ts";
import type { Done } from "./patch/text.ts";
import type { StatementMap } from "./statements.ts";
import { familyOf } from "./types.ts";

/**
 * Each edit an editor makes, as a change to the statements it touches (spec §4.3): every other
 * statement stays as the agent wrote it, byte for byte. An edit names the model it was made on, as
 * the editor holds it, and what it changes; `patch` finds the statements in the map and has the
 * family's writer print what changed. Each family's edits and patch are a module of `patch/`:
 * `canvas.ts` (with `graph.ts`, `groups.ts` and `naming.ts`), `sequence.ts`, `gantt.ts` and
 * `charts.ts`, on what they share, `text.ts` and `ids.ts`.
 */

// Each family's edits, and the ids, the checks and the gantt keyword a patch works with.
export type { CanvasEdit, NewArrow, NewBox } from "./patch/canvas.ts";

export type { ChartEdit } from "./patch/charts.ts";

export { newTaskId, type GanttEdit } from "./patch/gantt.ts";

export { groupId } from "./patch/groups.ts";

export { newBoxId, newId } from "./patch/ids.ts";

export type { SequenceEdit } from "./patch/sequence.ts";

export { applyChanges, type ArrowRef } from "./patch/text.ts";

export { inclusiveEndDates } from "./write/gantt.ts";

/** One edit an editor makes, by family: one member for each row of spec §4.3. */
export type DiagramEdit = CanvasEdit | SequenceEdit | GanttEdit | ChartEdit;

/**
 * An edit as text: the changes to the source (offsets into it before the edit, sorted, not
 * overlapping), a plain phrase of what it did (at most `MAX_WORDS` characters), and whether it only
 * moved boxes. Or why it can't be made on the drawing.
 */
export type Patched =
	| { readonly changes: ReadonlyArray<Change>; readonly says: string; readonly move: boolean }
	| { readonly refused: string };

/** What an edit says, cut short past what the room takes of it. */
const phrase = (text: string): string =>
	text.length > MAX_WORDS ? text.slice(0, MAX_WORDS).trimEnd() : text;

const isCanvasEdit = (edit: DiagramEdit): edit is CanvasEdit => edit.model.family === "canvas";

const isSequenceEdit = (edit: DiagramEdit): edit is SequenceEdit =>
	edit.model.family === "sequence";

const isGanttEdit = (edit: DiagramEdit): edit is GanttEdit => edit.model.family === "gantt";

const isChartEdit = (edit: DiagramEdit): edit is ChartEdit => edit.model.family === "chart";

/** An edit made by its family's patch. */
const run = (
	text: Text,
	edit: DiagramEdit,
	drawn: ReadonlyMap<string, DiagramPosition> | undefined,
): Done => {
	if (isCanvasEdit(edit)) {
		return patchCanvas(text, edit, drawn);
	}

	if (isSequenceEdit(edit)) {
		return { says: patchSequence(text, edit), move: false };
	}

	if (isGanttEdit(edit)) {
		return { says: patchGantt(text, edit), move: false };
	}

	if (isChartEdit(edit)) {
		return { says: patchChart(text, edit), move: false };
	}

	return refuse("A diagram of this kind is edited in its source.");
};

/**
 * An edit as a change to the statements it touches (spec §4.3), and where a canvas diagram's boxes
 * sit (§4.6): the first edit of a diagram with no `positions` writes a line for every box where it
 * is `drawn`, and later edits keep the lines in step with the boxes. A map that isn't `whole` can't
 * be patched, and is edited as text; an edit a writer can't print is refused with why.
 */
export const patch = (
	source: string,
	map: StatementMap,
	edit: DiagramEdit,
	drawn?: ReadonlyMap<string, DiagramPosition>,
): Patched => {
	if (map.refused !== undefined || !map.whole) {
		return {
			refused: "Edit this diagram in its source: the drawing can't tell which line says what.",
		};
	}

	if (
		familyOf(map.type) !== edit.model.family ||
		("type" in edit.model && edit.model.type !== map.type)
	) {
		return { refused: "The edit was made on another diagram." };
	}

	const text = new Text(source, map);

	try {
		const done = run(text, edit, drawn);

		return { changes: text.changes(), says: phrase(done.says), move: done.move };
	} catch (error) {
		// A refusal of the edit, or a writer's of what it can't print: either is the answer.
		if (Predicate.isError(error) && (error.name === "Refusal" || error.name === "Unwritable")) {
			return { refused: error.message };
		}

		throw error;
	}
};
