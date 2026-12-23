import type { Change } from "@loopbacktools/client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode, RefObject } from "react";
import type { Insets } from "../canvas/view.tsx";
import { editFailed } from "../failed.ts";
import { read } from "../mermaid.ts";
import type { ChartModel } from "../model.ts";
import { patch } from "../patch.ts";
import type { ChartEdit } from "../patch.ts";
import { statementsOf, statementMap } from "../statements.ts";
import type { Statement, StatementMap } from "../statements.ts";
import type { Author, DrawingEdit, WorkingDocument } from "../working.ts";
import { isAxis } from "../write/charts.ts";
import { ChartTable, NO_MARKS, planned } from "./table.tsx";
import type { ColumnKey, Lines, Marks, TableEdit } from "./table.tsx";

/** How long after a change the chart is drawn again (spec §7.6). */
export const REDRAW_MS = 150;

/** What the table says of a chart its statements can't be told apart in: it is edited in its source. */
const SOURCE_ONLY = "Edit this chart in its source: the table can't tell which line says what.";

/** The width the numbers table takes beside the drawing, and the room between them. */
const TABLE_ROOM = 320 + 48;

/** Mermaid's front matter (`---` to `---`), which a directive must follow. */
const FRONT_MATTER = /^-{3}\s*[\n\r].*?[\n\r]-{3}\s*[\n\r]+/s;

/** Whether a source is an xychart: its first statement, past front matter, comments and directives. */
const isXychart = (source: string): boolean =>
	source
		.replace(FRONT_MATTER, "")
		.split(/\r?\n/)
		.map((line) => line.trim())
		.find((line) => line !== "" && !line.startsWith("%%"))
		?.startsWith("xychart") === true;

/** A size within its bounds, down to a whole 10, so a stage resized a little draws nothing new. */
const clamp = (value: number, least: number, most: number): number =>
	Math.floor(Math.min(most, Math.max(least, value)) / 10) * 10;

/**
 * The size an xychart is drawn at on the stage (board d4): as wide as the room beside the table
 * leaves it, or the stage's room where the table goes under it, and as tall as the room, each within
 * its bounds and never wider than `MERMAID` draws it in place. `undefined` until the stage is laid
 * out, where it is drawn as `MERMAID` draws it.
 */
const chartSize = (
	room: { readonly width: number; readonly height: number },
	phone: boolean,
): { readonly width: number; readonly height: number } | undefined => {
	if (room.width <= 0 || room.height <= 0) {
		return undefined;
	}

	// Beside the table where that leaves the chart 300 wide, as d4 sets them; else above it.
	const beside = room.width - TABLE_ROOM;
	const width = phone || beside < 300 ? room.width : beside;

	return { width: clamp(width, 280, 830), height: phone ? 260 : clamp(room.height, 240, 380) };
};

/**
 * An xychart sized for the stage, by a directive put after its front matter: the agent's own
 * directives come after it, and win. Its legend is left to the table's swatches, as d4 draws it.
 * Any other chart is drawn as it is.
 */
const sized = (
	source: string,
	size: { readonly width: number; readonly height: number } | undefined,
): string => {
	if (size === undefined || !isXychart(source)) {
		return source;
	}

	const front = FRONT_MATTER.exec(source)?.[0] ?? "";
	const directive = `%%{init: {"xyChart": {"width": ${size.width}, "height": ${size.height}, "showLegend": false}}}%%\n`;

	return `${front}${directive}${source.slice(front.length)}`;
};

/** A value as it was `ms` after it last changed: the first at once. */
const useLater = <A,>(value: A, ms: number): A => {
	const [later, setLater] = useState(value);

	useEffect(() => {
		const timer = setTimeout(() => setLater(value), ms);

		return () => clearTimeout(timer);
	}, [value, ms]);

	return later;
};

/** A chart's model and statement map, both of one source. */
interface Charted {
	readonly source: string;
	readonly model: ChartModel;
	readonly map: StatementMap;
}

/** Each source read, by its text, as `drawOnce` keeps each drawing. */
const reads = new Map<string, Promise<Charted | undefined>>();

/** How many reads are kept: the working source's last few, and the agent's. */
const READS_KEPT = 16;

const readChart = async (source: string): Promise<Charted | undefined> => {
	const answer = await read(source);

	if (!answer.ok || answer.value.family !== "chart") {
		return undefined;
	}

	return { source, model: answer.value, map: await statementMap(source, answer.type) };
};

/**
 * A source's chart, read once however often it is asked for: the table and every edit made on it
 * read the same. A read that fails (Mermaid didn't load) is asked again the next time.
 */
