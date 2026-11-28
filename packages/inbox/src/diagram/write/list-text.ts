import { Predicate } from "effect";

/** The statement a writer was asked for can't be printed so that Mermaid reads back what it declares. */
export class Unwritable extends Error {
	override readonly name = "Unwritable";
}

/**
 * Text Mermaid's sequence and gantt statements read to the end of the line, where `;` ends a
 * statement and `#` starts a comment: both go as the entities Mermaid decodes (`#59;`, `#35;`), and
 * a line break as `<br/>`.
 */
export const entities = (text: string): string =>
	text
		.replaceAll(/\r?\n/g, "<br/>")
		.replaceAll(/[#;]/g, (each) => (each === "#" ? "#35;" : "#59;"));

/** The names Mermaid keeps an entity under in its db, by what it reads as. */
const NAMED = new Map([
	["quot", '"'],
	["amp", "&"],
	["lt", "<"],
	["gt", ">"],
	["apos", "'"],
	["nbsp", " "],
	["copy", "©"],
	["reg", "®"],
	["hellip", "…"],
	["mdash", "—"],
	["ndash", "–"],
]);

/**
 * What an entity reads back as: Mermaid's db keeps the entity under a placeholder (`#59;` is
 * `ﬂ°°59¶ß`, `#quot;` is `ﬂ°quot¶ß`) until it draws it. Decoded, a text compares with the text a
 * writer was given, or the text a source gives with an entity in it.
 */
export const decoded = (text: string): string =>
	text
		.replaceAll(/ﬂ°°(\d+)¶ß/g, (_, code: string) => String.fromCodePoint(Number(code)))
		.replaceAll(/ﬂ°(\w+)¶ß/g, (whole, name: string) => NAMED.get(name) ?? whole);

/** A text that Mermaid would read as an entity (`#42;`, `#quot;`), before any chart parser sees it. */
const READ_AS_ENTITY = /#\w+;/;

/**
 * A label in double quotes, in a chart of `type`. A double quote inside goes as the entity `#34;`
 * and a `#` as `#35;`, which Mermaid reads back (decoded, the character): a `#` followed by a
 * word and a `;` would otherwise be read as an entity of that name. A quadrant chart can't take
 * either: its points are read from the statements' own text, which names the point as written. A
 * line break can't go in a quoted label.
 */
export const quoted = (label: string, type: string): string => {
	if (/[\r\n]/.test(label)) {
		throw new Unwritable(
			`A ${type} label can't hold a line break (${JSON.stringify(label)}): a quoted label ends at the line.`,
		);
	}

	if (type === "quadrantChart") {
		const bad = label.includes('"') ? '"' : READ_AS_ENTITY.exec(label)?.[0];

		if (bad !== undefined) {
			throw new Unwritable(
				`A quadrantChart point's name can't hold ${bad === '"' ? "a double quote" : `the text ${bad}`} (${JSON.stringify(label)}): Mermaid's reader of the point takes the name as written, not as an entity.`,
			);
		}

		return `"${label}"`;
	}

	return `"${label.replaceAll("#", "#35;").replaceAll('"', "#34;")}"`;
};

/** A task's or a journey step's name, or a journey's people: as other text, and a colon (which ends it) as `#58;`. */
export const nameEntities = (name: string): string => entities(name).replaceAll(":", "#58;");

/**
 * A field of a comma separated line (a sankey's), quoted where it holds a comma, a quote or
 * padding. A `#word;` can't be written: Mermaid reads it as an entity and its CSV lexer refuses
 * the placeholder.
 */
export const csv = (field: string, type: string): string => {
	const entity = READ_AS_ENTITY.exec(field)?.[0];

	if (entity !== undefined) {
		throw new Unwritable(
			`A ${type} name can't hold the text ${entity} (${JSON.stringify(field)}): Mermaid reads it as an entity and its comma separated lines refuse that.`,
		);
	}

	// Mermaid's sankey lexer takes the characters 0x20 to 0x7E, and a line break only inside quotes.
	const bad = /[^ -~\r\n]/u.exec(field)?.[0];

	if (bad !== undefined) {
		throw new Unwritable(
			`A ${type} name can't hold the character U+${bad.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")} (${JSON.stringify(field)}): its lexer takes only the characters from space to tilde.`,
		);
	}

	return /[",\r\n]|^\s|\s$/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
};

/** A number as its digits, with no exponent: no list grammar reads `5e-7`. */
export const digits = (value: number | string, type: string): string => {
	if (!Predicate.isNumber(value) || !Number.isFinite(value)) {
		throw new Unwritable(`A ${type} value must be a number, not ${JSON.stringify(value)}.`);
	}

	const printed = String(value).includes("e")
		? value.toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 })
		: String(value);

	if (Number(printed) !== value) {
		throw new Unwritable(
			`A ${type} value of ${String(value)} can't be printed without an exponent and keep its digits.`,
		);
	}

	return printed;
};

/** Where a text edit replaces text: the offsets in the statement. */
export interface Span {
	readonly from: number;
	readonly to: number;
}

/**
 * Replacements made from the end, so each span's offsets stay true. Two that overlap would
 * corrupt the statement, so they throw: an edit of one span is one replacement.
 */
export const splice = (
	text: string,
	replacements: ReadonlyArray<Span & { readonly text: string }>,
): string => {
	const ordered = [...replacements].sort((a, b) => b.from - a.from || b.to - a.to);

	for (const [index, each] of ordered.entries()) {
		const before = ordered[index + 1];

		if (before !== undefined && before.to > each.from) {
			throw new Error(`Two edits overlap in ${JSON.stringify(text)}, at ${each.from}.`);
		}
	}

	return ordered.reduce(
		(made, each) => made.slice(0, each.from) + each.text + made.slice(each.to),
		text,
	);
};

/** The span a named capture group matched, from a regex run with the `d` flag. */
export const spanOf = (found: RegExpExecArray, group: string): Span | null => {
	const hit = found.indices?.groups?.[group];

	return hit === undefined ? null : { from: hit[0], to: hit[1] };
};

/**
 * The text of a statement that goes to the end of the line, up to its trailing `#` comment if it
 * has one. A `#` that starts an entity (`#59;`) is text, and no comment: Mermaid decodes entities
 * before its lexers read a line. Use it with `TEXT_TAIL`.
 */
export const TEXT_BODY = String.raw`(?:#\w+;|[^#])*?`;

/** What follows `TEXT_BODY`: the padding, and a trailing `#` comment that isn't an entity. */
export const TEXT_TAIL = String.raw`\s*(?:#(?!\w+;).*)?$`;
