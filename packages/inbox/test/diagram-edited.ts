import { diagramPositions } from "@loopbacktools/client";
import { Predicate, Schema } from "effect";
import type { Types } from "effect";
import { parsed } from "../src/diagram/mermaid.ts";
import type {
	Arrow,
	Box,
	CanvasModel,
	ChartModel,
	DiagramModel,
	GanttModel,
	GanttTask,
	Group,
	SequenceModel,
	SequenceRow,
} from "../src/diagram/model.ts";
import type {
	CanvasEdit,
	ChartEdit,
	DiagramEdit,
	GanttEdit,
	SequenceEdit,
} from "../src/diagram/patch.ts";
import { ask, isDb } from "../src/diagram/read/db.ts";
import type { StatementMap } from "../src/diagram/statements.ts";
import { RESERVED_IDS } from "../src/diagram/write/graph.ts";

/**
 * The editor's model after an edit (spec §4.5, rule 2), worked out here on the model alone, apart
 * from `patch`: the diagram-patch tests hold Mermaid's parse of each patched source to it.
 */

/** What an edit is made on: the source, its map, and its model. */
export interface Before {
	readonly source: string;
	readonly map: StatementMap;
	readonly model: DiagramModel;
}

const RESERVED = new Map([
	["flowchart-v2", "flowchart"],
	["flowchart-elk", "flowchart"],
	["swimlane", "flowchart"],
	["classDiagram", "classDiagram"],
	["stateDiagram", "stateDiagram"],
	["er", "er"],
	["architecture", "architecture"],
]);

/** Spec §4.3's id for a new thing: its name as a slug in `[a-z0-9_]`, made unique. */
export const expectedId = (name: string, taken: ReadonlySet<string>): string => {
	const slug = name
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "_")
		.replaceAll(/^_+|_+$/g, "");

	const base = slug === "" ? "box" : /^\d/.test(slug) ? `_${slug}` : slug;

	if (!taken.has(base)) {
		return base;
	}

	let n = 2;

	while (taken.has(`${base}_${n}`)) {
		n += 1;
	}

	return `${base}_${n}`;
};

/** The ids a new canvas thing can't take: every box's and group's, the positions', the keywords. */
export const takenIds = (source: string, model: CanvasModel): Set<string> =>
	new Set([
		...model.boxes.map((box) => box.id),
		...model.groups.map((group) => group.id),
		...diagramPositions(source).keys(),
		...(RESERVED_IDS.get(RESERVED.get(model.type) ?? "") ?? []),
	]);

/** Arrows numbered again by their order between the same two ends. */
const renumbered = (arrows: ReadonlyArray<Arrow>): Array<Arrow> => {
	const counts = new Map<string, number>();

	return arrows.map((arrow) => {
		const key = JSON.stringify([arrow.from, arrow.to]);
		const nth = counts.get(key) ?? 0;

		counts.set(key, nth + 1);

		return { ...arrow, nth };
	});
};

/** Mermaid's class db: a member line with a `)` after its first character is a method, kept after the members. */
const membersFirst = (lines: ReadonlyArray<string>): Array<string> => [
	...lines.filter((line) => !(line.indexOf(")") > 0)),
	...lines.filter((line) => line.indexOf(")") > 0),
];

const withoutKey = <A extends object, K extends keyof A>(value: A, key: K): Omit<A, K> => {
	const { [key]: _dropped, ...rest } = value;

	return rest;
};

/** A box's outline once its lines are `lines`: Mermaid draws a state with descriptions under a title. */
const outlineOf = (model: CanvasModel, box: Box, lines: ReadonlyArray<string>): string => {
	if (model.type !== "stateDiagram" || (box.shape !== "rect" && box.shape !== "rectWithTitle")) {
		return box.shape;
	}

	return lines.length > 0 ? "rectWithTitle" : "rect";
};