const charted = (source: string): Promise<Charted | undefined> => {
	const kept = reads.get(source);

	if (kept !== undefined) {
		return kept;
	}

	const reading = readChart(source);
	reads.set(source, reading);

	if (reads.size > READS_KEPT) {
		reads.delete(reads.keys().next().value ?? source);
	}

	reading.then(
		() => undefined,
		() => {
			reads.delete(source);
		},
	);

	return reading;
};

/** The chart a source draws, once read: the last one read while another is, or one won't read. */
const useCharted = (source: string | undefined): Charted | undefined => {
	const [last, setLast] = useState<Charted | undefined>(undefined);

	useEffect(() => {
		if (source === undefined) {
			return undefined;
		}

		let current = true;

		charted(source).then(
			(next) => {
				if (current && next !== undefined) {
					setLast(next);
				}
			},
			() => {
				// Mermaid didn't load: the table stays as it was, and the next change asks again.
			},
		);

		return () => {
			current = false;
		};
	}, [source]);

	return last;
};

type Row = ChartModel["rows"][number];

const sameRow = (a: Row, b: Row): boolean =>
	a.label === b.label &&
	a.values.length === b.values.length &&
	a.values.every((value, index) => value === b.values[index]);

/** The most rows the table compares with the agent's, to mark what changed: past it, none are. */
const MOST_COMPARED = 400;

/**
 * Which of the agent's rows each row now was, or `undefined` for one added: the rows left as they
 * were, by the longest run of them in order; then, between those, a row and one of the same name,
 * and then the rest, in order.
 */
const paired = (was: ReadonlyArray<Row>, now: ReadonlyArray<Row>): Array<number | undefined> => {
	const width = now.length + 1;
	// The longest run in order from each pair of places on, both lists from their ends.
	const runs = new Array<number>((was.length + 1) * width).fill(0);
	const run = (i: number, j: number) => runs[i * width + j] ?? 0;

	for (let i = was.length - 1; i >= 0; i -= 1) {
		for (let j = now.length - 1; j >= 0; j -= 1) {
			const a = was[i];
			const b = now[j];

			runs[i * width + j] =
				a !== undefined && b !== undefined && sameRow(a, b)
					? run(i + 1, j + 1) + 1
					: Math.max(run(i + 1, j), run(i, j + 1));
		}
	}

	const pairs = new Array<number | undefined>(now.length).fill(undefined);
	let gapWas: Array<number> = [];
	let gapNow: Array<number> = [];

	const settle = () => {
		const left = new Set(gapWas);

		for (const j of gapNow) {
			const named = gapWas.find((i) => left.has(i) && was[i]?.label === now[j]?.label);

			if (named !== undefined) {
				pairs[j] = named;
				left.delete(named);
			}
		}

		const rest = gapWas.filter((i) => left.has(i));

		for (const j of gapNow) {
			if (pairs[j] === undefined) {
				pairs[j] = rest.shift();
			}
		}

		gapWas = [];
		gapNow = [];
	};

	let i = 0;
	let j = 0;

	while (i < was.length && j < now.length) {
		const a = was[i];
		const b = now[j];

		if (a !== undefined && b !== undefined && sameRow(a, b)) {
			settle();
			pairs[j] = i;
			i += 1;
			j += 1;
		} else if (run(i + 1, j) >= run(i, j + 1)) {
			gapWas.push(i);
			i += 1;
		} else {
			gapNow.push(j);
			j += 1;
		}
	}

	for (; i < was.length; i += 1) {
		gapWas.push(i);
	}

	for (; j < now.length; j += 1) {
		gapNow.push(j);
	}

	settle();

	return pairs;
};

type Run = ReturnType<WorkingDocument["authors"]>[number];

/** Where a statement holds changes by several, another's show before no one's, and no one's before the person's. */
const RANK: Readonly<Record<Author["kind"], number>> = { peer: 2, unknown: 1, me: 0 };

/** Who changed a statement last, as the working document's runs say: `null` where no one did. */
const authorOf = (runs: ReadonlyArray<Run>, statement: Statement): Author | null => {
	let found: Author | null = null;

	for (const { from, to, author } of runs) {
		const touches =
			from === to
				? statement.from < from && from < statement.to
				: from < statement.to && to > statement.from;

		if (touches && (found === null || RANK[author.kind] > RANK[found.kind])) {
			found = author;
		}
	}

	return found;
};

/**
 * What changed since the agent sent the chart, by whom (spec §7.6): each row now is paired with the
 * row it was, and a cell is marked where its value differs and someone wrote into its row's
 * statement; a row with none it was is added. The y axis is marked where its range differs and
 * someone wrote into its line.
 */
