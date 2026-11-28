import type { Arrow, Box, Group } from "../model.ts";

/**
 * What a box-and-arrow statement declares, as the model holds it: what a graph writer prints one
 * statement for. A group's `inside` is what its block holds, each a statement as a writer prints it
 * at no indent (`writeStatement(declared, "")`, or a writer's `mention` of a box); the writer
 * indents it one step in. A type whose groups are no block (architecture) prints none of it.
 */
export type Declared =
	| { readonly kind: "box"; readonly box: Box }
	| { readonly kind: "arrow"; readonly arrow: Arrow }
	| { readonly kind: "group"; readonly group: Group; readonly inside?: ReadonlyArray<string> };

/**
 * One of the arrows a statement declares: its two ends, and which of the arrows between them it is
 * in this statement, counted from 0 (one statement seldom holds two between the same ends).
 */
export interface ArrowIn {
	readonly from: string;
	readonly to: string;
	readonly index?: number;
}

/**
 * What each graph writer does (`write/flow.ts`, `class.ts`, `state.ts`, `er.ts`, `architecture.ts`,
 * `c4.ts`). `writeStatement` prints a whole statement, for a part that is new. Every other function
 * edits a statement the source already has, and changes only the span it edits: the label, or the
 * line and heads of an arrow. The rest of the statement stays as the agent wrote it, byte for byte,
 * whatever the model holds of it (a class's generics, a `:::name`, a c4 relation's technology).
 * Each answers `undefined` where the statement holds no such span, or where changing it would
 * change another part too (one label shared by an `&` list's arrows). An edit that changes nothing
 * gives the statement back as it is.
 *
 * A statement's text is `source.slice(from, to)` of a statement-map entry: from its first character
 * to its last. What `writeStatement` prints starts the same way, its first line unindented and each
 * further line beginning with `indent`.
 */
export interface GraphWriter {
	readonly writeStatement: (declared: Declared, indent: string) => string;
	/** A line that names a box in a group's block, where the type's groups are blocks that name their boxes. */
	readonly mention: (id: string) => string | undefined;
	/**
	 * Whether the statement gives box `id` its label. Where several do, Mermaid draws the label of
	 * the `labelledBy` one: the first, or the last.
	 */
	readonly labels: (text: string, id: string) => boolean;
	readonly labelledBy: "first" | "last";
	/**
	 * The statement with the box's label (its name, and its second line where its type has one)
	 * where the statement gives one, or added at its first mention where the type lets a mention
	 * hold one.
	 */
	readonly relabelBox: (text: string, box: Box) => string | undefined;
	/** The statement with one arrow's label changed, added, or taken away (`undefined`). */
	readonly relabelArrow: (
		text: string,
		arrow: ArrowIn,
		label: string | undefined,
	) => string | undefined;
	/** The statement that opens or declares a group, with the group's name changed. */
	readonly relabelGroup: (text: string, group: Group) => string | undefined;
	/** The statement with one arrow's line and heads changed to `to`'s stroke and kind, its label kept. */
	readonly restroke: (text: string, arrow: ArrowIn, to: Arrow) => string | undefined;
}

/** The indent of a block's contents, one step in from its opening line's: a tab, or two spaces. */
const inner = (indent: string): string => `${indent}${indent.startsWith("\t") ? "\t" : "  "}`;

/** A block: its opening line, what it holds a step in, and its closing line at `indent`. */
export const block = (
	open: string,
	inside: ReadonlyArray<string>,
	close: string,
	indent: string,
): string =>
	[
		open,
		...inside.flatMap((statement) =>
			statement.split("\n").map((line) => `${inner(indent)}${line}`),
		),
		`${indent}${close}`,
	].join("\n");

/**
 * Mermaid reads an entity (`#quot;`, `#58;`) as a placeholder of its own (`ﬂ°quot¶ß`, `ﬂ°°58¶ß`),
 * which the model keeps; it is written back as the source spells it.
 */
export const spelled = (text: string): string =>
	text.replaceAll(/ﬂ°°(\d+)¶ß/g, "#$1;").replaceAll(/ﬂ°(\w+)¶ß/g, "#$1;");

/** Text as Mermaid reads it: each entity as its placeholder, as the model holds it. */
export const encoded = (text: string): string =>
	text.replaceAll(/#(\w+);/g, (_, entity: string) =>
		/^\+?\d+$/.test(entity) ? `ﬂ°°${entity}¶ß` : `ﬂ°${entity}¶ß`,
	);

/** Text for inside a `"…"`: a `"` in it is written `#quot;`, which Mermaid reads as an entity. */
export const inQuotes = (text: string): string => spelled(text).replaceAll('"', "#quot;");

/** Text in `"…"`. */
export const quoted = (text: string): string => `"${inQuotes(text)}"`;

/** A line break in a label, however the source spells it: Mermaid reads each as `<br>`. */
export const BREAK = /<br\s*\/?>/gi;

/** A box's label as one text: its name, and after a line break, its second line. */
export const labelOf = (box: Box): string =>
	box.second === undefined ? box.name : `${box.name}<br>${box.second}`;

/** Whether a label, as read from the source, reads as the box's name and second line. */
export const readsAs = (read: string, box: Box): boolean => {
	const [name = "", ...rest] = read.split(BREAK);

	return name === box.name && (rest.length === 0 ? undefined : rest.join("<br>")) === box.second;
};

/** A span of a statement's text, from its first character to the one after its last. */
export interface Span {
	readonly from: number;
	readonly to: number;
}

/** Where a regular expression's group matched, for one run with the `d` flag. */
export const spanOf = (match: RegExpExecArray, group: number): Span | undefined => {
	const found = match.indices?.[group];

	return found === undefined ? undefined : { from: found[0], to: found[1] };
};

/** The text with one span put in place of what it held. */
export const replaced = (text: string, span: Span, put: string): string =>
	`${text.slice(0, span.from)}${put}${text.slice(span.to)}`;

/** The end of a `"…"` string that starts at `from`, past its closing quote; or -1 with none. */
export const quoteEnd = (text: string, from: number): number => {
	const closing = text.indexOf('"', from + 1);

	return closing === -1 ? -1 : closing + 1;
};
