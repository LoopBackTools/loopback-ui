import { ChatCircle, Plus, X } from "@phosphor-icons/react";
import { Option, Predicate, Schema } from "effect";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent, FocusEvent, KeyboardEvent } from "react";
import { Characters, markedText } from "../../unseen.tsx";
import { aloud, heard, SILENT } from "../aloud.ts";
import type { Aloud } from "../aloud.ts";
import { MERMAID } from "../mermaid.ts";
import type { ChartModel } from "../model.ts";
import type { ChartEdit } from "../patch.ts";
import { toneBorder, toneFill, UNKNOWN_WORDS, useWho } from "../presence.tsx";
import type { Who } from "../room.ts";
import type { Author } from "../working.ts";

/**
 * A chart's numbers table (spec §7.6, board d4): a row for each item the chart draws, a column for
 * each thing about it the person can change, every cell a field. Numbers are number fields, bounded
 * where the chart's type bounds them. Tab and Shift-Tab move along, Enter moves down. "Add a row" at
 * the table's foot starts a row that is written once it has a name; Delete takes a row away. The
 * person's own edits are edged in white: a changed cell all round, an added row on its left.
 */

type Row = ChartModel["rows"][number];

/** A column of the table: the row's name, or the place of one of its values in the model. */
export type ColumnKey = "label" | number;

/** What a number column takes: its least and most, whether only whole numbers, and how it says so. */
interface Bound {
	readonly min?: number;
	readonly max?: number;
	readonly whole?: boolean;
	/** What the person is told of a number past `min` or `max`. */
	readonly range?: string;
	/** What the person is told of a number that isn't whole. */
	readonly fraction?: string;
}

export interface Column {
	readonly key: ColumnKey;
	/** What its header says, and what its cells are called with their row's name. */
	readonly title: string;
	/** Whether the header shows its title, or only a screen reader hears it. */
	readonly headed: boolean;
	readonly kind: "text" | "number";
	/** Whether its cells are only read: a venn's sets. */
	readonly fixed?: boolean;
	/** Whether its text may be empty. */
	readonly optional?: boolean;
	readonly bound?: Bound;
}

const UNIT = { min: 0, max: 1 } as const;

const BITS: Bound = {
	min: 0,
	whole: true,
	range: "Bits start at 0.",
	fraction: "Bits are whole numbers.",
};

const label = (title: string, headed: boolean, fixed = false): Column => ({
	key: "label",
	title,
	headed,
	kind: "text",
	fixed,
});

const number = (key: number, title: string, bound?: Bound): Column =>
	bound === undefined
		? { key, title, headed: true, kind: "number" }
		: { key, title, headed: true, kind: "number", bound };

const text = (key: number, title: string, optional = false): Column => ({
	key,
	title,
	headed: true,
	kind: "text",
	optional,
});

/**
 * The table's columns for a chart, in the order spec §7.6 gives them. Columns the table doesn't show
 * are left out: an xychart series' kind, which its swatch shows, and a journey task's section.
 */
export const columnsOf = (model: ChartModel): ReadonlyArray<Column> => {
	const values = model.columns;

	switch (model.type) {
		case "pie":
			return [
				label("Name", false),
				number(0, "Value", { min: 0, range: "A slice can't be under 0." }),
			];
		case "xychart":
			return [
				label("Name", false),
				...values.flatMap((title, index) => (index === 0 ? [] : [number(index, title)])),
			];
		case "quadrantChart": {
			const bound = { ...UNIT, range: "x and y go from 0 to 1." };

			return [label("Name", false), number(0, "x", bound), number(1, "y", bound)];
		}

		case "sankey":
			return [label("From", true), text(0, "To"), number(1, "Value")];
		case "radar":
			return [label("Name", false), ...values.map((title, index) => number(index, title))];
		case "treemap":
			return [label("Name", false), number(0, "Value")];
		case "packet":
			return [number(0, "First bit", BITS), number(1, "Last bit", BITS), label("Label", true)];
		case "journey":
			return [
				label("Name", false),
				number(0, "Score", {
					min: 1,
					max: 5,
					whole: true,
					range: "A score goes from 1 to 5.",
					fraction: "A score is a whole number.",
				}),
				text(1, "People", true),
			];
		case "venn":
			return [label("Sets", true, true), number(0, "Size"), text(1, "Label", true)];
		case "wardley": {
			const bound = { ...UNIT, range: "Visibility and evolution go from 0 to 1." };

			return [label("Name", false), number(0, "Visibility", bound), number(1, "Evolution", bound)];
		}

		default:
			return [label("Name", false)];
	}
};

/** The chart types whose rows can be added and taken away (spec §2.4): a venn's and a wardley's can't. */
const GROWS = new Set([
	"pie",
	"xychart",
	"quadrantChart",
	"sankey",
	"radar",
	"treemap",
	"packet",
	"journey",
]);

export const grows = (model: ChartModel): boolean => GROWS.has(model.type);

/**
 * Whether a row can be taken away: never a chart's last, and of a packet's fields only the last,
 * since any other would leave a gap in its bits, which Mermaid refuses.
 */
export const deletable = (model: ChartModel, row: number): boolean =>
	grows(model) &&
	model.rows.length > 1 &&
	(model.type !== "packet" || row === model.rows.length - 1);

