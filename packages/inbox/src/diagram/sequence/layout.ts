import type { Types } from "effect";
import type { SequenceModel, SequenceRow } from "../model.ts";

/**
 * Where a sequence diagram's parts sit on the stage (spec §7.4): a column for each participant, a
 * row for each line of its rows in source order, and a band for each block. Every number is in the
 * stage's pixels at 100%, from the left of the first column and the top of the rows, under the
 * headers.
 */

/** A column's width, a phone's, and the room between two columns. */
export const COLUMN_WIDTH = 200;
export const PHONE_COLUMN_WIDTH = 160;
export const COLUMN_GAP = 40;

/** A row's height, and the line more it takes for each break in its words. */
export const ROW_HEIGHT = 48;
export const LINE_HEIGHT = 20;

/**
 * A block's end: its band closes 8 under the last row it holds, and the next row starts 8 under
 * that. It draws nothing of its own, so it takes no row's height.
 */
export const END_HEIGHT = 16;

/** A header with one line, its name; and with two, its name and its id under it. */
export const HEADER_HEIGHT = 44;
export const NAMED_HEADER_HEIGHT = 64;

/** The line over the headers that a `box` writes its name on. */
export const BOX_HEADER_HEIGHT = 32;

/** The first row starts 8 under the headers, and the lifelines run on 16 past the last. */
const FIRST = 8;
const TAIL = 16;

/** Where a band's line is in its row: its top on an opening, its divider, its bottom on an end. */
const BAND_LINE = 8;

/** A band's sides, in from the stage's, and further in for each band it is in. */
const BAND_INSET = 8;

/** A note's room from a lifeline it sits beside, and from a column's sides. */
const NOTE_GAP = 8;

/** A `box`'s frame, out from the columns it holds. */
const BOX_MARGIN = 8;

export interface ColumnPlace {
	readonly id: string;
	/** What its header says: its alias, else its id. */
	readonly name: string;
	/** Its id, under its name, where its alias differs. */
	readonly second?: string;
	readonly x: number;
	readonly width: number;
	/** Its lifeline. */
	readonly centre: number;
}

export interface RowPlace {
	readonly nth: number;
	readonly row: SequenceRow;
	readonly top: number;
	readonly height: number;
	/** How many bands it is in. */
	readonly depth: number;
	/**
	 * What a row dropped on the stage must be under to go after this one: a message's or a note's
	 * middle; a band's line on its opening, a divider and its end.
	 */
	readonly line: number;
	/** A message's ends, by their lifelines. */
	readonly from?: number;
	readonly to?: number;
	/** A note's sides. */
	readonly left?: number;
	readonly right?: number;
	/** The lines its words take. */
	readonly lines: number;
}

export interface BandPlace {
	/** Its opening's row and its end's, where it has one. */
	readonly open: number;
	readonly close: number | undefined;
	/** Its keyword, as the model names it (`alt`, `par_over`). */
	readonly block: string;
	readonly text: string;
	readonly depth: number;
	readonly top: number;
	readonly bottom: number;
	readonly left: number;
	readonly right: number;
	/** Each `else`, `and` or `option`, by its row and the line it draws. */
	readonly dividers: ReadonlyArray<{ readonly nth: number; readonly y: number }>;
}

export interface BoxPlace {
	readonly name: string;
	readonly left: number;
	readonly right: number;
}

export interface SequenceLayout {
	readonly columns: ReadonlyArray<ColumnPlace>;
	readonly rows: ReadonlyArray<RowPlace>;
	readonly bands: ReadonlyArray<BandPlace>;
	readonly boxes: ReadonlyArray<BoxPlace>;
	/** From the first column's left to the last's right. */
	readonly width: number;
	/** The rows' height, with the lifelines' run past the last. */
	readonly height: number;
	/** The headers' height, and the room the boxes' names take over them. */
	readonly header: number;
	readonly boxHeader: number;
	/** What is drawn past the columns' sides: notes, boxes and long words, at or under 0 and at or over the width. */
	readonly left: number;
	readonly right: number;
}

/**
 * How many lines names take as they are drawn, where a long one goes on over several: each block's
 * and divider's words, by their row; the most a header's name and id take together; the most a
 * box's name does. Until they are drawn, a line each.
 *
 * And how far the words over the arrows and on the notes reach, which go on past their columns: the
 * drawing is as wide as they are, so that all of them can be scrolled to.
 */
export interface DrawnWords {
	readonly titles: ReadonlyMap<number, number>;
	readonly head: number;
	readonly box: number;
	readonly left: number;
	readonly right: number;
}

export const UNDRAWN: DrawnWords = { titles: new Map(), head: 0, box: 0, left: 0, right: 0 };

/** How many lines a row's words take: one more for each line break. */
const linesOf = (text: string): number => text.split("\n").length;

