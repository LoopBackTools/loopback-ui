import type { Arrow, Box } from "../model.ts";
import { block, encoded, inQuotes, quoted, replaced, spanOf } from "./graph.ts";
import type { ArrowIn, Declared, GraphWriter } from "./graph.ts";

/**
 * The er writer: an entity as `NAME["Alias"] { … }` with its attributes, a relationship as
 * `A ||--o{ B : "label"`. An edit to a statement the source has replaces the alias, the label or the
 * cardinalities only, so an entity's `:::name`, and cardinalities written as words, stay as written
 * where the edit is to something else.
 */

/** An entity's name as the source may write it: a word, with hyphens, or in quotes. */
const ID = String.raw`("[^"]*"|[A-Za-z_][\w-]*)`;

/** `NAME["Alias"]`, then a `:::name` or a block's `{`. */
const ENTITY = new RegExp(String.raw`^${ID}(\[\s*("[^"]*")\s*\])?(?::::[\w-]+)?(\s*\{)?$`, "d");

/** `A <cardinalities> B : label`, the cardinalities as a token (`||--o{`) or as words. */
const RELATIONSHIP = new RegExp(
	String.raw`^${ID}(?::::[\w-]+)?\s+(.+?)\s+${ID}(?::::[\w-]+)?\s*:\s*(.*?)\s*$`,
	"ds",
);

const named = (written: string | undefined): string => (written ?? "").replace(/^"(.*)"$/s, "$1");

const idOf = (id: string): string => (/^[A-Za-z_][\w-]*$/.test(id) ? id : `"${id}"`);

/** A label written plain: a word Mermaid reads unquoted. */
const WORD = /^[A-Za-z_][\w-]*$/;

/**
 * One statement for what it declares: an entity as its name, with `["Alias"]` where it has one and
 * a block of its attributes where it has them; a relationship as `A ||--o{ B : "label"`, its label
 * quoted (Mermaid needs one, `""` where it has none). er has no groups.
 */
export const writeStatement = (declared: Declared, indent: string): string => {
	switch (declared.kind) {
		case "box": {
			const { box } = declared;
			const head = `${idOf(box.id)}${box.name === box.id ? "" : `[${quoted(box.name)}]`}`;

			return box.lines.length === 0 ? head : block(`${head} {`, box.lines, "}", indent);
		}

		case "arrow": {
			const { arrow } = declared;

			return `${idOf(arrow.from)} ${arrow.kind} ${idOf(arrow.to)} : ${quoted(arrow.label ?? "")}`;
		}

		case "group":
			throw new Error("An er diagram has no groups.");
	}
};

/** An er diagram has no groups to name a box in. */
export const mention = (): undefined => undefined;

export const labels = (text: string, id: string): boolean => {
	const found = ENTITY.exec(text);

	return found !== null && named(found[1]) === id && found[3] !== undefined;
};

/** Mermaid keeps the first alias it reads. */
export const labelledBy = "first";

export const relabelBox = (text: string, box: Box): string | undefined => {
	const found = ENTITY.exec(text);

	if (found === null || named(found[1]) !== box.id) {
		return undefined;
	}

	const given = spanOf(found, 3);

	if (given === undefined) {
		const end = spanOf(found, 1);

		return box.name === box.id || end === undefined
			? text
			: replaced(text, { from: end.to, to: end.to }, `[${quoted(box.name)}]`);
	}

	const inside = { from: given.from + 1, to: given.to - 1 };

	return encoded(text.slice(inside.from, inside.to)) === box.name
		? text
		: replaced(text, inside, inQuotes(box.name));
};

/** The relationship a statement declares, where it is the arrow asked for. */
const relationshipFor = (text: string, arrow: ArrowIn): RegExpExecArray | undefined => {
	const found = RELATIONSHIP.exec(text);

	return found === null ||
		named(found[1]) !== arrow.from ||
		named(found[3]) !== arrow.to ||
		(arrow.index ?? 0) !== 0
		? undefined
		: found;
};

/** A label in place of the one given: in its quotes, or as a word where it was one and still is. */
const labelInto = (given: string, label: string): string =>
	given.startsWith('"') ? quoted(label) : WORD.test(label) ? label : quoted(label);

/** The label as Mermaid reads it: in quotes or a word, `""` as none. */
const readOf = (given: string): string | undefined => {
	const read = encoded(given.replace(/^"(.*)"$/s, "$1"));

	return read === "" ? undefined : read;
};

export const relabelArrow = (
	text: string,
	arrow: ArrowIn,
	label: string | undefined,
): string | undefined => {
	const found = relationshipFor(text, arrow);
	const given = found === undefined ? undefined : spanOf(found, 4);

	if (found === undefined || given === undefined) {
		return undefined;
	}

	const written = text.slice(given.from, given.to);

	return readOf(written) === label
		? text
		: replaced(text, given, label === undefined ? '""' : labelInto(written, label));
};

/** er has no groups. */
export const relabelGroup = (): undefined => undefined;

/** Each cardinality Mermaid reads as words, by what it reads as at a relationship's left and right ends. */
const WORDS: ReadonlyArray<readonly [RegExp, string, string]> = [
	[/^(zero or one|one or zero)$/, "|o", "o|"],
	[/^(one or more|one or many|many\(1\)|1\+)$/, "}|", "|{"],
	[/^(zero or more|zero or many|many\(0\)|0\+)$/, "}o", "o{"],
	[/^(only one|1)$/, "||", "||"],
];

/** Cardinalities as the token they read as: written as one already, or as words (`one or more to only one`). */
const tokenOf = (written: string): string => {
	const words = /^(.+?)\s+(optionally to|to)\s+(.+)$/.exec(written);

	if (words === null) {
		return written;
	}

	const left = WORDS.find(([pattern]) => pattern.test(words[1] ?? ""))?.[1];
	const right = WORDS.find(([pattern]) => pattern.test(words[3] ?? ""))?.[2];

	return left === undefined || right === undefined
		? written
		: `${left}${words[2] === "to" ? "--" : ".."}${right}`;
};

/** The relationship's cardinalities and line as `to`'s kind writes them (`}|..o|`). */
export const restroke = (text: string, arrow: ArrowIn, to: Arrow): string | undefined => {
	const found = relationshipFor(text, arrow);
	const cardinalities = found === undefined ? undefined : spanOf(found, 2);

	if (found === undefined || cardinalities === undefined) {
		return undefined;
	}

	return tokenOf(found[2] ?? "") === to.kind ? text : replaced(text, cardinalities, to.kind);
};

/** The er writer, as one object. */
export const erWriter: GraphWriter = {
	writeStatement,
	mention,
	labels,
	labelledBy,
	relabelBox,
	relabelArrow,
	relabelGroup,
	restroke,
};
