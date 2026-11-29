import type { SequenceModel, SequenceRow } from "../model.ts";
import { cut, statementsOf } from "../statements.ts";
import type { Part, Statement } from "../statements.ts";
import {
	aliased,
	boxOpens,
	created,
	editStatement as editSequenceStatement,
	namesOnly,
	ownLineOf,
	writeStatement as writeSequenceStatement,
} from "../write/sequence.ts";
import type { SequenceColumn, SequenceDeclared } from "../write/sequence.ts";
import { newId } from "./ids.ts";
import { applyChanges, ordinal, refuse, said, statementOf } from "./text.ts";
import type { Text } from "./text.ts";

/** A sequence edit as a change to the statements it touches (spec §4.3). */

/** A sequence edit. Rows are counted from 0, in the model's order. */
export type SequenceEdit = { readonly model: SequenceModel } &
	/** A message or a note moved, so that it is row `to` once moved. */
	(
		| { readonly kind: "move-row"; readonly from: number; readonly to: number }
		/** The participants in a new order: every one, by id. */
		| { readonly kind: "order-columns"; readonly order: ReadonlyArray<string> }
		/** A message's from or to changed. */
		| {
				readonly kind: "retarget";
				readonly row: number;
				readonly from: string;
				readonly to: string;
		  }
		| { readonly kind: "edit-row"; readonly row: number; readonly text: string }
		/** A message, so that it is row `at`. */
		| {
				readonly kind: "add-message";
				readonly at: number;
				readonly message: Omit<Extract<SequenceRow, { kind: "message" }>, "kind">;
		  }
		| {
				readonly kind: "add-note";
				readonly at: number;
				readonly note: Omit<Extract<SequenceRow, { kind: "note" }>, "kind">;
		  }
		/** A participant, last; its id is made from its name. */
		| { readonly kind: "add-participant"; readonly name: string; readonly type?: string }
		| { readonly kind: "rename-participant"; readonly id: string; readonly alias: string }
		| { readonly kind: "duplicate-row"; readonly row: number }
		/** A message or a note; for a block's opening or closing line, the block's lines, what was in it kept. */
		| { readonly kind: "delete-row"; readonly row: number }
		| { readonly kind: "delete-participant"; readonly id: string }
	);

const rowOf = (model: SequenceModel, row: number): SequenceRow =>
	model.rows[row] ?? refuse(`No ${ordinal(row)}.`);

/** A row moved or written so that it follows the row before it in the new order, at that row's place. */
const putRow = (
	text: Text,
	model: SequenceModel,
	before: number,
	lines: (indent: string) => string,
): void => {
	if (before < 0) {
		const first = statementsOf(text.map, { kind: "row", nth: 0 })[0];

		if (first === undefined) {
			const last = text.statements
				.filter((each) => each.kind !== "blank" && each.parent === null)
				.at(-1);

			if (last === undefined) {
				return refuse("The diagram has no line to put a row after.");
			}

			text.after(last, lines(text.inner("")));

			return;
		}

		text.before(first, lines(text.indentOf(first)));

		return;
	}

	const previous = statementOf(text, { kind: "row", nth: before });
	const was = rowOf(model, before);

	if (was.kind === "open" || was.kind === "divider") {
		// The first row of the block: indented as the block's rows are.
		const index = text.statements.indexOf(previous);
		const open = previous.kind === "divider" ? (previous.parent ?? index) : index;

		const inside = text.statements.find(
			(each) => each.parent === open && each.from > previous.from && each.kind === "statement",
		);

		text.after(
			previous,
			lines(inside === undefined ? text.inner(text.indentOf(previous)) : text.indentOf(inside)),
		);

		return;
	}

	text.after(previous, lines(text.indentOf(previous)));
};

const MOVABLE = new Set(["message", "note"]);

/** The participants a row names: a message's ends, the ones a note is over. */
const endsOf = (row: SequenceDeclared): ReadonlyArray<string> => {
	switch (row.kind) {
		case "message":
			return [row.from, row.to];
		case "note":
			return row.over;
		default:
			return [];
	}
};