/** How a row is called beside a column's name: a sankey flow by its ends, a venn set by its label. */
export const rowName = (model: ChartModel, row: number): string => {
	const found = model.rows[row];

	if (found === undefined) {
		return NEW_ROW;
	}

	if (model.type === "sankey") {
		return `${found.label} to ${String(found.values[0] ?? "")}`;
	}

	if (model.type === "venn" && found.values[1] !== undefined && found.values[1] !== "") {
		return String(found.values[1]);
	}

	if (found.label !== "") {
		return found.label;
	}

	return model.type === "xychart" ? `Series ${row + 1}` : `Row ${row + 1}`;
};

/** What a row being added is called until it is written. */
const NEW_ROW = "New row";

/** A cell's text as the table shows it. */
export const textOf = (row: Row, key: ColumnKey): string =>
	key === "label" ? row.label : String(row.values[key] ?? "");

/** A treemap leaf's section: the path to it, less its own name. */
const sectionOf = (path: string): string => path.split(" / ").slice(0, -1).join(" / ");

/** What the person typed in a table, before it is checked: one cell, a new row, a row gone, the y axis. */
export type TableEdit =
	| {
			readonly kind: "cell";
			readonly row: number;
			readonly column: ColumnKey;
			readonly text: string;
	  }
	| { readonly kind: "add"; readonly texts: ReadonlyMap<ColumnKey, string> }
	| { readonly kind: "delete"; readonly row: number }
	| { readonly kind: "range"; readonly min: string; readonly max: string };

/** An edit checked: the chart edits it makes, or why it can't be made, and on which cell. */
export type Planned =
	| { readonly edits: ReadonlyArray<ChartEdit> }
	| { readonly refused: string; readonly column?: ColumnKey };

const refused = (words: string, column?: ColumnKey): Planned =>
	column === undefined ? { refused: words } : { refused: words, column };

/** A number as typed, held to its column's bounds, or why it can't be one. */
const numberOf = (column: Column, typed: string): number | string => {
	const value = Number(typed);

	if (typed.trim() === "" || !Number.isFinite(value)) {
		return "A number goes here.";
	}

	const bound = column.bound;

	if (bound === undefined) {
		return value;
	}

	const range = bound.range ?? "That number is out of bounds.";

	if (
		(bound.min !== undefined && value < bound.min) ||
		(bound.max !== undefined && value > bound.max)
	) {
		return range;
	}

	if (bound.whole === true && !Number.isInteger(value)) {
		return bound.fraction ?? "Only whole numbers go here.";
	}

	return value;
};

/** A cell's typed text as the model's value, or why it can't be. */
const valueOf = (
	model: ChartModel,
	column: Column,
	typed: string,
): { readonly value: number | string } | { readonly refused: string } => {
	if (column.kind === "number") {
		const value = numberOf(column, typed);

		return Predicate.isNumber(value) ? { value } : { refused: value };
	}

	const trimmed = typed.trim();

	if (trimmed === "" && column.optional !== true) {
		// The only words but a name that can't be empty are where a sankey's flow goes.
		return { refused: column.key === "label" ? "Give it a name." : "Say where it flows to." };
	}

	if (model.type === "treemap" && column.key === "label") {
		const leaf = trimmed.split(" / ").at(-1)?.trim() ?? "";

		if (leaf === "") {
			return { refused: "Give it a name." };
		}
	}

	return { value: trimmed };
};

/** The bits a packet field takes, where its cells hold numbers. */
const bitsOf = (row: Row | undefined): { readonly first: number; readonly last: number } | null => {
	const [first, last] = row?.values ?? [];

	return Predicate.isNumber(first) && Predicate.isNumber(last) ? { first, last } : null;
};

/**
 * A packet field's first or last bit changed, its neighbour's moved with it, so the fields still run
 * on from one another, as Mermaid reads them: a last bit moves the next field's first, a first bit
 * the field before's last. Each field keeps at least a bit.
 */
const packetCell = (model: ChartModel, row: number, column: 0 | 1, value: number): Planned => {
	const here = bitsOf(model.rows[row]);
	const name = model.rows[row]?.label ?? "";

	if (here === null) {
		return refused("This field's bits are given by its length: change them in the source.", column);
	}

	const set = (at: number, place: 0 | 1, to: number): ChartEdit => ({
		kind: "set-cell",
		model,
		row: at,
		column: place,
		value: to,
	});

	if (column === 0) {
		if (row === 0) {
			return value === 0 ? { edits: [] } : refused("The first field starts at bit 0.", column);
		}

		const before = bitsOf(model.rows[row - 1]);

		if (before === null) {
			return refused("The field before is given by its length: change it in the source.", column);
		}

		if (value <= before.first || value > here.last) {
			return refused(
				`Bits go in order: ${name}'s first bit goes from ${before.first + 1} to ${here.last}.`,
				column,
			);
		}

		return { edits: [set(row - 1, 1, value - 1), set(row, 0, value)] };
	}

	const after = bitsOf(model.rows[row + 1]);

	if (after === null && row + 1 < model.rows.length) {
		return refused("The field after is given by its length: change it in the source.", column);
	}

	if (value < here.first || (after !== null && value >= after.last)) {
		return refused(
			after === null
				? `Bits go in order: ${name}'s last bit is ${here.first} or more.`
				: `Bits go in order: ${name}'s last bit goes from ${here.first} to ${after.last - 1}.`,
			column,
		);
	}

	return after === null
		? { edits: [set(row, 1, value)] }
		: { edits: [set(row, 1, value), set(row + 1, 0, value + 1)] };
};