/** A note's sides. */
interface Sides {
	readonly left: number;
	readonly right: number;
}

/** Where a note sits: over its columns, or beside its one. */
const noteSides = (placement: string, over: ReadonlyArray<ColumnPlace>, width: number): Sides => {
	const first = over[0];
	const last = over.at(-1);

	if (first === undefined || last === undefined) {
		return { left: 0, right: width - 2 * NOTE_GAP };
	}

	const room = first.width - 2 * NOTE_GAP;

	if (placement === "left of") {
		return { left: first.centre - NOTE_GAP - room, right: first.centre - NOTE_GAP };
	}

	if (placement === "right of") {
		return { left: last.centre + NOTE_GAP, right: last.centre + NOTE_GAP + room };
	}

	return { left: first.x + NOTE_GAP, right: last.x + last.width - NOTE_GAP };
};

/**
 * The stage's places for a sequence: columns 200 wide (160 on a phone) and 40 apart, in the model's
 * order; rows 48 high in source order, a line more for each break in their words, and for each more a block's own
 * words are drawn over; a block's end 16; each block a band from 8 under its opening's top to 8 under its end's.
 */
export const layoutOf = (
	model: SequenceModel,
	phone: boolean,
	drawn: DrawnWords = UNDRAWN,
): SequenceLayout => {
	const columnWidth = phone ? PHONE_COLUMN_WIDTH : COLUMN_WIDTH;

	const columns = model.columns.map((column, index): ColumnPlace => {
		const x = index * (columnWidth + COLUMN_GAP);
		const name = column.alias ?? column.id;

		const place: Types.Mutable<ColumnPlace> = {
			id: column.id,
			name,
			x,
			width: columnWidth,
			centre: x + columnWidth / 2,
		};

		if (name !== column.id) {
			place.second = column.id;
		}

		return place;
	});

	const width = columns.length === 0 ? columnWidth : (columns.at(-1)?.x ?? 0) + columnWidth;
	const placeOf = new Map(columns.map((column) => [column.id, column]));
	const lifeline = (id: string): number => placeOf.get(id)?.centre ?? 0;
	const rows: Array<RowPlace> = [];
	const open: Array<{ readonly nth: number; readonly dividers: Array<number> }> = [];
	const bands: Array<BandPlace> = [];
	let top = FIRST;

	const band = (opened: number, close: number | undefined, dividers: ReadonlyArray<number>) => {
		const at = rows[opened];
		const row = at?.row;

		if (at === undefined || row?.kind !== "open") {
			return;
		}

		const end = close === undefined ? undefined : rows[close];
		const inset = BAND_INSET * (at.depth + 1);

		bands.push({
			open: opened,
			close,
			block: row.block,
			text: row.text,
			depth: at.depth,
			top: at.top + BAND_LINE,
			bottom: end === undefined ? top : end.top + BAND_LINE,
			left: inset,
			right: width - inset,
			dividers: dividers.map((nth) => ({ nth, y: (rows[nth]?.top ?? 0) + BAND_LINE })),
		});
	};

	for (const [nth, row] of model.rows.entries()) {
		const depth = row.kind === "close" ? open.length - 1 : open.length;

		switch (row.kind) {
			case "message": {
				const lines = linesOf(row.text);
				const height = ROW_HEIGHT + LINE_HEIGHT * (lines - 1);

				rows.push({
					nth,
					row,
					top,
					height,
					depth,
					line: top + height / 2,
					from: lifeline(row.from),
					to: lifeline(row.to),
					lines,
				});

				top += height;
				break;
			}

			case "note": {
				const lines = linesOf(row.text);
				const height = ROW_HEIGHT + LINE_HEIGHT * (lines - 1);

				const over = row.over.flatMap((id) => {
					const column = placeOf.get(id);

					return column === undefined ? [] : [column];
				});

				rows.push({
					nth,
					row,
					top,
					height,
					depth,
					line: top + height / 2,
					...noteSides(row.placement, over, columnWidth),
					lines,
				});

				top += height;
				break;
			}

			case "open":
			case "divider": {
				const lines = Math.max(1, drawn.titles.get(nth) ?? 0);
				const height = ROW_HEIGHT + LINE_HEIGHT * (lines - 1);

				rows.push({ nth, row, top, height, depth, line: top + BAND_LINE, lines });

				if (row.kind === "open") {
					open.push({ nth, dividers: [] });
				} else {
					open.at(-1)?.dividers.push(nth);
				}

				top += height;
				break;
			}

			case "close": {
				rows.push({ nth, row, top, height: END_HEIGHT, depth, line: top + BAND_LINE, lines: 1 });
				top += END_HEIGHT;
				const closing = open.pop();

				if (closing !== undefined) {
					band(closing.nth, nth, closing.dividers);
				}

				break;
			}
		}
	}

	// A block the source leaves open (Mermaid closes it at the end) runs to the last row.
	for (const unclosed of open.toReversed()) {
		band(unclosed.nth, undefined, unclosed.dividers);
	}

	bands.sort((a, b) => a.open - b.open);

	const boxes = model.boxes.flatMap((box): Array<BoxPlace> => {
		const held = box.columns.flatMap((id) => {
			const column = placeOf.get(id);

			return column === undefined ? [] : [column];
		});

		if (held.length === 0) {
			return [];
		}

		return [
			{
				name: box.name,
				left: Math.min(...held.map((column) => column.x)) - BOX_MARGIN,
				right: Math.max(...held.map((column) => column.x + column.width)) + BOX_MARGIN,
			},
		];
	});

	const named = columns.some((column) => column.second !== undefined);

	return {
		columns,
		rows,
		bands,
		boxes,
		width,
		height: top + TAIL,
		header: Math.max(
			named ? NAMED_HEADER_HEIGHT : HEADER_HEIGHT,
			HEADER_HEIGHT + LINE_HEIGHT * (drawn.head - 1),
		),
		boxHeader:
			boxes.length === 0 ? 0 : BOX_HEADER_HEIGHT + LINE_HEIGHT * (Math.max(1, drawn.box) - 1),
		left: Math.min(
			0,
			drawn.left,
			...rows.map((row) => row.left ?? 0),
			...boxes.map((box) => box.left),
		),
		right: Math.max(
			width,
			drawn.right,
			...rows.map((row) => row.right ?? 0),
			...boxes.map((box) => box.right),
		),
	};
};