const marksOf = (sent: ChartModel, now: Charted, runs: ReadonlyArray<Run>): Marks => {
	const rows = now.model.rows;

	if (runs.length === 0 || sent.rows.length * rows.length > MOST_COMPARED * MOST_COMPARED) {
		return NO_MARKS;
	}

	const pairs = paired(sent.rows, rows);
	const added = new Map<number, Author>();
	const cells = new Map<number, ReadonlyMap<ColumnKey, Author>>();

	for (const [index, row] of rows.entries()) {
		const statement = statementsOf(now.map, { kind: "row", nth: index })[0];
		const author = statement === undefined ? null : authorOf(runs, statement);

		if (author === null) {
			continue;
		}

		const at = pairs[index];
		const was = at === undefined ? undefined : sent.rows[at];

		if (was === undefined) {
			added.set(index, author);
			continue;
		}

		const changed = new Map<ColumnKey, Author>();

		if (was.label !== row.label) {
			changed.set("label", author);
		}

		for (const [place, value] of row.values.entries()) {
			if (was.values[place] !== value) {
				changed.set(place, author);
			}
		}

		if (changed.size > 0) {
			cells.set(index, changed);
		}
	}

	const axis = now.map.statements.find(
		(statement) =>
			statement.kind === "statement" && isAxis(now.source.slice(statement.from, statement.to), "y"),
	);

	const moved =
		sent.range !== undefined &&
		now.model.range !== undefined &&
		(sent.range.min !== now.model.range.min || sent.range.max !== now.model.range.max);

	return { added, cells, range: moved && axis !== undefined ? authorOf(runs, axis) : null };
};

/**
 * Chart edits as one drawing edit: each patched on the same source, their changes together, the
 * first one's words saying what was done. A packet's bit moves two fields' statements at once.
 */
const together = (
	source: string,
	map: StatementMap,
	edits: ReadonlyArray<ChartEdit>,
): DrawingEdit | { readonly refused: string } => {
	const changes: Array<Change> = [];
	let says: string | undefined;

	for (const edit of edits) {
		const done = patch(source, map, edit);

		if ("refused" in done) {
			return done;
		}

		changes.push(...done.changes);
		says ??= done.says;
	}

	const sorted = [...changes].sort((a, b) => a.from - b.from || a.to - b.to);

	for (const [index, change] of sorted.entries()) {
		const next = sorted[index + 1];

		if (next !== undefined && next.from < change.to) {
			return { refused: "The edit would change one statement twice." };
		}
	}

	return { changes: sorted, says: says ?? "edited the chart" };
};

/**
 * Mermaid's drawing of a source, drawn again 150 ms after it last changed. It is first drawn at once,
 * once the stage is laid out, at the size the stage gives it.
 */
function Later({
	source,
	draw,
}: {
	readonly source: string;
	readonly draw: (source: string) => ReactNode;
}) {
	const drawn = useLater(source, REDRAW_MS);

	return <>{draw(drawn)}</>;
}

export interface ChartStageProps {
	/** The source as it is now: the working source, or one shown read only. */
	readonly source: string;
	/** The last source Mermaid took whole, which is drawn while what is typed doesn't parse. */
	readonly good: string | undefined;
	/** Whether what is typed doesn't parse: the drawing is its last good one, at half opacity. */
	readonly faded: boolean;
	/** The diagram's working document, which the table edits: none where it is shown read only. */
	readonly working: WorkingDocument | undefined;
	/** Why the numbers can't be changed now, as the rail's editing tools say it: `null` while they can. */
	readonly stopped: string | null;
	readonly insets: Insets;
	/** Takes the stage's element: where the diagram mode's keys work. */
	readonly stage: RefObject<HTMLDivElement | null>;
	readonly phone: boolean;
	/** Mermaid's own drawing of a source, as diagram mode draws every type. */
	readonly draw: (source: string) => ReactNode;
	/** A note on a row's lines: given where notes can be made. */
	readonly onComment?: ((lines: Lines) => void) | undefined;
}

/**
 * A chart's stage (spec §7.6, board d4): Mermaid's own drawing of it, drawn again 150 ms after a
 * change, and beside it the numbers table, to its right where the stage has the room and under it
 * where it hasn't, as on a phone. The table reads the source as it is now, and each edit it makes
 * goes through the working document as one step of the history; what the person changed since the
 * agent sent it is edged in white.
 */
