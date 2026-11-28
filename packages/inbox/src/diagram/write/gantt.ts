import type { GanttTask } from "../model.ts";
import { entities, Unwritable, splice } from "./list-text.ts";

/** What a gantt statement declares: a section's heading, or a task, with the `dateFormat` its dates are printed in. */
export type GanttDeclared =
	| { readonly kind: "section"; readonly name: string }
	| { readonly kind: "task"; readonly task: GanttTask; readonly dateFormat: string };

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
export const formatted = (iso: string, format: string): string => {
	const found = ISO.exec(iso);

	if (found === null) {
		throw new Unwritable(`${iso} is not a date the model holds.`);
	}

	const [year, month, day, hour, minute, second, millisecond] = found
		.slice(1)
		.map((part) => (part === undefined ? 0 : Number(part)));

	const left = format.replaceAll(TOKEN, "").replaceAll(/[\s\-./:,]/g, "");

	if (/[A-Za-z]/.test(left)) {
		throw new Unwritable(`A date can't be printed in the format ${format}.`);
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

const startOf = (task: GanttTask, format: string): string =>
	task.startsAfter === undefined ? formatted(task.start, format) : `after ${task.startsAfter}`;

const endOf = (task: GanttTask, format: string): string =>
	task.duration ?? formatted(task.end, format);

/**
 * One statement for what it declares: a section heading, or a task as
 * `Name :done, active, id, start, end` where the start is a date in the source's `dateFormat` or
 * `after` its tasks, and the end is the duration where the task has one. The writer of a NEW part;
 * an edit to a task that exists goes through `editStatement`.
 */
export const writeStatement = (declared: GanttDeclared, indent: string): string => {
	if (declared.kind === "section") {
		return `${indent}section ${entities(declared.name)}`;
	}

	const { task, dateFormat } = declared;

	if (/[:\n]/.test(task.name)) {
		throw new Unwritable(
			`The task name ${JSON.stringify(task.name)} can't hold a colon or a line break.`,
		);
	}

	const fields = [...task.tags, task.id, startOf(task, dateFormat), endOf(task, dateFormat)];

	return `${indent}${entities(task.name)} :${fields.join(", ")}`;
};

const TAGS = new Set(["done", "active", "crit", "milestone"]);

/**
 * An edit to a task's statement, changing only the spans it edits (its name, its start, its end or
 * duration) and keeping the rest as it is: the tags, the id, the padding. Null where the statement
 * doesn't have the shape, or the edit asks for what it has no place for.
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
			: was.name === now.name
				? text
				: splice(text, [
						{ from: found[1].length, to: text.trimEnd().length, text: entities(now.name) },
					]);
	}

	if (was.kind !== "task" || now.kind !== "task") {
		return null;
	}

	const colon = text.indexOf(":");

	if (colon === -1) {
		return null;
	}

	const edits: Array<{ from: number; to: number; text: string }> = [];

	if (was.task.name !== now.task.name) {
		if (/[:\n]/.test(now.task.name)) {
			return null;
		}

		const head = /^\s*/.exec(text)?.[0].length ?? 0;
		const name = text.slice(head, colon);

		edits.push({ from: head, to: head + name.trimEnd().length, text: entities(now.task.name) });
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
	const start = rest.length >= 2 ? rest.at(-2) : undefined;
	const end = rest.at(-1);

	if (start !== undefined || end !== undefined) {
		const before = {
			start: startOf(was.task, was.dateFormat),
			end: endOf(was.task, was.dateFormat),
		};

		const after = {
			start: startOf(now.task, now.dateFormat),
			end: endOf(now.task, now.dateFormat),
		};

		if (before.start !== after.start) {
			if (start === undefined || end === undefined) {
				// A task with only an end gains a start before it.
				if (end === undefined) {
					return null;
				}

				edits.push({ from: end.from, to: end.from, text: `${after.start}, ` });
			} else {
				edits.push({ from: start.from, to: start.to, text: after.start });
			}
		}

		if (before.end !== after.end && end !== undefined) {
			edits.push({ from: end.from, to: end.to, text: after.end });
		}
	}

	return splice(text, edits);
};
