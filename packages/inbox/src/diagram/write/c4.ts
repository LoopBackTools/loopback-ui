import type { Arrow, Box, Group } from "../model.ts";
import { block, encoded, inQuotes, quoted, replaced } from "./graph.ts";
import type { ArrowIn, Declared, GraphWriter, Span } from "./graph.ts";

/**
 * The c4 writer: an element as its macro (`Person(id, "Name", "Description")`,
 * `ContainerDb(id, "Name", "Technology", "Description")`), a relation as `Rel(from, to, "label")`, a
 * boundary as `Boundary(id, "Name") { … }`. An edit to a statement the source has replaces one
 * argument only, so a boundary's macro and type, a relation's technology and description, and an
 * element's sprite, tags, link and `$`-named arguments stay as written.
 */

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

/** An element's macro, by Mermaid's name for its outline: `external_container_db` is `ContainerDb_Ext`. */
const macroOf = (outline: string): string => {
	const external = outline.startsWith("external_");
	const [kind = "", store = ""] = outline.replace(/^external_/, "").split("_");
	const base = `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`;

	return `${base}${STORES.get(store) ?? ""}${external ? "_Ext" : ""}`;
};

/** Whether an element's macro takes a technology before its description: containers and components. */
const technical = (macro: string): boolean => /^(Container|Component)/.test(macro);

/** A macro call: its name, and each argument where the source writes it. */
interface Call {
	readonly macro: string;
	readonly args: ReadonlyArray<Span>;
	/** Where its last argument ends, before the `)`. */
	readonly last: number;
}