/** Whether a label is another row's, where the chart keeps one row a name (the patch's rule). */
const NAMED_ONCE = new Set(["pie", "wardley", "venn", "radar"]);

const taken = (model: ChartModel, name: string, except?: number): boolean =>
	NAMED_ONCE.has(model.type) &&
	model.rows.some((row, index) => index !== except && row.label === name);

/** One cell typed, as the chart edits it makes. */
const cellEdit = (model: ChartModel, row: number, key: ColumnKey, typed: string): Planned => {
	const column = columnsOf(model).find((each) => each.key === key);
	const was = model.rows[row];

	if (column === undefined || was === undefined || column.fixed === true) {
		return refused("That can't be changed here.", key);
	}

	const checked = valueOf(model, column, typed);

	if ("refused" in checked) {
		return refused(checked.refused, key);
	}

	const { value } = checked;

	if (value === (key === "label" ? was.label : was.values[key])) {
		return { edits: [] };
	}

	if (key === "label") {
		const name = String(value);

		if (model.type === "treemap" && sectionOf(name) !== sectionOf(was.label)) {
			return refused(`A leaf keeps its section: ${sectionOf(was.label)}.`, key);
		}

		if (taken(model, name, row)) {
			return refused(`Another row is named ${name}.`, key);
		}

		return { edits: [{ kind: "set-cell", model, row, column: "label", value: name }] };
	}

	if (model.type === "packet" && (key === 0 || key === 1) && Predicate.isNumber(value)) {
		return packetCell(model, row, key, value);
	}

	return { edits: [{ kind: "set-cell", model, row, column: key, value }] };
};

/** The bits a new packet field starts at: the one after the last field's. */
const nextBit = (model: ChartModel): number => (bitsOf(model.rows.at(-1))?.last ?? -1) + 1;

/**
 * What a new row's cells hold before the person types in them: no name, numbers in the middle of
 * their bounds or 0, a packet field a byte from the bit after the last.
 */
export const draftOf = (model: ChartModel): ReadonlyMap<ColumnKey, string> => {
	const texts = new Map<ColumnKey, string>([["label", ""]]);

	for (const column of columnsOf(model)) {
		if (column.key === "label") {
			continue;
		}

		const bound = column.bound;

		texts.set(
			column.key,
			column.kind === "text"
				? ""
				: model.type === "packet"
					? String(nextBit(model) + (column.key === 0 ? 0 : 7))
					: bound?.min !== undefined && bound.max !== undefined
						? String(bound.whole === true ? Math.round((bound.min + bound.max) / 2) : 0.5)
						: "0",
		);
	}

	if (model.type === "treemap") {
		const section = sectionOf(model.rows.at(-1)?.label ?? "");

		texts.set("label", section === "" ? "" : `${section} / `);
	}

	return texts;
};

/** A new row, from its cells as typed: its values in the model's order, those the table hides as the last row's. */
const addEdit = (model: ChartModel, texts: ReadonlyMap<ColumnKey, string>): Planned => {
	const last = model.rows.at(-1);

	const values: Array<number | string> = model.columns.map((_name, index) =>
		model.type === "xychart" && index === 0 ? "bar" : (last?.values[index] ?? 0),
	);

	let name = "";

	for (const column of columnsOf(model)) {
		const typed = texts.get(column.key) ?? "";

		if (model.type === "packet" && column.key === 0) {
			values[0] = nextBit(model);
			continue;
		}

		const checked = valueOf(model, column, typed);

		if ("refused" in checked) {
			return refused(checked.refused, column.key);
		}

		if (column.key === "label") {
			name = String(checked.value);
		} else {
			values[column.key] = checked.value;
		}
	}

	if (model.type === "packet") {
		const first = nextBit(model);
		const lastBit = values[1];

		if (!Predicate.isNumber(lastBit) || lastBit < first) {
			return refused(`Bits go in order: the new field's last bit is ${first} or more.`, 1);
		}
	}

	if (model.type === "treemap") {
		const sections = new Set(model.rows.map((row) => sectionOf(row.label)));

		if (!sections.has(sectionOf(name))) {
			return refused(
				`A new leaf goes in a section the chart has: ${[...sections].join(" or ")}.`,
				"label",
			);
		}
	}

	if (taken(model, name)) {
		return refused(`Another row is named ${name}.`, "label");
	}

	return { edits: [{ kind: "add-row", model, row: { label: name, values } }] };
};

/** The xychart's y axis, as typed. */
const rangeEdit = (model: ChartModel, min: string, max: string): Planned => {
	const least = Number(min);
	const most = Number(max);

	if (min.trim() === "" || max.trim() === "" || !Number.isFinite(least) || !Number.isFinite(most)) {
		return refused("A number goes here.");
	}

	if (!(least < most)) {
		return refused("The y axis starts below where it ends.");
	}

	return model.range?.min === least && model.range.max === most
		? { edits: [] }
		: { edits: [{ kind: "set-range", model, min: least, max: most }] };
};