/** A sequence edit's changes, and its phrase; `wrote` keeps each statement it writes, with whom it names. */
const editSequence = (
	text: Text,
	edit: SequenceEdit,
	wrote: (line: string, names: ReadonlyArray<string>) => string,
): string => {
	const { model } = edit;
	const shown = (id: string): string => said(columnName(model, id));

	switch (edit.kind) {
		case "move-row": {
			const row = rowOf(model, edit.from);

			if (!MOVABLE.has(row.kind)) {
				return refuse("Only a message or a note moves on its own.");
			}

			if (edit.to < 0 || edit.to >= model.rows.length) {
				return refuse(`No ${ordinal(edit.to)}.`);
			}

			if (edit.to === edit.from) {
				return refuse(`${ordinal(edit.from)} is there already.`);
			}

			const statement = statementOf(text, { kind: "row", nth: edit.from });
			const written = text.textOf(statement);

			// The row before it once moved, counted in the rows as they are now.
			const order = model.rows.map((_row, index) => index).filter((index) => index !== edit.from);
			const before = edit.to === 0 ? -1 : (order[edit.to - 1] ?? -1);

			text.remove(statement);
			putRow(text, model, before, (indent) => `${indent}${written}`);

			return `moved ${ordinal(edit.from)} to ${ordinal(edit.to)}`;
		}

		case "order-columns": {
			const ids = model.columns.map((column) => column.id);

			if (edit.order.length !== ids.length || !ids.every((id) => edit.order.includes(id))) {
				return refuse("Give every participant once to reorder them.");
			}

			if (model.boxes.length > 0) {
				return refuse("Participants in boxes keep their order on the drawing.");
			}

			const declared = new Map<string, Statement>();

			for (const statement of text.statements) {
				const column = statement.declares.find((part) => part.kind === "column");

				if (column?.kind === "column" && !declared.has(column.id)) {
					if (created(text.textOf(statement))) {
						return refuse("A participant made partway down keeps its place.");
					}

					declared.set(column.id, statement);
				}
			}

			const first = statementsOf(text.map, { kind: "row", nth: 0 })[0];
			const anchor = first ?? [...declared.values()].at(0);

			if (anchor === undefined) {
				return refuse("The diagram has no row to put the participants before.");
			}

			const indent = text.indentOf(first ?? anchor);

			for (const statement of declared.values()) {
				text.remove(statement);
			}

			const lines = edit.order.map((id) => {
				const statement = declared.get(id);
				const column = model.columns.find((each) => each.id === id);

				return statement === undefined
					? writeSequenceStatement(
							{ kind: "column", column: column ?? { id, kind: "participant" } },
							indent,
						)
					: `${indent}${text.textOf(statement)}`;
			});

			if (first !== undefined && ![...declared.values()].includes(first)) {
				text.before(first, lines.join(text.eol));
			} else {
				text.end(lines.join(text.eol));
			}

			return "reordered the participants";
		}

		case "retarget": {
			const row = rowOf(model, edit.row);

			if (row.kind !== "message") {
				return refuse("Only a message has ends to change.");
			}

			for (const id of [edit.from, edit.to]) {
				if (!model.columns.some((column) => column.id === id)) {
					return refuse(`No participant ${id}.`);
				}
			}

			const statement = statementOf(text, { kind: "row", nth: edit.row });

			const edited = editSequenceStatement(text.textOf(statement), row, {
				...row,
				from: edit.from,
				to: edit.to,
			});

			if (edited === null) {
				return refuse(`${ordinal(edit.row)} can't change its ends on the drawing.`);
			}

			text.replace(statement, wrote(edited, [edit.from, edit.to]));

			return `changed ${ordinal(edit.row)} to go from ${shown(edit.from)} to ${shown(edit.to)}`;
		}

		case "edit-row": {
			const row = rowOf(model, edit.row);

			if (row.kind === "close") {
				return refuse("A block's end has no text.");
			}

			const statement = statementOf(text, { kind: "row", nth: edit.row });

			const edited = editSequenceStatement(text.textOf(statement), row, {
				...row,
				text: edit.text,
			});

			if (edited === null) {
				return refuse(`${ordinal(edit.row)} can't change its text on the drawing.`);
			}

			text.replace(statement, wrote(edited, endsOf(row)));

			return `edited ${ordinal(edit.row)}`;
		}

		case "add-message":
		case "add-note": {
			const row: SequenceDeclared =
				edit.kind === "add-message"
					? { kind: "message", ...edit.message }
					: { kind: "note", ...edit.note };

			const ends = endsOf(row);

			for (const id of ends) {
				if (!model.columns.some((column) => column.id === id)) {
					return refuse(`No participant ${id}: add it first.`);
				}
			}

			if (edit.at < 0 || edit.at > model.rows.length) {
				return refuse(`No ${ordinal(edit.at)}.`);
			}

			putRow(text, model, edit.at - 1, (indent) =>
				wrote(writeSequenceStatement(row, indent), ends),
			);

			return row.kind === "message"
				? `added a message from ${shown(row.from)} to ${shown(row.to)}`
				: `added a note over ${ends.map(shown).join(" and ")}`;
		}

		case "add-participant": {
			const id = newId(
				edit.name,
				"sequence",
				model.columns.map((column) => column.id),
			);

			const column: SequenceColumn =
				id === edit.name
					? { id, kind: edit.type ?? "participant" }
					: { id, alias: edit.name, kind: edit.type ?? "participant" };

			// Last, after every line: Mermaid orders participants by where each is first named.
			const indent = text.statements.find(
				(each) => each.kind === "statement" && each.parent === null,
			);

			text.end(
				wrote(
					writeSequenceStatement(
						{ kind: "column", column },
						indent === undefined ? "  " : text.indentOf(indent),
					),
					[id],
				),
			);

			return `added participant ${said(edit.name)}`;
		}

		case "rename-participant": {
			const column =
				model.columns.find((each) => each.id === edit.id) ?? refuse(`No participant ${edit.id}.`);

			const renamed: SequenceColumn = { ...column, alias: edit.alias };
			const declared = statementsOf(text.map, { kind: "column", id: edit.id });

			// The line whose name the drawing shows: the last that gives one, else the first.
			const statement = declared.findLast((each) => aliased(text.textOf(each))) ?? declared.at(0);

			if (statement !== undefined) {
				const edited = editSequenceStatement(
					text.textOf(statement),
					{ kind: "column", column },
					{ kind: "column", column: renamed },
				);

				if (edited === null) {
					return refuse(`${said(column.alias ?? column.id)} can't be renamed on the drawing.`);
				}

				text.replace(statement, wrote(edited, [edit.id]));
			} else {
				// Named only by its rows: a line of its own gives the name, where it is first named.
				const firstRow = model.rows.findIndex(
					(row) =>
						(row.kind === "message" && (row.from === edit.id || row.to === edit.id)) ||
						(row.kind === "note" && row.over.includes(edit.id)),
				);

				const at =
					firstRow === -1 ? undefined : statementsOf(text.map, { kind: "row", nth: firstRow })[0];

				if (at === undefined) {
					return refuse(`${edit.id} is named nowhere it can be renamed.`);
				}

				// After it: the participant is first named there still, so the participants keep their order.
				text.after(
					at,
					wrote(writeSequenceStatement({ kind: "column", column: renamed }, text.indentOf(at)), [
						edit.id,
					]),
				);
			}

			return `renamed participant ${said(column.alias ?? column.id)} to ${said(edit.alias)}`;
		}

		case "duplicate-row": {
			const row = rowOf(model, edit.row);

			if (!MOVABLE.has(row.kind)) {
				return refuse("Only a message or a note is duplicated on its own.");
			}

			const statement = statementOf(text, { kind: "row", nth: edit.row });

			text.after(statement, `${text.indentOf(statement)}${text.textOf(statement)}`);

			return `duplicated ${ordinal(edit.row)}`;
		}

		case "delete-row": {
			const row = rowOf(model, edit.row);
			const statement = statementOf(text, { kind: "row", nth: edit.row });

			if (row.kind === "open" || row.kind === "close") {
				const index = text.statements.indexOf(statement);
				const open = row.kind === "open" ? index : (statement.parent ?? index);

				for (const each of text.statements) {
					if (
						(each.parent === open && (each.kind === "divider" || each.kind === "close")) ||
						text.statements.indexOf(each) === open
					) {
						text.remove(each);
					}
				}

				return `took away the ${row.block} block at ${ordinal(edit.row)}`;
			}

			text.remove(statement);

			return `deleted ${ordinal(edit.row)}`;
		}

		case "delete-participant": {
			const column =
				model.columns.find((each) => each.id === edit.id) ?? refuse(`No participant ${edit.id}.`);

			for (const statement of text.statements) {
				const body = text.textOf(statement);

				const declares = statement.declares.some(
					(part) => part.kind === "column" && part.id === edit.id,
				);

				// Its activations and its end, and its links and properties, which alone would make it again.
				const names = namesOnly(body, edit.id);

				const row = statement.declares.find((part) => part.kind === "row");
				const read = row?.kind === "row" ? model.rows[row.nth] : undefined;
				const ends = read === undefined ? [] : endsOf(read);

				if (declares || names || ends.includes(edit.id)) {
					text.remove(statement);
				}
			}

			return `deleted participant ${said(column.alias ?? column.id)}`;
		}
	}
};

