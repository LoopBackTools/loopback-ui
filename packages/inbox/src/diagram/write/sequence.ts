import type { SequenceModel, SequenceRow } from "../model.ts";
import { entities, Unwritable, spanOf, splice } from "./list-text.ts";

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
		throw new Unwritable(`A ${what} needs text: Mermaid refuses a line that has none.`);
	}

	return entities(text);
};

const column = (each: SequenceColumn): string => {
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

/** The `wrap:` or `nowrap:` a text starts with, which Mermaid reads out of the text, so the model's text has none. */
const wrapped = (
	statement: string,
	words: { readonly from: number; readonly to: number },
): string => /^(?:no)?wrap:\s*/i.exec(statement.slice(words.from, words.to))?.[0] ?? "";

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
	if (was.kind !== now.kind) {
		return null;
	}

	if (was.kind === "message" && now.kind === "message") {
		const found = new RegExp(
			String.raw`^\s*(?<from>${escaped(was.from)})\s*(?<arrow>${escaped(was.arrow)})(?:[+-])?\s*(?<to>${escaped(was.to)})(?:\s*:\s*(?<text>.*?))?\s*$`,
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
		const found =
			/^\s*note\s+(?<place>(?:left of|right of|over)\s+[^:]*?)\s*:\s*(?<text>.*?)\s*$/diu.exec(
				text,
			);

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
		const found = /^\s*(?<keyword>[a-z_]+)(?<rest>\s.*?)?\s*$/dsu.exec(text);

		if (found === null || was.text === now.text) {
			return found === null ? null : text;
		}

		const keyword = spanOf(found, "keyword");

		return keyword === null
			? null
			: splice(text, [
					{
						from: keyword.to,
						to: text.trimEnd().length,
						text: now.text === "" ? "" : ` ${entities(now.text)}`,
					},
				]);
	}

	if (was.kind === "close") {
		return text;
	}

	if (was.kind === "column" && now.kind === "column") {
		const found =
			/^\s*(?:create\s+)?(?:participant|actor)\s+(?<id>.+?)(?<config>\s*@\{[^}]*\})?(?<as>\s+as\s+(?<alias>.*?))?\s*$/dsu.exec(
				text,
			);

		if (found === null || was.column.alias === now.column.alias) {
			return found === null ? null : text;
		}

		const alias = spanOf(found, "alias");
		const config = spanOf(found, "config");
		const id = spanOf(found, "id");
		const edit = now.column.alias === undefined ? null : entities(now.column.alias);

		if (alias !== null) {
			// An alias the edit takes away goes with its ` as `.
			const as = spanOf(found, "as");

			return edit === null && as !== null
				? splice(text, [{ from: as.from, to: as.to, text: "" }])
				: splice(text, [{ ...alias, text: edit ?? "" }]);
		}

		const at = (config ?? id)?.to;

		return at === undefined || edit === null
			? null
			: splice(text, [{ from: at, to: at, text: ` as ${edit}` }]);
	}

	return null;
};