/**
 * What the person typed, checked against the chart as it is, as the chart edits it makes: every
 * check the table makes of a cell is here, so a refusal is said before anything is written.
 */
export const planned = (model: ChartModel, edit: TableEdit): Planned => {
	switch (edit.kind) {
		case "cell":
			return cellEdit(model, edit.row, edit.column, edit.text);
		case "add":
			return grows(model) ? addEdit(model, edit.texts) : refused("This chart's rows are fixed.");
		case "delete":
			return deletable(model, edit.row)
				? { edits: [{ kind: "delete-row", model, row: edit.row }] }
				: refused("That row can't go.");
		case "range":
			return model.type === "xychart" && model.range !== undefined
				? rangeEdit(model, edit.min, edit.max)
				: refused("Only an xychart has a y axis to change.");
	}
};

// ---------------------------------------------------------------------------------------------
// The look.
// ---------------------------------------------------------------------------------------------

/** Who changed something, as the table marks it: the person, someone no one present, or none. */
export interface Marks {
	/** The rows someone added, by row, with who did. */
	readonly added: ReadonlyMap<number, Author>;
	/** The cells someone changed, by row and column, with who did. */
	readonly cells: ReadonlyMap<number, ReadonlyMap<ColumnKey, Author>>;
	/** Who changed an xychart's y axis. */
	readonly range: Author | null;
}

export const NO_MARKS: Marks = { added: new Map(), cells: new Map(), range: null };

/**
 * A changed cell's edge by who changed it (spec §7.9): the person's white, another person's tone, a
 * change no one present made grey, titled as such.
 */
const edgeBy = (by: Who): string => {
	switch (by.kind) {
		case "me":
			return "border-(--loopback-avatar-me)";
		case "peer":
			return toneBorder(by.tone);
		case "unknown":
			return "border-[#a1a1a6]";
	}
};

/** An added row's edge on its left, by who added it, as `edgeBy` colours a cell's. */
const rowEdgeBy = (by: Who): string => {
	switch (by.kind) {
		case "me":
			return "bg-(--loopback-avatar-me)";
		case "peer":
			return toneFill(by.tone);
		case "unknown":
			return "bg-[#a1a1a6]";
	}
};

/** The colours Mermaid draws an xychart's series in, by their order (`MERMAID`'s palette). */
const PALETTE: ReadonlyArray<string> = Option.match(
	Schema.decodeUnknownOption(
		Schema.Struct({ xyChart: Schema.Struct({ plotColorPalette: Schema.String }) }),
	)(MERMAID.themeVariables),
	{
		onNone: () => [],
		onSome: (found) => found.xyChart.plotColorPalette.split(",").map((each) => each.trim()),
	},
);

/** An xychart series' swatch, in the colour Mermaid draws it: a square for bars, a dash for a line. */
function Swatch({ kind, index }: { readonly kind: unknown; readonly index: number }) {
	const colour = PALETTE[index % Math.max(PALETTE.length, 1)] ?? "#c4c4c8";

	return (
		<span aria-hidden className="flex w-2.5 shrink-0 justify-center">
			<span
				className={kind === "line" ? "h-0.5 w-2.5 rounded-full" : "size-2 rounded-[2px]"}
				style={{ backgroundColor: colour }}
			/>
		</span>
	);
}

/**
 * A column's width in the table's grid, which every row shares: a name or words share what is left,
 * a number is as wide as the longest in its column, or its header, and never narrower than either
 * needs: a number cut off reads as a smaller one.
 */
const widthOf = (column: Column): string =>
	column.key === "label"
		? "minmax(64px,1.4fr)"
		: column.kind === "text"
			? "minmax(88px,1fr)"
			: "minmax(min-content,max-content)";

/** What a cell is typed in: a number's field on one line, words on as many as they take. */
type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * The room words in a cell take: a line, or as many as it takes to show all of them. The same words
 * stand in it out of sight (`SHOWS`), set as in the field over them, as a field doesn't grow by its own.
 */
const ROOM =
	"relative grid min-h-8 min-w-0 text-[15px] leading-[22px] after:invisible after:border after:py-1 after:wrap-anywhere after:whitespace-pre-wrap after:content-[attr(data-shows)]";

/** What carries a field's words for the room it takes. */
const SHOWS = "data-shows";

/** The field over that room. */
const OVER =
	"absolute inset-0 size-full resize-none overflow-hidden rounded-md border py-1 wrap-anywhere whitespace-pre-wrap outline-none transition-colors read-only:cursor-default";

/** Words in a cell: 15px, as the table's labels are. */
const WORDS = {
	room: `${ROOM} w-0 min-w-full after:px-2`,
	field: `${OVER} bg-(--loopback-field,#ffffff08) px-2 text-kumo-default`,
};

/** A row's name: 15px, drawn as words until it is pointed at or typed in. */
const NAME = {
	room: `${ROOM} -ml-1 w-[calc(100%+4px)] font-medium after:px-1`,
	field: `${OVER} bg-transparent px-1 text-kumo-strong hover:bg-(--loopback-field,#ffffff08) focus:bg-(--loopback-field,#ffffff08)`,
};

