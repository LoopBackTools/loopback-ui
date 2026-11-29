import type { Arrow, Box } from "../model.ts";
import {
	applied,
	block,
	classNames,
	firstNamed,
	labelOf,
	lineText,
	listOf,
	reads,
	styleLineFor,
	writableId,
} from "./graph.ts";
import type { Declared, GraphWriter, Listed, Pieces } from "./graph.ts";
import { insideQuotes, quotedLabel, spanOf, splice, Unwritable } from "./text.ts";

/**
 * The class diagram writer: a class as `class Id["Label"] { … }` with its annotation and members, a
 * relation as `From <kind> To : label`, a namespace as a block. An edit to a statement the source
 * has replaces the label or the relation only, so a class's generics (`Gen~T~`), its `:::name` and
 * its notes stay as written.
 */

const TYPE = "classDiagram";

/** A class's name as the source may write it: plain, or in backticks, with its generics. */
const ID = String.raw`\`[^\`]+\`|\w+`;
const GENERIC = String.raw`~[^~\s]*~`;

/** `class Id~T~["Label"]`, then a `:::name` or a block's `{`. */
const CLASS = new RegExp(
	String.raw`^\s*class\s+(?<id>${ID})(?<generic>${GENERIC})?(?:\[\s*(?<label>"[^"]*")\s*\])?`,
	"d",
);

const RELATION_TOKEN = String.raw`(?:<\||\*|o|<|\(\))?(?:--|\.\.)(?:\|>|\*|o|>|\(\))?`;

/** `From "1" ..> "*" To : label`, each end with its generics. */
const RELATION = new RegExp(
	String.raw`^\s*(?<from>${ID})(?<fromGeneric>${GENERIC})?\s*(?<relation>(?:"[^"]*"\s*)?${RELATION_TOKEN}(?:\s*"[^"]*")?)\s*(?<to>${ID})(?<toGeneric>${GENERIC})?(?<tail>\s*:\s*(?<label>.*?))?\s*$`,
	"ds",
);

const named = (written: string | undefined): string => (written ?? "").replace(/^`(.*)`$/s, "$1");

const idOf = (id: string): string => (/^\w+$/.test(id) ? writableId(id, TYPE) : `\`${id}\``);

/** A namespace's id: a path of names, `Billing.Retries` for one in another, which Mermaid reads plain. */
const namespaceOf = (id: string): string =>
	/^\w+(?:\.\w+)+$/.test(id)
		? id
				.split(".")
				.map((part) => writableId(part, TYPE))
				.join(".")
		: idOf(id);

/** A relation's label: Mermaid reads it to the line's end, quotes and all, and refuses a `:` in it. */
const relationLabel = (label: string): string => lineText(label, TYPE).replaceAll(":", "#58;");

/**
 * A member as a line of a class's block: a `;` and an entity's `#` as entities, which Mermaid reads
 * back, in one pass, so the `;` of a `#35;` just written stays as it is.
 */
const memberLine = (line: string): string => {
	if (/[\r\n]/.test(line)) {
		throw new Unwritable(`A ${TYPE} member can't hold a line break (${JSON.stringify(line)}).`);
	}

	return line.replaceAll(/#(?=\w+;)|;/g, (found) => (found === ";" ? "#59;" : "#35;"));
};

const writeBox = (box: Box, indent: string): string => {
	if (box.shape !== "classBox") {
		throw new Unwritable(
			`A ${TYPE} lollipop's interface (${box.id}) is declared by its relation (\`A --() ${box.id}\`), not a statement of its own.`,
		);
	}

	const label = labelOf(box);
	const head = `class ${idOf(box.id)}${label === box.id ? "" : `[${quotedLabel(label, TYPE)}]`}`;

	const body = [
		...(box.kind === undefined ? [] : [`<<${memberLine(box.kind)}>>`]),
		...box.lines.map(memberLine),
	];

	return body.length === 0 ? `${indent}${head}` : block(`${head} {`, body, "}", indent);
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
			return `${indent}${writeArrow(declared.arrow)}`;
		case "group":
			return block(
				`namespace ${namespaceOf(declared.group.id)} {`,
				declared.inside ?? [],
				"}",
				indent,
			);
	}
};

