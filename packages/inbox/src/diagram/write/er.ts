import type { Arrow, Box } from "../model.ts";
import {
	applied,
	block,
	classListed,
	classNames,
	firstNamed,
	piecesClasses,
	reads,
	styleLineFor,
	writableId,
} from "./graph.ts";
import type { Declared, GraphWriter, Listed, Pieces } from "./graph.ts";
import { insideQuotes, spanOf, splice, Unwritable } from "./text.ts";

/**
 * The er writer: an entity as `NAME["Alias"] { … }` with its attributes, a relationship as
 * `A ||--o{ B : "label"`. An edit to a statement the source has replaces the alias, the label or the
 * cardinalities only, so an entity's `:::name`, its attributes on the same line, and cardinalities
 * written as words stay as written where the edit is to something else.
 */

const TYPE = "er";

/** An entity's name as the source may write it: a word, with hyphens, or in quotes. */
const ID = String.raw`"[^"]*"|[A-Za-z_][\w-]*`;
const CLASSED = String.raw`(?::::[\w-]+)?`;

/** `NAME["Alias"]` or `NAME[Alias]`, then a `:::name`, and a block's `{` with what follows it on its line. */
const ENTITY = new RegExp(
	String.raw`^\s*(?<id>${ID})(?:\[\s*(?<alias>"[^"]*"|[^\]"]*?)\s*\])?(?<classes>${CLASSED})(?:\s*\{.*)?$`,
	"ds",
);

/** `A <cardinalities> B : label`, the cardinalities as a token (`||--o{`) or as words. */
const RELATIONSHIP = new RegExp(
	String.raw`^\s*(?<fromNode>(?<from>${ID})${CLASSED})\s+(?<cardinalities>.+?)\s+(?<toNode>(?<to>${ID})${CLASSED})(?<tail>\s*:\s*(?<label>.*?))\s*$`,
	"ds",
);

const named = (written: string | undefined): string => (written ?? "").replace(/^"(.*)"$/s, "$1");

const idOf = (id: string): string =>
	/^[A-Za-z_][\w-]*$/.test(id) ? writableId(id, TYPE) : `"${insideQuotes(id, TYPE)}"`;

/**
 * Text for inside an er string: as `text.ts` writes a quoted label, and a `%` (which would start a
 * `%%` comment) and a `\` as the entities Mermaid reads back (`#37;`, `#92;`).
 */
const inString = (text: string): string =>
	insideQuotes(text, TYPE).replaceAll("%", "#37;").replaceAll("\\", "#92;");

const quoted = (text: string): string => `"${inString(text)}"`;

/**
 * An attribute as a line of an entity's block: its type, name and keys as they are, and its comment
 * in quotes as an er string's text is written, since the model holds it as Mermaid decodes it.
 */
const attributeLine = (line: string): string => {
	if (/[\r\n]/.test(line)) {
		throw new Unwritable(`An ${TYPE} attribute can't hold a line break (${JSON.stringify(line)}).`);
	}

	const commented = /^(?<head>[^"]*?)"(?<comment>.*)"$/s.exec(line);

	return commented === null
		? line
		: `${commented.groups?.["head"] ?? ""}${quoted(commented.groups?.["comment"] ?? "")}`;
};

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

			return box.lines.length === 0
				? `${indent}${head}`
				: block(`${head} {`, box.lines.map(attributeLine), "}", indent);
		}

		case "arrow": {
			const { arrow } = declared;

			return `${indent}${idOf(arrow.from)} ${arrow.kind} ${idOf(arrow.to)} : ${quoted(arrow.label ?? "")}`;
		}

		case "group":
			throw new Unwritable(`An ${TYPE} diagram has no groups (${declared.group.id}).`);
	}
};

/** An er diagram has no groups to name a box in. */
export const mention = (): undefined => undefined;

export const labels = (text: string, id: string): boolean => {
	const found = ENTITY.exec(text);

	return (
		found !== null && named(found.groups?.["id"]) === id && found.groups?.["alias"] !== undefined
	);
};

/** Mermaid keeps the first alias it reads. */
export const labelledBy = "first";

/** A relationship's two entities, each with its `:::name`, and what is between them and after them. */
export const pieces = (text: string): Pieces | undefined => {
	const found = RELATIONSHIP.exec(text);
	const from = found === null ? null : spanOf(found, "fromNode");
	const to = found === null ? null : spanOf(found, "toNode");
	const tail = found === null ? null : spanOf(found, "tail");

	if (found === null || from === null || to === null || tail === null) {
		return undefined;
	}

	return {
		nodes: [
			{ id: named(found.groups?.["from"]), span: from },
			{ id: named(found.groups?.["to"]), span: to },
		],
		arrows: [{ from: 0, to: 1, link: { from: from.to, to: to.from }, tail }],
	};
};

