import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { diagramPositions } from "@loopbacktools/client";
import type { DiagramPosition } from "@loopbacktools/client";
import { Predicate } from "effect";
import { describe, expect, it } from "vitest";
import { parsed, read } from "../src/diagram/mermaid.ts";
import type { Diagram, Parsed } from "../src/diagram/mermaid.ts";
import { sameDiagram } from "../src/diagram/model.ts";
import type {
	Arrow,
	CanvasModel,
	ChartModel,
	DiagramModel,
	GanttModel,
	SequenceModel,
} from "../src/diagram/model.ts";
import { applyChanges, patch } from "../src/diagram/patch.ts";
import type { DiagramEdit, NewArrow } from "../src/diagram/patch.ts";
import { statementMap } from "../src/diagram/statements.ts";
import type { Parse } from "../src/diagram/statements.ts";
import { edited, looksLost, stylesLost } from "./diagram-edited.ts";

/**
 * Spec §4.5's random sequences: fifty edit sequences for each corpus diagram, from a fixed seed,
 * rule 2 checked after every step (Mermaid's parse of the patched source is the model after the
 * edit, and each arrow a flowchart keeps draws in its style). An edit `patch` refuses leaves the
 * source as it was, and only for one of the honest limits below; most must be made.
 */

/**
 * The refusals that are honest limits (ruling U6-R6): in each, Mermaid would read another diagram
 * or refuse the source, so the person is told why in plain words. Any other refusal fails the test.
 */
const HONEST: ReadonlyArray<readonly [RegExp, string]> = [
	[
		/^Deleting .+ would leave its group empty, which Mermaid refuses: ungroup it first\.$/,
		"Mermaid refuses an empty class namespace, c4 boundary or state region.",
	],
	[
		/^Moving .+ out would leave its group empty, which Mermaid refuses: ungroup it instead\.$/,
		"The same, for a box moved out.",
	],
	[
		/^Put it in one of the state's regions\.$/,
		"A box in a state that has regions is in one of them: the drawing must say which.",
	],
	[
		/^A state with regions keeps its frame on the drawing\.$/,
		"Ungrouping a state with regions would join its regions, which are concurrent.",
	],
	[
		/^Arrows join .+, so it keeps its frame\.$/,
		"An arrow to a group would end at nothing once the group goes.",
	],
	[
		/^A c4 diagram draws one relation between two elements: change the one there\.$/,
		"Mermaid keeps one c4 relation between two elements, the last.",
	],
	[
		/^Another row is named .+: the chart would keep only one of them\.$/,
		"Pie, wardley, venn and radar keep one row of a name.",
	],
	[
		/^Two sections side by side can't share a name: the chart would read them as one\.$/,
		"Mermaid reads two adjacent gantt sections of one name as one.",
	],
	[
		/^Another task starts after .+: change it first\.$/,
		"Deleting a task another starts `after` leaves that task's start unreadable.",
	],
	[
		/^Another task ends when .+ starts: change it first\.$/,
		"Deleting a task another ends `until` leaves that task's end unreadable.",
	],
	[
		/^Participants in boxes keep their order on the drawing\.$/,
		"Mermaid orders a box's participants with the box, not by their lines.",
	],
	[
		/^A participant made partway down keeps its place\.$/,
		"Mermaid refuses a `create`d participant declared before its line.",
	],
	[
		/^The edit would reorder the participants, and .+ is made partway down, where it must stay\.$/,
		"The same, where an edit would move the participants round one made with `create`.",
	],
	[
		/^.+ holds .+, which can't leave it: ungroup .+ first\.$/,
		"Mermaid names a class namespace in another by its path, which puts it back in the outer one.",
	],
	[
		/^Ungrouping .+ would put .+ in .+: move .+ out of .+ first\.$/,
		"Mermaid puts a box two blocks name in one of them: ungrouping the other would move it.",
	],
];

const honest = (refused: string): boolean => HONEST.some(([pattern]) => pattern.test(refused));

const SEED = 20_261_128;
const SEQUENCES = 50;
const STEPS = 5;

/** mulberry32: the same numbers from the same seed, on every machine. */
const randomFrom = (seed: number) => {
	let state = seed >>> 0;

	return (): number => {
		state = (state + 0x6d_2b_79_f5) >>> 0;

		let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

		mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

		return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
	};
};

type Random = () => number;

const pick = <A>(random: Random, items: ReadonlyArray<A>): A | undefined =>
	items[Math.floor(random() * items.length)];

const between = (random: Random, low: number, high: number): number =>
	low + Math.floor(random() * (high - low + 1));

