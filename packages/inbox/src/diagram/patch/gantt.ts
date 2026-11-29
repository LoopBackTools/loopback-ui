import type { GanttModel, GanttTask } from "../model.ts";
import type { Statement } from "../statements.ts";
import {
	editStatement as editGanttStatement,
	inclusiveEndDates,
	startsAfter,
	writeStatement as writeGanttStatement,
} from "../write/gantt.ts";
import type { GanttDeclared } from "../write/gantt.ts";
import { refuse, said, statementOf } from "./text.ts";
import type { Text } from "./text.ts";

/** A gantt edit as a change to the statements it touches (spec §4.3), its dates as Mermaid works them out. */

/** A gantt edit. Sections are counted from 0, in the model's order; dates are the model's ISO dates. */
export type GanttEdit = { readonly model: GanttModel } &
	/** A bar dragged: it starts on `start`, its length kept. */
	(
		| { readonly kind: "move-start"; readonly id: string; readonly start: string }
		/** A bar's end dragged: it ends on `end`, a length where it had one. */
		| { readonly kind: "move-end"; readonly id: string; readonly end: string }
		/** A task moved under section `section`, so that it is the section's task `at`. */
		| {
				readonly kind: "move-task";
				readonly id: string;
				readonly section: number;
				readonly at: number;
		  }
		| { readonly kind: "rename-task"; readonly id: string; readonly name: string }
		| { readonly kind: "rename-section"; readonly section: number; readonly name: string }
		/** A task, last in its section, from `start` for `duration` (`1d`). Its id is the next `t<n>`. */
		| {
				readonly kind: "add-task";
				readonly section: number;
				readonly name: string;
				readonly start: string;
				readonly duration: string;
		  }
		| { readonly kind: "duplicate-task"; readonly id: string }
		| { readonly kind: "delete-task"; readonly id: string }
	);

/** The id a new task of a gantt gets: the next `t<n>` no task has. */
export const newTaskId = (model: GanttModel): string => {
	const ids = new Set(model.sections.flatMap((section) => section.tasks.map((task) => task.id)));
	let n = ids.size + 1;

	while (ids.has(`t${n}`)) {
		n += 1;
	}

	return `t${n}`;
};

const ISO = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?$/;

const millisOf = (iso: string): number => {
	const found = ISO.exec(iso) ?? refuse(`A date like 2026-12-03, not ${iso}.`);

	const [year, month, day, hour, minute] = found
		.slice(1)
		.map((part) => (part === undefined ? 0 : Number(part)));

	return Date.UTC(year ?? 0, (month ?? 1) - 1, day ?? 1, hour ?? 0, minute ?? 0);
};

const pad = (value: number) => String(value).padStart(2, "0");

