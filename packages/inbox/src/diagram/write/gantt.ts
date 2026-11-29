import type { GanttTask } from "../model.ts";
import { nameEntities } from "./list-text.ts";
import { escaped, splice, Unwritable } from "./text.ts";

/**
 * What a gantt statement declares: a section's heading, or a task, with the `dateFormat` its dates
 * are printed in, and whether the source has `inclusiveEndDates` (the model holds Mermaid's end,
 * which is then a day after the end date the source gives).
 */
export type GanttDeclared =
	| { readonly kind: "section"; readonly name: string }
	| {
			readonly kind: "task";
			readonly task: GanttTask;
			readonly dateFormat: string;
			readonly inclusiveEndDates: boolean;
	  };

/** Whether a gantt's source says `inclusiveEndDates`, which Mermaid reads in any case. */
export const inclusiveEndDates = (source: string): boolean =>
	/^[ \t]*inclusiveenddates[ \t]*(?:%%.*)?$/im.test(source);

/**
 * Whether a task's statement starts it `after` the task `id`: one of the ids its `after` field
 * names, as written, in its fields after its name's colon (a name may say "after" too).
 */
export const startsAfter = (text: string, id: string): boolean =>
	new RegExp(String.raw`(?:^|,)\s*after(?:\s+[^,\s]+)*?\s+${escaped(id)}(?=\s|,|$)`).test(
		text.slice(text.indexOf(":") + 1),
	);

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

const ISO = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d)(?:\.(\d{3}))?)?)?$/;
const TOKEN = /\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|HH|H|hh|h|mm|m|ss|s|SSS|A|a/g;

const at = (value: number | undefined) => value ?? 0;

const two = (value: number) => String(value).padStart(2, "0");

/** A date of the model (`2026-12-03`, `2026-12-03T10:30`) in a `dateFormat`, the tokens Mermaid's dates read (dayjs's). */
const formatted = (iso: string, format: string): string => {
	const found = ISO.exec(iso);

	if (found === null) {
		throw new Unwritable(
			`A gantt date must be like 2026-12-03 or 2026-12-03T10:30, not ${JSON.stringify(iso)}.`,
		);
	}

	const [year, month, day, hour, minute, second, millisecond] = found
		.slice(1)
		.map((part) => (part === undefined ? 0 : Number(part)));

	const left = format.replaceAll(TOKEN, "").replaceAll(/[\s\-./:,]/g, "");

	const letters = [...new Set(left.match(/[A-Za-z]+/g))].join(", ");

	if (letters !== "") {
		throw new Unwritable(
			`A gantt date can't be printed in the dateFormat ${format}: the token ${letters} is one the writer doesn't print.`,
		);
	}

	const hours12 = at(hour) % 12 === 0 ? 12 : at(hour) % 12;

	return format.replaceAll(TOKEN, (token, literal: string | undefined) => {
		switch (token) {
			case "YYYY":
				return String(year);
			case "YY":
				return String(year).slice(-2);
			case "MMMM":
				return MONTHS[at(month) - 1] ?? "";
			case "MMM":
				return (MONTHS[at(month) - 1] ?? "").slice(0, 3);
			case "MM":
				return two(at(month));
			case "M":
				return String(month);
			case "DD":
				return two(at(day));
			case "D":
				return String(day);
			case "HH":
				return two(at(hour));
			case "H":
				return String(at(hour));
			case "hh":
				return two(hours12);
			case "h":
				return String(hours12);
			case "mm":
				return two(at(minute));
			case "m":
				return String(at(minute));
			case "ss":
				return two(at(second));
			case "s":
				return String(at(second));
			case "SSS":
				return String(at(millisecond)).padStart(3, "0");
			case "A":
				return at(hour) < 12 ? "AM" : "PM";
			case "a":
				return at(hour) < 12 ? "am" : "pm";
			default:
				return literal ?? token;
		}
	});
};

/** A model date a day earlier: a source with `inclusiveEndDates` gives the last day, and Mermaid's end is the day after. */
const padded = (value: number, width = 2) => String(value).padStart(width, "0");

const dayBefore = (iso: string): string => {
	const found = ISO.exec(iso);

	if (found === null) {
		return iso;
	}

	const [year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0, millisecond = 0] = found
		.slice(1)
		.map((part) => (part === undefined ? undefined : Number(part)));

	const date = new Date(Date.UTC(year, month - 1, day - 1, hour, minute, second, millisecond));
	const days = `${date.getUTCFullYear()}-${padded(date.getUTCMonth() + 1)}-${padded(date.getUTCDate())}`;
	const time = `${padded(date.getUTCHours())}:${padded(date.getUTCMinutes())}`;
	const seconds = date.getUTCSeconds();
	const millis = date.getUTCMilliseconds();

	if (time === "00:00" && seconds === 0 && millis === 0) {
		return days;
	}

	return `${days}T${time}${seconds === 0 && millis === 0 ? "" : `:${padded(seconds)}`}${millis === 0 ? "" : `.${padded(millis, 3)}`}`;
};

