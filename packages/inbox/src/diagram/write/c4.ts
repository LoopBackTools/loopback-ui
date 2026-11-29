import type { Arrow, Box, Group } from "../model.ts";
import { decodedSource } from "../read/db.ts";
import { applied, block } from "./graph.ts";
import type { Declared, GraphWriter, NodePiece, Pieces } from "./graph.ts";
import { insideQuotes, quotedLabel, splice, Unwritable } from "./text.ts";
import type { Span } from "./text.ts";

/**
 * The c4 writer: an element as its macro (`Person(id, "Name", "Description")`,
 * `ContainerDb(id, "Name", "Technology", "Description")`), a relation as `Rel(from, to, "label")`, a
 * boundary as `Boundary(id, "Name") { … }`. An edit to a statement the source has replaces one
 * argument only, or a relation's macro, so a boundary's macro, type, description, `$tags` and
 * `$link`, a relation's technology and description, and an element's sprite, tags, link and
 * `$`-named arguments stay as written.
 */

const TYPE = "c4";

/** Each relation's macro, by the kind Mermaid reads it as. */
const RELATIONS = new Map([
	["rel", "Rel"],
	["birel", "BiRel"],
	["rel_u", "Rel_U"],
	["rel_d", "Rel_D"],
	["rel_l", "Rel_L"],
	["rel_r", "Rel_R"],
	["rel_b", "Rel_Back"],
]);

/** What each relation macro reads as. */
const RELATION_KINDS = new Map([
	["Rel", "rel"],
	["BiRel", "birel"],
	["Rel_U", "rel_u"],
	["Rel_Up", "rel_u"],
	["Rel_D", "rel_d"],
	["Rel_Down", "rel_d"],
	["Rel_L", "rel_l"],
	["Rel_Left", "rel_l"],
	["Rel_R", "rel_r"],
	["Rel_Right", "rel_r"],
	["Rel_Back", "rel_b"],
	["RelIndex", "rel"],
]);

/** Each macro's arguments by name, as a `$`-named argument may give one in place of its position. */
const PERSON = ["alias", "label", "descr", "sprite", "tags", "link"];
const CONTAINER = ["alias", "label", "techn", "descr", "sprite", "tags", "link"];
const RELATION = ["from", "to", "label", "techn", "descr", "sprite", "tags", "link"];
const INDEXED = ["index", ...RELATION];
const BOUNDARY = ["alias", "label", "type", "tags", "link"];

/** The macros that open a boundary's block. */
const BOUNDARIES =
	/^(Boundary|Enterprise_Boundary|System_Boundary|Container_Boundary|Deployment_Node|Node|Node_L|Node_R)$/;

/** What an element's macro adds for a store: `ContainerDb`, `SystemQueue`. */
const STORES = new Map([
	["db", "Db"],
	["queue", "Queue"],
]);

/** The kinds of element c4 has a macro for. */
const ELEMENTS = new Set(["person", "system", "container", "component"]);

/** An element's macro, by Mermaid's name for its outline: `external_container_db` is `ContainerDb_Ext`. */
const macroOf = (outline: string): string => {
	const external = outline.startsWith("external_");
	const [kind = "", store = ""] = outline.replace(/^external_/, "").split("_");
	const stored = STORES.get(store);

	if (!ELEMENTS.has(kind) || (store !== "" && stored === undefined)) {
		throw new Unwritable(
			`A ${TYPE} element can't be drawn as ${JSON.stringify(outline)}: c4 has no macro for it.`,
		);
	}

	return `${kind.charAt(0).toUpperCase()}${kind.slice(1)}${stored ?? ""}${external ? "_Ext" : ""}`;
};

/** Whether an element's macro takes a technology before its description: containers and components. */
const technical = (macro: string): boolean => /^(Container|Component)/.test(macro);