export function ChartStage({
	source,
	good,
	faded,
	working,
	stopped,
	insets,
	stage: stageRef,
	phone,
	draw,
	onComment,
}: ChartStageProps) {
	// The stage's size, as laid out: `null` until it is first measured.
	const [stageSize, setStageSize] = useState<{
		readonly width: number;
		readonly height: number;
	} | null>(null);

	const measured = useCallback(
		(element: HTMLDivElement | null) => {
			stageRef.current = element;

			if (element === null) {
				return undefined;
			}

			const measure = () => {
				const next = { width: element.clientWidth, height: element.clientHeight };
				setStageSize((was) =>
					was !== null && was.width === next.width && was.height === next.height ? was : next,
				);
			};

			measure();
			const observer = new ResizeObserver(measure);
			observer.observe(element);

			return () => {
				observer.disconnect();
				stageRef.current = null;
			};
		},
		[stageRef],
	);

	const size =
		stageSize === null
			? undefined
			: chartSize(
					{
						width: stageSize.width - insets.left - insets.right,
						height: stageSize.height - insets.top - insets.bottom,
					},
					phone,
				);

	// While what is typed doesn't parse, the last source that did.
	const shown = sized(faded ? (good ?? source) : source, size);
	const chart = useCharted(source);
	const sent = useCharted(working?.sent);

	const marks = useMemo(
		() =>
			working === undefined || sent === undefined || chart === undefined || chart.source !== source
				? NO_MARKS
				: marksOf(sent.model, chart, working.authors()),
		[working, sent, chart, source],
	);

	const lines = useMemo(
		() =>
			chart === undefined
				? []
				: chart.model.rows.map((_row, nth) => {
						const statement = statementsOf(chart.map, { kind: "row", nth })[0];

						return statement === undefined
							? undefined
							: { start: statement.line, end: statement.endLine };
					}),
		[chart],
	);

	const whole = chart !== undefined && chart.map.refused === undefined && chart.map.whole;

	// Without a working document (shown read only, or not yet made), nothing is edited.
	const why = stopped ?? (working === undefined ? "" : whole ? null : SOURCE_ONLY);

	/**
	 * An edit typed in the table, made on the source as it is when it is written: read again where
	 * it changed since the table was drawn, and checked against that.
	 */
	const attempt = useCallback(
		async (typed: TableEdit): Promise<string | null> => {
			if (working === undefined) {
				return SOURCE_ONLY;
			}

			for (let tries = 0; tries < 3; tries += 1) {
				const now = working.source();
				const fresh = await charted(now);

				if (fresh === undefined) {
					return SOURCE_ONLY;
				}

				// Someone's edit came in while it was read: it is read again.
				if (working.source() !== now) {
					continue;
				}

				const plan = planned(fresh.model, typed);

				if ("refused" in plan) {
					return plan.refused;
				}

				if (plan.edits.length === 0) {
					return null;
				}

				const made = together(now, fresh.map, plan.edits);

				if ("refused" in made) {
					return made.refused;
				}

				return working.edit(made) === "applied"
					? null
					: "That change would make the diagram larger than a reply can carry.";
			}

			return "The chart changed as you typed. Try it again.";
		},
		[working],
	);

	/** The same, an edit that fails among those the table is told weren't made: it never rejects. */
	const edit = useCallback(
		(typed: TableEdit): Promise<string | null> => attempt(typed).catch(editFailed),
		[attempt],
	);

	return (
		<div ref={measured} className="absolute inset-0 overflow-auto">
			<div
				className="box-border flex min-h-full w-full items-center-safe justify-center-safe"
				style={{
					paddingTop: insets.top,
					paddingRight: insets.right,
					paddingBottom: insets.bottom,
					paddingLeft: insets.left,
				}}
			>
				<div
					// As wide as the room, so a table under a drawing wider than it is centred in the room.
					className={`flex w-full gap-x-12 gap-y-8 ${
						phone ? "flex-col items-center-safe" : "flex-wrap items-start justify-center-safe"
					}`}
				>
					<div className="relative shrink-0">
						{stageSize === null ? null : <Later source={shown} draw={draw} />}
						{/*
						 * A drawing wider than the room runs on past this page, whose padding then keeps nothing
						 * clear of the rail beside it: this does, so all of it scrolls out from under the rail.
						 */}
						<span
							aria-hidden
							className="pointer-events-none absolute top-0 left-full h-px"
							style={{ width: insets.right }}
						/>
					</div>
					{chart === undefined ? null : (
						<section
							aria-label="The chart's numbers"
							className="surface-card w-[320px] max-w-full shrink-0 py-4"
						>
							<ChartTable
								model={chart.model}
								marks={marks}
								lines={lines}
								stopped={why}
								onEdit={edit}
								onComment={onComment}
							/>
						</section>
					)}
				</div>
			</div>
		</div>
	);
}
