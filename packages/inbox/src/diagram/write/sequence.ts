import type { SequenceModel, SequenceRow } from "../model.ts";
import { entities, escaped, spanOf, splice, TEXT_BODY, TEXT_TAIL, Unwritable } from "./text.ts";
import type { Span } from "./text.ts";

export type SequenceColumn = SequenceModel["columns"][number];

/** What a sequence statement declares: a participant, or a row (a message, a note, a block's open, divider or close). */
export type SequenceDeclared =
	| SequenceRow
	| { readonly kind: "column"; readonly column: SequenceColumn };

/** The line that divides each block that has one. */
const DIVIDERS = new Map([
	["alt", "else"],
	["par", "and"],
	["par_over", "and"],
	["critical", "option"],
]);

const KEYWORDS = new Set(["participant", "actor"]);

const required = (text: string, what: string): string => {
	if (text === "") {
		throw new Unwritable(
			`A sequence ${what} needs text: Mermaid refuses a line that has none (an empty text).`,
		);
	}

	return entities(text);
};

/** A kind inside the `"..."` of a participant's `@{ "type": ... }`: JSON's escapes, and `#` and `;` as entities. */
const typeValue = (kind: string): string => entities(JSON.stringify(kind).slice(1, -1));

const column = (each: SequenceColumn): string => {
	// Mermaid reads `participant Pay Service as Pay` as one id, and refuses a type after a spaced id.
	if (/\s/.test(each.id) && (each.alias !== undefined || !KEYWORDS.has(each.kind))) {
		throw new Unwritable(
			`A sequence participant whose id has a space (${JSON.stringify(each.id)}) can't take ${each.alias === undefined ? `the type ${each.kind}` : "an alias"}: Mermaid reads the whole line as the id.`,
		);
	}

	const alias = each.alias === undefined ? "" : ` as ${entities(each.alias)}`;

	return KEYWORDS.has(each.kind)
		? `${each.kind} ${each.id}${alias}`
		: `participant ${each.id}@{ "type": "${typeValue(each.kind)}" }${alias}`;
};

const withText = (head: string, text: string): string =>
	text === "" ? head : `${head} ${entities(text)}`;

/** A participant's line: its keyword, its id, its `@{ ... }` and its `as` alias, each where it has one. */
const PARTICIPANT = new RegExp(
	String.raw`^\s*(?:create\s+)?(?<keyword>participant|actor)\s+(?<id>.+?)(?<config>\s*@\{[^}]*\})?(?<as>\s+as\s+(?<alias>${TEXT_BODY}))?${TEXT_TAIL}`,
	"d",
);

/**
 * Whether a participant's line gives the name it shows (`as …`, or an `"alias"` in its `@{ ... }`).
 * Mermaid shows the last such line's name; a line that gives none leaves the name as it was.
 */
export const aliased = (text: string): boolean => {
	const found = PARTICIPANT.exec(text);

	return found?.groups?.["as"] !== undefined || /"alias"\s*:/.test(found?.groups?.["config"] ?? "");
};

/** Whether a statement makes its participant partway down: `create participant C`. */
export const created = (text: string): boolean => /^create\b/.test(text);

/** Whether a statement opens a box of participants: `box Purple Clients`. */
export const boxOpens = (text: string): boolean => /^box(?:\s|$)/.test(text);

/** The participant a `link`, `links`, `properties` or `details` line names: Mermaid adds it there. */
export const ownLineOf = (text: string): string | undefined =>
	/^(?:link|links|properties|details)\s+(.+?)\s*:/.exec(text)?.[1];

/**
 * Whether a statement names a participant and nothing else, so that it goes with it: its
 * activation, its end (`destroy`), and its `link`, `links`, `properties` and `details` lines,
 * which alone would make it again.
 */
export const namesOnly = (text: string, id: string): boolean =>
	new RegExp(String.raw`^(?:activate|deactivate|destroy)\s+${escaped(id)}\s*$`).test(text) ||
	new RegExp(String.raw`^(?:link|links|properties|details)\s+${escaped(id)}\s*:`).test(text);

