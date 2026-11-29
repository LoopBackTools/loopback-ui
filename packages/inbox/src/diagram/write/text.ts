/**
 * What every family's statement writer shares (`write/<family>.ts`, spec §4.3 and §4.5): the error
 * a writer throws, how text is made safe to print inside a statement, and how a span of an
 * existing statement is found and replaced.
 *
 * **The contract of a family's writers.**
 * - `writeStatement(declared, indent)` prints a whole statement, for a NEW part only. It throws
 *   `Unwritable` where Mermaid can't read back what is declared, with a message that names the
 *   diagram type and the character, token or text.
 * - `editStatement(text, was, now)` edits an EXISTING statement and changes only the spans the edit
 *   touches, so the rest of the statement stays byte for byte (a trailing `#` comment, a
 *   `+` activation, a `:::class`, the padding). It answers:
 *   - **null: "can't edit".** The statement doesn't have the shape the declaration says, or the
 *     edit is of something the statement has no span for (a task's id, a participant's id).
 *   - **the text as it was: "nothing to change".** Nothing this statement prints changed (the
 *     declaration's context did: a chart's columns, a gantt's dateFormat).
 *   - **any other text:** the edited statement.
 *   It may throw `Unwritable`, as `writeStatement` does, for a new value it can't print.
 */

/** The statement a writer was asked for can't be printed so that Mermaid reads back what it declares. */
export class Unwritable extends Error {
	override readonly name = "Unwritable";
}

/**
 * Text Mermaid's statements read to the end of the line, where `;` ends a statement and `#` starts
 * a comment: both go as the entities Mermaid decodes (`#59;`, `#35;`), and a line break as `<br/>`.
 */
export const entities = (text: string): string =>
	text
		.replaceAll(/\r?\n/g, "<br/>")
		.replaceAll(/[#;]/g, (each) => (each === "#" ? "#35;" : "#59;"));

/** Text matched as written inside a pattern: each character a pattern reads otherwise, escaped. */
export const escaped = (text: string): string =>
	text.replaceAll(/[.*+?^${}()|[\]\\/-]/g, String.raw`\$&`);

/** A text that Mermaid would read as an entity (`#42;`, `#quot;`), before any parser sees it. */
export const READ_AS_ENTITY = /#\w+;/;

/**
 * A label's text for inside double quotes, in a diagram of `type`. A double quote goes as the
 * entity `#34;`, and a `#` that Mermaid would read as the start of an entity (a `#` followed by a
 * word and a `;`, as in `#42;`) as `#35;`; Mermaid reads both back as written. Any other `#` stays as
 * it is (`Slack #billing-ops`). A line break can't go in a quoted label.
 */
export const insideQuotes = (label: string, type: string): string => {
	if (/[\r\n]/.test(label)) {
		throw new Unwritable(
			`A ${type} label can't hold a line break (${JSON.stringify(label)}): a quoted label ends at the line.`,
		);
	}

	return label.replaceAll(/#(?=\w+;)/g, "#35;").replaceAll('"', "#34;");
};

/** A label in double quotes, in a diagram of `type`, as `insideQuotes` writes its text. */
export const quotedLabel = (label: string, type: string): string =>
	`"${insideQuotes(label, type)}"`;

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