/** The statement map's parses of single statements repeat from step to step: each is parsed once. */
const parses = new Map<string, Promise<Parsed<unknown>>>();

const memo: Parse = <A>(source: string, copy: (diagram: Diagram) => A) => {
	const found = parses.get(source);

	if (found !== undefined) {
		// SAFETY: the map parses a source with the one copy its header's family gives, so it is an A.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the copy is the map's own, and a check would mean a parse, which this saves
		return found as Promise<Parsed<A>>;
	}

	const made = parsed(source, copy);

	parses.set(source, made);

	return made;
};

const NAMES = [
	"Alert on-call",
	"Retry (6)",
	"Issue #42; open",
	'Say "hi"',
	"Ledger",
	"end",
	"Queue · 2s → 64s",
	"Slack #billing-ops",
];

const LABELS = [undefined, "apply", "on failure", "Retry (6)", "Issue #42; open", 'Say "hi"'];

/** Where a tab draws each box: at its line in positions, or where a stand-in layout puts it. */
const drawnOf = (source: string, model: CanvasModel): Map<string, DiagramPosition> => {
	const given = diagramPositions(source);

	return new Map(
		model.boxes.map((box, at): [string, DiagramPosition] => [
			box.id,
			given.get(box.id) ?? { x: (at % 4) * 250, y: Math.floor(at / 4) * 170 },
		]),
	);
};

/** Lines a class, an entity or a state may hold. */
const LINES = new Map([
	["classDiagram", ["+String id", "+int tries", "+apply() bool"]],
	["er", ["string id PK", "int tries"]],
	["stateDiagram", ["waiting", "checked twice"]],
]);

/** The types whose arrows may join a group: a flowchart's subgraph, a state diagram's composite state. */
const GROUP_ENDS = new Set(["flowchart-v2", "flowchart-elk", "swimlane", "stateDiagram"]);

/** The arrow each canvas type draws where the diagram has none to copy. */
const KINDS = new Map([
	["classDiagram", "-->"],
	["stateDiagram", "transition"],
	["er", "||--o{"],
	["architecture", "-->"],
	["c4", "rel"],
]);

const canvasEdit = (random: Random, model: CanvasModel): DiagramEdit | undefined => {
	const box = pick(random, model.boxes);
	const arrow = pick(random, model.arrows);
	const group = pick(random, model.groups);
	const name = pick(random, NAMES) ?? "Box";
	const grouped = model.type !== "er";

	const lined =
		model.type === "classDiagram" || model.type === "er" || model.type === "stateDiagram";

	const kind = pick(random, [
		"add-box",
		"rename-box",
		"duplicate-box",
		"delete-box",
		...(grouped ? ["group", "ungroup", "regroup"] : []),
		"connect",
		"reconnect",
		"relabel-arrow",
		"delete-arrow",
		"move-boxes",
		...(lined ? ["edit-lines"] : []),
	]);

	const like: Arrow | undefined = model.arrows[0];

	// An arrow's ends: a box, or where the type draws an arrow to one, a group (ruling U6-R7).
	const ends = [
		...model.boxes.map((each) => each.id),
		...(GROUP_ENDS.has(model.type)
			? model.groups.map((each) => each.id).filter((id) => !/\/region-\d+$/.test(id))
			: []),
	];

	const join = (from: string, to: string): NewArrow => {
		const drawn = {
			from,
			to,
			stroke: like?.stroke ?? "normal",
			kind: like?.kind ?? KINDS.get(model.type) ?? "arrow_point",
		};

		// An architecture edge joins two sides of its services.
		return model.type === "architecture"
			? { ...drawn, sides: like?.sides ?? { from: "R", to: "L" } }
			: drawn;
	};

	switch (kind) {
		case "add-box": {
			if (box === undefined) {
				return undefined;
			}

			const { id: _id, group: _group, second: _second, ...rest } = box;
			const into = random() < 0.4 ? group?.id : undefined;

			return {
				kind,
				model,
				box:
					into === undefined
						? { ...rest, name, lines: model.type === "c4" ? rest.lines : [] }
						: { ...rest, name, lines: model.type === "c4" ? rest.lines : [], group: into },
				at: { x: between(random, 0, 900), y: between(random, 0, 600) },
			};
		}

		case "rename-box":
			return box === undefined
				? undefined
				: box.second === undefined
					? { kind, model, id: box.id, name }
					: { kind, model, id: box.id, name, second: box.second };
		case "duplicate-box":
		case "delete-box":
			return box === undefined ? undefined : { kind, model, id: box.id };
		case "group": {
			if (box === undefined) {
				return undefined;
			}

			const siblings = model.boxes.filter((each) => each.group === box.group && each.id !== box.id);
			const other = random() < 0.5 ? pick(random, siblings) : undefined;

			return { kind, model, ids: other === undefined ? [box.id] : [box.id, other.id], name };
		}

		case "ungroup":
			return group === undefined ? undefined : { kind, model, id: group.id };
		case "regroup": {
			if (box === undefined) {
				return undefined;
			}

			// Somewhere it isn't: out of its group, or into another.
			const targets = [
				...(box.group === undefined ? [] : [undefined]),
				...model.groups.map((each) => each.id).filter((id) => id !== box.group),
			];

			if (targets.length === 0) {
				return undefined;
			}

			const target = targets[Math.floor(random() * targets.length)];

			return target === undefined
				? { kind, model, id: box.id }
				: { kind, model, id: box.id, group: target };
		}

		case "connect": {
			const to = pick(random, ends);

			return box === undefined || to === undefined
				? undefined
				: { kind, model, arrow: join(box.id, to) };
		}

		case "reconnect": {
			// To an end it doesn't have already.
			const to = pick(
				random,
				ends.filter((id) => id !== arrow?.to),
			);

			return arrow === undefined || to === undefined
				? undefined
				: {
						kind,
						model,
						arrow: { from: arrow.from, to: arrow.to, nth: arrow.nth },
						from: arrow.from,
						to,
					};
		}

		case "relabel-arrow": {
			const label = pick(random, LABELS);

			return arrow === undefined
				? undefined
				: label === undefined
					? { kind, model, arrow: { from: arrow.from, to: arrow.to, nth: arrow.nth } }
					: { kind, model, arrow: { from: arrow.from, to: arrow.to, nth: arrow.nth }, label };
		}

		case "delete-arrow":
			return arrow === undefined
				? undefined
				: { kind, model, arrow: { from: arrow.from, to: arrow.to, nth: arrow.nth } };
		case "move-boxes":
			return box === undefined
				? undefined
				: {
						kind,
						model,
						moved: new Map([[box.id, { x: between(random, 0, 900), y: between(random, 0, 600) }]]),
					};
		case "edit-lines": {
			const lines = LINES.get(model.type) ?? [];

			return box === undefined
				? undefined
				: { kind, model, id: box.id, lines: lines.slice(0, between(random, 0, lines.length)) };
		}

		default:
			return undefined;
	}
};