/** The macro a statement calls, with the spans of its arguments, split at commas outside quotes. */
const callOf = (text: string): Call | undefined => {
	const head = /^(\w+)\s*\(/.exec(text);

	if (head === null) {
		return undefined;
	}

	const args: Array<Span> = [];
	let start = head[0].length;
	let at = start;
	let quoted = false;

	while (at < text.length) {
		const character = text.charAt(at);

		if (character === '"') {
			quoted = !quoted;
		} else if (!quoted && (character === "," || character === ")")) {
			const raw = text.slice(start, at);
			const from = start + (raw.length - raw.trimStart().length);

			args.push({ from, to: at - (raw.length - raw.trimEnd().length) });

			if (character === ")") {
				return { macro: head[1] ?? "", args, last: at };
			}

			start = at + 1;
		}

		at += 1;
	}

	return undefined;
};

/** The `$`-named argument (`$descr="…"`) a call gives for `name`, where it gives one. */
const namedArgument = (text: string, call: Call, name: string): Span | undefined =>
	call.args.find((arg) => text.slice(arg.from, arg.to).replace(/\s*=.*$/s, "") === `$${name}`);

/** Whether an argument is a `$`-named one (`$tags="x"`), which counts in no position. */
const isNamed = (text: string, arg: Span): boolean => text.charAt(arg.from) === "$";

/** A quoted value in place of what an argument's value span holds, its quotes kept. */
const valueInto = (text: string, value: Span, put: string): string => {
	const written = text.slice(value.from, value.to);

	// What the argument reads as: a quoted string's inside, or the argument as written.
	if (encoded(/^"(.*)"$/s.exec(written)?.[1] ?? written) === put) {
		return text;
	}

	return /^".*"$/s.test(written)
		? replaced(text, { from: value.from + 1, to: value.to - 1 }, inQuotes(put))
		: replaced(text, value, quoted(put));
};

/**
 * The call with its argument `name` (by `names`, the macro's arguments in order) read as `value`:
 * its `$`-named argument where it gives one, else the one in that position; added after the last
 * positional argument, with empty ones before it, where the call has too few.
 */
const withArgument = (
	text: string,
	call: Call,
	names: ReadonlyArray<string>,
	name: string,
	value: string,
): string => {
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

	return replaced(text, { from: at, to: at }, `${', ""'.repeat(missing)}, ${quoted(value)}`);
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
	const technology = box.lines[0] ?? "";

	const args = technical(macro)
		? [box.id, quoted(box.name), quoted(technology), quoted(box.second ?? "")]
		: [box.id, quoted(box.name), quoted(box.second ?? "")];

	return `${macro}(${trimmed(args).join(", ")})`;
};

const writeArrow = (arrow: Arrow): string => {
	const macro = RELATIONS.get(arrow.kind);

	if (macro === undefined) {
		throw new Error(`c4 has no relation macro for the kind ${arrow.kind}.`);
	}

	return `${macro}(${arrow.from}, ${arrow.to}, ${quoted(arrow.label ?? "")})`;
};

/**
 * One statement for what it declares: an element as its macro with its name, technology and
 * description; a relation as its macro with its label; a boundary as `Boundary(id, "Name") { … }`,
 * which Mermaid refuses empty.
 */
export const writeStatement = (declared: Declared, indent: string): string => {
	switch (declared.kind) {
		case "box":
			return writeBox(declared.box);
		case "arrow":
			return writeArrow(declared.arrow);
		case "group": {
			const { group } = declared;

			return block(
				`Boundary(${group.id}, ${quoted(group.name)}) {`,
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
const elementFor = (text: string, id: string): Call | undefined => {
	const call = callOf(text);
	const [alias] = call?.args ?? [];

	return call === undefined ||
		alias === undefined ||
		RELATION_KINDS.has(call.macro) ||
		BOUNDARIES.test(call.macro) ||
		/^(Update|RelIndex)/.test(call.macro) ||
		text.slice(alias.from, alias.to) !== id
		? undefined
		: call;
};

export const labels = (text: string, id: string): boolean => elementFor(text, id) !== undefined;

/** Mermaid keeps the last statement that declares an element. */
export const labelledBy = "last";

export const relabelBox = (text: string, box: Box): string | undefined => {
	const call = elementFor(text, box.id);

	if (call === undefined) {
		return undefined;
	}

	const names = technical(call.macro) ? CONTAINER : PERSON;
	const named = withArgument(text, call, names, "label", box.name);
	const renamed = callOf(named);

	return renamed === undefined
		? undefined
		: withArgument(named, renamed, names, "descr", box.second ?? "");
};

/** A relation's arguments by name: `RelIndex` gives its index first. */
const relationNames = (call: Call): ReadonlyArray<string> =>
	call.macro === "RelIndex" ? INDEXED : RELATION;

/** A relation's call, for the arrow asked for. */
const relationFor = (text: string, arrow: ArrowIn): Call | undefined => {
	const call = callOf(text);
	const offset = call?.macro === "RelIndex" ? 1 : 0;
	const from = call?.args[offset];
	const to = call?.args[offset + 1];

	return call === undefined ||
		from === undefined ||
		to === undefined ||
		!RELATION_KINDS.has(call.macro) ||
		text.slice(from.from, from.to) !== arrow.from ||
		text.slice(to.from, to.to) !== arrow.to ||
		(arrow.index ?? 0) !== 0
		? undefined
		: call;
};

export const relabelArrow = (
	text: string,
	arrow: ArrowIn,
	label: string | undefined,
): string | undefined => {
	const call = relationFor(text, arrow);

	return call === undefined
		? undefined
		: withArgument(text, call, relationNames(call), "label", label ?? "");
};

export const relabelGroup = (text: string, group: Group): string | undefined => {
	const call = callOf(text);
	const [alias] = call?.args ?? [];

	return call === undefined ||
		alias === undefined ||
		!BOUNDARIES.test(call.macro) ||
		text.slice(alias.from, alias.to) !== group.id
		? undefined
		: withArgument(text, call, BOUNDARY, "label", group.name);
};

/** The relation's macro as `to`'s kind names it (`Rel` to `BiRel`), its arguments kept. */
export const restroke = (text: string, arrow: ArrowIn, to: Arrow): string | undefined => {
	const call = relationFor(text, arrow);
	const macro = RELATIONS.get(to.kind);

	if (call === undefined || macro === undefined || to.stroke !== "normal") {
		return undefined;
	}

	if (RELATION_KINDS.get(call.macro) === to.kind) {
		return text;
	}

	// `RelIndex` numbers a step of a dynamic diagram: it has no other kinds to be.
	return call.macro === "RelIndex"
		? undefined
		: replaced(text, { from: 0, to: call.macro.length }, macro);
};

/** The c4 writer, as one object. */
export const c4Writer: GraphWriter = {
	writeStatement,
	mention,
	labels,
	labelledBy,
	relabelBox,
	relabelArrow,
	relabelGroup,
	restroke,
};