type TaskDeclared = Extract<GanttDeclared, { readonly kind: "task" }>;

const startOf = ({ task, dateFormat }: TaskDeclared): string =>
	task.startsAfter === undefined ? formatted(task.start, dateFormat) : `after ${task.startsAfter}`;

const endOf = ({ task, dateFormat, inclusiveEndDates }: TaskDeclared): string =>
	task.duration ??
	(task.endsUntil === undefined
		? formatted(inclusiveEndDates ? dayBefore(task.end) : task.end, dateFormat)
		: `until ${task.endsUntil}`);

const named = (name: string, what: string): string => {
	if (name.trim() === "") {
		throw new Unwritable(`A gantt ${what} needs a name: Mermaid refuses an empty one.`);
	}

	return nameEntities(name);
};

/**
 * One statement for what it declares: a section heading, or a task as
 * `Name :done, active, id, start, end` where the start is a date in the source's `dateFormat` or
 * `after` its tasks, and the end is the duration where the task has one, or `until` its tasks. The
 * writer of a NEW part;
 * an edit to a task that exists goes through `editStatement`.
 */
export const writeStatement = (declared: GanttDeclared, indent: string): string => {
	if (declared.kind === "section") {
		return `${indent}section ${named(declared.name, "section")}`;
	}

	const fields = [...declared.task.tags, declared.task.id, startOf(declared), endOf(declared)];

	return `${indent}${named(declared.task.name, "task")} :${fields.join(", ")}`;
};

const TAGS = new Set(["done", "active", "crit", "milestone"]);

/**
 * An edit to a task's statement, changing only the spans it edits (its name, its start, its end or
 * duration) and keeping the rest as it is: the tags, the id, the padding. A start and an end that
 * both change in a task that gave only an end are one edit. Null where the statement doesn't have
 * the shape, or the edit is of what it has no span for (a task's id or tags). The text as it was
 * means nothing this statement prints changed (the dateFormat, say): not "can't edit".
 */
export const editStatement = (
	text: string,
	was: GanttDeclared,
	now: GanttDeclared,
): string | null => {
	if (was.kind === "section" && now.kind === "section") {
		const found = /^(\s*section\s+)(.*?)\s*$/u.exec(text);

		return found === null || found[1] === undefined
			? null
			: splice(text, [
					{ from: found[1].length, to: text.trimEnd().length, text: named(now.name, "section") },
				]);
	}

	if (was.kind !== "task" || now.kind !== "task") {
		return null;
	}

	if (was.task.id !== now.task.id || was.task.tags.join() !== now.task.tags.join()) {
		return null;
	}

	const colon = text.indexOf(":");

	if (colon === -1) {
		return null;
	}

	const edits: Array<{ from: number; to: number; text: string }> = [];

	if (was.task.name !== now.task.name) {
		const head = /^\s*/.exec(text)?.[0].length ?? 0;
		const name = text.slice(head, colon);

		edits.push({
			from: head,
			to: head + name.trimEnd().length,
			text: named(now.task.name, "task"),
		});
	}

	// The fields after the colon, each with the span of its own text.
	const fields = [...text.slice(colon + 1).matchAll(/[^,]+/g)].flatMap((each) => {
		const lead = /^\s*/.exec(each[0])?.[0].length ?? 0;
		const body = each[0].trim();

		return body === ""
			? []
			: [
					{
						body,
						from: colon + 1 + each.index + lead,
						to: colon + 1 + each.index + lead + body.length,
					},
				];
	});

	const rest = fields.filter((field) => !TAGS.has(field.body));

	const startChanged =
		was.task.start !== now.task.start || was.task.startsAfter !== now.task.startsAfter;

	const endChanged =
		was.task.end !== now.task.end ||
		was.task.duration !== now.task.duration ||
		was.task.endsUntil !== now.task.endsUntil;

	const end = rest.at(-1);
	const start = rest.length >= 2 ? rest.at(-2) : undefined;

	if ((startChanged || endChanged) && end === undefined) {
		return null;
	}

	// A model end that moved with its start, under a duration, is no edit of the end's text.
	const endText = endChanged ? endOf(now) : undefined;

	if (end !== undefined && start === undefined && startChanged) {
		// A task that gave only an end gains its start before it: one edit of that field.
		edits.push({
			from: end.from,
			to: end.to,
			text: `${startOf(now)}, ${endText ?? end.body}`,
		});
	} else {
		if (startChanged && start !== undefined) {
			edits.push({ from: start.from, to: start.to, text: startOf(now) });
		}

		if (endText !== undefined && end !== undefined && endText !== end.body) {
			edits.push({ from: end.from, to: end.to, text: endText });
		}
	}

	return splice(text, edits);
};