/** A class named in a namespace's block. */
export const mention = (id: string): string => `class ${idOf(id)}`;

export const labels = (text: string, id: string): boolean => {
	const found = CLASS.exec(text);

	return (
		found !== null && named(found.groups?.["id"]) === id && found.groups?.["label"] !== undefined
	);
};

/** Mermaid draws the label the last statement gives. */
export const labelledBy = "last";

/** A relation's two classes, each with its generics, and what is between them and after them. */
export const pieces = (text: string): Pieces | undefined => {
	const found = RELATION.exec(text);
	const from = found === null ? null : spanOf(found, "from");
	const to = found === null ? null : spanOf(found, "to");

	if (found === null || from === null || to === null) {
		return undefined;
	}

	const first = { from: from.from, to: (spanOf(found, "fromGeneric") ?? from).to };
	const second = { from: to.from, to: (spanOf(found, "toGeneric") ?? to).to };
	const tail = spanOf(found, "tail") ?? { from: second.to, to: second.to };

	return {
		nodes: [
			{ id: named(found.groups?.["from"]), span: first },
			{ id: named(found.groups?.["to"]), span: second },
		],
		arrows: [{ from: 0, to: 1, link: { from: first.to, to: second.from }, tail }],
	};
};

/** A class as a relation names it, as a statement of its own: `class Gen~T~`. */
export const alone = (node: string): ReadonlyArray<string> => [`class ${node}`];

/** A class as a relation's end. */
export const end = (id: string): string => idOf(id);

/** The class a `style`, `click`, `link`, `callback` or `note for` line names, which goes with it. */
export const names = (text: string): string | undefined =>
	/^(?:style|click|link|callback)\s/.test(text) || /^note\s+for\s/.test(text)
		? firstNamed(text)
		: undefined;

/** The classes a `cssClass "A,B" hot` line lists. */
export const listed = (text: string): Listed | undefined => {
	const found = /^(cssClass\s+)"([^"]*)"(\s+\S+)/d.exec(text);
	const span = found?.indices?.[2];

	return found === null || span === undefined
		? undefined
		: listOf(found[2] ?? "", { from: span[0], to: span[1] });
};

/** A `style` line for box `id`, written for box `to`. */
export const styledFor = (text: string, id: string, to: string): string | undefined =>
	styleLineFor(text, id, end(to));

/** A class's style and css class lines pass over a class Mermaid hasn't met. */
export const applies = (_text: string, met: boolean): boolean => met;

/** The classes a `class Id:::name` statement gives its class (a relation can't give one). */
export const classesOf = (text: string, id: string): ReadonlyArray<string> => {
	const found = CLASS.exec(text);

	return found === null || named(found.groups?.["id"]) !== id
		? []
		: classNames(/^(?::::[\w-]+)+/.exec(text.slice(found[0].length))?.[0] ?? "");
};

/** A `cssClass "Id" name` line, which a namespace's block can't hold, so it goes outside one. */
export const classed = (id: string, name: string): string => `cssClass "${idOf(id)}" ${name}`;

/**
 * The classes a `classDef hot fill:#f96` line defines, and its styles. Mermaid's class diagram writes
 * them into the styles of each class that has one of those classes already, and of no other.
 */
export const defined = (
	text: string,
): { readonly names: ReadonlyArray<string>; readonly styles: string } | undefined => {
	const found = /^classDef\s+(\S+)\s+(.+)$/s.exec(text);

	return found === null
		? undefined
		: { names: (found[1] ?? "").split(","), styles: (found[2] ?? "").trim() };
};

/** Whether a line of a class's block is an annotation (`<<interface>>`), not a member. */
export const isAnnotation = (line: string): boolean => /^\s*<<.*>>$/.test(line);