/** An alias as it goes between a macro's parentheses: no comma, quote, parenthesis or space. */
const aliasOf = (id: string): string => {
	if (!/^[^\s,"()]+$/.test(id)) {
		throw new Unwritable(
			`A ${TYPE} alias can't hold a comma, a quote, a parenthesis or a space (${JSON.stringify(id)}).`,
		);
	}

	return id;
};

const quoted = (text: string): string => quotedLabel(text, TYPE);

/** A macro call: its name and where it is, and each argument where the source writes it. */
interface Call {
	readonly macro: string;
	readonly at: Span;
	readonly args: ReadonlyArray<Span>;
	/** Where its last argument ends, before the `)`. */
	readonly last: number;
}

/** The macro a statement calls, with the spans of its arguments, split at commas outside quotes. */
const callOf = (text: string): Call | null => {
	const head = /^(\s*)(\w+)\s*\(/.exec(text);

	if (head === null) {
		return null;
	}

	const macro = head[2] ?? "";
	const offset = (head[1] ?? "").length;
	const args: Array<Span> = [];
	let start = head[0].length;
	let at = start;
	let inString = false;

	while (at < text.length) {
		const character = text.charAt(at);

		if (character === '"') {
			inString = !inString;
		} else if (!inString && (character === "," || character === ")")) {
			const raw = text.slice(start, at);
			const from = start + (raw.length - raw.trimStart().length);

			args.push({ from, to: at - (raw.length - raw.trimEnd().length) });

			if (character === ")") {
				return { macro, at: { from: offset, to: offset + macro.length }, args, last: at };
			}

			start = at + 1;
		}

		at += 1;
	}

	return null;
};

/** The `$`-named argument (`$descr="…"`) a call gives for `name`, where it gives one. */
const namedArgument = (text: string, call: Call, name: string): Span | undefined =>
	call.args.find((arg) => text.slice(arg.from, arg.to).replace(/\s*=.*$/s, "") === `$${name}`);

/** Whether an argument is a `$`-named one (`$tags="x"`), which counts in no position. */
const isNamed = (text: string, arg: Span): boolean => text.charAt(arg.from) === "$";

/** A value in place of what an argument's value span holds, its quotes kept. */
const valueInto = (text: string, value: Span, put: string): string => {
	const written = text.slice(value.from, value.to);

	if (decodedSource(/^"(.*)"$/s.exec(written)?.[1] ?? written) === put) {
		return text;
	}

	return /^".*"$/s.test(written)
		? splice(text, [{ from: value.from + 1, to: value.to - 1, text: insideQuotes(put, TYPE) }])
		: splice(text, [{ ...value, text: quoted(put) }]);
};

/**
 * The call with its argument `name` (by `names`, the macro's arguments in order) read as `value`:
 * its `$`-named argument where it gives one, else the one in that position; added after the last
 * positional argument, with empty ones before it, where the call has too few.
 */
const withArgument = (
	text: string,
	names: ReadonlyArray<string>,
	name: string,
	value: string,
): string | null => {
	const call = callOf(text);

	if (call === null) {
		return null;
	}

	const named = namedArgument(text, call, name);

	if (named !== undefined) {
		const equals = text.indexOf("=", named.from) + 1;
		const raw = text.slice(equals, named.to);

		return valueInto(
			text,
			{ from: equals + (raw.length - raw.trimStart().length), to: named.to },
			value,
		);
	}

	const position = names.indexOf(name);
	const positional = call.args.filter((arg) => !isNamed(text, arg));
	const arg = positional[position];

	if (arg !== undefined) {
		return valueInto(text, arg, value);
	}

	if (value === "") {
		return text;
	}

	const at = positional.at(-1)?.to ?? call.last;
	const missing = position - positional.length;

	return splice(text, [{ from: at, to: at, text: `${', ""'.repeat(missing)}, ${quoted(value)}` }]);
};

/** The trailing empty arguments a new statement leaves out. */
const trimmed = (args: ReadonlyArray<string>): ReadonlyArray<string> => {
	const kept = [...args];

	while (kept.length > 2 && kept.at(-1) === '""') {
		kept.pop();
	}

	return kept;
};

const writeBox = (box: Box): string => {
	const macro = macroOf(box.shape);

	if (box.lines.length > (technical(macro) ? 1 : 0)) {
		throw new Unwritable(
			`A ${TYPE} ${box.kind ?? "element"} (${box.id}) holds ${technical(macro) ? "one technology" : "no technology"}, not ${JSON.stringify(box.lines)}.`,
		);
	}

	const args = technical(macro)
		? [aliasOf(box.id), quoted(box.name), quoted(box.lines[0] ?? ""), quoted(box.second ?? "")]
		: [aliasOf(box.id), quoted(box.name), quoted(box.second ?? "")];

	return `${macro}(${trimmed(args).join(", ")})`;
};

const writeArrow = (arrow: Arrow): string => {
	const macro = RELATIONS.get(arrow.kind);

	if (macro === undefined || arrow.stroke !== "normal") {
		throw new Unwritable(
			`A ${TYPE} relation can't be of the kind ${JSON.stringify(arrow.kind)} with a ${arrow.stroke} line.`,
		);
	}

	return `${macro}(${aliasOf(arrow.from)}, ${aliasOf(arrow.to)}, ${quoted(arrow.label ?? "")})`;
};

/**
 * One statement for what it declares: an element as its macro with its name, technology and
 * description; a relation as its macro with its label; a boundary as `Boundary(id, "Name") { … }`,
 * which Mermaid refuses empty.
 */
export const writeStatement = (declared: Declared, indent: string): string => {
	switch (declared.kind) {
		case "box":
			return `${indent}${writeBox(declared.box)}`;
		case "arrow":
			return `${indent}${writeArrow(declared.arrow)}`;
		case "group": {
			const { group } = declared;

			return block(
				`Boundary(${aliasOf(group.id)}, ${quoted(group.name)}) {`,
				declared.inside ?? [],
				"}",
				indent,
			);
		}
	}
};

/** An element is declared inside its boundary's block, by its own statement, never named there. */
export const mention = (): undefined => undefined;

/** An element's call: a macro that is neither a relation nor a boundary, for the element asked for. */
const elementFor = (text: string, id: string): Call | null => {
	const call = callOf(text);
	const [alias] = call?.args ?? [];

	return call === null ||
		alias === undefined ||
		RELATION_KINDS.has(call.macro) ||
		BOUNDARIES.test(call.macro) ||
		/^Update/.test(call.macro) ||
		text.slice(alias.from, alias.to) !== id
		? null
		: call;
};

export const labels = (text: string, id: string): boolean => elementFor(text, id) !== null;

/** Mermaid keeps the last statement that declares an element. */
export const labelledBy = "last";

/** A relation's two elements, by their aliases, and what is between them and after them. */
export const pieces = (text: string): Pieces | undefined => {
	const call = callOf(text);
	const offset = call?.macro === "RelIndex" ? 1 : 0;
	const from = call?.args[offset];
	const to = call?.args[offset + 1];

	if (call === null || from === undefined || to === undefined || !RELATION_KINDS.has(call.macro)) {
		return undefined;
	}

	return {
		nodes: [
			{ id: text.slice(from.from, from.to), span: from },
			{ id: text.slice(to.from, to.to), span: to },
		],
		arrows: [
			{
				from: 0,
				to: 1,
				link: { from: from.to, to: to.from },
				tail: { from: to.to, to: text.length },
			},
		],
	};
};

/** A relation's end alone declares nothing: an element has a statement of its own, which this is. */
export const alone = (node: string): ReadonlyArray<string> => [node];

/** An element as a relation's end: its alias. */
export const end = (id: string): string => aliasOf(id);

/** The element an `UpdateElementStyle(a, …)` names, which goes with it. */
export const names = (text: string): string | undefined =>
	/^UpdateElementStyle\s*\(/.test(text)
		? /^\w+\s*\(\s*([^,\s)]+)(?:\s*,\s*([^,\s)]+))?/.exec(text)?.[1]
		: undefined;

/** A c4 diagram has no line that lists elements. */
export const listed = (): undefined => undefined;

/** An `UpdateElementStyle(a, …)` for element `id`, written for element `to`. */
export const styledFor = (text: string, id: string, to: string): string | undefined => {
	const call = /^UpdateElementStyle\s*\(/.test(text) ? callOf(text) : null;
	const [alias] = call?.args ?? [];

	return alias === undefined || text.slice(alias.from, alias.to) !== id
		? undefined
		: splice(text, [{ ...alias, text: aliasOf(to) }]);
};

/** An `UpdateElementStyle` passes over an element Mermaid hasn't met. */
export const applies = (_text: string, met: boolean): boolean => met;

/** A c4 element has no class. */
export const classesOf = (): ReadonlyArray<string> => [];

/** Nor a line that gives one. */
export const classed = (): undefined => undefined;

/** The two ends an `UpdateRelStyle(a, b, …)` names, each with its span: a relation's style. */
export const relationStyle = (
	text: string,
): { readonly from: NodePiece; readonly to: NodePiece } | undefined => {
	const found = /^UpdateRelStyle\s*\(\s*([^,\s)]+)\s*,\s*([^,\s)]+)/d.exec(text);
	const from = found?.indices?.[1];
	const to = found?.indices?.[2];

	return found === null || from === undefined || to === undefined
		? undefined
		: {
				from: { id: found[1] ?? "", span: { from: from[0], to: from[1] } },
				to: { id: found[2] ?? "", span: { from: to[0], to: to[1] } },
			};
};

/** A relation's call, for the arrow asked for: `RelIndex` gives its index first. */
const relationFor = (text: string, arrow: Arrow, index: number): Call | null => {
	const call = callOf(text);
	const offset = call?.macro === "RelIndex" ? 1 : 0;
	const from = call?.args[offset];
	const to = call?.args[offset + 1];

	return call === null ||
		from === undefined ||
		to === undefined ||
		!RELATION_KINDS.has(call.macro) ||
		text.slice(from.from, from.to) !== arrow.from ||
		text.slice(to.from, to.to) !== arrow.to ||
		index !== 0
		? null
		: call;
};

/** An element's statement edited: its name, its technology and its description, each its own argument. */
const editBox = (text: string, before: Box, after: Box): string | null => {
	const call = elementFor(text, before.id);

	if (
		call === null ||
		before.id !== after.id ||
		before.shape !== after.shape ||
		before.group !== after.group ||
		after.lines.length > (technical(call.macro) ? 1 : 0)
	) {
		return null;
	}

	const names = technical(call.macro) ? CONTAINER : PERSON;

	return applied(text, [
		(statement) =>
			before.name === after.name ? statement : withArgument(statement, names, "label", after.name),
		(statement) =>
			before.lines[0] === after.lines[0]
				? statement
				: withArgument(statement, names, "techn", after.lines[0] ?? ""),
		(statement) =>
			before.second === after.second
				? statement
				: withArgument(statement, names, "descr", after.second ?? ""),
	]);
};

/** A relation's statement edited: its label, and its macro for its kind (`Rel` to `BiRel`). */
const editArrow = (text: string, before: Arrow, after: Arrow, index: number): string | null => {
	const call = relationFor(text, before, index);

	if (
		call === null ||
		before.from !== after.from ||
		before.to !== after.to ||
		after.stroke !== "normal"
	) {
		return null;
	}

	const names = call.macro === "RelIndex" ? INDEXED : RELATION;

	return applied(text, [
		(statement) =>
			before.label === after.label
				? statement
				: withArgument(statement, names, "label", after.label ?? ""),
		(statement) => {
			const macro = RELATIONS.get(after.kind);

			if (RELATION_KINDS.get(call.macro) === after.kind) {
				return statement;
			}

			// `RelIndex` numbers a step of a dynamic diagram: it has no other kinds to be.
			return macro === undefined || call.macro === "RelIndex"
				? null
				: splice(statement, [{ ...call.at, text: macro }]);
		},
	]);
};

/** A boundary's statement edited: its name. */
const editGroup = (text: string, before: Group, after: Group): string | null => {
	const call = callOf(text);
	const [alias] = call?.args ?? [];

	if (
		call === null ||
		alias === undefined ||
		!BOUNDARIES.test(call.macro) ||
		text.slice(alias.from, alias.to) !== before.id ||
		before.id !== after.id ||
		before.parent !== after.parent
	) {
		return null;
	}

	return before.name === after.name ? text : withArgument(text, BOUNDARY, "label", after.name);
};

/**
 * An edit to a statement the source has, changing only the spans it edits: an element's name,
 * technology and description; a relation's label and its macro; a boundary's name. An element's
 * boundary is the block it sits in: null.
 */
export const editStatement = (text: string, was: Declared, now: Declared): string | null => {
	if (was.kind === "box" && now.kind === "box") {
		return editBox(text, was.box, now.box);
	}

	if (was.kind === "arrow" && now.kind === "arrow") {
		return editArrow(text, was.arrow, now.arrow, was.index ?? 0);
	}

	if (was.kind === "group" && now.kind === "group") {
		return editGroup(text, was.group, now.group);
	}

	return null;
};

/** The c4 writer, as one object. */
export const c4Writer: GraphWriter = {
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
