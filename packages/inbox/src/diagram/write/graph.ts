import type { Arrow, Box, Group } from "../model.ts";
import { decodedSource } from "../read/db.ts";
import { entities, Unwritable } from "./text.ts";
import type { Span } from "./text.ts";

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

/** A place in a statement where a box is named: its id, and its whole text there. */
export interface NodePiece {
	readonly id: string;
	/** The box's text where it is named: its id, and its outline, label, `:::name` and `@{…}` there. */
	readonly span: Span;
}

/** An arrow a statement draws, as the source writes it. */
export interface ArrowPiece {
	/** Its two ends, by their place in `Pieces.nodes`. */
	readonly from: number;
	readonly to: number;
	/** What is written between its two ends, spaces and all: its line, its heads, its label, its edge id. */
	readonly link: Span;
	/** What follows its second end that is its own: a relation's `: label`. Empty where nothing does. */
	readonly tail: Span;
	/** An edge id the link gives, where it gives this arrow one (`e1@-->`), and the span of `e1@` in it. */
	readonly id?: { readonly name: string; readonly span: Span };
	/** The span of an edge id the link gives another of its arrows, which this one's own text leaves out. */
	readonly otherId?: Span;
}

/**
 * Where a statement names each box and draws each arrow, as the source writes them: what a patch
 * reprints a kept box or arrow from (spec §4.4), so its outline, its classes, its properties, its
 * edge id and its length stay as written. Arrows are in the order Mermaid reads them.
 */
export interface Pieces {
	readonly nodes: ReadonlyArray<NodePiece>;
	readonly arrows: ReadonlyArray<ArrowPiece>;
}

/**
 * A box-and-arrow family's writers: `writeStatement` and `editStatement` under `text.ts`'s contract,
 * and what only graphs need:
 * - `mention(id)`: a line that names a box in a group's block, where the type's groups are blocks
 *   that name their boxes;
 * - `labels(text, id)`: whether the statement gives box `id` its label. Where several do, Mermaid
 *   draws the `labelledBy` one's: the first, or the last;
 * - `pieces(text)`: where the statement names each box and draws each arrow, or undefined for a
 *   statement that is neither;
 * - `alone(node)`: a box's text, as `pieces` finds it, written as statements of its own
 *   (`b[B]:::hot`, `class Gen~T~`; a state's `:::name` as a `class` line, which Mermaid applies);
 * - `end(id)`: a box as an arrow's end names it;
 * - `names(text)`: the box a statement names without declaring it, and which goes with it (its
 *   `style`, its `click`, a note on it, a c4 element's `UpdateElementStyle`);
 * - `listed(text)`: the ids a `class a,b hot` statement lists, and their span, of which a deleted
 *   box's id goes, and beside which a copy's goes;
 * - `styledFor(text, id, to)`: a line that styles box `id` (`style a …`, `UpdateElementStyle(a, …)`),
 *   written for box `to`, so a copy is styled as the box is; undefined for any other line;
 * - `applies(text, met, inBlock)`: whether a styling line (a class list, a style line) gives the
 *   box it names its class or style, where Mermaid has `met` the box before it, and the line is
 *   in a block or not. Mermaid passes over a box it hasn't met, but for the lines that make one
 *   (a flowchart's `style`, a state's every line); a state's composite takes none;
 * - `classesOf(text, id)`: the classes a statement gives box `id` with `:::name` where Mermaid
 *   applies them (a flowchart's are in the box's own text, which a copy writes whole);
 * - `classed(id, name)`: a line that gives box `id` the class `name`, or undefined.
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
	readonly pieces: (text: string) => Pieces | undefined;
	readonly alone: (node: string) => ReadonlyArray<string>;
	readonly end: (id: string) => string;
	readonly names: (text: string) => string | undefined;
	readonly listed: (text: string) => Listed | undefined;
	readonly styledFor: (text: string, id: string, to: string) => string | undefined;
	readonly applies: (text: string, met: boolean, inBlock: boolean) => boolean;
	readonly classesOf: (text: string, id: string) => ReadonlyArray<string>;
	readonly classed: (id: string, name: string) => string | undefined;
}

/**
 * The ids a statement lists (`class a,b hot`), each as written, the span of the list, and what
 * separates them there (`,`, or `, ` as a state's docs write it), which an edit of it keeps.
 */
export interface Listed {
	readonly ids: ReadonlyArray<string>;
	readonly span: Span;
	readonly separator: string;
}

/** A list's ids and separator, from its text. */
export const listOf = (written: string, span: Span): Listed => ({
	ids: written.split(",").map((each) => each.trim()),
	span,
	separator: /,\s/.test(written) ? ", " : ",",
});

/** The ids a `class a,b hot` (or `class a, b hot`) statement lists, as flowcharts, state and er diagrams write it. */
export const classListed = (text: string): Listed | undefined => {
	const found = /^(class\s+)([^\s,]+(?:\s*,\s*[^\s,]+)*)(\s+\S+)/d.exec(text);
	const span = found?.indices?.[2];

	return found === null || span === undefined
		? undefined
		: listOf(found[2] ?? "", { from: span[0], to: span[1] });
};

/** The class names a box's text gives it with `:::name`. */
export const classNames = (node: string): Array<string> =>
	[...node.matchAll(/:::([\w-]+)/g)].flatMap((found) => (found[1] === undefined ? [] : [found[1]]));

/** The classes the nodes of a statement's `pieces` named `id` give it with `:::name`. */
export const piecesClasses = (
	text: string,
	pieces: Pieces | undefined,
	id: string,
): Array<string> =>
	(pieces?.nodes ?? []).flatMap((node) =>
		node.id === id ? classNames(text.slice(node.span.from, node.span.to)) : [],
	);

/**
 * The box a naming statement names (`style a`, `click a`, `note for A`, `note right of A`): after a
 * note's place, or else its first word after the keyword.
 */
export const firstNamed = (text: string): string | undefined =>
	/^note\s+(?:for|(?:left|right)\s+of|over)\s+([^\s:"]+)/i.exec(text)?.[1] ??
	/^\w+\s+([^\s]+)/.exec(text)?.[1];

/**
 * Whether a statement is a line of a box's own, `Id : line`: a class's member, a state's further
 * description.
 */
export const ownLine = (text: string, id: string): boolean =>
	text.startsWith(id) && /^\s*:(?!::)/.test(text.slice(id.length));

/** A `style a …` line for box `id`, written for box `to` (its id as `end` writes it). */
export const styleLineFor = (text: string, id: string, to: string): string | undefined => {
	const found = /^(style\s+)(\S+)/.exec(text);

	return found === null || found[2] !== id
		? undefined
		: `${found[1] ?? ""}${to}${text.slice(found[0].length)}`;
};

/** Whether a statement sets its block's direction (`direction TB`), which goes with the block. */
export const isDirection = (text: string): boolean => /^direction\s/.test(text);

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