/** A `class` statement with the box's label: in place of the one it gives, or added after its id. */
const relabelBox = (text: string, box: Box): string | null => {
	const found = CLASS.exec(text);

	if (found === null || named(found.groups?.["id"]) !== box.id) {
		return null;
	}

	const label = labelOf(box);
	const given = spanOf(found, "label");

	if (given === null) {
		const end = spanOf(found, "generic") ?? spanOf(found, "id");

		return label === box.id || end === null
			? text
			: splice(text, [{ from: end.to, to: end.to, text: `[${quotedLabel(label, TYPE)}]` }]);
	}

	const inside = { from: given.from + 1, to: given.to - 1 };

	return reads(text.slice(inside.from, inside.to), label)
		? text
		: splice(text, [{ ...inside, text: insideQuotes(label, TYPE) }]);
};

/** The relation a statement declares, where it is the arrow asked for. */
const relationFor = (text: string, arrow: Arrow, index: number): RegExpExecArray | null => {
	const found = RELATION.exec(text);

	return found === null ||
		named(found.groups?.["from"]) !== arrow.from ||
		named(found.groups?.["to"]) !== arrow.to ||
		index !== 0
		? null
		: found;
};

const relabelArrow = (
	text: string,
	found: RegExpExecArray,
	label: string | undefined,
): string | null => {
	const given = spanOf(found, "label");
	const end = spanOf(found, "toGeneric") ?? spanOf(found, "to");

	if (end === null) {
		return null;
	}

	if (given === null) {
		return label === undefined
			? text
			: splice(text, [{ from: end.to, to: end.to, text: ` : ${relationLabel(label)}` }]);
	}

	if (reads(text.slice(given.from, given.to), label)) {
		return text;
	}

	return label === undefined
		? splice(text, [{ from: end.to, to: given.to, text: "" }])
		: splice(text, [{ ...given, text: relationLabel(label) }]);
};

/** A relation's kind with no spaces, as two spellings of one compare. */
const spaceless = (kind: string): string => kind.replaceAll(/\s+/g, "");

/** The relation's heads, line and cardinalities, as `to`'s kind writes them. */
const restroke = (text: string, found: RegExpExecArray, to: Arrow): string | null => {
	const relation = spanOf(found, "relation");

	if (relation === null) {
		return null;
	}

	return spaceless(text.slice(relation.from, relation.to)) === spaceless(to.kind)
		? text
		: splice(text, [{ ...relation, text: to.kind }]);
};

/**
 * An edit to a statement the source has, changing only the spans it edits: a class's label, a
 * relation's label and its heads, line and cardinalities. A class's members and annotation are
 * statements of their own, and a namespace has no name but its id: null.
 */
export const editStatement = (text: string, was: Declared, now: Declared): string | null => {
	if (was.kind === "box" && now.kind === "box") {
		const { box: before } = was;
		const { box: after } = now;

		if (
			before.id !== after.id ||
			before.kind !== after.kind ||
			before.group !== after.group ||
			before.lines.join("\n") !== after.lines.join("\n")
		) {
			return null;
		}

		return labelOf(before) === labelOf(after) ? text : relabelBox(text, after);
	}

	if (was.kind === "arrow" && now.kind === "arrow") {
		const { arrow: before } = was;
		const { arrow: after } = now;
		const index = was.index ?? 0;

		if (
			before.from !== after.from ||
			before.to !== after.to ||
			relationFor(text, before, index) === null
		) {
			return null;
		}

		return applied(text, [
			(statement) => {
				const found = relationFor(statement, before, index);

				return before.label === after.label || found === null
					? statement
					: relabelArrow(statement, found, after.label);
			},
			(statement) => {
				const found = relationFor(statement, before, index);

				return before.kind === after.kind || found === null
					? statement
					: restroke(statement, found, after);
			},
		]);
	}

	if (was.kind === "group" && now.kind === "group") {
		return was.group.id === now.group.id &&
			was.group.name === now.group.name &&
			was.group.parent === now.group.parent
			? text
			: null;
	}

	return null;
};

/** The class diagram writer, as one object. */
export const classWriter: GraphWriter = {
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