/** A number in a cell: 14px, in tabular figures, right-aligned on one line, with no spinner. */
const NUMBER = {
	room: "relative grid h-8 text-[14px] leading-5 tabular-nums after:invisible after:border after:px-1.5 after:whitespace-pre after:content-[attr(data-shows)]",
	field:
		"absolute inset-0 size-full rounded-md border bg-(--loopback-field,#ffffff08) px-1.5 text-right text-kumo-default outline-none transition-colors read-only:cursor-default [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
};

/** A column's name breaks between its words, and inside one longer than this many letters. */
const LONG_WORD = 12;

/** A column's name over as many lines as it takes: a word too long for a column may go on in the next. */
function Title({ words }: { readonly words: string }) {
	return words.split(new RegExp(`(?<=\\S{${LONG_WORD}})(?=\\S)`, "u")).map((part, index) => (
		<Fragment key={index}>
			{index === 0 ? null : <wbr />}
			<Characters words={part} />
		</Fragment>
	));
}

/**
 * A field's edge: a refusal, the person's or someone else's edit, focus, or the hairline. A `quiet`
 * field (a row's name, what can't be changed) has none until it is focused.
 */
const edgeOf = (by: Who | undefined, invalid: boolean, quiet: boolean): string => {
	if (invalid) {
		return "border-(--loopback-danger,#ff6b5e)";
	}

	if (by !== undefined) {
		return edgeBy(by);
	}

	return quiet
		? "border-transparent focus:border-[#ffffff4d]"
		: "border-(--loopback-field-edge,#ffffff1a) focus:border-[#ffffff66]";
};

/**
 * A key typed in a field is the field's: diagram mode's tool keys (S opens the source) never hear
 * it. One with ⌘ or Ctrl goes on, so ⌘↵ is still the dock's main move.
 */
const typing = (event: KeyboardEvent<Field>) => {
	if (!event.metaKey && !event.ctrlKey) {
		event.stopPropagation();
	}
};

/** A cell's id: its row and column. */
const idOf = (row: number, key: ColumnKey): string => `${row}:${key}`;

/**
 * What a cell holds while it is typed in: the text, the value it was typed over, and the chart it
 * was sent on. It shows while the cell's value is the one it was typed over, and once sent, only
 * until the chart is read again with it.
 */
interface Draft {
	readonly text: string;
	/** The cell's text when typing began; null for a row being added. */
	readonly base: string | null;
	readonly sent: ChartModel | null;
}

/** A row's lines in the source, as a note on them names them. */
export interface Lines {
	readonly start: number;
	readonly end: number;
}

export interface ChartTableProps {
	readonly model: ChartModel;
	readonly marks: Marks;
	/** Each row's lines in the source, by row. */
	readonly lines: ReadonlyArray<Lines | undefined>;
	/** Why the numbers can't be changed now, as each field says: `null` while they can. */
	readonly stopped: string | null;
	/** Writes an edit, answering why it wasn't, or `null` once it is. */
	readonly onEdit: (edit: TableEdit) => Promise<string | null>;
	/** A note on a row's lines: drawn only where notes can be made. */
	readonly onComment?: ((lines: Lines) => void) | undefined;
}

/** The refusal the table says, and the cell it is about. */
interface Said extends Aloud {
	readonly id: string | null;
}

/**
 * The row being added: the row it will be, and the chart it was written on, `null` until it is. Once
 * the chart is read again with it, it is a row like the others.
 */
interface Adding {
	readonly at: number;
	readonly written: ChartModel | null;
}

