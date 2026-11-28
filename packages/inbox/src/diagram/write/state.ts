import type { Arrow, Box, Group } from "../model.ts";
import { block, encoded, inQuotes, quoted, replaced, spanOf, spelled } from "./graph.ts";
import type { ArrowIn, Declared, GraphWriter } from "./graph.ts";

/**
 * The state diagram writer: a state as `state "Name" as Id`, each further line `Id : line`; a
 * transition as `From --> To : label`, a start or an end as `[*]`; a composite state as a block. A
 * state's name is its first description, whichever statement gives it, so the first labelling
 * statement is the one an edit rewrites. Notes are statements of their own, which no edit touches.
 */

const ID = String.raw`(\[\*\]|\w+)`;
const CLASSED = String.raw`(?::::[\w-]+)?`;

/** `state "Name" as Id`, then a block's `{`, or nothing. */
const ALIAS = /^state\s+("[^"]*")\s+as\s+(\w+)/d;

/** `state Id {`, a composite state with no name of its own. */
const COMPOSITE = /^state\s+(\w+)(\s*\{)/d;

/** `Id : description`. */
const DESCRIBED = new RegExp(String.raw`^(\w+)${CLASSED}\s*:(?!::)\s*(.*?)\s*$`, "ds");

/** `From --> To : label`. */
const TRANSITION = new RegExp(
	String.raw`^${ID}${CLASSED}\s*-->\s*${ID}${CLASSED}(\s*:\s*(.*?))?\s*$`,
	"ds",
);

/** The outlines a state takes from `<<choice>>`, `<<fork>>` and `<<join>>`. */
const STEREOTYPES = new Set(["choice", "fork", "join"]);

const writeBox = (box: Box, indent: string): string => {
	if (STEREOTYPES.has(box.shape)) {
		return `state ${box.id} <<${box.shape}>>`;
	}

	if (box.lines.length === 0 && box.name === box.id) {
		return box.id;
	}

	return [
		`state ${quoted(box.name)} as ${box.id}`,
		...box.lines.map((line) => `${indent}${box.id} : ${spelled(line)}`),
	].join("\n");
};

const writeArrow = (arrow: Arrow): string =>
	`${arrow.from} --> ${arrow.to}${arrow.label === undefined ? "" : ` : ${spelled(arrow.label)}`}`;

const writeGroup = (group: Group, inside: ReadonlyArray<string>, indent: string): string =>
	block(
		group.name === group.id
			? `state ${group.id} {`
			: `state ${quoted(group.name)} as ${group.id} {`,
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
			return writeArrow(declared.arrow);
		case "group":
			return writeGroup(declared.group, declared.inside ?? [], indent);
	}
};

/** A state named in a composite state's block. */
export const mention = (id: string): string => id;

export const labels = (text: string, id: string): boolean =>
	ALIAS.exec(text)?.[2] === id || DESCRIBED.exec(text)?.[1] === id;

/** A state's name is its first description: Mermaid draws the first statement's. */
export const labelledBy = "first";

export const relabelBox = (text: string, box: Box): string | undefined => {
	const alias = ALIAS.exec(text);
	const given = alias === null ? undefined : spanOf(alias, 1);

	if (alias !== null && alias[2] === box.id && given !== undefined) {
		const inside = { from: given.from + 1, to: given.to - 1 };

		return encoded(text.slice(inside.from, inside.to)) === box.name
			? text
			: replaced(text, inside, inQuotes(box.name));
	}

	const described = DESCRIBED.exec(text);
	const description = described === null ? undefined : spanOf(described, 2);

	if (described !== null && described[1] === box.id && description !== undefined) {
		return encoded(text.slice(description.from, description.to)) === box.name
			? text
			: replaced(text, description, spelled(box.name));
	}

	// A state named alone, as its own statement: it takes its name in Mermaid's `state "…" as` form.
	if (text === box.id) {
		return box.name === box.id ? text : `state ${quoted(box.name)} as ${box.id}`;
	}

	return undefined;
};

/** The transition a statement declares, where it is the arrow asked for. */
const transitionFor = (text: string, arrow: ArrowIn): RegExpExecArray | undefined => {
	const found = TRANSITION.exec(text);

	return found === null ||
		found[1] !== arrow.from ||
		found[2] !== arrow.to ||
		(arrow.index ?? 0) !== 0
		? undefined
		: found;
};

export const relabelArrow = (
	text: string,
	arrow: ArrowIn,
	label: string | undefined,
): string | undefined => {
	const found = transitionFor(text, arrow);

	if (found === undefined) {
		return undefined;
	}

	const part = spanOf(found, 3);
	const given = spanOf(found, 4);

	if (part === undefined || given === undefined) {
		return label === undefined ? text : `${text} : ${spelled(label)}`;
	}

	if (encoded(text.slice(given.from, given.to)) === label) {
		return text;
	}

	return label === undefined
		? replaced(text, { from: part.from, to: text.length }, "")
		: replaced(text, given, spelled(label));
};

export const relabelGroup = (text: string, group: Group): string | undefined => {
	const alias = ALIAS.exec(text);
	const given = alias === null ? undefined : spanOf(alias, 1);

	if (alias !== null && alias[2] === group.id && given !== undefined) {
		const inside = { from: given.from + 1, to: given.to - 1 };

		return encoded(text.slice(inside.from, inside.to)) === group.name
			? text
			: replaced(text, inside, inQuotes(group.name));
	}

	const composite = COMPOSITE.exec(text);
	const id = composite === null ? undefined : spanOf(composite, 1);

	if (composite === null || composite[1] !== group.id || id === undefined) {
		return undefined;
	}

	return group.name === group.id
		? text
		: replaced(text, { from: id.from, to: id.from }, `${quoted(group.name)} as `);
};

/** A transition has one line and one head, so there is no other to change it to. */
export const restroke = (text: string, arrow: ArrowIn, to: Arrow): string | undefined =>
	transitionFor(text, arrow) !== undefined && to.kind === "transition" && to.stroke === "normal"
		? text
		: undefined;

/** The state diagram writer, as one object. */
export const stateWriter: GraphWriter = {
	writeStatement,
	mention,
	labels,
	labelledBy,
	relabelBox,
	relabelArrow,
	relabelGroup,
	restroke,
};
