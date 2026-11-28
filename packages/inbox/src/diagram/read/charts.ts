import { Schema } from "effect";
import type { Types } from "effect";
import type { ChartModel } from "../model.ts";
import { ask, decoded, decodedSource, Maybe, Text } from "./db.ts";
import type { Db } from "./db.ts";

type Row = ChartModel["rows"][number];

const chartOf = (
	type: string,
	columns: ReadonlyArray<string>,
	rows: ReadonlyArray<Row>,
): Types.Mutable<ChartModel> => ({ family: "chart", type, columns, rows });

const pie = (db: Db): ChartModel =>
	chartOf(
		"pie",
		["value"],
		[...ask(db, "getSections", Schema.ReadonlyMap(Schema.String, Schema.Number))].map(
			([label, value]) => ({ label: decoded(label), values: [value] }),
		),
	);

const Axis = Schema.Union([
	Schema.Struct({ type: Schema.Literal("band"), categories: Schema.Array(Schema.String) }),
	Schema.Struct({ type: Schema.Literal("linear"), min: Schema.Number, max: Schema.Number }),
]);

const XYChart = Schema.Struct({
	xAxis: Axis,
	yAxis: Axis,
	plots: Schema.Array(
		Schema.Struct({
			type: Schema.Literals(["bar", "line"]),
			title: Schema.String,
			data: Schema.Array(Schema.Tuple([Schema.String, Schema.Number])),
		}),
	),
});

/**
 * xychart: a row for each series, its kind (`bar`, `line`) then its value for each category, and
 * the y axis as its range. A numeric x axis has its categories where Mermaid puts each value.
 * Where the source gives the y axis no range, its range is the one Mermaid draws, from the data.
 */
const xychart = (db: Db): ChartModel => {
	const data = ask(db, "getXYChartData", XYChart);

	const categories = (
		data.xAxis.type === "band"
			? data.xAxis.categories
			: (data.plots[0]?.data.map(([category]) => category) ?? [])
	).map(decoded);

	const chart = chartOf(
		"xychart",
		["type", ...categories],
		data.plots.map((plot) => ({
			label: decoded(plot.title),
			values: [plot.type, ...plot.data.map(([, value]) => value)],
		})),
	);

	if (data.yAxis.type === "linear") {
		chart.range = { min: data.yAxis.min, max: data.yAxis.max };
	}

	return chart;
};

/** Mermaid's front matter (`---` to `---`), which holds no statement of a chart's. */
const FRONT_MATTER = /^-{3}\s*[\n\r](.*?)[\n\r]-{3}\s*[\n\r]+/s;

/**
 * A quadrant point's statement: its name, bare, quoted, or a markdown string (backticks inside the
 * quotes, which Mermaid reads without them), a class (`:::name`) where it has one, and its x and y,
 * each 0 to 1 as Mermaid's lexer reads them (`1`, `0`, `0.35`); styles may follow.
 */
