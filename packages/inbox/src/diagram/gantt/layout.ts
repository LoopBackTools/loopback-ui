import type { GanttModel, GanttTask } from "../model.ts";

/**
 * Where a gantt chart's parts go (spec §7.5, board d3): an axis of days across the top, headed by the
 * months it runs over; a line at least 40 high for each section's heading, each task, and a section's empty
 * row; each bar from Mermaid's own dates, which the model holds. Times are the model's wall-clock
 * times read as if in UTC, so a day is always 24 hours and no change of the clocks moves one.
 */

/** A line's least height, which a name on more lines than one adds to: a section's heading, a task's row, or a section's empty row. */
export const LINE = 40;

/** The axis's height, above the lines. */
export const AXIS = 44;

/** The name column: 240 wide, 120 on a phone. */
export const NAMES = 240;
export const PHONE_NAMES = 120;

/** How wide a unit of the axis is at 100%. */
export const UNIT_WIDTH = 48;

export const DAY = 86_400_000;
export const HOUR = 3_600_000;

/** What the axis counts in: days, or hours where every task is timed and the chart spans 3 days or less. */
export type Unit = "day" | "hour";

export const unitMs = (unit: Unit): number => (unit === "day" ? DAY : HOUR);

const ISO = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d)(?:\.(\d{3}))?)?)?$/;

/** A model's date (`2026-12-03`, `2026-12-03T10:30`) as a time, read as UTC. */
export const timeOf = (iso: string): number => {
	const found = ISO.exec(iso);

	if (found === null) {
		throw new Error(`A gantt date like 2026-12-03, not ${iso}.`);
	}

	const [year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0, milli = 0] = found
		.slice(1)
		.map((part) => (part === undefined ? undefined : Number(part)));

	return Date.UTC(year, month - 1, day, hour, minute, second, milli);
};

const two = (value: number) => String(value).padStart(2, "0");

/** A time as the model writes a date: the day, and its time where `timed` and it isn't midnight. */
export const isoOf = (time: number, timed: boolean): string => {
	const date = new Date(time);
	const day = `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;

	if (!timed || time % DAY === 0) {
		return day;
	}

	const clock = `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;
	const seconds = date.getUTCSeconds();
	const millis = date.getUTCMilliseconds();

	if (seconds === 0 && millis === 0) {
		return `${day}T${clock}`;
	}

	return `${day}T${clock}:${two(seconds)}${millis === 0 ? "" : `.${String(millis).padStart(3, "0")}`}`;
};

const startOfDay = (time: number): number => Math.floor(time / DAY) * DAY;

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/**
 * Whether the day a time falls on is one the chart excludes, as Mermaid's `isInvalidDate` reads
 * `excludes`: `weekends` (Saturday and Sunday), a weekday's name, or a date as `YYYY-MM-DD`.
 */
export const excludedOn = (excludes: ReadonlyArray<string>, time: number): boolean => {
	if (excludes.length === 0) {
		return false;
	}

	const date = new Date(time);
	const weekday = WEEKDAYS[date.getUTCDay()] ?? "";
	const words = new Set(excludes.map((each) => each.trim().toLowerCase()));

	return (
		(words.has("weekends") && (weekday === "saturday" || weekday === "sunday")) ||
		words.has(weekday) ||
		words.has(isoOf(startOfDay(time), false))
	);
};

/**
 * Whether Mermaid took a task's end as the source gives it: an end written as a `YYYY-MM-DD` date (its
 * `manualEndTime`). Any other end it moves on past the days the chart excludes.
 */
const endGiven = (model: GanttModel, task: GanttTask): boolean =>
	task.duration === undefined &&
	task.endsUntil === undefined &&
	model.dateFormat.trim() === "YYYY-MM-DD";

/**
 * Where Mermaid draws a bar's end (its `renderEndTime`): where its arithmetic ended the task, less the
 * excluded days it added at the end. A task of 2 days from a Thursday ends on the Monday, and is drawn
 * to the Saturday.
 */