/**
 * One statement for what it declares, as Mermaid reads it back: a participant with its alias, a
 * message with its arrow, a note, a block's opening line, its divider (`else`, `and`, `option`) and
 * its `end`. The writer of a NEW part: an edit to a statement that exists goes through
 * `editStatement`, which changes only the span it edits.
 */
export const writeStatement = (declared: SequenceDeclared, indent: string): string => {
	switch (declared.kind) {
		case "column":
			return `${indent}${column(declared.column)}`;
		case "message":
			return `${indent}${declared.from}${declared.arrow}${declared.to}: ${required(declared.text, "message")}`;
		case "note":
			return `${indent}Note ${declared.placement} ${declared.over.join(",")}: ${required(declared.text, "note")}`;
		case "open":
			return `${indent}${withText(declared.block, declared.text)}`;
		case "divider": {
			const keyword = DIVIDERS.get(declared.block);

			if (keyword === undefined) {
				throw new Unwritable(`A sequence ${declared.block} block has no divider.`);
			}

			return `${indent}${withText(keyword, declared.text)}`;
		}

		case "close":
			return `${indent}end`;
	}
};

/**
 * The `wrap:` or `nowrap:` a text starts with (Mermaid reads it out of the text of a message, a
 * note, a block, a divider and an alias, so the model's text has none), matched as Mermaid does:
 * exactly, with an optional colon before it.
 */
const wrapped = (statement: string, words: Span): string =>
	/^:?(?:no)?wrap:\s*/.exec(statement.slice(words.from, words.to))?.[0] ?? "";

/**
 * An edit to a sequence statement, changing only the spans it edits (a message's text, ends and
 * arrow, a note's text and place, a block's text, a participant's alias) and keeping the rest of the
 * statement as it is: `+` and `-` activations, `create`, a participant's `@{}` type. The text as it
 * was means nothing this statement prints changed. Null means "can't edit": where the
 * statement doesn't have the shape the declaration says.
 */