const sequenceEdit = (random: Random, model: SequenceModel): DiagramEdit | undefined => {
	const rows = model.rows.map((_row, index) => index);

	const movable = rows.filter((index) => {
		const row = model.rows[index];

		return row?.kind === "message" || row?.kind === "note";
	});

	const row = pick(random, movable);
	const column = pick(random, model.columns);
	const other = pick(random, model.columns);
	const at = between(random, 0, model.rows.length);

	const kind = pick(random, [
		"move-row",
		"order-columns",
		"retarget",
		"edit-row",
		"add-message",
		"add-note",
		"add-participant",
		"rename-participant",
		"duplicate-row",
		"delete-row",
		"delete-participant",
	]);

	switch (kind) {
		case "move-row": {
			// Somewhere it isn't.
			const to = between(random, 0, model.rows.length - 2);

			return row === undefined || model.rows.length < 2
				? undefined
				: { kind, model, from: row, to: to >= row ? to + 1 : to };
		}

		case "order-columns":
			return {
				kind,
				model,
				order: [...model.columns].sort(() => random() - 0.5).map((each) => each.id),
			};
		case "retarget": {
			const messages = rows.filter((index) => model.rows[index]?.kind === "message");
			const message = pick(random, messages);

			return message === undefined || column === undefined || other === undefined
				? undefined
				: { kind, model, row: message, from: column.id, to: other.id };
		}

		case "edit-row": {
			const texts = rows.filter((index) => model.rows[index]?.kind !== "close");
			const edited = pick(random, texts);

			return edited === undefined
				? undefined
				: { kind, model, row: edited, text: pick(random, NAMES) ?? "x" };
		}

		case "add-message":
			return column === undefined || other === undefined
				? undefined
				: {
						kind,
						model,
						at,
						message: {
							from: column.id,
							to: other.id,
							text: pick(random, NAMES) ?? "x",
							arrow: pick(random, ["->>", "-->>", "-)", "-x"]) ?? "->>",
						},
					};
		case "add-note":
			return column === undefined
				? undefined
				: {
						kind,
						model,
						at,
						note: {
							over: [column.id],
							placement: pick(random, ["left of", "right of", "over"]) ?? "over",
							text: pick(random, NAMES) ?? "x",
						},
					};
		case "add-participant":
			return { kind, model, name: pick(random, ["Dead letters", "Queue", "Ops team"]) ?? "Queue" };
		case "rename-participant":
			return column === undefined
				? undefined
				: { kind, model, id: column.id, alias: pick(random, NAMES) ?? "x" };
		case "duplicate-row":
			return row === undefined ? undefined : { kind, model, row };
		case "delete-row": {
			const any = pick(random, rows);

			return any === undefined ? undefined : { kind, model, row: any };
		}

		case "delete-participant":
			return column === undefined || model.columns.length < 3
				? undefined
				: { kind, model, id: column.id };
		default:
			return undefined;
	}
};

