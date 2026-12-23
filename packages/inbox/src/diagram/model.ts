/**
 * What an editor works on: a diagram as Mermaid's own parse read it, one model for each family of
 * editor (`types.ts`). Each is copied out of Mermaid's db (`read/`), so it is plain data, the same
 * whenever it is read, and the writers and patches that come later print from it. Its text is as
 * the person sees it: an entity the source writes (`#quot;`, `#35;`) reads as its character, where
 * Mermaid's db keeps a placeholder for it until it draws. Ids are as Mermaid keeps them.
 *
 * Every id is the name the source gives a thing: a box's or a group's id as written, an er entity
 * by its name, a state diagram's start and end by `[*]`, a class lollipop's interface by its name.
 * One name is one box: lollipops that share a name are one box, and a lollipop named as a class is
 * that class's box, its members kept (Mermaid draws a circle for each lollipop; the model follows
 * the source's names). Where Mermaid makes up an id the source never gives (a flowchart
 * subgraph that has only a title, a gantt task with no id), the model keeps Mermaid's, and
 * `sameDiagram` compares it by the name the source gives instead. A state's concurrent region,
 * which Mermaid names at random, is named by its place in its state (`Active/region-1`).
 */
export type DiagramModel =
	| CanvasModel
	| SequenceModel
	| GanttModel
	| ChartModel
	| { readonly family: "source"; readonly type: string };

/** Whether a diagram has nothing in it, as one of comments alone. What Mermaid alone reads isn't known. */
export const isEmpty = (model: DiagramModel): boolean => {
	switch (model.family) {
		case "canvas":
			return model.boxes.length === 0 && model.arrows.length === 0 && model.groups.length === 0;
		case "sequence":
			return model.columns.length === 0 && model.rows.length === 0;
		case "gantt":
			return model.sections.every(({ tasks }) => tasks.length === 0);
		case "chart":
			return model.rows.length === 0;
		case "source":
			return false;
	}
};

/** A box-and-arrow diagram: flowcharts, swimlanes, class, state, er, architecture and c4. */
export interface CanvasModel {
	readonly family: "canvas";
	readonly type: string;
	/** Top down is `TD`, whichever of `TB` and `TD` the source says. Architecture and c4 have none. */
	readonly direction: "LR" | "TD" | "RL" | "BT";
	readonly boxes: ReadonlyArray<Box>;
	readonly groups: ReadonlyArray<Group>;
	readonly arrows: ReadonlyArray<Arrow>;
}

export interface Box {
	readonly id: string;
	/** The first line of what the box shows. */
	readonly name: string;
	/** The rest of a label, after its first line break (`<br>`), as Mermaid reads it; c4's description. */
	readonly second?: string;
	/** A line each: a class's members then its methods, an er entity's attributes, a state's further descriptions, a c4 element's technology. */
	readonly lines: ReadonlyArray<string>;
	/** Mermaid's own name for the box's outline (`squareRect`, `cylinder`, `classBox`, `service`, `container_db`). */
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the field the editors read, named for Mermaid's own word for a node's outline
	readonly shape: string;
	/** The id of the group the box is in, the innermost. */
	readonly group?: string;
	readonly icon?: string;
	/** What the box is, where its type says: a class's annotation (`interface`), a c4 element's kind (`person`, `system`, `container`, `component`). */
	readonly kind?: string;
	/** A c4 element outside the system (`System_Ext` and the rest). */
	readonly external?: boolean;
}

export interface Group {
	readonly id: string;
	readonly name: string;
	readonly parent?: string;
}

export interface Arrow {
	readonly from: string;
	readonly to: string;
	/** How many arrows between the same two ends come before this one in the source. */
	readonly nth: number;
	readonly label?: string;
	readonly stroke: "normal" | "dotted" | "thick";
	/**
	 * The arrow's kind in its type's own terms: a flowchart edge's type (`arrow_point`, `arrow_open`,
	 * `double_arrow_circle`, and `invisible` for `~~~`); a class relation, an er relationship and an
	 * architecture edge as Mermaid writes them (`<|--`, `"1" --> "*"`, `||--o{`, `<-->`); a state's
	 * `transition`; a c4 relation's macro (`rel`, `birel`, `rel_u`).
	 */
	readonly kind: string;
	/** The sides of its two services an architecture edge leaves and meets. */
	readonly sides?: { readonly from: Side; readonly to: Side };
}

