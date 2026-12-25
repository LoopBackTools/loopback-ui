import type { GanttModel, GanttTask } from "../model.ts";
import { DAY, excludedOn, HOUR, isoOf, spanOf, timeOf } from "./layout.ts";
import type { Line, Unit } from "./layout.ts";

/**
 * The gantt editor's keys and the moves they and its drags make (spec §7.5, §7.8): on a task, Enter
 * edits its name; ← and → move its start a day, a week with Shift; ⌥← and ⌥→ its end; ⌥↑ and ⌥↓ its
 * row, into the next section past the first or last of its own; Delete or Backspace deletes it, and
 * ⌘D duplicates it. Each move says where the task goes in the model's own terms, for `patch` to
 * write.
 */

/** What a key on a focused task asks for. */
export type GanttKey =
	| { readonly kind: "edit" }
	| { readonly kind: "start"; readonly by: number }
	| { readonly kind: "end"; readonly by: number }
	| { readonly kind: "row"; readonly by: -1 | 1 }
	| { readonly kind: "delete" }
	| { readonly kind: "duplicate" };

/** A key as it is pressed: its name and the keys held with it. */
export interface Pressed {
	readonly key: string;
	readonly shiftKey: boolean;
	readonly altKey: boolean;
	readonly metaKey: boolean;
	readonly ctrlKey: boolean;
}

/** How far ← and → go: a day, a week with Shift; on an axis of hours, an hour, a day with Shift. */
const stepOf = (unit: Unit, shift: boolean): number => {
	if (!shift) {
		return 1;
	}

	return unit === "day" ? 7 : 24;
};

/** What a key asks of a focused task, or `null` for a key the chart doesn't take. */
export const ganttKeyOf = (pressed: Pressed, unit: Unit): GanttKey | null => {
	const { key, shiftKey, altKey, metaKey, ctrlKey } = pressed;

	if (metaKey || ctrlKey) {
		return key.toLowerCase() === "d" && !altKey && !shiftKey ? { kind: "duplicate" } : null;
	}

	const step = stepOf(unit, shiftKey);

	switch (key) {
		case "Enter":
			return altKey || shiftKey ? null : { kind: "edit" };
		case "ArrowLeft":
			return altKey ? { kind: "end", by: -step } : { kind: "start", by: -step };
		case "ArrowRight":
			return altKey ? { kind: "end", by: step } : { kind: "start", by: step };
		case "ArrowUp":
			return altKey && !shiftKey ? { kind: "row", by: -1 } : null;
		case "ArrowDown":
			return altKey && !shiftKey ? { kind: "row", by: 1 } : null;
		case "Delete":
		case "Backspace":
			return altKey || shiftKey ? null : { kind: "delete" };
		default:
			return null;
	}
};

/** Where a task goes in the model: under section `section`, as its task `at` once it has left its place. */
export interface Placing {
	readonly section: number;
	readonly at: number;
}

/** The id Mermaid gives a task whose line has none: its number among those, from the first down. */
const NUMBERED = /^task\d+$/;

/** The numbered tasks of a chart, by name. */
const byName = (tasks: ReadonlyArray<GanttTask>): ReadonlyMap<string, ReadonlyArray<GanttTask>> => {
	const named = new Map<string, Array<GanttTask>>();

	for (const task of tasks) {
		named.set(task.name, [...(named.get(task.name) ?? []), task]);
	}

	return named;
};

/**
 * Each task of the chart `was`, by its id there, on the chart as it is `now`. A number goes to another
 * task as one before it goes or moves, so a numbered task is the one of its name, where that name is its
 * alone on both; else the one of its number, while every other task has kept its own. One that can't be
 * told is left out, as is one that has gone.
 */
export const tasksIn = (was: GanttModel, now: GanttModel): ReadonlyMap<string, GanttTask> => {
	const before = was.sections.flatMap((section) => section.tasks);
	const after = now.sections.flatMap((section) => section.tasks);
	const here = new Map(after.map((task) => [task.id, task]));
	const there = new Map(before.map((task) => [task.id, task]));
	const namedBefore = byName(before.filter((task) => NUMBERED.test(task.id)));
	const namedAfter = byName(after.filter((task) => NUMBERED.test(task.id)));

	const changed = [...new Set([...there.keys(), ...here.keys()])].filter(
		(id) => NUMBERED.test(id) && there.get(id)?.name !== here.get(id)?.name,
	);

	return new Map(
		before.flatMap((task): ReadonlyArray<readonly [string, GanttTask]> => {
			const numbered = NUMBERED.test(task.id);
			const named = namedAfter.get(task.name) ?? [];
			const alone = namedBefore.get(task.name)?.length === 1 && named.length === 1;
			const kept = !numbered || changed.every((id) => id === task.id);
			const found = numbered && alone ? named[0] : kept ? here.get(task.id) : undefined;

			return found === undefined ? [] : [[task.id, found]];
		}),
	);
};