/** Whom a part of a sequence names: a participant itself, or a row's participants. */
const participantsOf = (model: SequenceModel, part: Part): ReadonlyArray<string> => {
	if (part.kind === "column") {
		return [part.id];
	}

	const row = part.kind === "row" ? model.rows[part.nth] : undefined;

	return row === undefined ? [] : endsOf(row);
};

/** A participant as the drawing shows it: its alias, else its id. */
const columnName = (model: SequenceModel, id: string): string =>
	model.columns.find((column) => column.id === id)?.alias ?? id;

/**
 * The participants a sequence's statements name, in the order Mermaid adds them: where each is first
 * named, by a `participant` line, a row, or a line of its own. `names` says whom each statement names,
 * by its text.
 */
const columnOrder = (
	source: string,
	names: (text: string) => ReadonlyArray<string>,
): Array<string> => {
	const order: Array<string> = [];

	for (const statement of cut(source, "sequence")) {
		for (const id of names(source.slice(statement.from, statement.to))) {
			if (!order.includes(id)) {
				order.push(id);
			}
		}
	}

	return order;
};

/**
 * A sequence edit, keeping the participants in their order (spec §4.3, ruling U6-R5). Mermaid
 * orders a participant no line declares by where a row first names it, so an edit that would change
 * which is named first declares, in their order, every participant no line before the first row
 * declares, before that row; and only then. A line that declares one further down moves up, so no
 * participant is declared twice. A participant made partway down (`create`) can't be declared
 * before its line, nor one a box further down declares outside it: where only such a one is out of
 * place, the edit is refused.
 */