const DAY = 86_400_000;

const isoAfter = (iso: string, days: number): string => {
	const [year = 0, month = 1, day = 1] = iso.slice(0, 10).split("-").map(Number);

	return new Date(Date.UTC(year, month - 1, day) + days * DAY).toISOString().slice(0, 10);
};

const ganttEdit = (random: Random, model: GanttModel): DiagramEdit | undefined => {
	const tasks = model.sections.flatMap((section) => section.tasks);
	const task = pick(random, tasks);
	const section = between(random, 0, model.sections.length - 1);

	const kind = pick(random, [
		"move-start",
		"move-end",
		"move-task",
		"rename-task",
		"rename-section",
		"add-task",
		"duplicate-task",
		"delete-task",
	]);

	const name = (pick(random, NAMES) ?? "Task").replaceAll(":", " ");

	switch (kind) {
		case "move-start":
			return task === undefined
				? undefined
				: { kind, model, id: task.id, start: isoAfter(task.start, between(random, -3, 5)) };
		case "move-end":
			return task === undefined
				? undefined
				: { kind, model, id: task.id, end: isoAfter(task.start, between(random, 1, 8)) };
		case "move-task": {
			const into = model.sections[section];

			return task === undefined || into === undefined || into.name === ""
				? undefined
				: {
						kind,
						model,
						id: task.id,
						section,
						at: between(random, 0, into.tasks.filter((each) => each.id !== task.id).length),
					};
		}

		case "rename-task":
			return task === undefined ? undefined : { kind, model, id: task.id, name };
		case "rename-section":
			return model.sections[section]?.name === "" ? undefined : { kind, model, section, name };
		case "add-task":
			return task === undefined || model.sections[section]?.name === ""
				? undefined
				: {
						kind,
						model,
						section,
						name,
						start: isoAfter(task.start, between(random, 0, 6)),
						duration: `${between(random, 1, 3)}d`,
					};
		case "duplicate-task":
		case "delete-task":
			return task === undefined ? undefined : { kind, model, id: task.id };
		default:
			return undefined;
	}
};

/** A value for a chart's cell that Mermaid takes where the old one was. */
const valueLike = (
	random: Random,
	type: string,
	value: number | string | undefined,
): number | string | undefined => {
	if (Predicate.isString(value)) {
		return type === "xychart" ? pick(random, ["bar", "line"]) : undefined;
	}

	if (value === undefined) {
		return undefined;
	}

	return type === "quadrantChart" || type === "wardley"
		? between(random, 1, 99) / 100
		: between(random, 1, 90);
};

const chartEdit = (random: Random, model: ChartModel): DiagramEdit | undefined => {
	const rows = model.rows.map((_row, index) => index);
	const at = pick(random, rows);
	const row = at === undefined ? undefined : model.rows[at];

	const kind = pick(random, [
		"set-cell",
		"set-label",
		"add-row",
		"delete-row",
		...(model.type === "xychart" ? ["set-range"] : []),
	]);

	switch (kind) {
		case "set-cell": {
			if (
				at === undefined ||
				row === undefined ||
				model.type === "packet" ||
				model.type === "sankey"
			) {
				return undefined;
			}

			const column = between(random, 0, row.values.length - 1);
			const value = valueLike(random, model.type, row.values[column]);

			return value === undefined ||
				(model.type === "journey" && column !== 0) ||
				(model.type === "venn" && column !== 0)
				? undefined
				: { kind: "set-cell", model, row: at, column, value };
		}

		case "set-label": {
			if (
				at === undefined ||
				row === undefined ||
				model.type === "venn" ||
				model.type === "sankey"
			) {
				return undefined;
			}

			const leaf = pick(random, NAMES) ?? "x";

			const label =
				model.type === "treemap"
					? [...row.label.split(" / ").slice(0, -1), leaf.replaceAll(" / ", " ")].join(" / ")
					: leaf;

			return { kind: "set-cell", model, row: at, column: "label", value: label };
		}

		case "add-row": {
			const last = model.rows.at(-1);

			if (
				last === undefined ||
				row === undefined ||
				model.type === "venn" ||
				model.type === "sankey"
			) {
				return undefined;
			}

			if (model.type === "packet") {
				const end = Number(last.values[1]);

				return {
					kind,
					model,
					row: {
						label: pick(random, NAMES) ?? "x",
						values: [end + 1, end + between(random, 1, 16)],
					},
				};
			}

			const label =
				model.type === "treemap"
					? [...row.label.split(" / ").slice(0, -1), "Added"].join(" / ")
					: `${pick(random, NAMES) ?? "x"} ${between(random, 1, 99)}`;

			return {
				kind,
				model,
				row: {
					label,
					values: row.values.map((value) => valueLike(random, model.type, value) ?? value),
				},
			};
		}

		case "delete-row":
			return at === undefined ||
				model.rows.length < 2 ||
				model.type === "venn" ||
				model.type === "packet"
				? undefined
				: { kind, model, row: at };
		case "set-range":
			return { kind, model, min: 0, max: between(random, 60, 200) };
		default:
			return undefined;
	}
};