const POINT =
	/^(?:"`(?<markdown>[^`"]*)`"|"(?<quoted>[^"]*)"|(?<bare>.+?))\s*(?::::\s*[\w-]+)?\s*:\s*\[\s*(?<x>1|0(?:\.\d+)?)\s*,\s*(?<y>1|0(?:\.\d+)?)\s*\]/;

const Quadrant = Schema.Struct({
	points: Schema.Array(Schema.Struct({ text: Text })),
});

/**
 * quadrantChart: a row for each point, its x and y read from its own statement, since Mermaid
 * keeps only where it draws each one. The statements must name the points Mermaid read, in its
 * order (it keeps them last first), or the read fails.
 */
const quadrant = (db: Db, source: string): ChartModel => {
	const drawn = ask(db, "getQuadrantData", Quadrant)
		.points.map((point) => decoded(point.text.text))
		.reverse();

	const statements = source
		.replace(FRONT_MATTER, "")
		.split(/\r?\n/)
		.map((line) => line.trim())
		.flatMap((line) => {
			const found = line.startsWith("%%") ? null : POINT.exec(line);
			const { markdown, quoted, bare, x, y } = found?.groups ?? {};
			const name = markdown ?? quoted ?? bare;

			return name === undefined || x === undefined || y === undefined
				? []
				: [{ label: decodedSource(name.trim()), values: [Number(x), Number(y)] }];
		});

	const same =
		statements.length === drawn.length &&
		statements.every((statement, index) => statement.label === drawn[index]);

	if (!same) {
		throw new Error("A quadrant chart's point statements don't name the points Mermaid read.");
	}

	return chartOf("quadrantChart", ["x", "y"], statements);
};

const Flow = Schema.Struct({ ID: Schema.String });

const sankey = (db: Db): ChartModel =>
	chartOf(
		"sankey",
		["to", "value"],
		ask(
			db,
			"getLinks",
			Schema.Array(Schema.Struct({ source: Flow, target: Flow, value: Schema.Number })),
		).map((link) => ({
			label: decoded(link.source.ID),
			values: [decoded(link.target.ID), link.value],
		})),
	);

/** radar: a row for each curve, its value on each axis, in the axes' order. */
const radar = (db: Db): ChartModel =>
	chartOf(
		"radar",
		ask(db, "getAxes", Schema.Array(Schema.Struct({ label: Schema.String }))).map((axis) =>
			decoded(axis.label),
		),
		ask(
			db,
			"getCurves",
			Schema.Array(Schema.Struct({ label: Schema.String, entries: Schema.Array(Schema.Number) })),
		).map((curve) => ({ label: decoded(curve.label), values: curve.entries })),
	);

interface Tree {
	readonly name: string;
	readonly value?: number | null | undefined;
	readonly children?: ReadonlyArray<Tree> | null | undefined;
}

const Tree: Schema.Codec<Tree> = Schema.Struct({
	name: Schema.String,
	value: Maybe(Schema.Number),
	children: Maybe(Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree))),
});

/** Whether a treemap node is a row: a leaf, a node with a value and nothing under it. */
const leaf = (node: Tree): boolean =>
	(node.children ?? []).length === 0 && node.value !== undefined && node.value !== null;

/** Each leaf under a treemap node, named by the path to it from the top. */
const leavesOf = (node: Tree, path: ReadonlyArray<string>): Array<Row> => {
	const children = node.children ?? [];
	const value = node.value;

	if (children.length === 0) {
		return !leaf(node) || value === undefined || value === null
			? []
			: [{ label: path.join(" / "), values: [value] }];
	}

	return children.flatMap((child) => leavesOf(child, [...path, decoded(child.name)]));
};

/** Every node under a treemap node, depth first as the source gives them, each with whether it is a row. */
const nodesOf = (node: Tree): Array<boolean> =>
	(node.children ?? []).flatMap((child) => [leaf(child), ...nodesOf(child)]);

/** treemap: a row for each leaf, named by its path (`Billing / Webhooks`). Mermaid's root has no name. */
const treemap = (db: Db): ChartModel =>
	chartOf("treemap", ["value"], leavesOf(ask(db, "getRoot", Tree), []));

/** How many rows a treemap has: the leaves, counted as `treemap` counts them. */
export const treemapLeaves = (db: Db): number => leavesOf(ask(db, "getRoot", Tree), []).length;

/**
 * A treemap's nodes in source order (Mermaid's root, which no line gives, left out), each true where
 * `treemap` makes it a row: the statement map joins them to the source's lines by order.
 */
export const treemapNodes = (db: Db): Array<boolean> => nodesOf(ask(db, "getRoot", Tree));

const Block = Schema.Struct({
	start: Schema.Number,
	end: Schema.Number,
	bits: Schema.Number,
	label: Schema.String,
});

/**
 * packet: a row for each field, its first and last bit. Mermaid cuts a field that runs past the
 * end of a row of bits into a piece for each row, each a bit short in its `bits`; the pieces are
 * joined again here. Two fields with the same label that each run past a row's end, one just after
 * the other, are pieces Mermaid draws as one field, and read as one.
 */
const packet = (db: Db): ChartModel => {
	const { bitsPerRow } = ask(db, "getConfig", Schema.Struct({ bitsPerRow: Schema.Number }));
	const fields: Array<{ label: string; start: number; end: number; cut: boolean }> = [];

	for (const block of ask(db, "getPacket", Schema.Array(Schema.Array(Block))).flat()) {
		const last = fields.at(-1);
		const cut = block.bits === block.end - block.start;

		if (
			last !== undefined &&
			last.cut &&
			cut &&
			last.label === block.label &&
			last.end + 1 === block.start &&
			block.start % bitsPerRow === 0
		) {
			last.end = block.end;
		} else {
			fields.push({ label: block.label, start: block.start, end: block.end, cut });
		}
	}

	return chartOf(
		"packet",
		["first bit", "last bit"],
		fields.map((field) => ({ label: decoded(field.label), values: [field.start, field.end] })),
	);
};

/** journey: a row for each task, its score, its people (`Customer, Stripe`) and its section. */
const journey = (db: Db): ChartModel =>
	chartOf(
		"journey",
		["score", "people", "section"],
		ask(
			db,
			"getTasks",
			Schema.Array(
				Schema.Struct({
					task: Schema.String,
					score: Schema.Number,
					people: Schema.Array(Schema.String),
					section: Schema.String,
				}),
			),
		).map((task) => ({
			label: decoded(task.task),
			values: [task.score, task.people.map(decoded).join(", "), decoded(task.section)],
		})),
	);

/** venn: a row for each set and each overlap, named by its sets (`A,B`), its size and its label. */
const venn = (db: Db): ChartModel =>
	chartOf(
		"venn",
		["size", "label"],
		ask(
			db,
			"getSubsetData",
			Schema.Array(
				Schema.Struct({
					sets: Schema.Array(Schema.String),
					size: Schema.Number,
					label: Maybe(Schema.String),
				}),
			),
		).map((subset) => ({
			label: subset.sets.join(","),
			values: [subset.size, decoded(subset.label ?? "")],
		})),
	);

const Wardley = Schema.Struct({
	nodes: Schema.Array(
		Schema.Struct({
			label: Schema.String,
			x: Schema.Number,
			y: Schema.Number,
			className: Schema.String,
		}),
	),
});

/**
 * A wardley position as the source gives it, 0 to 1: Mermaid keeps each as a percentage, the
 * source's number times 100, and the float that leaves behind (7.000000000000001) goes.
 */
const fraction = (percent: number) => Number((percent / 100).toPrecision(12));

/** wardley: a row for each component, its visibility (Mermaid's y) and evolution (its x). */
const wardley = (db: Db): ChartModel =>
	chartOf(
		"wardley",
		["visibility", "evolution"],
		ask(db, "getWardleyData", Wardley).nodes.flatMap((node) =>
			node.className === "component"
				? [{ label: decoded(node.label), values: [fraction(node.y), fraction(node.x)] }]
				: [],
		),
	);

/** A chart's model, read from its type's db (and a quadrant chart's points from its source). */
export const readChart = (type: string, db: Db, source: string): ChartModel => {
	switch (type) {
		case "pie":
			return pie(db);
		case "xychart":
			return xychart(db);
		case "quadrantChart":
			return quadrant(db, source);
		case "sankey":
			return sankey(db);
		case "radar":
			return radar(db);
		case "treemap":
			return treemap(db);
		case "packet":
			return packet(db);
		case "journey":
			return journey(db);
		case "venn":
			return venn(db);
		case "wardley":
			return wardley(db);
		default:
			throw new Error(`No chart reader for the diagram type ${type}.`);
	}
};