export const patchSequence = (text: Text, edit: SequenceEdit): string => {
	const { model } = edit;
	const known = new Map<string, ReadonlyArray<string>>();

	for (const statement of text.statements) {
		const body = text.textOf(statement);
		const own = ownLineOf(body);

		known.set(body, [
			...statement.declares.flatMap((part) => participantsOf(model, part)),
			...(own === undefined ? [] : [own]),
		]);
	}

	const wrote = (line: string, names: ReadonlyArray<string>): string => {
		known.set(line.trimStart(), names);

		return line;
	};

	const says = editSequence(text, edit, wrote);

	if (edit.kind === "order-columns") {
		return says;
	}

	const orderOf = () =>
		columnOrder(applyChanges(text.source, text.changes()), (body) => known.get(body) ?? []);

	const order = orderOf();

	const expected = [
		...model.columns.map((column) => column.id).filter((id) => order.includes(id)),
		...order.filter((id) => !model.columns.some((column) => column.id === id)),
	];

	if (order.join("\n") === expected.join("\n")) {
		return says;
	}

	const first = statementsOf(text.map, { kind: "row", nth: 0 })[0];

	if (first === undefined) {
		return says;
	}

	// Who is declared before the first row already; who stays where a line further down makes them
	// (`create`) or puts them in a box; and the lines that declare the rest further down.
	const top = new Set<string>();
	const stays = new Map<string, string>();
	const below = new Map<string, Array<Statement>>();

	for (const statement of text.statements) {
		const column = statement.declares.find((part) => part.kind === "column");

		if (column?.kind !== "column") {
			continue;
		}

		const opener = statement.parent === null ? undefined : text.statements[statement.parent];

		if (created(text.textOf(statement))) {
			stays.set(column.id, "is made partway down");
		} else if (statement.from < first.from) {
			top.add(column.id);
		} else if (opener !== undefined && boxOpens(text.textOf(opener))) {
			stays.set(column.id, "is in a box partway down");
		} else {
			below.set(column.id, [...(below.get(column.id) ?? []), statement]);
		}
	}

	const indent = text.indentOf(first);
	const lines: Array<string> = [];

	for (const id of expected) {
		if (top.has(id) || stays.has(id)) {
			continue;
		}

		const declared = below.get(id) ?? [];

		// A participant's lines further down move up, in their order, rather than gain a second
		// above them: Mermaid shows the last line's name, which an edit to the first wouldn't change.
		for (const statement of declared) {
			text.remove(statement);
			lines.push(wrote(`${indent}${text.textOf(statement)}`, [id]));
		}

		if (declared.length === 0) {
			const column = model.columns.find((each) => each.id === id) ?? { id, kind: "participant" };

			lines.push(wrote(writeSequenceStatement({ kind: "column", column }, indent), [id]));
		}
	}

	text.before(first, lines.join(text.eol), { first: true });

	const fixed = orderOf();

	if (fixed.join("\n") !== expected.join("\n")) {
		const [moved, where] = [...stays].find(
			([id]) => fixed.indexOf(id) !== expected.indexOf(id),
		) ?? ["one", "is made partway down"];

		return refuse(
			`The edit would reorder the participants, and ${said(columnName(model, moved))} ${where}, where it must stay.`,
		);
	}

	return says;
};