export const drawnEnd = (model: GanttModel, task: GanttTask): number => {
	const start = timeOf(task.start);
	let end = timeOf(task.end);

	if (model.excludes.length === 0 || endGiven(model, task)) {
		return end;
	}

	while (end - DAY > start && excludedOn(model.excludes, end - DAY)) {
		end -= DAY;
	}

	return end;
};

/** Where a bar is drawn, from and to; a milestone's diamond at one time. */
export interface Span {
	readonly from: number;
	readonly to: number;
	readonly milestone: boolean;
}

/** Where a task's bar is drawn: from its start to its drawn end; a milestone at its middle, as Mermaid puts it. */
export const spanOf = (model: GanttModel, task: GanttTask): Span => {
	const from = timeOf(task.start);

	if (task.tags.includes("milestone")) {
		const at = from + (timeOf(task.end) - from) / 2;

		return { from: at, to: at, milestone: true };
	}

	return { from, to: Math.max(drawnEnd(model, task), from), milestone: false };
};

const tasksOf = (model: GanttModel): ReadonlyArray<GanttTask> =>
	model.sections.flatMap((section) => section.tasks);

/** Whether any task's date has a time of day. */
const timed = (model: GanttModel): boolean =>
	tasksOf(model).some((task) => task.start.includes("T") || task.end.includes("T"));

const MONTHS = [
	"January",
	"February",
	"March",
	"April",
	"May",
	"June",
	"July",
	"August",
	"September",
	"October",
	"November",
	"December",
];

const WEEKDAY_NAMES = [
	"Sunday",
	"Monday",
	"Tuesday",
	"Wednesday",
	"Thursday",
	"Friday",
	"Saturday",
];

const short = (name: string) => name.slice(0, 3);

const monthOf = (date: Date) => short(MONTHS[date.getUTCMonth()] ?? "");

const yearOf = (date: Date) => String(date.getUTCFullYear());

/**
 * The axis's heading: the months it runs over, first to last, with the year once where it is one
 * ("Nov to Dec 2026", "Dec 2026", "Dec 2026 to Jan 2027"). Never a dash.
 */
export const headingOf = (from: string, to: string): string => {
	const first = new Date(timeOf(from));
	const last = new Date(timeOf(to));

	if (first.getUTCFullYear() !== last.getUTCFullYear()) {
		return `${monthOf(first)} ${yearOf(first)} to ${monthOf(last)} ${yearOf(last)}`;
	}

	if (first.getUTCMonth() === last.getUTCMonth()) {
		return `${monthOf(first)} ${yearOf(first)}`;
	}

	return `${monthOf(first)} to ${monthOf(last)} ${yearOf(last)}`;
};

/**
 * A time in a d3 time format, as Mermaid's `axisFormat` writes one: `%d` `%e` `%a` `%A` `%b` `%B` `%m`
 * `%y` `%Y` `%H` `%I` `%M` `%S` `%p` `%j` `%%`. Any other letter is printed as it is written.
 */
export const axisLabel = (format: string, time: number): string => {
	const date = new Date(time);
	const day = date.getUTCDate();
	const hours = date.getUTCHours();
	const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);

	return format.replaceAll(/%[-_0]?([a-zA-Z%])/g, (whole, letter: string) => {
		switch (letter) {
			case "d":
				return two(day);
			case "e":
				return String(day);
			case "a":
				return short(WEEKDAY_NAMES[date.getUTCDay()] ?? "");
			case "A":
				return WEEKDAY_NAMES[date.getUTCDay()] ?? "";
			case "b":
			case "h":
				return short(MONTHS[date.getUTCMonth()] ?? "");
			case "B":
				return MONTHS[date.getUTCMonth()] ?? "";
			case "m":
				return two(date.getUTCMonth() + 1);
			case "y":
				return two(date.getUTCFullYear() % 100);
			case "Y":
				return String(date.getUTCFullYear());
			case "H":
				return two(hours);
			case "I":
				return two(hours % 12 === 0 ? 12 : hours % 12);
			case "M":
				return two(date.getUTCMinutes());
			case "S":
				return two(date.getUTCSeconds());
			case "p":
				return hours < 12 ? "AM" : "PM";
			case "j":
				return String(Math.floor((startOfDay(time) - yearStart) / DAY) + 1).padStart(3, "0");
			case "%":
				return "%";
			default:
				return whole;
		}
	});
};