/** Where a task is: its section, and its place there. */
const placeOf = (model: GanttModel, id: string): Placing | undefined => {
	for (const [section, each] of model.sections.entries()) {
		const at = each.tasks.findIndex((task) => task.id === id);

		if (at !== -1) {
			return { section, at };
		}
	}

	return undefined;
};

/**
 * Where ⌥↑ or ⌥↓ moves a task: a row up or down in its section; past its section's first or last,
 * to the end of the section before it or the start of the one after it. `null` where there is none.
 */
export const rowMoved = (model: GanttModel, id: string, by: -1 | 1): Placing | null => {
	const place = placeOf(model, id);

	if (place === undefined) {
		return null;
	}

	const count = model.sections[place.section]?.tasks.length ?? 0;
	const within = place.at + by;

	if (within >= 0 && within < count) {
		return { section: place.section, at: within };
	}

	const next = model.sections[place.section + by];

	if (next === undefined) {
		return null;
	}

	return by === -1
		? { section: place.section + by, at: next.tasks.length }
		: { section: place.section + by, at: 0 };
};

/** Where a task dropped on a line goes: in a task's place, first under a heading, last in an empty row. */
const landing = (model: GanttModel, line: Line, id: string): Placing => {
	switch (line.kind) {
		case "task":
			return { section: line.section, at: line.at };
		case "section":
			return { section: line.section, at: 0 };
		case "empty":
			return {
				section: line.section,
				at: (model.sections[line.section]?.tasks ?? []).filter((task) => task.id !== id).length,
			};
	}
};

/**
 * Where a task dragged by its grip lands, dropped on line `to` of the chart: in the place of the
 * task it is dropped on, which moves aside for it; first in a section whose heading it is dropped
 * on; last in a section whose empty row it is dropped on. `null` where it doesn't move.
 */
export const dropped = (
	model: GanttModel,
	lines: ReadonlyArray<Line>,
	id: string,
	to: number,
): Placing | null => {
	const place = placeOf(model, id);
	const line = lines[Math.min(Math.max(to, 0), lines.length - 1)];

	if (place === undefined || line === undefined) {
		return null;
	}

	const target = landing(model, line, id);

	return target.section === place.section && target.at === place.at ? null : target;
};

const timedTask = (task: GanttTask, unit: Unit): boolean =>
	unit === "hour" || task.start.includes("T") || task.end.includes("T");

const sizeOf = (unit: Unit): number => (unit === "day" ? DAY : HOUR);

/**
 * Whether a bar moves by its body: its start is a date. One that starts after another (by `after`,
 * or by giving no start) follows that task.
 */
export const movable = (task: GanttTask): boolean => task.startsAfter === undefined;

/** A bar's start moved by `by` units, as the model writes a date. */
export const startMoved = (task: GanttTask, by: number, unit: Unit): string =>
	isoOf(timeOf(task.start) + by * sizeOf(unit), timedTask(task, unit));

/**
 * An end as the model has it, where a bar is drawn to end at `end`: a day the chart excludes, where
 * the bar would end, is where the next day it doesn't exclude starts (Mermaid draws it there, and
 * counts it no longer). It ends at least a unit after it starts.
 */
const endAt = (model: GanttModel, task: GanttTask, end: number, unit: Unit): string => {
	const size = sizeOf(unit);
	let at = Math.max(end, timeOf(task.start) + size);

	while (unit === "day" && excludedOn(model.excludes, at)) {
		at += DAY;
	}

	return isoOf(at, timedTask(task, unit));
};

/** Where an end goes when its drawn end is dragged `by` units on: where it is let go. */
export const endDropped = (model: GanttModel, task: GanttTask, by: number, unit: Unit): string =>
	endAt(model, task, spanOf(model, task).to + by * sizeOf(unit), unit);

/**
 * Where ⌥← or ⌥→ moves an end: by days the chart doesn't exclude, so each press takes in or gives up
 * a day of work, as Mermaid counts a length.
 */
export const endStepped = (model: GanttModel, task: GanttTask, by: number, unit: Unit): string => {
	if (unit === "hour") {
		return endDropped(model, task, by, unit);
	}

	const start = timeOf(task.start);
	const step = Math.sign(by) * DAY;
	let end = spanOf(model, task).to;

	for (let left = Math.abs(by); left > 0 && end + step > start; left -= 1) {
		end += step;

		// The day before the end is one the chart excludes: it counts for nothing, so go on past it.
		while (excludedOn(model.excludes, end - DAY) && end + step > start) {
			end += step;
		}
	}

	return endAt(model, task, end, unit);
};