export type Side = "L" | "R" | "T" | "B";

/** A sequence diagram: its participants as columns, and every row in source order. */
export interface SequenceModel {
	readonly family: "sequence";
	readonly columns: ReadonlyArray<{
		readonly id: string;
		readonly alias?: string;
		/** `participant`, `actor`, `database` and the rest. */
		readonly kind: string;
	}>;
	readonly rows: ReadonlyArray<SequenceRow>;
	readonly boxes: ReadonlyArray<{ readonly name: string; readonly columns: ReadonlyArray<string> }>;
}

/**
 * A row: a message (its arrow as Mermaid writes it, `->>`, `-->>`, `-)`, `()->>`), a note (`placement`
 * `left of`, `right of` or `over`), or a block's opening, divider and closing lines, each block named
 * by its opening keyword (`loop`, `alt`, `opt`, `par`, `par_over`, `critical`, `break`, `rect`). An
 * `else`, `and` or `option` divides the block it is in.
 */
export type SequenceRow =
	| {
			readonly kind: "message";
			readonly from: string;
			readonly to: string;
			readonly text: string;
			readonly arrow: string;
	  }
	| {
			readonly kind: "note";
			readonly over: ReadonlyArray<string>;
			readonly placement: string;
			readonly text: string;
	  }
	| { readonly kind: "open"; readonly block: string; readonly text: string }
	| { readonly kind: "divider"; readonly block: string; readonly text: string }
	| { readonly kind: "close"; readonly block: string };

export interface GanttModel {
	readonly family: "gantt";
	readonly dateFormat: string;
	readonly axisFormat?: string;
	readonly excludes: ReadonlyArray<string>;
	readonly sections: ReadonlyArray<{
		readonly name: string;
		readonly tasks: ReadonlyArray<GanttTask>;
	}>;
}

export interface GanttTask {
	readonly id: string;
	readonly name: string;
	/**
	 * Where Mermaid's arithmetic put it: an ISO date, with the time where the chart's `dateFormat`
	 * writes one and it isn't midnight.
	 */
	readonly start: string;
	readonly end: string;
	/** The ids it starts after, as `after` names them, or the task before it where it gives no start. */
	readonly startsAfter?: string;
	/** The ids it ends at, as `until` names them: it ends where the first of them starts. */
	readonly endsUntil?: string;
	/** Its length where the source gives one (`2d`), not an end date. */
	readonly duration?: string;
	readonly tags: ReadonlyArray<"done" | "active" | "crit" | "milestone">;
}

/**
 * A chart as its numbers table: a row for each item, named by `label`, and `columns` naming its
 * `values` one for one. By type: pie `value`; xychart a series, `type` (`bar` or `line`) then one
 * column for each category, and the y axis as `range`; quadrantChart a point, `x`, `y`; sankey a
 * flow by where it comes from, `to`, `value`; radar a curve, one column for each axis; treemap a
 * leaf named by its path (`Billing / Webhooks`), `value`; packet a field, `first bit`, `last bit`;
 * journey a task, `score`, `people`, `section`; venn a set or an overlap by its sets (`A,B`),
 * `size`, `label`; wardley a component, `visibility`, `evolution`, each 0 to 1.
 */
export interface ChartModel {
	readonly family: "chart";
	readonly type: string;
	readonly columns: ReadonlyArray<string>;
	readonly rows: ReadonlyArray<{
		readonly label: string;
		readonly values: ReadonlyArray<number | string>;
	}>;
	readonly range?: { readonly min: number; readonly max: number };
}

/** Ids Mermaid makes up, by type: the source gives these things no id, only a name. */
const GENERATED = new Map([
	["flowchart-v2", /^subGraph\d+$/],
	["flowchart-elk", /^subGraph\d+$/],
	["swimlane", /^subGraph\d+$/],
	["gantt", /^task\d+$/],
]);

