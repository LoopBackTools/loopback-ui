import type { SequenceModel, SequenceRow } from "../model.ts";
import { entities, spanOf, splice, TEXT_BODY, Unwritable } from "./list-text.ts";
import type { Span } from "./list-text.ts";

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
		: `participant ${each.id}@{ "type": "${each.kind}" }${alias}`;
};

const withText = (head: string, text: string): string =>
	text === "" ? head : `${head} ${entities(text)}`;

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
				throw new Unwritable(`A ${declared.block} block has no divider.`);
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

const escaped = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\/-]/g, String.raw`\$&`);

/**
 * An edit to a sequence statement, changing only the spans it edits (a message's text, ends and
 * arrow, a note's text and place, a block's text, a participant's alias) and keeping the rest of the
 * statement as it is: `+` and `-` activations, `create`, a participant's `@{}` type. Null where the
 * statement doesn't have the shape the declaration says.
 */
export const editStatement = (
	text: string,
	was: SequenceDeclared,
	now: SequenceDeclared,
): string | null => {
	if (JSON.stringify(was) === JSON.stringify(now)) {
		return text;
	}

	if (was.kind !== now.kind) {
		return null;
	}

	if (was.kind === "message" && now.kind === "message") {
		const found = new RegExp(
			String.raw`^\s*(?<from>${escaped(was.from)})\s*(?<arrow>${escaped(was.arrow)})(?:[+-])?\s*(?<to>${escaped(was.to)})(?:\s*:\s*(?<text>${TEXT_BODY}))?\s*(?:#.*)?$`,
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
			String.raw`^\s*note\s+(?<place>(?:left of|right of|over)\s+[^:]*?)\s*:\s*(?<text>${TEXT_BODY})\s*(?:#.*)?$`,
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
			String.raw`^\s*(?<keyword>[a-z_]+)(?<gap>\s+)?(?<text>${TEXT_BODY})\s*(?:#.*)?$`,
			"d",
		).exec(text);

		const keyword = found === null ? null : spanOf(found, "keyword");
		const words = found === null ? null : spanOf(found, "text");

		// A block's name is its keyword: renaming it is no span of its text.
		if (keyword === null || words === null || was.block !== now.block) {
			return null;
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
		const found = new RegExp(
			String.raw`^\s*(?:create\s+)?(?<keyword>participant|actor)\s+(?<id>.+?)(?<config>\s*@\{[^}]*\})?(?<as>\s+as\s+(?<alias>${TEXT_BODY}))?\s*(?:#.*)?$`,
			"d",
		).exec(text);

		if (found === null || was.column.id !== now.column.id) {
			return null;
		}

		const edits: Array<Span & { text: string }> = [];

		if (was.column.kind !== now.column.kind) {
			const keyword = spanOf(found, "keyword");

			// Only `participant` and `actor` are a keyword's own; another kind is a `@{}` type.
			if (keyword === null || !KEYWORDS.has(now.column.kind) || !KEYWORDS.has(was.column.kind)) {
				return null;
			}

			edits.push({ ...keyword, text: now.column.kind });
		}

		if (was.column.alias !== now.column.alias) {
			const alias = spanOf(found, "alias");
			const as = spanOf(found, "as");
			const config = spanOf(found, "config");
			const id = spanOf(found, "id");
			const edit = now.column.alias === undefined ? null : entities(now.column.alias);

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

		return edits.length === 0 ? null : splice(text, edits);
	}

	return null;
};