/** A tick of the axis: where its unit starts, what it says, and whether the chart excludes its day. */
export interface Tick {
	readonly at: number;
	readonly label: string;
	readonly excluded: boolean;
}

export interface Axis {
	readonly unit: Unit;
	/** Where the axis starts: the first task's start, at the start of its unit. */
	readonly from: number;
	readonly ticks: ReadonlyArray<Tick>;
	readonly heading: string;
}

/** The fewest units an axis shows, so a short chart still reads as days. */
const LEAST_UNITS = 7;

/**
 * The axis a chart is drawn on: from its first task's start, a unit at a time, to a unit past its
 * last drawn end; in days, or in hours where every date is timed and it spans 3 days or less. Each
 * tick says its day in the source's `axisFormat`, else the day of the month (or the hour).
 */
export const axisOf = (model: GanttModel, today = Date.now()): Axis => {
	const spans = tasksOf(model).map((task) => spanOf(model, task));
	const earliest = Math.min(...spans.map((span) => span.from));
	const latest = Math.max(...spans.map((span) => span.to));
	const known = spans.length > 0 && Number.isFinite(earliest) && Number.isFinite(latest);
	const local = new Date(today);
	const day = Date.UTC(local.getFullYear(), local.getMonth(), local.getDate());
	const start = known ? earliest : day;
	const end = known ? latest : day;
	const unit: Unit = known && timed(model) && end - start <= 3 * DAY ? "hour" : "day";
	const size = unitMs(unit);
	const from = Math.floor(start / size) * size;
	const count = Math.max(Math.ceil((end - from) / size) + 1, LEAST_UNITS);
	const format = model.axisFormat ?? (unit === "day" ? "%e" : "%H:%M");

	const ticks = Array.from({ length: count }, (_, index): Tick => {
		const at = from + index * size;

		return {
			at,
			label: axisLabel(format, at).trim(),
			excluded: unit === "day" && excludedOn(model.excludes, at),
		};
	});

	return {
		unit,
		from,
		ticks,
		heading: headingOf(isoOf(from, false), isoOf(from + (count - 1) * size, false)),
	};
};

/** A line of the chart, top to bottom: a section's heading, a task, or a section's empty row. */
export type Line =
	| { readonly kind: "section"; readonly section: number; readonly name: string }
	| {
			readonly kind: "task";
			readonly section: number;
			readonly at: number;
			readonly task: GanttTask;
	  }
	| { readonly kind: "empty"; readonly section: number; readonly name: string };

/**
 * The chart's lines: each section's heading (the tasks before the first section have none), its
 * tasks, and, while a task is being added (`adding`) or where it has none, its empty row.
 */
export const linesOf = (model: GanttModel, adding: boolean): ReadonlyArray<Line> =>
	model.sections.flatMap((section, index): Array<Line> => [
		...(section.name === ""
			? []
			: [{ kind: "section" as const, section: index, name: section.name }]),
		...section.tasks.map((task, at) => ({ kind: "task" as const, section: index, at, task })),
		...(adding || section.tasks.length === 0
			? [{ kind: "empty" as const, section: index, name: section.name }]
			: []),
	]);

/** The tasks a task starts after, by `after` or by giving no start, that the model has. */
export const predecessors = (model: GanttModel, task: GanttTask): ReadonlyArray<GanttTask> => {
	const ids = (task.startsAfter ?? "").split(" ").filter(Boolean);

	return ids.flatMap((id) => tasksOf(model).filter((each) => each.id === id));
};

/** A hairline from the end of the task a task starts after to its start, as lines and times. */
export interface Hairline {
	readonly id: string;
	readonly from: { readonly line: number; readonly at: number };
	readonly to: { readonly line: number; readonly at: number };
}

/**
 * Each `after` dependency's hairline: from the drawn end of the task the bar starts after (the one
 * that ends last, which its start follows) to the bar's start.
 */
