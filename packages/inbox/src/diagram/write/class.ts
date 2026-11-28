import type { Arrow, Box, Group } from "../model.ts";
import { block, encoded, inQuotes, labelOf, quoted, replaced, spanOf, spelled } from "./graph.ts";
import type { ArrowIn, Declared, GraphWriter } from "./graph.ts";

/**
 * The class diagram writer: a class as `class Id["Label"] { … }` with its annotation and members, a
 * relation as `From <kind> To : label`, a namespace as a block. An edit to a statement the source
 * has replaces the label or the relation only, so a class's generics (`Gen~T~`), its `:::name` and
 * its notes stay as written.
 */

/** A class's name as the source may write it: plain, or in backticks. */
const ID = String.raw`(\`[^\`]+\`|\w+)(~[^~\s]*~)?`;

/** `class Id~T~["Label"]`, then a `:::name` or a block's `{`. */
const CLASS = new RegExp(String.raw`^class\s+${ID}(\[\s*("[^"]*")\s*\])?`, "d");

const CARDINALITY = String.raw`"[^"]*"`;
const RELATION_TOKEN = String.raw`(?:<\||\*|o|<|\(\))?(?:--|\.\.)(?:\|>|\*|o|>|\(\))?`;

/** `From "1" ..> "*" To : label`, each end with its generics. */
const RELATION = new RegExp(
	String.raw`^${ID}\s*((?:${CARDINALITY}\s*)?${RELATION_TOKEN}(?:\s*${CARDINALITY})?)\s*${ID}(\s*:\s*(.*?))?\s*$`,
	"ds",
);

const named = (written: string | undefined): string => (written ?? "").replace(/^`(.*)`$/s, "$1");

const idOf = (id: string): string => (/^\w+$/.test(id) ? id : `\`${id}\``);

/** A relation's label: Mermaid reads it to the line's end, quotes and all, and refuses a `:` in it. */
const relationLabel = (label: string): string => spelled(label).replaceAll(":", "#58;");

const writeBox = (box: Box, indent: string): string => {
	if (box.shape !== "classBox") {
		throw new Error(
			`${box.id} is a lollipop's interface, which its relation declares (\`A --() ${box.id}\`).`,
		);
	}

	const label = labelOf(box);
	const head = `class ${idOf(box.id)}${label === box.id ? "" : `[${quoted(label)}]`}`;
	const body = [...(box.kind === undefined ? [] : [`<<${box.kind}>>`]), ...box.lines];

	return body.length === 0 ? head : block(`${head} {`, body, "}", indent);
};

const writeArrow = (arrow: Arrow): string =>
	`${idOf(arrow.from)} ${arrow.kind} ${idOf(arrow.to)}${
		arrow.label === undefined ? "" : ` : ${relationLabel(arrow.label)}`
	}`;

/**
 * One statement for what it declares: a class as `class Id["Label"]`, with a block of its
 * annotation and members where it has them; a relation as `From <kind> To : label`, the kind with
 * its cardinalities (`"1" ..> "*"`); a namespace as `namespace Id { … }`, which Mermaid refuses
 * empty.
 */
export const writeStatement = (declared: Declared, indent: string): string => {
	switch (declared.kind) {
		case "box":
			return writeBox(declared.box, indent);
		case "arrow":
			return writeArrow(declared.arrow);
		case "group":
			return block(`namespace ${idOf(declared.group.id)} {`, declared.inside ?? [], "}", indent);
	}
};

/** A class named in a namespace's block. */
export const mention = (id: string): string => `class ${idOf(id)}`;

export const labels = (text: string, id: string): boolean => {
	const found = CLASS.exec(text);

	return found !== null && named(found[1]) === id && found[4] !== undefined;
};

/** Mermaid draws the label the last statement gives. */
export const labelledBy = "last";

export const relabelBox = (text: string, box: Box): string | undefined => {
	const found = CLASS.exec(text);

	if (found === null || named(found[1]) !== box.id) {
		return undefined;
	}

	const label = labelOf(box);
	const given = spanOf(found, 4);

	if (given === undefined) {
		const end = spanOf(found, 2) ?? spanOf(found, 1);

		return label === box.id || end === undefined
			? text
			: replaced(text, { from: end.to, to: end.to }, `[${quoted(label)}]`);
	}

	const inside = { from: given.from + 1, to: given.to - 1 };

	return encoded(text.slice(inside.from, inside.to)) === label
		? text
		: replaced(text, inside, inQuotes(label));
};

/** The relation a statement declares, where it is the arrow asked for. */
const relationFor = (text: string, arrow: ArrowIn): RegExpExecArray | undefined => {
	const found = RELATION.exec(text);

	return found === null ||
		named(found[1]) !== arrow.from ||
		named(found[4]) !== arrow.to ||
		(arrow.index ?? 0) !== 0
		? undefined
		: found;
};

export const relabelArrow = (
	text: string,
	arrow: ArrowIn,
	label: string | undefined,
): string | undefined => {
	const found = relationFor(text, arrow);

	if (found === undefined) {
		return undefined;
	}

	const given = spanOf(found, 7);
	const end = spanOf(found, 5) ?? spanOf(found, 4);

	if (end === undefined) {
		return undefined;
	}

	if (given === undefined) {
		return label === undefined
			? text
			: replaced(text, { from: end.to, to: end.to }, ` : ${relationLabel(label)}`);
	}

	if (encoded(text.slice(given.from, given.to)) === label) {
		return text;
	}

	return label === undefined
		? replaced(text, { from: end.to, to: text.length }, "")
		: replaced(text, given, relationLabel(label));
};

/** A namespace has no name but its id. */
export const relabelGroup = (text: string, group: Group): string | undefined =>
	group.name === group.id && /^namespace\s/.test(text) ? text : undefined;

/** A relation's kind with no spaces, as two spellings of one compare. */
const spaceless = (kind: string): string => kind.replaceAll(/\s+/g, "");

/** The relation's heads, line and cardinalities, as `to`'s kind writes them. */
export const restroke = (text: string, arrow: ArrowIn, to: Arrow): string | undefined => {
	const found = relationFor(text, arrow);
	const relation = found === undefined ? undefined : spanOf(found, 3);

	if (found === undefined || relation === undefined) {
		return undefined;
	}

	return spaceless(found[3] ?? "") === spaceless(to.kind)
		? text
		: replaced(text, relation, to.kind);
};

/** The class diagram writer, as one object. */
export const classWriter: GraphWriter = {
	writeStatement,
	mention,
	labels,
	labelledBy,
	relabelBox,
	relabelArrow,
	relabelGroup,
	restroke,
};