const isoOf = (millis: number, withTime: boolean): string => {
	const date = new Date(millis);
	const day = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
	const time = `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;

	return withTime && time !== "00:00" ? `${day}T${time}` : day;
};

/** A date moved on by `delta` milliseconds, in the form the model gives dates. */
const shifted = (iso: string, delta: number): string =>
	isoOf(millisOf(iso) + delta, iso.includes("T"));

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;

/** A duration's units, in milliseconds, as Mermaid's durations read them. */
const UNITS = new Map([
	["ms", 1],
	["s", 1000],
	["m", 60_000],
	["h", 3_600_000],
	["d", DAY],
	["w", 7 * DAY],
]);

/** Whether a day is one a gantt's `excludes` leaves out: `weekends`, a weekday's name, or a date. */
const excludedOn = (model: GanttModel, millis: number): boolean => {
	const date = new Date(millis);

	const weekday =
		["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][
			date.getUTCDay()
		] ?? "";

	const day = isoOf(millis, false);

	return model.excludes.some((each) => {
		const word = each.trim().toLowerCase();

		return (
			(word === "weekends" && (weekday === "saturday" || weekday === "sunday")) ||
			word === weekday ||
			word === day
		);
	});
};

/**
 * The time Mermaid takes off a length for the days the chart excludes between `from` and `to`: its
 * checkTaskDates adds a day to an end that isn't a date given as `YYYY-MM-DD` for each day it
 * excludes after the start, up to the end, whatever the length's unit.
 */
const excludedBetween = (model: GanttModel, from: number, to: number): number => {
	let days = 0;

	for (let at = from + DAY; at <= to; at += DAY) {
		days += excludedOn(model, at) ? 1 : 0;
	}

	return days * DAY;
};

/** A length in the unit `unit`, where it comes out whole; else in days, hours or minutes. */
const spelled = (length: number, unit: string): string => {
	const count = length / (UNITS.get(unit) ?? DAY);

	if (Number.isInteger(count)) {
		return `${count}${unit}`;
	}

	const whole = [
		[DAY, "d"],
		[HOUR, "h"],
		[MINUTE, "m"],
	] as const;

	const [size, name] = whole.find(([each]) => length % each === 0) ?? [1, "ms"];

	return `${length / size}${name}`;
};

/**
 * A length from `start` to `end`, in the unit `like` is in where it comes out whole (spec §4.3), the
 * days the chart excludes taken off as Mermaid adds them back, to the hour and minute.
 */
const durationBetween = (model: GanttModel, start: string, end: string, like: string): string => {
	const unit = /^\d+(?:\.\d+)?(ms|[smhdw])$/.exec(like)?.[1] ?? "d";
	const from = millisOf(start);
	const to = millisOf(end);

	if (to < from) {
		return refuse("A bar can't end before it starts.");
	}

	return spelled(Math.max(to - from - excludedBetween(model, from, to), 0), unit);
};

/**
 * Whether Mermaid takes an end date as given: one written `YYYY-MM-DD` (its `manualEndTime`). Any
 * other it moves on past the days the chart excludes, as it does a length.
 */
const manualEnds = (model: GanttModel): boolean =>
	model.dateFormat.trim() === "YYYY-MM-DD" || model.excludes.length === 0;

/** An end date as the source gives it, where Mermaid moved it on past excluded days from `start`. */
const givenEnd = (model: GanttModel, start: string, end: string): string =>
	manualEnds(model)
		? end
		: isoOf(
				millisOf(end) - excludedBetween(model, millisOf(start), millisOf(end)),
				end.includes("T"),
			);

const tasksOf = (model: GanttModel): Array<GanttTask> =>
	model.sections.flatMap((section) => section.tasks);

const taskOf = (model: GanttModel, id: string): GanttTask =>
	tasksOf(model).find((task) => task.id === id) ?? refuse(`No task ${id}.`);

/** The section statements, by the model's sections: a leading `""` section has none. */
const sectionStatements = (text: Text, model: GanttModel): Array<Statement | undefined> => {
	const opens = text.statements.filter((each) => each.kind === "open");
	const leading = model.sections[0]?.name === "" && model.sections.length === opens.length + 1;

	if (!leading && model.sections.length !== opens.length) {
		return refuse(
			"The chart's sections can't be told apart on the drawing (two in a row share a name).",
		);
	}

	return leading ? [undefined, ...opens] : opens;
};

export const patchGantt = (text: Text, edit: GanttEdit): string => {
	const { model } = edit;
	const inclusive = inclusiveEndDates(text.source);

	const declared = (task: GanttTask): GanttDeclared => ({
		kind: "task",
		task,
		dateFormat: model.dateFormat,
		inclusiveEndDates: inclusive,
	});

	const editTask = (id: string, change: (task: GanttTask) => GanttTask): void => {
		const task = taskOf(model, id);
		const statement = statementOf(text, { kind: "task", id });

		const edited = editGanttStatement(
			text.textOf(statement),
			declared(task),
			declared(change(task)),
		);

		if (edited === null) {
			return refuse(`The task ${said(task.name)} can't change that way on the drawing.`);
		}

		text.replace(statement, edited);
	};

	switch (edit.kind) {
		case "move-start": {
			const task = taskOf(model, edit.id);
			const delta = millisOf(edit.start) - millisOf(task.start);

			// Its length is kept (ruling U6-R13): a length as it is, an end date moved with it, and an end
			// `until` another task as the length it has, as a start `after` another becomes a date. A
			// bar drawn ending before it starts has no length to give: its end date moves with it.
			editTask(edit.id, (was) => {
				const { startsAfter: _after, endsUntil: _until, ...rest } = was;

				if (was.duration !== undefined) {
					return { ...rest, start: edit.start };
				}

				return was.endsUntil === undefined || millisOf(was.end) < millisOf(was.start)
					? { ...rest, start: edit.start, end: shifted(givenEnd(model, was.start, was.end), delta) }
					: {
							...rest,
							start: edit.start,
							end: shifted(was.end, delta),
							duration: durationBetween(model, was.start, was.end, "1d"),
						};
			});

			return `moved bar ${said(task.name)}`;
		}

		case "move-end": {
			const task = taskOf(model, edit.id);

			// An end given `until` another task is a date once dragged.
			editTask(edit.id, (was) => {
				const { endsUntil: _until, ...rest } = was;

				return was.duration === undefined
					? { ...rest, end: edit.end }
					: {
							...rest,
							end: edit.end,
							duration: durationBetween(model, was.start, edit.end, was.duration),
						};
			});

			return `changed the end of ${said(task.name)}`;
		}

		case "rename-task": {
			const task = taskOf(model, edit.id);

			editTask(edit.id, (was) => ({ ...was, name: edit.name }));

			return `renamed task ${said(task.name)} to ${said(edit.name)}`;
		}

		case "rename-section": {
			const section = model.sections[edit.section] ?? refuse(`No section ${edit.section + 1}.`);

			if (
				[model.sections[edit.section - 1], model.sections[edit.section + 1]].some(
					(next) => next?.name === edit.name,
				)
			) {
				return refuse(
					"Two sections side by side can't share a name: the chart would read them as one.",
				);
			}

			const statement =
				sectionStatements(text, model)[edit.section] ??
				refuse("The tasks before the first section have no heading to rename.");

			const edited = editGanttStatement(
				text.textOf(statement),
				{ kind: "section", name: section.name },
				{ kind: "section", name: edit.name },
			);

			if (edited === null) {
				return refuse(`The section ${said(section.name)} can't be renamed on the drawing.`);
			}

			text.replace(statement, edited);

			return `renamed section ${said(section.name)} to ${said(edit.name)}`;
		}

		case "move-task": {
			const task = taskOf(model, edit.id);
			const sections = sectionStatements(text, model);
			const target = model.sections[edit.section] ?? refuse(`No section ${edit.section + 1}.`);
			const statement = statementOf(text, { kind: "task", id: edit.id });
			const written = text.textOf(statement);
			const left = target.tasks.filter((each) => each.id !== edit.id);

			if (edit.at < 0 || edit.at > left.length) {
				return refuse(`No place ${edit.at + 1} in the section ${said(target.name)}.`);
			}

			const before = left[edit.at - 1];

			text.remove(statement);

			if (before !== undefined) {
				const anchor = statementOf(text, { kind: "task", id: before.id });

				text.after(anchor, `${text.indentOf(anchor)}${written}`);
			} else {
				const heading = sections[edit.section];
				const next = left[0];

				const indent =
					next === undefined
						? text.indentOf(statement)
						: text.indentOf(statementOf(text, { kind: "task", id: next.id }));

				if (heading !== undefined) {
					text.after(heading, `${indent}${written}`);
				} else if (next !== undefined) {
					text.before(statementOf(text, { kind: "task", id: next.id }), `${indent}${written}`);
				} else {
					return refuse("The tasks before the first section have no heading to go under.");
				}
			}

			return `moved ${said(task.name)} to ${said(target.name || `section ${edit.section + 1}`)}`;
		}

		case "add-task":
		case "duplicate-task": {
			const id = newTaskId(model);
			const copied = edit.kind === "duplicate-task" ? taskOf(model, edit.id) : undefined;

			const section =
				copied === undefined
					? (model.sections[edit.kind === "add-task" ? edit.section : 0] ??
						refuse("No such section."))
					: (model.sections.find((each) => each.tasks.some((task) => task.id === copied.id)) ??
						refuse("No such section."));

			const task: GanttTask =
				copied === undefined && edit.kind === "add-task"
					? {
							id,
							name: edit.name,
							start: edit.start,
							end: edit.start,
							duration: edit.duration,
							tags: [],
						}
					: { ...(copied ?? refuse("No task.")), id };

			const last = copied ?? section.tasks.at(-1);
			const line = (indent: string) => writeGanttStatement(declared(task), indent);

			if (last !== undefined) {
				const anchor = statementOf(text, { kind: "task", id: last.id });

				text.after(anchor, line(text.indentOf(anchor)));
			} else {
				const heading = sectionStatements(text, model)[model.sections.indexOf(section)];

				if (heading === undefined) {
					return refuse("The section has no heading to put a task under.");
				}

				text.after(heading, line(text.indentOf(heading)));
			}

			return copied === undefined
				? `added task ${said(task.name)}`
				: `duplicated ${said(copied.name)}`;
		}

		case "delete-task": {
			const task = taskOf(model, edit.id);

			if (
				tasksOf(model).some(
					(each) =>
						each.id !== edit.id &&
						(each.startsAfter ?? "").split(" ").includes(edit.id) &&
						startsAfter(text.textOf(statementOf(text, { kind: "task", id: each.id })), edit.id),
				)
			) {
				return refuse(`Another task starts after ${said(task.name)}: change it first.`);
			}

			// One that ends `until` it would end nowhere, as one that starts after it would start nowhere.
			if (tasksOf(model).some((each) => (each.endsUntil ?? "").split(" ").includes(edit.id))) {
				return refuse(`Another task ends when ${said(task.name)} starts: change it first.`);
			}

			text.remove(statementOf(text, { kind: "task", id: edit.id }));

			return `deleted ${said(task.name)}`;
		}
	}
};