/**
 * The row a row dropped at `y` becomes, counted in the rows without it (`moving`, where one is
 * moved): one after each row whose line it is under. So a row lands in the band whose lines it is
 * between: under a band's top line it is in; under its bottom line it is out.
 */
export const slotAt = (layout: SequenceLayout, y: number, moving?: number): number =>
	layout.rows.filter((row) => row.nth !== moving && row.line < y).length;

/** The participant whose lifeline is nearest `x`. */
export const columnAt = (layout: SequenceLayout, x: number): ColumnPlace | undefined =>
	layout.columns.reduce<ColumnPlace | undefined>(
		(nearest, column) =>
			nearest === undefined || Math.abs(column.centre - x) < Math.abs(nearest.centre - x)
				? column
				: nearest,
		undefined,
	);

/** The participants in their order once `moving` is dropped with its lifeline at `x`. */
export const orderWith = (
	layout: SequenceLayout,
	moving: string,
	x: number,
): ReadonlyArray<string> => {
	const others = layout.columns.filter((column) => column.id !== moving);
	const at = others.filter((column) => column.centre < x).length;
	const ids = others.map((column) => column.id);

	return [...ids.slice(0, at), moving, ...ids.slice(at)];
};

/** A block's keyword as it is shown: `par_over` is a `par`. */
export const keywordOf = (block: string): string => (block === "par_over" ? "par" : block);

/** The line that divides each block that has one, as its rows say it. */
const DIVIDERS = new Map([
	["alt", "else"],
	["par", "and"],
	["par_over", "and"],
	["critical", "option"],
]);

export const dividerOf = (block: string): string => DIVIDERS.get(block) ?? "else";

/** Words on one line, each break a space, as a screen reader hears them. */
const flat = (text: string): string => text.replaceAll("\n", " ");

/** A participant as the stage names it: its alias, else its id. */
const nameOf = (model: SequenceModel, id: string): string =>
	model.columns.find((column) => column.id === id)?.alias ?? id;

/**
 * What a screen reader hears of a row (spec §7.8): a message's ends, its words and its number,
 * "Stripe to webhooks, POST /webhook, row 1"; a note's place; a block's keyword and words.
 */
export const rowWords = (model: SequenceModel, nth: number): string => {
	const row = model.rows[nth];
	const number = `row ${nth + 1}`;

	if (row === undefined) {
		return number;
	}

	const said = (head: string, text: string) =>
		text === "" ? `${head}, ${number}` : `${head}, ${flat(text)}, ${number}`;

	switch (row.kind) {
		case "message":
			return said(`${flat(nameOf(model, row.from))} to ${flat(nameOf(model, row.to))}`, row.text);
		case "note":
			return said(
				`Note ${row.placement} ${row.over.map((id) => flat(nameOf(model, id))).join(" and ")}`,
				row.text,
			);
		case "open":
			return said(keywordOf(row.block), row.text);
		case "divider":
			return said(dividerOf(row.block), row.text);
		case "close":
			return `End of ${keywordOf(row.block)}, ${number}`;
	}
};

/** What a screen reader hears of a participant's header: its name, and its id where they differ. */
export const columnWords = (column: ColumnPlace): string =>
	column.second === undefined ? flat(column.name) : `${flat(column.name)}, ${flat(column.second)}`;
