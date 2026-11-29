import type { ChartModel } from "../model.ts";
import {
	editStatement as editChartStatement,
	isAxis,
	rangeLine,
	ranged,
	writeStatement as writeChartStatement,
} from "../write/charts.ts";
import type { ChartDeclared } from "../write/charts.ts";
import { ordinal, refuse, said, statementOf } from "./text.ts";
import type { Text } from "./text.ts";

/** A chart edit as a change to the statement of the row it touches (spec §4.3). */

/** A chart edit. Rows are counted from 0; a cell's column is its value's place, or the row's label. */
export type ChartEdit = { readonly model: ChartModel } & (
	| {
			readonly kind: "set-cell";
			readonly row: number;
			readonly column: number | "label";
			readonly value: number | string;
	  }
	/** A row, last (in a treemap, last of its section; in a journey, last of its section). */
	| { readonly kind: "add-row"; readonly row: ChartModel["rows"][number] }
	| { readonly kind: "delete-row"; readonly row: number }
	/** An xychart's y axis. */
	| { readonly kind: "set-range"; readonly min: number; readonly max: number }
);

const chartDeclared = (model: ChartModel, row: ChartModel["rows"][number]): ChartDeclared => ({
	kind: "row",
	type: model.type,
	columns: model.columns,
	row,
});

/** A treemap leaf's section: its path less its own name. */
const sectionOf = (label: string): string => label.split(" / ").slice(0, -1).join(" / ");

/** The chart types that keep one row of a name: a second of the same name takes the first's place. */
const NAMED_ONCE = new Set(["pie", "wardley", "venn", "radar"]);

/** A label a row may take: one no other row has, where its type keeps one row a name. */
const freeLabel = (model: ChartModel, label: string, except?: number): void => {
	if (
		NAMED_ONCE.has(model.type) &&
		model.rows.some((row, index) => index !== except && row.label === label)
	) {
		refuse(`Another row is named ${said(label)}: the chart would keep only one of them.`);
	}
};

export const patchChart = (text: Text, edit: ChartEdit): string => {
	const { model } = edit;

	switch (edit.kind) {
		case "set-cell": {
			const row = model.rows[edit.row] ?? refuse(`No ${ordinal(edit.row)}.`);
			const statement = statementOf(text, { kind: "row", nth: edit.row });

			const changed =
				edit.column === "label"
					? { ...row, label: String(edit.value) }
					: {
							...row,
							values: row.values.map((value, index) =>
								index === edit.column ? edit.value : value,
							),
						};

			if (edit.column !== "label" && (edit.column < 0 || edit.column >= row.values.length)) {
				return refuse(`No column ${edit.column + 1}.`);
			}

			if (edit.column === "label") {
				freeLabel(model, String(edit.value), edit.row);
			}

			// An xychart's series is drawn as bars or as a line: its kind is one of those two words.
			if (
				model.type === "xychart" &&
				edit.column !== "label" &&
				model.columns[edit.column] === "type" &&
				edit.value !== "bar" &&
				edit.value !== "line"
			) {
				return refuse(
					`A series is drawn as bars or as a line: bar or line, not ${JSON.stringify(edit.value)}.`,
				);
			}

			const edited = editChartStatement(
				text.textOf(statement),
				chartDeclared(model, row),
				chartDeclared(model, changed),
			);

			if (edited === null) {
				return refuse(`${ordinal(edit.row)} can't change that way on the drawing.`);
			}

			text.replace(statement, edited);

			return edit.column === "label"
				? `renamed ${said(row.label || ordinal(edit.row))} to ${said(String(edit.value))}`
				: `changed ${said(model.columns[edit.column] ?? "")} for ${said(row.label || ordinal(edit.row))}`;
		}

		case "add-row": {
			freeLabel(model, edit.row.label);

			const rows = model.rows.map((_row, index) => index);
			const section = model.columns.indexOf("section");

			// A treemap leaf goes after the last of its section's; a journey step after its section's last.
			const near =
				model.type === "treemap"
					? rows
							.filter(
								(index) => sectionOf(model.rows[index]?.label ?? "") === sectionOf(edit.row.label),
							)
							.at(-1)
					: model.type === "journey" && section !== -1
						? rows
								.filter((index) => model.rows[index]?.values[section] === edit.row.values[section])
								.at(-1)
						: rows.at(-1);

			if (near === undefined) {
				return refuse(
					model.type === "treemap" || model.type === "journey"
						? "A new row goes in a section the chart has."
						: "The chart has no row to put one after.",
				);
			}

			const anchor = statementOf(text, { kind: "row", nth: near });

			text.after(
				anchor,
				writeChartStatement(chartDeclared(model, edit.row), text.indentOf(anchor)),
			);

			return `added row ${said(edit.row.label)}`;
		}

		case "delete-row": {
			const row = model.rows[edit.row] ?? refuse(`No ${ordinal(edit.row)}.`);

			text.remove(statementOf(text, { kind: "row", nth: edit.row }));

			return `deleted row ${said(row.label || ordinal(edit.row))}`;
		}

		case "set-range": {
			if (model.type !== "xychart") {
				return refuse("Only an xychart has a range.");
			}

			if (!(edit.min < edit.max)) {
				return refuse("A range's least must be under its most.");
			}

			const axis = text.statements.find((each) => isAxis(text.textOf(each), "y"));

			if (axis !== undefined) {
				text.replace(axis, ranged(text.textOf(axis), edit.min, edit.max));
			} else {
				const after =
					text.statements.find((each) => isAxis(text.textOf(each), "x")) ??
					text.statements.find((each) => each.kind === "header");

				if (after === undefined) {
					return refuse("The chart has no line to put its y axis after.");
				}

				const first = text.statements.find((each) => each.kind === "statement");

				text.after(
					after,
					rangeLine(edit.min, edit.max, first === undefined ? "  " : text.indentOf(first)),
				);
			}

			return `changed the range to ${edit.min} to ${edit.max}`;
		}
	}
};