/** An entity as a relationship names it, as a statement of its own: as it is (`A:::hot`). */
export const alone = (node: string): ReadonlyArray<string> => [node];

/** An entity as a relationship's end. */
export const end = (id: string): string => idOf(id);

/** The entity a `style` line names, which goes with it. */
export const names = (text: string): string | undefined =>
	/^style\s/.test(text) ? firstNamed(text) : undefined;

/** The entities a `class a,b hot` line lists. */
export const listed = (text: string): Listed | undefined => classListed(text);

/** A `style` line for box `id`, written for box `to`. */
export const styledFor = (text: string, id: string, to: string): string | undefined =>
	styleLineFor(text, id, end(to));

/** An entity's style and class lines pass over an entity Mermaid hasn't met. */
export const applies = (_text: string, met: boolean): boolean => met;

/** The classes an entity's statement or a relationship gives it with `:::name`. */
export const classesOf = (text: string, id: string): ReadonlyArray<string> => {
	const entity = ENTITY.exec(text);

	return entity !== null && named(entity.groups?.["id"]) === id
		? classNames(entity.groups?.["classes"] ?? "")
		: piecesClasses(text, pieces(text), id);
};

/** A `class id name` line. */
export const classed = (id: string, name: string): string => `class ${idOf(id)} ${name}`;

/** An entity's statement with its alias as the box's name: in place of the one it gives, or added. */
const relabelBox = (text: string, box: Box): string | null => {
	const found = ENTITY.exec(text);

	if (found === null || named(found.groups?.["id"]) !== box.id) {
		return null;
	}

	const given = spanOf(found, "alias");

	if (given === null) {
		const end = spanOf(found, "id");

		return box.name === box.id || end === null
			? text
			: splice(text, [{ from: end.to, to: end.to, text: `[${quoted(box.name)}]` }]);
	}

	return reads(named(text.slice(given.from, given.to)), box.name)
		? text
		: splice(text, [{ ...given, text: quoted(box.name) }]);
};

/** The relationship a statement declares, where it is the arrow asked for. */
const relationshipFor = (text: string, arrow: Arrow, index: number): RegExpExecArray | null => {
	const found = RELATIONSHIP.exec(text);

	return found === null ||
		named(found.groups?.["from"]) !== arrow.from ||
		named(found.groups?.["to"]) !== arrow.to ||
		index !== 0
		? null
		: found;
};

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

/**
 * A relationship's label, always in quotes: a word written plain in the source may be renamed to one
 * of er's keywords (`to`, `one`, `many`), which Mermaid refuses plain. `""` where it has none.
 */
const relabelArrow = (
	text: string,
	found: RegExpExecArray,
	label: string | undefined,
): string | null => {
	const given = spanOf(found, "label");

	if (given === null) {
		return null;
	}

	return reads(named(text.slice(given.from, given.to)), label)
		? text
		: splice(text, [{ ...given, text: quoted(label ?? "") }]);
};

/** The relationship's cardinalities and line as `to`'s kind writes them (`}|..o|`). */
const restroke = (text: string, found: RegExpExecArray, to: Arrow): string | null => {
	const cardinalities = spanOf(found, "cardinalities");

	if (cardinalities === null) {
		return null;
	}

	return tokenOf(text.slice(cardinalities.from, cardinalities.to)) === to.kind
		? text
		: splice(text, [{ ...cardinalities, text: to.kind }]);
};

/**
 * An edit to a statement the source has, changing only the spans it edits: an entity's alias, a
 * relationship's label and its cardinalities. An entity's attributes are lines of its block, and er
 * has no groups: null.
 */
export const editStatement = (text: string, was: Declared, now: Declared): string | null => {
	if (was.kind === "box" && now.kind === "box") {
		const { box: before } = was;
		const { box: after } = now;

		if (before.id !== after.id || before.lines.join("\n") !== after.lines.join("\n")) {
			return null;
		}

		return before.name === after.name ? text : relabelBox(text, after);
	}

	if (was.kind === "arrow" && now.kind === "arrow") {
		const { arrow: before } = was;
		const { arrow: after } = now;
		const index = was.index ?? 0;

		if (
			before.from !== after.from ||
			before.to !== after.to ||
			relationshipFor(text, before, index) === null
		) {
			return null;
		}

		return applied(text, [
			(statement) => {
				const found = relationshipFor(statement, before, index);

				return before.label === after.label || found === null
					? statement
					: relabelArrow(statement, found, after.label);
			},
			(statement) => {
				const found = relationshipFor(statement, before, index);

				return before.kind === after.kind || found === null
					? statement
					: restroke(statement, found, after);
			},
		]);
	}

	return null;
};

/** The er writer, as one object. */
export const erWriter: GraphWriter = {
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
