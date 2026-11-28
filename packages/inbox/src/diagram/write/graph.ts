import type { Arrow, Box, Group } from "../model.ts";
import { decodedSource } from "../read/db.ts";
import { entities, Unwritable } from "./text.ts";

/**
 * What only the box-and-arrow writers share (`write/flow.ts`, `class.ts`, `state.ts`, `er.ts`,
 * `architecture.ts`, `c4.ts`); what every family shares, and the writers' contract, is `text.ts`.
 */

/**
 * What a box-and-arrow statement declares, as the model holds it. An arrow's `index` says which of
 * the statement's arrows between its two ends it is, counted from 0 (one statement seldom holds
 * two). A group's `inside` is what its block holds, each a statement as a writer prints it at no
 * indent; the writer indents it one step in. A type whose groups are no block (architecture)
 * prints none of it.
 */
export type Declared =
	| { readonly kind: "box"; readonly box: Box }
	| { readonly kind: "arrow"; readonly arrow: Arrow; readonly index?: number }
	| { readonly kind: "group"; readonly group: Group; readonly inside?: ReadonlyArray<string> };

/**
 * A box-and-arrow family's writers: `writeStatement` and `editStatement` under `text.ts`'s contract,
 * and what only graphs need:
 * - `mention(id)`: a line that names a box in a group's block, where the type's groups are blocks
 *   that name their boxes;
 * - `labels(text, id)`: whether the statement gives box `id` its label. Where several do, Mermaid
 *   draws the `labelledBy` one's: the first, or the last.
 *
 * `editStatement` changes the spans a statement has for what changed: a box's label (its name, and
 * its second line where its type has one), a c4 element's technology, an architecture service's
 * icon and group; an arrow's label, its line and heads (keeping its length), an architecture edge's
 * sides; a group's name, an architecture group's parent. A box's label goes on its first mention
 * where the statement gives it none and a mention can hold one (`a` to `a["X"]`). Anything else that
 * changed (an id, an end, a class's members, a box's group in a block) has no span here: null.
 */
export interface GraphWriter {
	readonly writeStatement: (declared: Declared, indent: string) => string;
	readonly editStatement: (text: string, was: Declared, now: Declared) => string | null;
	readonly mention: (id: string) => string | undefined;
	readonly labels: (text: string, id: string) => boolean;
	readonly labelledBy: "first" | "last";
}

/** The indent of a block's contents, one step in from its opening line's: a tab, or two spaces. */
const inner = (indent: string): string => `${indent}${indent.startsWith("\t") ? "\t" : "  "}`;

/** A block at `indent`: its opening line, what it holds a step in, and its closing line. */
export const block = (
	open: string,
	inside: ReadonlyArray<string>,
	close: string,
	indent: string,
): string =>
	[
		`${indent}${open}`,
		...inside.flatMap((statement) =>
			statement.split("\n").map((line) => `${inner(indent)}${line}`),
		),
		`${indent}${close}`,
	].join("\n");

/** A line break in a label, however the source spells it: Mermaid reads each as `<br>`. */
export const BREAK = /<br\s*\/?>/gi;

/** A box's label as one text: its name, and after a line break, its second line. */
export const labelOf = (box: Box): string =>
	box.second === undefined ? box.name : `${box.name}<br>${box.second}`;

/** Whether a label as the source writes it reads as the box's name and second line. */
export const readsAs = (written: string, box: Box): boolean => {
	const [name = "", ...rest] = decodedSource(written).split(BREAK);

	return name === box.name && (rest.length === 0 ? undefined : rest.join("<br>")) === box.second;
};

/** Whether text as the source writes it reads as `text`, Mermaid's entities decoded. */
export const reads = (written: string, text: string | undefined): boolean =>
	(written === "" ? undefined : decodedSource(written)) === text;

/**
 * Text Mermaid reads to the end of the line (a state's description, a transition's or a class
 * relation's label), where `;` ends a statement: as `text.ts`'s `entities` writes it, and a line
 * break refused, since it would end the statement.
 */
export const lineText = (text: string, type: string): string => {
	if (/[\r\n]/.test(text)) {
		throw new Unwritable(
			`A ${type} label can't hold a line break (${JSON.stringify(text)}): it runs to the line's end.`,
		);
	}

	return entities(text);
};

/**
 * Each id Mermaid 12.3.0 refuses as a box's id, or as an arrow's end, by type: a keyword of its
 * grammar. A slug for a new box (spec §4.3) must not be one of them.
 */
export const RESERVED_IDS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
	[
		"flowchart",
		new Set([
			"end",
			"graph",
			"flowchart",
			"subgraph",
			"style",
			"class",
			"classDef",
			"linkStyle",
			"interpolate",
		]),
	],
	["stateDiagram", new Set(["note", "class", "classDef", "style", "click", "scale"])],
	[
		"classDiagram",
		new Set([
			"class",
			"namespace",
			"note",
			"classDef",
			"style",
			"click",
			"link",
			"callback",
			"cssClass",
		]),
	],
	["er", new Set(["to", "one", "many", "style", "classDef", "class", "end"])],
	["architecture", new Set(["service", "group", "junction", "in"])],
]);

/** An id as it may be written, or `Unwritable` where the type's grammar takes it for a keyword. */
export const writableId = (id: string, type: string): string => {
	if (RESERVED_IDS.get(type)?.has(id) === true) {
		throw new Unwritable(
			`A ${type} id can't be ${JSON.stringify(id)}: Mermaid reads it as a keyword of the diagram.`,
		);
	}

	return id;
};

/** The arrow a declaration names in its statement: which of those between its ends. */
export const indexOf = (declared: Declared): number =>
	declared.kind === "arrow" ? (declared.index ?? 0) : 0;

/** An edit's changes, each a function of the statement as the last one left it; null where one has no span. */
export const applied = (
	text: string,
	edits: ReadonlyArray<(statement: string) => string | null>,
): string | null =>
	edits.reduce<string | null>((made, edit) => (made === null ? null : edit(made)), text);
