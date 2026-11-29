import { Schema } from "effect";
import type { Types } from "effect";
import type { GanttModel, GanttTask } from "../model.ts";
import { ask, decoded, Maybe } from "./db.ts";
import type { Db } from "./db.ts";

const Tasks = Schema.Array(
	Schema.Struct({
		id: Schema.String,
		task: Schema.String,
		section: Schema.String,
		startTime: Schema.Date,
		endTime: Schema.Date,
		done: Maybe(Schema.Boolean),
		active: Maybe(Schema.Boolean),
		crit: Maybe(Schema.Boolean),
		milestone: Maybe(Schema.Boolean),
		vert: Maybe(Schema.Boolean),
		raw: Schema.Struct({
			startTime: Schema.Struct({
				type: Schema.String,
				startData: Maybe(Schema.String),
				id: Maybe(Schema.String),
			}),
			endTime: Schema.Struct({ data: Maybe(Schema.String) }),
		}),
	}),
);

type Task = (typeof Tasks)["Type"][number];

/**
 * Mermaid's own patterns for a start after other tasks, an end at the start of others, and a length
 * (its `getStartDate`, `getEndDate`, `parseDuration`).
 */
const AFTER = /^after\s+(?<ids>[\d\w- ]+)/;
const UNTIL = /^until\s+(?<ids>[\d\w- ]+)/;
const DURATION = /^(\d+(?:\.\d+)?)([Mdhmswy]|ms)$/;

const TAGS = ["done", "active", "crit", "milestone"] as const;

const padded = (value: number, width = 2) => String(value).padStart(width, "0");

/**
 * Whether a `dateFormat` writes a time of day: an hour, a minute, a second, a fraction, a.m. or
 * p.m., a Unix time, a zone, or a localised time (dayjs's tokens, outside its `[escaped]` text).
 */
const timed = (dateFormat: string): boolean =>
	/[HhkmsSAaXxZ]|LT|LLL|lll/.test(dateFormat.replaceAll(/\[[^\]]*\]/g, ""));

/**
 * A date as Mermaid computed it, in the local time it computes in: `2026-12-03`, with the time
 * after a `T` where the chart's `dateFormat` writes one and it isn't midnight
 * (`2026-12-03T10:30`, seconds and milliseconds where they aren't zero). A date-only chart gives
 * dates alone, whatever the time zone: where the clocks go forward at midnight, Mermaid's day
 * there starts at 01:00, and every date after it carries that hour.
 */
const isoOf = (date: Date, withTime: boolean): string => {
	const day = `${date.getFullYear()}-${padded(date.getMonth() + 1)}-${padded(date.getDate())}`;
	const seconds = date.getSeconds();
	const milliseconds = date.getMilliseconds();

	if (
		!withTime ||
		(date.getHours() === 0 && date.getMinutes() === 0 && seconds === 0 && milliseconds === 0)
	) {
		return day;
	}

	const time = `${padded(date.getHours())}:${padded(date.getMinutes())}`;

	if (seconds === 0 && milliseconds === 0) {
		return `${day}T${time}`;
	}

	return `${day}T${time}:${padded(seconds)}${milliseconds === 0 ? "" : `.${padded(milliseconds, 3)}`}`;
};

/** A task as the model has it: its name without the padding Mermaid keeps, and Mermaid's dates. */
const taskOf = (task: Task, withTime: boolean): GanttTask => {
	const read: Types.Mutable<GanttTask> = {
		id: task.id,
		name: decoded(task.task.trim()),
		start: isoOf(task.startTime, withTime),
		end: isoOf(task.endTime, withTime),
		tags: TAGS.filter((tag) => task[tag] === true),
	};

	const start = task.raw.startTime;
	const after = AFTER.exec(start.startData?.trim() ?? "")?.groups?.["ids"];
	const length = task.raw.endTime.data?.trim() ?? "";

	if (start.type === "getStartDate" && after !== undefined) {
		read.startsAfter = after.split(" ").filter(Boolean).join(" ");
	}

	// A task that gives no start starts where the one before it ends.
	if (start.type === "prevTaskEnd" && start.id !== undefined && start.id !== null) {
		read.startsAfter = start.id;
	}

	const until = UNTIL.exec(length)?.groups?.["ids"];

	if (until !== undefined) {
		read.endsUntil = until.split(" ").filter(Boolean).join(" ");
	}

	if (DURATION.test(length)) {
		read.duration = length;
	}

	return read;
};

/** A gantt chart's model: its formats, and its tasks under their sections, in source order. */
export const readGantt = (db: Db): GanttModel => {
	const listed = ask(db, "getSections", Schema.Array(Schema.String)).map((name) => ({
		name,
		tasks: Array.of<GanttTask>(),
	}));

	const before = Array.of<GanttTask>();
	const axisFormat = ask(db, "getAxisFormat", Maybe(Schema.String));
	const dateFormat = ask(db, "getDateFormat", Schema.String);
	const withTime = timed(dateFormat);

	// Tasks before the first section are in one with no name, which Mermaid doesn't list. Each other
	// task is in the section it names, the one it is under or the next of that name. Mermaid's tasks
	// name their section only by its name, so two sections of one name in a row can't be told apart:
	// every task of both reads in the first, and the second reads empty.
	let at = -1;

	for (const task of ask(db, "getTasks", Tasks)) {
		// A `vert` task is a marker Mermaid draws as a line across the chart, not a bar: the model has
		// no place for one, and won't read it as a bar.
		if (task.vert === true) {
			throw new Error(
				`The gantt task ${task.id} is a vert marker, which the gantt model has no place for.`,
			);
		}

		if (at === -1 && task.section === "") {
			before.push(taskOf(task, withTime));
			continue;
		}

		if (listed[at]?.name !== task.section) {
			at = listed.findIndex((section, index) => index > at && section.name === task.section);
		}

		const section = listed[at];

		if (section === undefined) {
			throw new Error(`Mermaid put the task ${task.id} in a section it doesn't list.`);
		}

		section.tasks.push(taskOf(task, withTime));
	}

	const model: Types.Mutable<GanttModel> = {
		family: "gantt",
		dateFormat,
		excludes: ask(db, "getExcludes", Schema.Array(Schema.String)),
		// Sections are matched to their tasks by the names Mermaid keeps, and named as the person sees them.
		sections: [...(before.length === 0 ? [] : [{ name: "", tasks: before }]), ...listed].map(
			(section) => ({ name: decoded(section.name), tasks: section.tasks }),
		),
	};

	if (axisFormat !== undefined && axisFormat !== null && axisFormat !== "") {
		model.axisFormat = axisFormat;
	}

	return model;
};