/** What an id stands for: itself, or where Mermaid made it up, the name the source gives. */
const keyOf = (type: string, names: ReadonlyMap<string, string>, id: string): string =>
	GENERATED.get(type)?.test(id) === true
		? JSON.stringify(["named", names.get(id) ?? ""])
		: JSON.stringify(["id", id]);

/** Sorts plain data by its own JSON, so two lists that hold the same things compare the same. */
const sorted = <A>(items: ReadonlyArray<A>): Array<A> =>
	items
		.map((item) => [JSON.stringify(item), item] as const)
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([, item]) => item);

/** A sequence row as plain data, every field in one order. */
const rowOf = (row: SequenceRow) => {
	switch (row.kind) {
		case "message":
			return [row.kind, row.from, row.to, row.text, row.arrow];
		case "note":
			return [row.kind, row.over, row.placement, row.text];
		case "open":
		case "divider":
			return [row.kind, row.block, row.text];
		case "close":
			return [row.kind, row.block];
	}
};

/**
 * A model as plain data that compares by its JSON: every field in one order, a missing one as
 * `null`, what has no order of its own (boxes, groups, arrows, a task's tags, a gantt's excludes)
 * sorted, and every made-up id by its name.
 */
const canonical = (model: DiagramModel) => {
	switch (model.family) {
		case "canvas": {
			const names = new Map(model.groups.map((group) => [group.id, group.name]));
			const key = (id: string) => keyOf(model.type, names, id);
			const group = (id: string | undefined) => (id === undefined ? null : key(id));

			return [
				model.family,
				model.type,
				model.direction,
				sorted(
					model.boxes.map((box) => [
						box.id,
						box.name,
						box.second ?? null,
						box.lines,
						box.shape,
						group(box.group),
						box.icon ?? null,
						box.kind ?? null,
						box.external ?? false,
					]),
				),
				sorted(model.groups.map((each) => [key(each.id), each.name, group(each.parent)])),
				sorted(
					model.arrows.map((arrow) => [
						arrow.from,
						arrow.to,
						arrow.nth,
						arrow.label ?? null,
						arrow.stroke,
						arrow.kind,
						arrow.sides === undefined ? null : [arrow.sides.from, arrow.sides.to],
					]),
				),
			];
		}

		case "sequence":
			return [
				model.family,
				model.columns.map((column) => [column.id, column.alias ?? null, column.kind]),
				model.rows.map(rowOf),
				model.boxes.map((box) => [box.name, box.columns]),
			];

		case "gantt": {
			const names = new Map(
				model.sections.flatMap((section) => section.tasks.map((task) => [task.id, task.name])),
			);

			const key = (id: string) => keyOf("gantt", names, id);

			return [
				model.family,
				model.dateFormat,
				model.axisFormat ?? null,
				[...model.excludes].sort(),
				model.sections.map((section) => [
					section.name,
					section.tasks.map((task) => [
						key(task.id),
						task.name,
						task.start,
						task.end,
						task.startsAfter === undefined
							? null
							: task.startsAfter.split(" ").filter(Boolean).map(key),
						task.endsUntil === undefined
							? null
							: task.endsUntil.split(" ").filter(Boolean).map(key),
						task.duration ?? null,
						[...task.tags].sort(),
					]),
				]),
			];
		}

		case "chart":
			return [
				model.family,
				model.type,
				model.columns,
				model.rows.map((row) => [row.label, row.values]),
				model.range === undefined ? null : [model.range.min, model.range.max],
			];

		case "source":
			return [model.family, model.type];
	}
};

/**
 * Whether two models are the same diagram (spec §4.5, rule 2): the same boxes, labels, outlines,
 * groups and arrows; the same rows; the same tasks and dates; the same numbers. Ids Mermaid makes
 * up compare by the names the source gives.
 */
export const sameDiagram = (a: DiagramModel, b: DiagramModel): boolean =>
	JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