const canvasAfter = (before: Before, model: CanvasModel, edit: CanvasEdit): CanvasModel => {
	const taken = takenIds(before.source, model);

	const box = (id: string): Box => {
		const found = model.boxes.find((each) => each.id === id);

		if (found === undefined) {
			throw new Error(`No box ${id}.`);
		}

		return found;
	};

	// Mermaid draws a state with further descriptions under a title, and one without as a plain box.
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
	const outlined = (made: Box): Box => ({ ...made, shape: outlineOf(model, made, made.lines) });

	switch (edit.kind) {
		case "move-boxes":
			return model;
		case "add-box":
			return {
				...model,
				boxes: [...model.boxes, outlined({ ...edit.box, id: expectedId(edit.box.name, taken) })],
			};
		case "duplicate-box": {
			const copy = box(edit.id);

			return {
				...model,
				boxes: [...model.boxes, outlined({ ...copy, id: expectedId(copy.name, taken) })],
			};
		}

		case "rename-box":
			return {
				...model,
				boxes: model.boxes.map((each) =>
					each.id === edit.id
						? edit.second === undefined
							? { ...withoutKey(each, "second"), name: edit.name }
							: { ...each, name: edit.name, second: edit.second }
						: each,
				),
			};
		case "delete-box":
			return {
				...model,
				boxes: model.boxes.filter((each) => each.id !== edit.id),
				arrows: renumbered(
					model.arrows.filter((arrow) => arrow.from !== edit.id && arrow.to !== edit.id),
				),
			};
		case "group": {
			// A class namespace shows its id: the name itself where Mermaid reads it as one.
			const namespace = model.type === "classDiagram";

			// A namespace in another is named by its path, `Billing.Retries`, and shows its last name.
			const parent = box(edit.ids[0] ?? "").group;
			const within = namespace && parent !== undefined ? `${parent}.` : "";

			const own =
				namespace &&
				/^[A-Za-z_]\w*$/.test(edit.name) &&
				!model.boxes.some((each) => each.id === `${within}${edit.name}`) &&
				!model.groups.some((each) => each.id === `${within}${edit.name}`);

			const local = own
				? edit.name
				: expectedId(
						edit.name,
						within === ""
							? taken
							: new Set([
									...[...taken].flatMap((each) =>
										each.startsWith(within) ? [each.slice(within.length)] : [],
									),
									...diagramPositions(before.source).keys(),
									...(RESERVED_IDS.get("classDiagram") ?? []),
								]),
					);

			const id = namespace ? `${within}${local}` : local;
			const name = namespace ? local : edit.name;
			const group: Group = parent === undefined ? { id, name } : { id, name, parent };

			return {
				...model,
				groups: [...model.groups, group],
				boxes: model.boxes.map((each) =>
					edit.ids.includes(each.id) ? { ...each, group: id } : each,
				),
			};
		}

		case "ungroup": {
			const group = model.groups.find((each) => each.id === edit.id);

			const up = (value: Box, to: string | undefined): Box =>
				to === undefined ? withoutKey(value, "group") : { ...value, group: to };

			return {
				...model,
				groups: model.groups
					.filter((each) => each.id !== edit.id)
					.map((each) =>
						each.parent === edit.id
							? group?.parent === undefined
								? withoutKey(each, "parent")
								: { ...each, parent: group.parent }
							: each,
					),
				boxes: model.boxes.map((each) => (each.group === edit.id ? up(each, group?.parent) : each)),
			};
		}

		case "regroup":
			return {
				...model,
				boxes: model.boxes.map((each) =>
					each.id === edit.id
						? edit.group === undefined
							? withoutKey(each, "group")
							: { ...each, group: edit.group }
						: each,
				),
			};
		case "connect":
			return { ...model, arrows: renumbered([...model.arrows, { ...edit.arrow, nth: 0 }]) };
		case "reconnect": {
			const moved = model.arrows.find(
				(arrow) =>
					arrow.from === edit.arrow.from &&
					arrow.to === edit.arrow.to &&
					arrow.nth === edit.arrow.nth,
			);

			if (moved === undefined) {
				throw new Error("No such arrow.");
			}

			// The arrow keeps its place among the others (ruling U6-R2): its statement changes in place.
			return {
				...model,
				arrows: renumbered(
					model.arrows.map((arrow) =>
						arrow === moved ? { ...moved, from: edit.from, to: edit.to } : arrow,
					),
				),
			};
		}

		case "relabel-arrow":
			return {
				...model,
				arrows: model.arrows.map((arrow) =>
					arrow.from === edit.arrow.from &&
					arrow.to === edit.arrow.to &&
					arrow.nth === edit.arrow.nth
						? edit.label === undefined
							? withoutKey(arrow, "label")
							: { ...arrow, label: edit.label }
						: arrow,
				),
			};
		case "delete-arrow":
			return {
				...model,
				arrows: renumbered(
					model.arrows.filter(
						(arrow) =>
							!(
								arrow.from === edit.arrow.from &&
								arrow.to === edit.arrow.to &&
								arrow.nth === edit.arrow.nth
							),
					),
				),
			};
		case "edit-lines":
			return {
				...model,
				boxes: model.boxes.map((each) => {
					if (each.id !== edit.id) {
						return each;
					}

					const lines = model.type === "classDiagram" ? membersFirst(edit.lines) : [...edit.lines];

					// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
					return { ...each, lines, shape: outlineOf(model, each, lines) };
				}),
			};
	}
};