export const hairlinesOf = (
	model: GanttModel,
	lines: ReadonlyArray<Line>,
): ReadonlyArray<Hairline> => {
	const lineOf = new Map(
		lines.flatMap((line, index) => (line.kind === "task" ? [[line.task.id, index] as const] : [])),
	);

	return lines.flatMap((line, index): Array<Hairline> => {
		if (line.kind !== "task") {
			return [];
		}

		const before = [...predecessors(model, line.task)].sort(
			(a, b) => timeOf(b.end) - timeOf(a.end),
		)[0];

		const from = before === undefined ? undefined : lineOf.get(before.id);

		if (before === undefined || from === undefined) {
			return [];
		}

		return [
			{
				id: line.task.id,
				from: { line: from, at: spanOf(model, before).to },
				to: { line: index, at: spanOf(model, line.task).from },
			},
		];
	});
};

/** A date as a screen reader hears it: "3 December", with the year where `year`, the time where it has one. */
const dateWords = (time: number, year: boolean, clock: boolean): string => {
	const date = new Date(time);
	const day = `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()] ?? ""}${year ? ` ${date.getUTCFullYear()}` : ""}`;

	return clock ? `${day} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}` : day;
};

const UNIT_WORDS = new Map([
	["ms", "millisecond"],
	["s", "second"],
	["m", "minute"],
	["h", "hour"],
	["d", "day"],
	["w", "week"],
	["M", "month"],
	["y", "year"],
]);

const counted = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** A length as a screen reader hears it: the source's own where it gives one (`2d`), else its days or hours. */
const lengthWords = (task: GanttTask, from: number, to: number): string => {
	const given = /^(\d+(?:\.\d+)?)(ms|[smhdwMy])$/.exec(task.duration ?? "");

	if (given?.[1] !== undefined && given[2] !== undefined) {
		return counted(Number(given[1]), UNIT_WORDS.get(given[2]) ?? given[2]);
	}

	const length = to - from;

	return length % DAY === 0
		? counted(length / DAY, "day")
		: counted(Math.round((length / HOUR) * 10) / 10, "hour");
};

/**
 * When a task is, as a screen reader hears it: the days it is drawn over, the last one counted as a
 * calendar does, and its length: "1 to 2 December, 2 days"; a milestone's day, "9 December, milestone".
 */
const whenWords = (model: GanttModel, task: GanttTask): string => {
	const span = spanOf(model, task);
	const clock = span.from % DAY !== 0 || span.to % DAY !== 0;

	if (span.milestone) {
		return `${dateWords(span.from, false, clock)}, milestone`;
	}

	// A bar of whole days ends where the day after its last one starts, also where the source names the
	// last day itself (`inclusiveEndDates`): Mermaid has added that day by then.
	const to = clock ? span.to : Math.max(span.to - DAY, span.from);
	const first = new Date(span.from);
	const last = new Date(to);
	const years = first.getUTCFullYear() !== last.getUTCFullYear();
	const sameMonth = !years && first.getUTCMonth() === last.getUTCMonth();
	const length = lengthWords(task, span.from, span.to);

	if (to === span.from) {
		return `${dateWords(to, false, clock)}, ${length}`;
	}

	const from =
		sameMonth && !clock ? String(first.getUTCDate()) : dateWords(span.from, years, clock);

	return `${from} to ${dateWords(to, years, clock)}, ${length}`;
};

/** What a screen reader hears of a task (spec §7.8): its name, and when it is. */
export const taskWords = (model: GanttModel, task: GanttTask): string =>
	`${task.name}, ${whenWords(model, task)}`;

/** Names in a list, as said: "Contract", "Contract and Review", "A, B and C". */
export const listed = (names: ReadonlyArray<string>): string =>
	names.length <= 1
		? (names[0] ?? "")
		: `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;

/** What a bar that starts after others says on hover: "Starts after Contract". */
export const afterWords = (model: GanttModel, task: GanttTask): string | undefined => {
	const before = predecessors(model, task);

	return before.length === 0
		? undefined
		: `Starts after ${listed(before.map((each) => each.name))}`;
};
