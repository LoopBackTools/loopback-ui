import type { Arrow, Box, Group } from "../model.ts";
import {
	applied,
	block,
	classListed,
	classNames,
	firstNamed,
	lineText,
	piecesClasses,
	reads,
	styleLineFor,
	writableId,
} from "./graph.ts";
import type { Declared, GraphWriter, Listed, Pieces } from "./graph.ts";
import { insideQuotes, quotedLabel, spanOf, splice } from "./text.ts";

/**
 * The state diagram writer: a state as `state "Name" as Id`, each further line `Id : line`; a
 * transition as `From --> To : label`, a start or an end as `[*]`; a composite state as a block. A
 * state's name is its first description, whichever statement gives it, so the first labelling
 * statement is the one an edit rewrites. Notes are statements of their own, which no edit touches.
 */

const TYPE = "stateDiagram";

const ID = String.raw`\[\*\]|\w+`;
const CLASSED = String.raw`(?::::[\w-]+)?`;

/** `state "Name" as Id`, then a block's `{`, or nothing. */
const ALIAS = /^\s*state\s+(?<name>"[^"]*")\s+as\s+(?<id>\w+)/d;

/** `state Id {`, a composite state with no name of its own. */
const COMPOSITE = /^\s*state\s+(?<id>\w+)\s*\{/d;

/** `Id : description`. */
const DESCRIBED = new RegExp(
	String.raw`^\s*(?<id>\w+)${CLASSED}\s*:(?!::)\s*(?<text>.*?)\s*$`,
	"ds",
);

/** `From --> To : label`. */
const TRANSITION = new RegExp(
	String.raw`^\s*(?<fromNode>(?<from>${ID})${CLASSED})\s*-->\s*(?<toNode>(?<to>${ID})${CLASSED})(?<tail>\s*:\s*(?<label>.*?))?\s*$`,
	"ds",
);

/** The outlines a state takes from `<<choice>>`, `<<fork>>` and `<<join>>`. */
const STEREOTYPES = new Set(["choice", "fork", "join"]);

/** A state's id, or `[*]` for a start or an end. */
const idOf = (id: string): string => (id === "[*]" ? id : writableId(id, TYPE));

const writeBox = (box: Box, indent: string): string => {
	const id = idOf(box.id);

	if (STEREOTYPES.has(box.shape)) {
		return `${indent}state ${id} <<${box.shape}>>`;
	}

	if (box.lines.length === 0 && box.name === box.id) {
		return `${indent}${id}`;
	}

	return [
		`${indent}state ${quotedLabel(box.name, TYPE)} as ${id}`,
		...box.lines.map((line) => `${indent}${id} : ${lineText(line, TYPE)}`),
	].join("\n");
};

const writeArrow = (arrow: Arrow): string =>
	`${idOf(arrow.from)} --> ${idOf(arrow.to)}${
		arrow.label === undefined ? "" : ` : ${lineText(arrow.label, TYPE)}`
	}`;

const writeGroup = (group: Group, inside: ReadonlyArray<string>, indent: string): string =>
	block(
		group.name === group.id
			? `state ${idOf(group.id)} {`
			: `state ${quotedLabel(group.name, TYPE)} as ${idOf(group.id)} {`,
		inside,
		"}",
		indent,
	);

/**
 * One statement for what it declares: a state as its id alone, or `state "Name" as Id` and a line
 * `Id : line` for each further description, or `state Id <<choice>>`; a transition as
 * `From --> To : label`; a composite state as `state "Name" as Id { … }`.
 */
export const writeStatement = (declared: Declared, indent: string): string => {
	switch (declared.kind) {
		case "box":
			return writeBox(declared.box, indent);
		case "arrow":
			return `${indent}${writeArrow(declared.arrow)}`;
		case "group":
			return writeGroup(declared.group, declared.inside ?? [], indent);
	}
};

/** A state named in a composite state's block. */
export const mention = (id: string): string => idOf(id);

export const labels = (text: string, id: string): boolean =>
	ALIAS.exec(text)?.groups?.["id"] === id || DESCRIBED.exec(text)?.groups?.["id"] === id;

/** A state's name is its first description: Mermaid draws the first statement's. */
export const labelledBy = "first";

/** A transition's two states, each with its `:::name`, and what is between them and after them. */
export const pieces = (text: string): Pieces | undefined => {
	const found = TRANSITION.exec(text);
	const from = found === null ? null : spanOf(found, "fromNode");
	const to = found === null ? null : spanOf(found, "toNode");

	if (found === null || from === null || to === null) {
		return undefined;
	}

	return {
		nodes: [
			{ id: found.groups?.["from"] ?? "", span: from },
			{ id: found.groups?.["to"] ?? "", span: to },
		],
		arrows: [
			{
				from: 0,
				to: 1,
				link: { from: from.to, to: to.from },
				tail: spanOf(found, "tail") ?? { from: to.to, to: to.to },
			},
		],
	};
};

/**
 * A state as a transition names it, as statements of its own: its id, and a `class` line for each
 * `:::name`, since Mermaid applies no `:::name` on a state named alone.
 */
export const alone = (node: string): ReadonlyArray<string> => {
	const id = /^[^:]+/.exec(node)?.[0] ?? node;

	return [id, ...classNames(node).map((name) => `class ${id} ${name}`)];
};

/** A state as a transition's end, or `[*]`. */
export const end = (id: string): string => idOf(id);

/** The state a `style` or `click` line, or a note, names, which goes with it. */
export const names = (text: string): string | undefined =>
	/^(?:style|click|note)\s/.test(text) ? firstNamed(text) : undefined;

/** The states a `class a,b hot` line lists. */
export const listed = (text: string): Listed | undefined => classListed(text);

/** A `style` line for box `id`, written for box `to`. */
export const styledFor = (text: string, id: string, to: string): string | undefined =>
	styleLineFor(text, id, end(to));

/** Every state line makes the state it names, but a composite's block takes none. */
export const applies = (_text: string, _met: boolean, inBlock: boolean): boolean => !inBlock;

/** The classes a transition gives a state with `:::name`, which Mermaid applies there. */
export const classesOf = (text: string, id: string): ReadonlyArray<string> =>
	piecesClasses(text, pieces(text), id);

/** A `class id name` line, which Mermaid applies at the top of the diagram. */
export const classed = (id: string, name: string): string => `class ${idOf(id)} ${name}`;

/**
 * A state's further description as a line of its own, `Id : line`: as `lineText` writes it, and a
 * line break refused, since it would end the statement.
 */
export const descriptionLine = (id: string, line: string): string =>
	`${idOf(id)} : ${lineText(line, TYPE)}`;

/** The name in a `state "…" as Id`, put in place inside its quotes. */
const renamed = (text: string, found: RegExpExecArray, name: string): string | null => {
	const given = spanOf(found, "name");

	if (given === null) {
		return null;
	}

	const inside = { from: given.from + 1, to: given.to - 1 };

	return reads(text.slice(inside.from, inside.to), name)
		? text
		: splice(text, [{ ...inside, text: insideQuotes(name, TYPE) }]);
};

/** The statement that names a state, with its name as `name`. */
const relabelBox = (text: string, id: string, name: string): string | null => {
	const alias = ALIAS.exec(text);

	if (alias !== null && alias.groups?.["id"] === id) {
		return renamed(text, alias, name);
	}

	const described = DESCRIBED.exec(text);
	const description = described === null ? null : spanOf(described, "text");

	if (described !== null && described.groups?.["id"] === id && description !== null) {
		return reads(text.slice(description.from, description.to), name)
			? text
			: splice(text, [{ ...description, text: lineText(name, TYPE) }]);
	}

	// A state named alone, as its own statement: it takes its name in Mermaid's `state "…" as` form.
	const alone = /^(\s*)(\w+)$/.exec(text);

	if (alone !== null && alone[2] === id) {
		return name === id
			? text
			: splice(text, [
					{
						from: (alone[1] ?? "").length,
						to: text.length,
						text: `state ${quotedLabel(name, TYPE)} as ${id}`,
					},
				]);
	}

	return null;
};

/** The transition a statement declares, where it is the arrow asked for. */
const transitionFor = (text: string, arrow: Arrow, index: number): RegExpExecArray | null => {
	const found = TRANSITION.exec(text);

	return found === null ||
		found.groups?.["from"] !== arrow.from ||
		found.groups["to"] !== arrow.to ||
		index !== 0
		? null
		: found;
};

const relabelArrow = (text: string, found: RegExpExecArray, label: string | undefined): string => {
	const tail = spanOf(found, "tail");
	const given = spanOf(found, "label");

	if (tail === null || given === null) {
		return label === undefined ? text : `${text} : ${lineText(label, TYPE)}`;
	}

	if (reads(text.slice(given.from, given.to), label)) {
		return text;
	}

	return label === undefined
		? splice(text, [{ from: tail.from, to: given.to, text: "" }])
		: splice(text, [{ ...given, text: lineText(label, TYPE) }]);
};

const relabelGroup = (text: string, group: Group): string | null => {
	const alias = ALIAS.exec(text);

	if (alias !== null && alias.groups?.["id"] === group.id) {
		return renamed(text, alias, group.name);
	}

	const composite = COMPOSITE.exec(text);
	const id = composite === null ? null : spanOf(composite, "id");

	if (composite === null || composite.groups?.["id"] !== group.id || id === null) {
		return null;
	}

	return group.name === group.id
		? text
		: splice(text, [{ from: id.from, to: id.from, text: `${quotedLabel(group.name, TYPE)} as ` }]);
};

/**
 * An edit to a statement the source has, changing only the spans it edits: a state's name (in its
 * `state "…" as`, its first description, or its lone mention), a transition's label, a composite
 * state's name. A state's further descriptions are statements of their own, and a transition has
 * one line and one head: an edit of either is null here.
 */
export const editStatement = (text: string, was: Declared, now: Declared): string | null => {
	if (was.kind === "box" && now.kind === "box") {
		const { box: before } = was;
		const { box: after } = now;

		if (
			before.id !== after.id ||
			before.shape !== after.shape ||
			before.group !== after.group ||
			before.lines.join("\n") !== after.lines.join("\n")
		) {
			return null;
		}

		return before.name === after.name ? text : relabelBox(text, after.id, after.name);
	}

	if (was.kind === "arrow" && now.kind === "arrow") {
		const { arrow: before } = was;
		const { arrow: after } = now;
		const found = transitionFor(text, before, was.index ?? 0);

		if (
			found === null ||
			before.from !== after.from ||
			before.to !== after.to ||
			before.kind !== after.kind ||
			before.stroke !== after.stroke
		) {
			return null;
		}

		return applied(text, [
			(statement) =>
				before.label === after.label ? statement : relabelArrow(statement, found, after.label),
		]);
	}

	if (was.kind === "group" && now.kind === "group") {
		if (was.group.id !== now.group.id || was.group.parent !== now.group.parent) {
			return null;
		}

		return was.group.name === now.group.name ? text : relabelGroup(text, now.group);
	}

	return null;
};

/** The state diagram writer, as one object. */
export const stateWriter: GraphWriter = {
	writeStatement,
	editStatement,
	mention,
	labels,
	labelledBy,
	pieces,
	alone,
	end,
	names,
	listed,
	styledFor,
	applies,
	classesOf,
	classed,
};