/** The columns a sequence's statements declare, rather than only its rows name. */
const declaredColumns = (map: StatementMap): Set<string> =>
	new Set(
		map.statements.flatMap((each) =>
			each.declares.flatMap((part) => (part.kind === "column" ? [part.id] : [])),
		),
	);

const namesOf = (row: SequenceRow): ReadonlyArray<string> => {
	switch (row.kind) {
		case "message":
			return [row.from, row.to];
		case "note":
			return row.over;
		default:
			return [];
	}
};

const sequenceAfter = (before: Before, model: SequenceModel, edit: SequenceEdit): SequenceModel => {
	const rows = [...model.rows];
	const declared = declaredColumns(before.map);

	// A column no statement declares goes once no row names it.
	const pruned = (next: Array<SequenceRow>, columns = model.columns): SequenceModel => ({
		...model,
		columns: columns.filter(
			(column) => declared.has(column.id) || next.some((row) => namesOf(row).includes(column.id)),
		),
		rows: next,
	});

	switch (edit.kind) {
		case "move-row": {
			const [row] = rows.splice(edit.from, 1);

			if (row !== undefined) {
				rows.splice(edit.to, 0, row);
			}

			return { ...model, rows };
		}

		case "order-columns":
			return {
				...model,
				columns: edit.order.flatMap((id) => model.columns.filter((column) => column.id === id)),
			};
		case "retarget":
			return pruned(
				rows.map((row, index) =>
					index === edit.row && row.kind === "message"
						? { ...row, from: edit.from, to: edit.to }
						: row,
				),
			);
		case "edit-row":
			return {
				...model,
				rows: rows.map((row, index) =>
					index === edit.row && row.kind !== "close" ? { ...row, text: edit.text } : row,
				),
			};
		case "add-message":
			rows.splice(edit.at, 0, { kind: "message", ...edit.message });

			return { ...model, rows };
		case "add-note":
			rows.splice(edit.at, 0, { kind: "note", ...edit.note });

			return { ...model, rows };
		case "add-participant": {
			const id = expectedId(edit.name, new Set(model.columns.map((column) => column.id)));

			return {
				...model,
				columns: [
					...model.columns,
					id === edit.name
						? { id, kind: edit.type ?? "participant" }
						: { id, alias: edit.name, kind: edit.type ?? "participant" },
				],
			};
		}

		case "rename-participant":
			return {
				...model,
				columns: model.columns.map((column) =>
					column.id === edit.id ? { ...column, alias: edit.alias } : column,
				),
			};
		case "duplicate-row": {
			const row = rows[edit.row];

			if (row !== undefined) {
				rows.splice(edit.row + 1, 0, row);
			}

			return { ...model, rows };
		}

		case "delete-row": {
			const row = rows[edit.row];

			if (row?.kind === "open" || row?.kind === "close") {
				// The block's own lines go: its open, its dividers and its close, found by nesting.
				const depthAt: Array<number> = [];
				let depth = 0;

				for (const each of rows) {
					if (each.kind === "open") {
						depth += 1;
					}

					depthAt.push(depth);

					if (each.kind === "close") {
						depth -= 1;
					}
				}

				let open = edit.row;

				if (row.kind === "close") {
					while (
						open > 0 &&
						!(rows[open]?.kind === "open" && depthAt[open] === depthAt[edit.row])
					) {
						open -= 1;
					}
				}

				const level = depthAt[open] ?? 0;
				let close = open + 1;

				while (
					close < rows.length &&
					!(rows[close]?.kind === "close" && depthAt[close] === level)
				) {
					close += 1;
				}

				return pruned(
					rows.filter(
						(each, index) =>
							index !== open &&
							index !== close &&
							!(
								each.kind === "divider" &&
								index > open &&
								index < close &&
								depthAt[index] === level
							),
					),
				);
			}

			return pruned(rows.filter((_row, index) => index !== edit.row));
		}

		case "delete-participant":
			// A participant only the rows that go named goes with them.
			return {
				...pruned(
					rows.filter((row) => !namesOf(row).includes(edit.id)),
					model.columns.filter((column) => column.id !== edit.id),
				),
				boxes: model.boxes.map((each) => ({
					...each,
					columns: each.columns.filter((id) => id !== edit.id),
				})),
			};
	}
};