export const editStatement = (
	text: string,
	was: SequenceDeclared,
	now: SequenceDeclared,
): string | null => {
	if (was.kind !== now.kind) {
		return null;
	}

	if (was.kind === "message" && now.kind === "message") {
		const found = new RegExp(
			String.raw`^\s*(?<from>${escaped(was.from)})\s*(?<arrow>${escaped(was.arrow)})(?:[+-])?\s*(?<to>${escaped(was.to)})(?:\s*:\s*(?<text>${TEXT_BODY}))?${TEXT_TAIL}`,
			"d",
		).exec(text);

		if (found === null) {
			return null;
		}

		const spans = [
			["from", was.from, now.from],
			["arrow", was.arrow, now.arrow],
			["to", was.to, now.to],
		] as const;

		const edits = spans.flatMap(([group, before, after]) => {
			const span = spanOf(found, group);

			if (before === after || span === null) {
				return [];
			}

			return [{ ...span, text: after }];
		});

		const words = spanOf(found, "text");

		if (was.text !== now.text) {
			if (words === null) {
				return null;
			}

			edits.push({ ...words, text: wrapped(text, words) + required(now.text, "message") });
		}

		return splice(text, edits);
	}

	if (was.kind === "note" && now.kind === "note") {
		const found = new RegExp(
			String.raw`^\s*note\s+(?<place>(?:left of|right of|over)\s+[^:]*?)\s*:\s*(?<text>${TEXT_BODY})${TEXT_TAIL}`,
			"di",
		).exec(text);

		const place = found === null ? null : spanOf(found, "place");
		const words = found === null ? null : spanOf(found, "text");

		if (place === null || words === null) {
			return null;
		}

		return splice(text, [
			...(was.placement === now.placement && was.over.join(",") === now.over.join(",")
				? []
				: [{ ...place, text: `${now.placement} ${now.over.join(",")}` }]),
			...(was.text === now.text
				? []
				: [{ ...words, text: wrapped(text, words) + required(now.text, "note") }]),
		]);
	}

	if ((was.kind === "open" || was.kind === "divider") && now.kind === was.kind) {
		const found = new RegExp(
			String.raw`^\s*(?<keyword>[a-z_]+)(?<gap>\s+)?(?<text>${TEXT_BODY})${TEXT_TAIL}`,
			"d",
		).exec(text);

		const keyword = found === null ? null : spanOf(found, "keyword");
		const words = found === null ? null : spanOf(found, "text");

		// A block's name is its keyword: renaming it is no span of its text.
		if (keyword === null || words === null || was.block !== now.block) {
			return null;
		}

		if (was.text === now.text) {
			return text;
		}

		if (now.text === "") {
			return splice(text, [{ from: keyword.to, to: words.to, text: "" }]);
		}

		const kept = wrapped(text, words);

		return splice(
			text,
			words.from === words.to
				? [{ from: words.from, to: words.to, text: ` ${kept}${entities(now.text)}` }]
				: [{ ...words, text: kept + entities(now.text) }],
		);
	}

	if (was.kind === "close") {
		return text;
	}

	if (was.kind === "column" && now.kind === "column") {
		const found = PARTICIPANT.exec(text);

		if (found === null || was.column.id !== now.column.id) {
			return null;
		}

		const edits: Array<Span & { text: string }> = [];

		if (was.column.kind !== now.column.kind) {
			const keyword = spanOf(found, "keyword");
			const config = spanOf(found, "config");
			const id = spanOf(found, "id");
			const kind = typeValue(now.column.kind);
			const bothKeywords = KEYWORDS.has(now.column.kind) && KEYWORDS.has(was.column.kind);

			const type =
				config === null
					? null
					: /"type"\s*:\s*"(?<kind>(?:[^"\\]|\\.)*)"/d.exec(text.slice(config.from, config.to));

			const hit = type?.indices?.groups?.["kind"];

			if (config !== null && hit !== undefined) {
				// A kind that a `@{ "type": ... }` gives is edited there, not in the keyword.
				edits.push({ from: config.from + hit[0], to: config.from + hit[1], text: kind });
			} else if (bothKeywords && keyword !== null) {
				// With no type, Mermaid reads the kind off the keyword (`@{ "label": "x" }` leaves it).
				edits.push({ ...keyword, text: now.column.kind });
			} else if (config !== null) {
				// A config with no type gains one, first.
				const open = config.from + text.slice(config.from, config.to).indexOf("{") + 1;
				const empty = text.slice(open, config.to - 1).trim() === "";

				edits.push({ from: open, to: open, text: ` "type": "${kind}"${empty ? " " : ","}` });
			} else if (id !== null && KEYWORDS.has(was.column.kind)) {
				if (/\s/.test(text.slice(id.from, id.to))) {
					throw new Unwritable(
						`A sequence participant whose id has a space (${JSON.stringify(text.slice(id.from, id.to))}) can't take the type ${now.column.kind}: Mermaid reads the whole line as the id.`,
					);
				}

				edits.push({ from: id.to, to: id.to, text: `@{ "type": "${kind}" }` });
			} else {
				return null;
			}
		}

		if (was.column.alias !== now.column.alias) {
			const alias = spanOf(found, "alias");
			const as = spanOf(found, "as");
			const config = spanOf(found, "config");
			const id = spanOf(found, "id");
			const edit = now.column.alias === undefined ? null : entities(now.column.alias);

			// Mermaid reads `participant Pay Service as Pay` as one id: an alias edit would rename it.
			if (id !== null && text.slice(id.from, id.to) !== was.column.id) {
				throw new Unwritable(
					`A sequence participant's id (${JSON.stringify(was.column.id)}) holds " as ", so its alias can't be edited: the line is read as the id, and the edit would rename it.`,
				);
			}

			if (alias !== null && as !== null) {
				const kept = wrapped(text, alias);

				edits.push(
					edit === null ? { from: as.from, to: as.to, text: "" } : { ...alias, text: kept + edit },
				);
			} else {
				const at = (config ?? id)?.to;

				if (at === undefined || edit === null) {
					return null;
				}

				if (id !== null && /\s/.test(text.slice(id.from, id.to))) {
					throw new Unwritable(
						`A sequence participant whose id has a space (${JSON.stringify(text.slice(id.from, id.to))}) can't take an alias: Mermaid reads the whole line as the id.`,
					);
				}

				edits.push({ from: at, to: at, text: ` as ${edit}` });
			}
		}

		return splice(text, edits);
	}

	return null;
};