export function ChartTable({ model, marks, lines, stopped, onEdit, onComment }: ChartTableProps) {
	// Who each author is in the room: what their marks are drawn in.
	const who = useWho();
	const columns = columnsOf(model);
	const [drafts, setDrafts] = useState<ReadonlyMap<string, Draft>>(new Map());
	const [said, setSaid] = useState<Said | null>(null);

	const say = (id: string | null, words: string) =>
		setSaid((was) => ({ ...aloud(was ?? SILENT, words), id }));

	const [adding, setAdding] = useState<Adding | null>(null);
	const [range, setRange] = useState<{ readonly min: string; readonly max: string } | null>(null);
	const grid = useRef<HTMLDivElement>(null);
	const status = useId();
	const why = useId();
	const editable = stopped === null;
	const rows = model.rows.length;
	const template = columns.map(widthOf).join(" ");
	// Where a row's Delete sits: over the end of its name, which no cell's number is under.
	const nameColumn = columns.findIndex((column) => column.key === "label") + 1;

	const draftShown =
		editable && adding !== null && (adding.written === null || adding.written === model);

	const draftOfCell = (id: string) => drafts.get(id);

	// A draft sent on an earlier reading of the chart has had its say.
	const setDraft = (id: string, draft: Draft | null) =>
		setDrafts((was) => {
			const next = new Map(
				[...was].filter(([, each]) => each.sent === null || each.sent === model),
			);

			if (draft === null) {
				next.delete(id);
			} else {
				next.set(id, draft);
			}

			return next;
		});

	/**
	 * What is typed over a cell of a row the chart has, while it still holds: typed over the value the
	 * cell has now, and not sent on an earlier reading of the chart. A value changed under it, by
	 * someone else's edit or an Undo, wins.
	 */
	const liveDraft = (row: number, key: ColumnKey): Draft | undefined => {
		const found = model.rows[row];
		const draft = draftOfCell(idOf(row, key));

		return found !== undefined &&
			draft !== undefined &&
			draft.base === textOf(found, key) &&
			(draft.sent === null || draft.sent === model)
			? draft
			: undefined;
	};

	/** A cell's text as shown: what is typed over its value, else its value. */
	const shownOf = (row: number, key: ColumnKey): string => {
		const found = model.rows[row];

		if (found === undefined) {
			return draftOfCell(idOf(row, key))?.text ?? "";
		}

		return liveDraft(row, key)?.text ?? textOf(found, key);
	};

	const focusCell = (row: number, key: ColumnKey) => {
		grid.current?.querySelector<HTMLElement>(`[data-cell="${idOf(row, key)}"]`)?.focus();
	};

	// A row being added has its name typed first.
	const addingAt = adding?.written === null ? adding.at : null;

	useEffect(() => {
		if (addingAt !== null) {
			grid.current?.querySelector<HTMLElement>(`[data-cell="${addingAt}:label"]`)?.focus();
		}
	}, [addingAt]);

	/**
	 * A cell's text written, where it changed: checked first, so a refusal is said before anything
	 * is sent. Answers whether the cell may be left.
	 */
	const commitCell = async (row: number, key: ColumnKey): Promise<boolean> => {
		const id = idOf(row, key);
		const draft = liveDraft(row, key);

		if (draft === undefined || draft.sent !== null) {
			return true;
		}

		const edit: TableEdit = { kind: "cell", row, column: key, text: draft.text };
		const plan = planned(model, edit);

		if ("refused" in plan) {
			say(id, plan.refused);

			return false;
		}

		if (plan.edits.length === 0) {
			setDraft(id, null);

			return true;
		}

		setDraft(id, { ...draft, sent: model });
		const answer = await onEdit(edit);

		if (answer !== null) {
			setDraft(id, { ...draft, sent: null });
			say(id, answer);

			return false;
		}

		setSaid(null);

		return true;
	};

	/** The row being added, written once it is whole. Answers whether it was. */
	const commitRow = async (): Promise<boolean> => {
		if (adding === null || adding.written !== null) {
			return true;
		}

		const at = adding.at;

		const texts = new Map(
			columns.map((column) => [column.key, draftOfCell(idOf(at, column.key))?.text ?? ""]),
		);

		const edit: TableEdit = { kind: "add", texts };
		const plan = planned(model, edit);

		if ("refused" in plan) {
			say(idOf(at, plan.column ?? "label"), plan.refused);

			return false;
		}

		setAdding({ at, written: model });
		const answer = await onEdit(edit);

		if (answer !== null) {
			setAdding({ at, written: null });
			say(idOf(at, "label"), answer);

			return false;
		}

		setSaid(null);

		return true;
	};

	const drop = (row: number) => {
		setDrafts((was) => new Map([...was].filter(([id]) => !id.startsWith(`${row}:`))));
	};

	const startAdding = () => {
		const at = rows;
		drop(at);
		setDrafts((was) => {
			const next = new Map(was);

			for (const [key, typed] of draftOf(model)) {
				next.set(idOf(at, key), { text: typed, base: null, sent: null });
			}

			return next;
		});
		setSaid(null);
		setAdding({ at, written: null });
	};

	const stopAdding = () => {
		if (adding !== null) {
			drop(adding.at);
		}

		setAdding(null);
		setSaid(null);
	};

	const remove = async (row: number) => {
		const answer = await onEdit({ kind: "delete", row });

		if (answer === null) {
			setSaid(null);
		} else {
			say(null, answer);
		}
	};

	const isAdding = (row: number) => draftShown && row === rows;

	const keyDown = (event: KeyboardEvent<Field>, row: number, key: ColumnKey) => {
		const id = idOf(row, key);
		typing(event);

		if (event.key === "Escape") {
			if (isAdding(row)) {
				event.preventDefault();
				stopAdding();
			} else if (drafts.has(id)) {
				event.preventDefault();
				setDraft(id, null);
				setSaid(null);
			}

			return;
		}

		if (event.key === "Enter") {
			event.preventDefault();
			const written = isAdding(row) ? commitRow() : commitCell(row, key);

			void written.then((done) => {
				if (done) {
					focusCell(row + 1, key);
				}
			});

			return;
		}

		// Tab leaves a cell only for one whose number holds: one past its bounds stays, saying why.
		if (event.key === "Tab" && !isAdding(row)) {
			const draft = liveDraft(row, key);

			if (draft === undefined || draft.sent !== null) {
				return;
			}

			const plan = planned(model, { kind: "cell", row, column: key, text: draft.text });

			if ("refused" in plan) {
				event.preventDefault();
				say(id, plan.refused);
			}
		}
	};

	const blurred = (event: FocusEvent<Field>, row: number, key: ColumnKey) => {
		if (isAdding(row)) {
			// A row being added is written once focus leaves it whole, and waits while it isn't.
			const into = event.relatedTarget;
			const rowOf = event.currentTarget.closest('[role="row"]');

			if (into === null || rowOf === null || !rowOf.contains(into)) {
				void commitRow();
			}

			return;
		}

		void commitCell(row, key).then((done) => {
			// A cell left with what it can't hold goes back to what it held, and the table says why.
			if (!done) {
				setDraft(idOf(row, key), null);
				setSaid((was) => (was === null ? null : { ...was, id: null }));
			}
		});
	};

	const cell = (row: number, column: Column, name: string) => {
		const id = idOf(row, column.key);
		const fresh = isAdding(row);
		const fixed = column.fixed === true || (fresh && model.type === "packet" && column.key === 0);
		const author = fresh ? undefined : marks.cells.get(row)?.get(column.key);
		const by = author === undefined ? undefined : who(author);
		const invalid = said?.id === id;
		const shown = shownOf(row, column.key);
		const readOnly = !editable || fixed;
		const edge = edgeOf(by, invalid, column.key === "label" || fixed);
		const look = column.key === "label" ? NAME : WORDS;
		const bound = column.bound;
		const describedBy = invalid ? status : stopped === null ? undefined : why;

		const typed = (value: string) => {
			const found = model.rows[row];
			const base = found === undefined ? null : textOf(found, column.key);

			setDraft(id, { text: value, base, sent: null });

			if (said?.id === id) {
				setSaid(null);
			}
		};

		const field = {
			"data-cell": id,
			"data-edit": by?.kind,
			"aria-label": markedText(`${column.title}, ${name}`),
			"aria-invalid": invalid ? true : undefined,
			"aria-describedby": describedBy,
			title:
				by?.kind === "unknown"
					? UNKNOWN_WORDS
					: column.key === "label"
						? markedText(shown)
						: undefined,
			readOnly,
			value: shown,
			// What is pasted over several lines goes on one, as a name is.
			onChange: (event: ChangeEvent<Field>) => typed(event.target.value.replaceAll(/[\r\n]+/g, "")),
			onKeyDown: (event: KeyboardEvent<Field>) => keyDown(event, row, column.key),
			onBlur: (event: FocusEvent<Field>) => {
				if (!readOnly) {
					blurred(event, row, column.key);
				}
			},
		};

		return (
			<div
				key={column.key}
				role="cell"
				// The name is placed where it is, so a row's Delete can sit over its end.
				style={column.key === "label" ? { gridColumn: nameColumn, gridRow: 1 } : undefined}
				className="flex min-w-0 items-center gap-1"
			>
				{column.key === "label" && model.type === "xychart" ? (
					<Swatch kind={model.rows[row]?.values[0] ?? "bar"} index={row} />
				) : null}
				{column.kind === "number" ? (
					<span {...{ [SHOWS]: shown }} className={`${NUMBER.room} flex-1`}>
						<input
							{...field}
							type="number"
							inputMode={bound?.whole === true ? "numeric" : "decimal"}
							{...(bound?.min === undefined ? {} : { min: bound.min })}
							{...(bound?.max === undefined ? {} : { max: bound.max })}
							step={bound?.whole === true ? 1 : bound?.max === 1 ? 0.01 : "any"}
							className={`${NUMBER.field} ${edge}`}
						/>
					</span>
				) : (
					<span {...{ [SHOWS]: shown }} className={look.room}>
						<textarea {...field} rows={1} className={`${look.field} ${edge}`} />
					</span>
				)}
			</div>
		);
	};

	const rowActions = (row: number, name: string) => {
		const fresh = isAdding(row);
		const canDelete = editable && (fresh || deletable(model, row));
		const noted = onComment === undefined || fresh ? undefined : lines[row];

		if (!canDelete && noted === undefined) {
			return null;
		}

		// Over the end of the row's name, shown while the row is pointed at, or the button has focus;
		// with a finger, while the row is being typed in.
		return (
			<div
				role="cell"
				style={{ gridColumn: nameColumn, gridRow: 1 }}
				className="pointer-events-none z-10 flex items-center gap-1 justify-self-end rounded-md bg-kumo-base pl-1 opacity-0 transition-opacity group-hover/row:pointer-events-auto group-hover/row:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 pointer-coarse:group-focus-within/row:pointer-events-auto pointer-coarse:group-focus-within/row:opacity-100"
			>
				{canDelete ? (
					<button
						type="button"
						aria-label={`Delete ${name}`}
						onClick={() => (fresh ? stopAdding() : void remove(row))}
						className="flex size-6 items-center justify-center rounded-md text-kumo-subtle transition-colors hover:bg-(--loopback-row-on,#ffffff17) hover:text-kumo-default"
					>
						<X size={14} />
					</button>
				) : null}
				{noted === undefined ? null : (
					<>
						<span aria-hidden className="h-4 w-px bg-(--loopback-rule,#ffffff1f)" />
						<button
							type="button"
							aria-label={`Comment on ${name}`}
							onClick={() => onComment?.(noted)}
							className="flex size-6 items-center justify-center rounded-md text-kumo-subtle transition-colors hover:bg-(--loopback-row-on,#ffffff17) hover:text-kumo-default"
						>
							<ChatCircle size={14} />
						</button>
					</>
				)}
			</div>
		);
	};

	const rowOf = (row: number) => {
		const fresh = isAdding(row);
		const name = fresh ? NEW_ROW : rowName(model, row);
		const author = fresh ? undefined : marks.added.get(row);
		const added = author === undefined ? undefined : who(author);
		const edge = added === undefined ? null : rowEdgeBy(added);

		return (
			<div
				key={row}
				role="row"
				data-row={row}
				{...(added === undefined ? {} : { "data-added": added.kind })}
				className="group/row relative col-span-full grid grid-cols-subgrid items-center"
			>
				{edge === null ? null : (
					<span
						aria-hidden
						{...(added?.kind === "unknown" ? { title: UNKNOWN_WORDS } : {})}
						className={`absolute top-0 bottom-0 -left-3 w-0.5 rounded-full ${edge}`}
					/>
				)}
				{columns.map((column) => cell(row, column, name))}
				{rowActions(row, name)}
			</div>
		);
	};

	const rangeRow = () => {
		const shown = model.range;

		if (model.type !== "xychart" || shown === undefined) {
			return null;
		}

		const typed = range ?? { min: String(shown.min), max: String(shown.max) };
		const invalid = said?.id === "range";
		const rangeBy = marks.range === null ? undefined : who(marks.range);
		const edge = edgeOf(rangeBy, invalid, false);

		const write = async () => {
			if (range === null) {
				return true;
			}

			const edit: TableEdit = { kind: "range", min: range.min, max: range.max };
			const plan = planned(model, edit);

			if ("refused" in plan) {
				say("range", plan.refused);

				return false;
			}

			const answer = plan.edits.length === 0 ? null : await onEdit(edit);

			if (answer !== null) {
				say("range", answer);

				return false;
			}

			setSaid(null);
			setRange(null);

			return true;
		};

		const field = (end: "min" | "max", name: string) => (
			<span {...{ [SHOWS]: typed[end] }} className={`${NUMBER.room} min-w-[52px] shrink-0`}>
				<input
					aria-label={name}
					{...(rangeBy === undefined ? {} : { "data-edit": rangeBy.kind })}
					{...(invalid ? { "aria-invalid": true, "aria-describedby": status } : {})}
					type="number"
					inputMode="decimal"
					step="any"
					readOnly={!editable}
					value={typed[end]}
					onChange={(event) => {
						setRange({ ...typed, [end]: event.target.value });

						if (invalid) {
							setSaid(null);
						}
					}}
					onKeyDown={(event) => {
						typing(event);

						if (event.key === "Enter") {
							event.preventDefault();
							void write();
						} else if (event.key === "Escape") {
							setRange(null);
							setSaid(null);
						}
					}}
					onBlur={(event) => {
						const into = event.relatedTarget;

						// Moving from one end to the other writes nothing yet.
						if (
							editable &&
							(into === null || !event.currentTarget.closest("[data-range]")?.contains(into))
						) {
							void write().then((done) => {
								if (!done) {
									setRange(null);
								}
							});
						}
					}}
					className={`${NUMBER.field} ${edge}`}
				/>
			</span>
		);

		return (
			<div
				data-range=""
				className="mt-3 flex items-center gap-2 border-t border-(--loopback-rule,#ffffff1f) pt-3"
			>
				<span className="flex-1 text-[15px] leading-[22px] font-medium whitespace-nowrap text-kumo-strong">
					Y axis
				</span>
				{field("min", "Y axis from")}
				<span className="text-[14px] leading-5 text-kumo-subtle">to</span>
				{field("max", "Y axis to")}
			</div>
		);
	};

	return (
		<div className="flex flex-col">
			<div
				ref={grid}
				role="table"
				aria-label="Numbers"
				className="grid gap-x-1 gap-y-3 overflow-x-auto px-3"
				style={{ gridTemplateColumns: template }}
			>
				<div role="rowgroup" className="col-span-full grid grid-cols-subgrid">
					<div role="row" className="col-span-full grid grid-cols-subgrid items-end">
						{columns.map((column) => (
							<div
								key={column.key}
								role="columnheader"
								title={markedText(column.title)}
								className={`text-[14px] leading-5 text-kumo-subtle ${
									column.kind === "number"
										? "min-w-11 px-1.5 text-right"
										: "min-w-0 text-left wrap-anywhere"
								} ${column.kind === "text" && column.key !== "label" ? "px-2" : ""}`}
							>
								{column.headed ? (
									<Title words={column.title} />
								) : (
									<span className="sr-only">
										<Characters words={column.title} />
									</span>
								)}
							</div>
						))}
					</div>
				</div>
				<div role="rowgroup" className="col-span-full grid grid-cols-subgrid gap-y-3">
					{model.rows.map((_row, index) => rowOf(index))}
					{draftShown ? rowOf(rows) : null}
				</div>
			</div>
			<div className="px-3">
				{editable && grows(model) && !draftShown ? (
					<button
						type="button"
						onClick={startAdding}
						className="mt-2 -ml-1 flex h-8 items-center gap-1.5 rounded-md px-1.5 text-[14px] leading-5 text-kumo-subtle transition-colors hover:bg-(--loopback-row-on,#ffffff17) hover:text-kumo-default"
					>
						<Plus size={14} />
						Add a row
					</button>
				) : null}
				{rangeRow()}
				<p
					id={status}
					role="status"
					className="text-[14px] leading-5 text-kumo-subtle empty:hidden [&:not(:empty)]:mt-3"
				>
					{heard(said ?? SILENT)}
				</p>
				{stopped === null ? null : (
					<span id={why} hidden>
						{stopped}
					</span>
				)}
			</div>
		</div>
	);
}