const DAY = 86_400_000;

const millisOf = (iso: string): number => {
	const found = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?$/.exec(iso);

	if (found === null) {
		throw new Error(`Not a date: ${iso}.`);
	}

	return Date.UTC(
		Number(found[1]),
		Number(found[2]) - 1,
		Number(found[3]),
		Number(found[4] ?? 0),
		Number(found[5] ?? 0),
	);
};

const two = (value: number) => String(value).padStart(2, "0");

const isoOf = (millis: number, timed: boolean): string => {
	const date = new Date(millis);
	const day = `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
	const time = `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}`;

	return timed && time !== "00:00" ? `${day}T${time}` : day;
};

const UNITS = new Map([
	["ms", 1],
	["s", 1000],
	["m", 60_000],
	["h", 3_600_000],
	["d", DAY],
	["w", 7 * DAY],
]);

const excluded = (model: GanttModel, millis: number): boolean => {
	const day = new Date(millis).getUTCDay();
	const names = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

	return model.excludes.some((each) => {
		const word = each.trim().toLowerCase();

		return (
			(word === "weekends" && (day === 0 || day === 6)) ||
			word === names[day] ||
			word === isoOf(millis, false)
		);
	});
};

/** Mermaid's end for a length from a start: the length on, then a day more for each excluded day it spans. */
const endFrom = (model: GanttModel, start: number, duration: string): number => {
	const found = /^(\d+(?:\.\d+)?)(ms|[smhdw])$/.exec(duration);

	if (found === null) {
		throw new Error(`Not a length: ${duration}.`);
	}

	return pastExcluded(model, start, start + Number(found[1]) * (UNITS.get(found[2] ?? "d") ?? DAY));
};

/**
 * An end that isn't a date the source gives (a length's, an `until`'s) moved on past the days the
 * chart excludes, as Mermaid's checkTaskDates does: from the day after the start, each excluded day
 * up to the end adds one.
 */
const pastExcluded = (model: GanttModel, start: number, until: number): number => {
	let end = until;

	if (model.excludes.length === 0) {
		return end;
	}

	for (let at = start + DAY; at <= end; at += DAY) {
		if (excluded(model, at)) {
			end += DAY;
		}
	}

	return end;
};

/** A length from a start to an end in the unit `like` is in: days the chart doesn't exclude, or the unit's count. */
const lengthTo = (model: GanttModel, start: string, end: string, like: string): string => {
	const unit = /^\d+(?:\.\d+)?(ms|[smhdw])$/.exec(like)?.[1] ?? "d";
	const from = millisOf(start);
	const to = millisOf(end);

	if (model.excludes.length > 0 && (unit === "d" || unit === "w")) {
		let days = Math.round((to - from) / DAY);

		for (let at = from + DAY; at <= to; at += DAY) {
			days -= excluded(model, at) ? 1 : 0;
		}

		return `${Math.max(days, 0)}d`;
	}

	const count = (to - from) / (UNITS.get(unit) ?? DAY);

	return Number.isInteger(count) ? `${count}${unit}` : `${(to - from) / DAY}d`;
};

/** How each task's start is given in its statement: a date, `after` ids, or nothing (after the one before). */
const startsOf = (before: Before): Map<string, "date" | "after" | "none"> => {
	const found = new Map<string, "date" | "after" | "none">();

	for (const statement of before.map.statements) {
		const task = statement.declares.find((part) => part.kind === "task");

		if (task?.kind !== "task") {
			continue;
		}

		const fields = before.source
			.slice(statement.from, statement.to)
			.split(":")
			.slice(1)
			.join(":")
			.split(",")
			.map((each) => each.trim())
			.filter((each) => !["done", "active", "crit", "milestone"].includes(each));

		// Mermaid reads one field as the end, two as the start and the end, three as the id, start and end.
		const rest = fields.length >= 3 ? fields.slice(1) : fields;
		const start = rest.length >= 2 ? rest[0] : undefined;

		found.set(task.id, start === undefined ? "none" : /^after\b/.test(start) ? "after" : "date");
	}

	return found;
};

const ganttAfter = (before: Before, model: GanttModel, edit: GanttEdit): GanttModel => {
	const given = startsOf(before);

	const timed = model.sections.some((section) =>
		section.tasks.some((task) => task.start.includes("T")),
	);

	let sections = model.sections.map((section) => ({ ...section, tasks: [...section.tasks] }));
	const all = () => sections.flatMap((section) => section.tasks);

	const touch = (id: string, change: (task: GanttTask) => GanttTask) => {
		sections = sections.map((section) => ({
			...section,
			tasks: section.tasks.map((task) => (task.id === id ? change(task) : task)),
		}));
	};

	// How each task's end is given: a length, the start of the tasks it ends `until`, or a date, kept
	// from before.
	const ends = new Map<string, { date: string } | { length: string } | { until: string }>(
		all().map((task) => [
			task.id,
			task.duration !== undefined
				? { length: task.duration }
				: task.endsUntil === undefined
					? { date: task.end }
					: { until: task.endsUntil },
		]),
	);

	switch (edit.kind) {
		case "move-start": {
			const task = all().find((each) => each.id === edit.id);
			const delta = task === undefined ? 0 : millisOf(edit.start) - millisOf(task.start);

			given.set(edit.id, "date");
			touch(edit.id, (each) => ({ ...withoutKey(each, "startsAfter"), start: edit.start }));

			const end = ends.get(edit.id);

			if (end !== undefined && "date" in end) {
				ends.set(edit.id, { date: isoOf(millisOf(end.date) + delta, timed) });
			}

			break;
		}

		case "move-end": {
			const task = all().find((each) => each.id === edit.id);

			// A length stays a length, in its unit: the days the chart doesn't exclude, to the new end.
			ends.set(
				edit.id,
				task?.duration === undefined
					? { date: edit.end }
					: { length: lengthTo(model, task.start, edit.end, task.duration) },
			);

			break;
		}

		case "rename-task":
			touch(edit.id, (task) => ({ ...task, name: edit.name }));
			break;
		case "rename-section":
			sections = sections.map((section, index) =>
				index === edit.section ? { ...section, name: edit.name } : section,
			);
			break;
		case "move-task": {
			const task = all().find((each) => each.id === edit.id);

			sections = sections.map((section) => ({
				...section,
				tasks: section.tasks.filter((each) => each.id !== edit.id),
			}));

			if (task !== undefined) {
				sections[edit.section]?.tasks.splice(edit.at, 0, task);
			}

			break;
		}

		case "add-task":
		case "duplicate-task": {
			const ids = new Set(all().map((task) => task.id));
			let n = ids.size + 1;

			while (ids.has(`t${n}`)) {
				n += 1;
			}

			const id = `t${n}`;

			if (edit.kind === "add-task") {
				sections[edit.section]?.tasks.push({
					id,
					name: edit.name,
					start: edit.start,
					end: edit.start,
					duration: edit.duration,
					tags: [],
				});
				given.set(id, "date");
				ends.set(id, { length: edit.duration });
			} else {
				const copied = all().find((task) => task.id === edit.id);
				const section = sections.find((each) => each.tasks.some((task) => task.id === edit.id));

				if (copied !== undefined && section !== undefined) {
					section.tasks.splice(section.tasks.indexOf(copied) + 1, 0, { ...copied, id });
					given.set(id, copied.startsAfter === undefined ? "date" : "after");
					ends.set(id, ends.get(edit.id) ?? { date: copied.end });
				}
			}

			break;
		}

		case "delete-task":
			sections = sections.map((section) => ({
				...section,
				tasks: section.tasks.filter((each) => each.id !== edit.id),
			}));
			break;
	}

	// The dates, worked out again as Mermaid does, in order: a start given, after the ids named (the
	// latest of their ends), or after the task before; an end as a length on, at the start of the ids
	// `until` names (the earliest), or as the date given. An `after` or an `until` may name a task
	// further down, so the order is gone over until nothing moves.
	const done = new Map<string, number>();
	const began = new Map<string, number>();
	const flat = all();
	const unworked = sections;
	let worked = sections;

	for (let pass = 0; pass < flat.length + 1; pass += 1) {
		const was = JSON.stringify(worked);

		worked = workDates(unworked);

		if (JSON.stringify(worked) === was) {
			break;
		}
	}

	return { ...model, sections: worked };

	function workDates(from: typeof sections): typeof sections {
		let previous: number | undefined;

		return from.map((section) => ({
			...section,
			tasks: section.tasks.map((task) => {
				const how = given.get(task.id) ?? "date";
				const index = flat.indexOf(task);
				const prior = index > 0 ? flat[index - 1] : undefined;

				let startsAfter = task.startsAfter;
				let start: number;

				if (how === "date") {
					start = millisOf(task.start);
					startsAfter = undefined;
				} else if (how === "after") {
					start = Math.max(
						...(task.startsAfter ?? "")
							.split(" ")
							.filter(Boolean)
							.map((id) => done.get(id) ?? previous ?? millisOf(task.start)),
					);
				} else {
					start = previous ?? millisOf(task.start);
					startsAfter = prior?.id;
				}

				const end = ends.get(task.id);
				let finish: number;

				if (end !== undefined && "length" in end) {
					finish = endFrom(model, start, end.length);
				} else if (end !== undefined && "until" in end) {
					// Where the first of the tasks it names starts, as worked out so far.
					const starts = end.until
						.split(" ")
						.filter(Boolean)
						.flatMap((id) => {
							const at = began.get(id);

							return at === undefined ? [] : [at];
						});

					finish =
						starts.length === 0
							? millisOf(task.end)
							: pastExcluded(model, start, Math.min(...starts));
				} else {
					finish = millisOf(end?.date ?? task.end);
				}

				began.set(task.id, start);
				done.set(task.id, finish);
				previous = finish;

				const rest = withoutKey(
					withoutKey(withoutKey(task, "startsAfter"), "duration"),
					"endsUntil",
				);

				const length = end !== undefined && "length" in end ? end.length : undefined;
				const until = end !== undefined && "until" in end ? end.until : undefined;

				const made: Types.Mutable<GanttTask> = {
					...rest,
					start: isoOf(start, timed),
					end: isoOf(finish, timed),
				};

				if (startsAfter !== undefined) {
					made.startsAfter = startsAfter;
				}

				if (length !== undefined) {
					made.duration = length;
				}

				if (until !== undefined) {
					made.endsUntil = until;
				}

				return made;
			}),
		}));
	}
};

/** A treemap leaf's section: its path less its own name. */
const parentOf = (label: string): string => label.split(" / ").slice(0, -1).join(" / ");

/** Whether an xychart's source gives its y axis a range (`y-axis 0 --> 100`). */
const rangeGiven = (source: string): boolean =>
	/^[ \t]*y-axis\b.*?-?\d+(?:\.\d+)?\s*-->\s*-?\d+(?:\.\d+)?/m.test(source);

/**
 * An xychart's range where its source gives none: Mermaid's, worked out from every series' numbers,
 * from the least to the most.
 */
const ranged = (source: string, model: ChartModel): ChartModel => {
	if (model.type !== "xychart" || rangeGiven(source)) {
		return model;
	}

	const numbers = model.rows.flatMap((row) => row.values.filter(Predicate.isNumber));

	return numbers.length === 0
		? model
		: { ...model, range: { min: Math.min(...numbers), max: Math.max(...numbers) } };
};

const chartAfter = (before: Before, model: ChartModel, edit: ChartEdit): ChartModel =>
	edit.kind === "set-range"
		? { ...model, range: { min: edit.min, max: edit.max } }
		: ranged(before.source, rowsAfter(model, edit));

const rowsAfter = (model: ChartModel, edit: ChartEdit): ChartModel => {
	switch (edit.kind) {
		case "set-cell":
			return {
				...model,
				rows: model.rows.map((row, index) =>
					index !== edit.row
						? row
						: edit.column === "label"
							? { ...row, label: String(edit.value) }
							: {
									...row,
									values: row.values.map((value, at) => (at === edit.column ? edit.value : value)),
								},
				),
			};
		case "add-row": {
			const section = model.columns.indexOf("section");
			const rows = [...model.rows];

			const near =
				model.type === "treemap"
					? rows
							.flatMap((row, index) =>
								parentOf(row.label) === parentOf(edit.row.label) ? [index] : [],
							)
							.at(-1)
					: model.type === "journey" && section !== -1
						? rows
								.flatMap((row, index) =>
									row.values[section] === edit.row.values[section] ? [index] : [],
								)
								.at(-1)
						: rows.length - 1;

			rows.splice((near ?? rows.length - 1) + 1, 0, edit.row);

			return { ...model, rows };
		}

		case "delete-row":
			return { ...model, rows: model.rows.filter((_row, index) => index !== edit.row) };
		case "set-range":
			return { ...model, range: { min: edit.min, max: edit.max } };
	}
};

const isCanvasEdit = (edit: DiagramEdit): edit is CanvasEdit => edit.model.family === "canvas";

const isSequenceEdit = (edit: DiagramEdit): edit is SequenceEdit =>
	edit.model.family === "sequence";

const isGanttEdit = (edit: DiagramEdit): edit is GanttEdit => edit.model.family === "gantt";

/** The model after an edit, as the editor expects Mermaid to read the patched source. */
export const edited = (before: Before, edit: DiagramEdit): DiagramModel => {
	if (isCanvasEdit(edit)) {
		return canvasAfter(before, edit.model, edit);
	}

	if (isSequenceEdit(edit)) {
		return sequenceAfter(before, edit.model, edit);
	}

	if (isGanttEdit(edit)) {
		return ganttAfter(before, edit.model, edit);
	}

	return chartAfter(before, edit.model, edit);
};

// ---------------------------------------------------------------------------------------------
// Rule 2's style check (ruling U6-R4): `linkStyle` numbers a flowchart's arrows by their order, which
// the model doesn't hold, so each arrow's style is read from Mermaid's db before and after the edit.
// ---------------------------------------------------------------------------------------------

const FLOWCHARTS = new Set(["flowchart-v2", "flowchart-elk", "swimlane"]);

const Edges = Schema.Array(
	Schema.Struct({
		start: Schema.String,
		end: Schema.String,
		style: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
	}),
);

const styleKey = (from: string, to: string, nth: number): string => JSON.stringify([from, to, nth]);

/** Each arrow's style as Mermaid's flowchart db gives it, by its ends and its place among theirs. */
const stylesOf = async (source: string): Promise<Map<string, string>> => {
	const answer = await parsed(source, (diagram) =>
		isDb(diagram.db) ? ask(diagram.db, "getEdges", Edges) : [],
	);

	const styles = new Map<string, string>();
	const counts = new Map<string, number>();

	for (const edge of answer.ok ? answer.value : []) {
		const pair = JSON.stringify([edge.start, edge.end]);
		const nth = counts.get(pair) ?? 0;

		counts.set(pair, nth + 1);
		styles.set(styleKey(edge.start, edge.end, nth), JSON.stringify(edge.style ?? []));
	}

	return styles;
};

/**
 * Each arrow of a flowchart that the edit keeps whose style differs after it: the arrow, its style
 * before, and its style after. Each arrow carries its style through `edited`, so an arrow deleted,
 * relabelled or moved is found where the edit puts it; a new one has none to keep.
 */
export const stylesLost = async (
	before: Before,
	edit: DiagramEdit,
	after: string,
): Promise<Array<string>> => {
	if (!isCanvasEdit(edit) || !FLOWCHARTS.has(edit.model.type)) {
		return [];
	}

	const was = await stylesOf(before.source);
	const now = await stylesOf(after);

	const styled = {
		...edit.model,
		arrows: edit.model.arrows.map((arrow) => ({
			...arrow,
			style: was.get(styleKey(arrow.from, arrow.to, arrow.nth)) ?? "[]",
		})),
	};

	const expected = edited(before, { ...edit, model: styled });

	return expected.family === "canvas"
		? expected.arrows.flatMap((arrow) => {
				const style = "style" in arrow && Predicate.isString(arrow.style) ? arrow.style : undefined;
				const found = now.get(styleKey(arrow.from, arrow.to, arrow.nth)) ?? "[]";

				return style === undefined || style === found
					? []
					: [`${arrow.from} -> ${arrow.to} #${arrow.nth}: was ${style}, now ${found}`];
			})
		: [];
};
