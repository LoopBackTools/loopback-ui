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

/**
 * What an entity reads back as: Mermaid's db keeps the entity under a placeholder (`#59;` is
 * `ﬂ°°59¶ß`) until it draws it. Decoded, a text compares with the text a writer was given.
 */
export const decoded = (text: string): string =>
	text.replaceAll(/ﬂ°°(\d+)¶ß/g, (_, code: string) => String.fromCodePoint(Number(code)));

/**
 * A label in double quotes. A double quote inside goes as the entity `#34;`, which Mermaid reads
 * back (decoded, the quote). A quadrant chart can't take it: its points are read from the
 * statements' own text, which names the point as written. A line break can't go in a quoted label.
 */
export const quoted = (label: string, type?: string): string => {
	if (/[\r\n]/.test(label)) {
		throw new Unwritable(
			`The label ${JSON.stringify(label)} holds a line break, which a quoted label can't.`,
		);
	}

	if (label.includes('"')) {
		if (type === "quadrantChart") {
			throw new Unwritable(
				`A quadrantChart point's name can't hold a double quote (${JSON.stringify(label)}): Mermaid's reader of the point takes the name as written, not as an entity.`,
			);
		}

		return `"${label.replaceAll('"', "#34;")}"`;
	}

	return `"${label}"`;
};

/** A task's or a journey step's name: as other text, and a colon (which ends the name) as `#58;`. */
export const nameEntities = (name: string): string => entities(name).replaceAll(":", "#58;");

/** A field of a comma separated line, quoted where it holds a comma, a quote or padding. */
export const csv = (field: string): string =>
	/[",\r\n]|^\s|\s$/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;

/** A number as its digits. */
export const digits = (value: number | string): string => {
	if (!Predicate.isNumber(value) || !Number.isFinite(value)) {
		throw new Unwritable(`${JSON.stringify(value)} is not a number.`);
	}

	return String(value);
};

/** Where a text edit replaces text: the offsets in the statement. */
export interface Span {
	readonly from: number;
	readonly to: number;
}

/** Replacements made from the end, so each span's offsets stay true. */
export const splice = (
	text: string,
	replacements: ReadonlyArray<Span & { readonly text: string }>,
): string =>
	[...replacements]
		.sort((a, b) => b.from - a.from)
		.reduce((made, each) => made.slice(0, each.from) + each.text + made.slice(each.to), text);

/** The span a named capture group matched, from a regex run with the `d` flag. */
export const spanOf = (found: RegExpExecArray, group: string): Span | null => {
	const hit = found.indices?.groups?.[group];

	return hit === undefined ? null : { from: hit[0], to: hit[1] };
};
