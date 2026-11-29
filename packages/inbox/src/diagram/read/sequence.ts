import { Predicate, Schema } from "effect";
import type { Types } from "effect";
import type { SequenceModel, SequenceRow } from "../model.ts";
import { ask, decoded, Maybe } from "./db.ts";
import type { Db } from "./db.ts";

/**
 * Each message's arrow as the source writes it, by the number Mermaid gives its line type
 * (`LINETYPE` in Mermaid's sequence db), each found by parsing it.
 */
const ARROWS = new Map<number, string>([
	[0, "->>"],
	[1, "-->>"],
	[3, "-x"],
	[4, "--x"],
	[5, "->"],
	[6, "-->"],
	[24, "-)"],
	[25, "--)"],
	[33, "<<->>"],
	[34, "<<-->>"],
	[41, "-|\\"],
	[42, "-|/"],
	[43, String.raw`-\\`],
	[44, "-//"],
	[45, "/|-"],
	[46, String.raw`\|-`],
	[47, "//-"],
	[48, String.raw`\\-`],
	[51, "--|\\"],
	[52, "--|/"],
	[53, String.raw`--\\`],
	[54, "--//"],
	[55, "/|--"],
	[56, String.raw`\|--`],
	[57, "//--"],
	[58, String.raw`\\--`],
]);

/** A note's line type, and where it sits, by Mermaid's number for its placement. */
const NOTE = 2;
const PLACEMENTS = ["left of", "right of", "over"];

/** Each block's opening line type, by the keyword that opens it. */
const OPENS = new Map<number, string>([
	[10, "loop"],
	[12, "alt"],
	[15, "opt"],
	[19, "par"],
	[22, "rect"],
	[27, "critical"],
	[30, "break"],
	[32, "par_over"],
]);

/** `else`, `and` and `option`, which divide the block they are in. */
const DIVIDERS = new Set([13, 20, 28]);

/** Each block's `end`. */
const CLOSES = new Set([11, 14, 16, 21, 23, 29, 31]);

/**
 * What the db lists that is no row of its own: activations (`activate`, and those a `+` or `-` on
 * a message adds), `autonumber`, and the ends Mermaid adds for a message's central connection.
 */
export const UNLISTED = new Set([17, 18, 26, 59, 60]);

/** A message's central connection (`()`), before its arrow, after it, or both. */
const BEFORE = new Set([60, 61]);
const AFTER = new Set([59, 61]);

const Messages = Schema.Array(
	Schema.Struct({
		from: Maybe(Schema.String),
		to: Maybe(Schema.String),
		// Text on every row but `autonumber`'s, which keeps its settings here.
		message: Schema.Union([Schema.String, Schema.Struct({ visible: Schema.Boolean })]),
		type: Schema.Number,
		placement: Maybe(Schema.Number),
		centralConnection: Maybe(Schema.Number),
	}),
);

const Actors = Schema.ReadonlyMap(
	Schema.String,
	Schema.Struct({ description: Maybe(Schema.String), type: Schema.String }),
);

const Boxes = Schema.Array(
	Schema.Struct({ name: Maybe(Schema.String), actorKeys: Schema.Array(Schema.String) }),
);

type Message = (typeof Messages)["Type"][number];

/**
 * A line break in a row's text or an alias, however the source spells it (`<br>`, `<br/>`,
 * `<br />`): Mermaid keeps it as written, and draws each as a line break.
 */
const BREAK = /<br\s*\/?>/gi;

/**
 * Text as the person sees it: each line break as one, and its entities as their characters (after,
 * since an entity's `<`, as `#60;`, is drawn as itself).
 */
const shown = (text: string): string => decoded(text.replaceAll(BREAK, "\n"));

/** What a row says: its message, note or block text. */
const textOf = (message: Message): string => {
	if (!Predicate.isString(message.message)) {
		throw new Error(`Mermaid listed a row of line type ${message.type} with no text.`);
	}

	return shown(message.message);
};

/** A message's or a note's participant, which every one names. */
const needed = (name: string | null | undefined, message: Message): string => {
	if (name === undefined || name === null) {
		throw new Error(`Mermaid listed a row of line type ${message.type} with no participant.`);
	}

	return name;
};

/** A sequence diagram's model: its columns in order, every row in source order, and its boxes. */
export const readSequence = (db: Db): SequenceModel => {
	const actors = ask(db, "getActors", Actors);
	const open: Array<string> = [];

	// The block a divider or an `end` belongs to: the innermost one open.
	const current = (message: Message): string => {
		const block = open.at(-1);

		if (block === undefined) {
			throw new Error(`Mermaid listed a row of line type ${message.type} outside any block.`);
		}

		return block;
	};

	const rows = ask(db, "getMessages", Messages).flatMap((message): Array<SequenceRow> => {
		const arrow = ARROWS.get(message.type);
		const block = OPENS.get(message.type);

		if (arrow !== undefined) {
			const central = message.centralConnection ?? 0;

			return [
				{
					kind: "message",
					from: needed(message.from, message),
					to: needed(message.to, message),
					text: textOf(message),
					arrow: `${BEFORE.has(central) ? "()" : ""}${arrow}${AFTER.has(central) ? "()" : ""}`,
				},
			];
		}

		if (message.type === NOTE) {
			const from = needed(message.from, message);
			const to = needed(message.to, message);
			const placement = PLACEMENTS[message.placement ?? -1];

			if (placement === undefined) {
				throw new Error(`Mermaid placed a note at ${message.placement}, which has no name here.`);
			}

			return [
				{ kind: "note", over: from === to ? [from] : [from, to], placement, text: textOf(message) },
			];
		}

		if (block !== undefined) {
			open.push(block);

			return [{ kind: "open", block, text: textOf(message) }];
		}

		if (DIVIDERS.has(message.type)) {
			return [{ kind: "divider", block: current(message), text: textOf(message) }];
		}

		if (CLOSES.has(message.type)) {
			const closed = current(message);

			open.pop();

			return [{ kind: "close", block: closed }];
		}

		if (UNLISTED.has(message.type)) {
			return [];
		}

		throw new Error(`Mermaid listed a row of line type ${message.type}, which has no reader.`);
	});

	return {
		family: "sequence",
		columns: ask(db, "getActorKeys", Schema.Array(Schema.String)).map((id) => {
			const actor = actors.get(id);

			if (actor === undefined) {
				throw new Error(`Mermaid named the participant ${id} and kept nothing of it.`);
			}

			const column: Types.Mutable<SequenceModel["columns"][number]> = {
				id,
				kind: decoded(actor.type),
			};

			if (
				actor.description !== undefined &&
				actor.description !== null &&
				actor.description !== id
			) {
				column.alias = shown(actor.description);
			}

			return column;
		}),
		rows,
		boxes: ask(db, "getBoxes", Boxes).map((box) => ({
			name: decoded(box.name ?? ""),
			columns: box.actorKeys,
		})),
	};
};