const editOf = (random: Random, model: DiagramModel): DiagramEdit | undefined => {
	switch (model.family) {
		case "canvas":
			return canvasEdit(random, model);
		case "sequence":
			return sequenceEdit(random, model);
		case "gantt":
			return ganttEdit(random, model);
		case "chart":
			return chartEdit(random, model);
		case "source":
			return undefined;
	}
};

const folder = join(import.meta.dirname, "diagram-corpus");

/** Sources beside the corpus: style lines ending in an entity's `;` (amendment 6). */
const EXTRA: ReadonlyArray<readonly [string, string]> = [
	[
		"style lines ending in #…;",
		"flowchart LR\n  a[A] --> b[B]\n  b --> c[(C)]\n  style a fill:#f96;\n  classDef hot fill:#f00;\n  class b hot;\n  linkStyle 1 stroke:#0a0\n",
	],
];

const SOURCES = [
	...readdirSync(folder)
		.filter((name) => name.endsWith(".mmd"))
		.sort()
		.map((name) => [name, readFileSync(join(folder, name), "utf8")] as const),
	...EXTRA,
];

describe("fifty random edit sequences for each corpus diagram", () => {
	it.each(SOURCES)(
		"%s",
		async (name, first) => {
			const read0 = await read(first);

			expect(read0.ok).toBe(true);

			if (!read0.ok || read0.value.family === "source") {
				return;
			}

			let seed = SEED;

			for (const character of name) {
				seed = Math.imul(seed ^ character.charCodeAt(0), 16_777_619) >>> 0;
			}

			const random = randomFrom(seed);
			let made = 0;
			let tried = 0;

			for (let sequence = 0; sequence < SEQUENCES; sequence += 1) {
				let source = first;
				let model: DiagramModel = read0.value;

				for (let step = 0; step < STEPS; step += 1) {
					const edit = editOf(random, model);

					if (edit === undefined) {
						continue;
					}

					tried += 1;

					const map = await statementMap(source, "type" in model ? model.type : model.family, memo);

					expect(map.whole, `${name}: the map of\n${source}`).toBe(true);

					const drawn = model.family === "canvas" ? drawnOf(source, model) : undefined;
					const result = patch(source, map, edit, drawn);

					if ("refused" in result) {
						expect(
							honest(result.refused),
							`${name}, sequence ${sequence}, step ${step}, ${edit.kind}: refused "${result.refused}", which is no honest limit:\n${source}`,
						).toBe(true);

						continue;
					}

					const after = applyChanges(source, result.changes);
					const answer = await read(after);
					const where = `${name}, sequence ${sequence}, step ${step}, ${edit.kind} (${result.says}):\n${source}\n=>\n${after}`;

					expect(answer.ok ? "" : answer.message, where).toBe("");

					if (!answer.ok) {
						return;
					}

					const expected = edited({ source, map, model }, edit);

					expect(
						sameDiagram(answer.value, expected),
						`${where}\nread ${JSON.stringify(answer.value)}\nexpected ${JSON.stringify(expected)}`,
					).toBe(true);
					expect(await stylesLost({ source, map, model }, edit, after), where).toEqual([]);
					expect(await looksLost({ source, map, model }, edit, after), where).toEqual([]);

					source = after;
					model = answer.value;
					made += 1;
				}
			}

			// Most edits are made: the sequences test the patches, not the refusals.
			expect(made, `${name}: ${made} of ${tried} made`).toBeGreaterThan(tried / 2);
		},
		300_000,
	);
});
