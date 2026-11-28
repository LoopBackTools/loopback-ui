import type { createLowlight } from "lowlight";
import { classesOf } from "../hast.ts";
import type { HastNode, HastRoot } from "../hast.ts";
import { splitPath } from "../path.ts";

/**
 * What a token of code is drawn as, each in a colour of its own, as the palette board draws them:
 * keywords violet, types and classes gold, strings green, functions and built-ins teal, numbers blue,
 * comments grey, names and keys a pale blue, and a diff's added and removed lines in its signs' green
 * and red. Punctuation and the rest are in the code's own colour.
 */
export type Colour =
	| "keyword"
	| "type"
	| "string"
	| "function"
	| "number"
	| "comment"
	| "variable"
	| "added"
	| "removed";

/** A run of a text's characters drawn in one colour, from `start` up to `end`. */
export interface Token {
	readonly start: number;
	readonly end: number;
	readonly colour: Colour;
}

/**
 * The colour of each of highlight.js's scopes that has one, as its themes colour them; a scope named
 * with a dot (`title.function`) is looked up whole, then without its last part. A scope with no
 * colour of its own takes the colour of what holds it; `null` draws its words in the code's own
 * colour whatever holds them, as the code a template string puts in it (`subst`) is.
 */
const SCOPES = new Map<string, Colour | null>([
	["keyword", "keyword"],
	["variable.language", "keyword"],
	["template-tag", "keyword"],
	["selector-tag", "keyword"],
	["selector-pseudo", "keyword"],
	["name", "keyword"],
	["section", "keyword"],
	["bullet", "keyword"],
	["doctag", "keyword"],
	["type", "type"],
	["title.class", "type"],
	["selector-class", "type"],
	["selector-id", "type"],
	["string", "string"],
	["char.escape", "string"],
	["regexp", "string"],
	["symbol", "string"],
	["code", "string"],
	["link", "string"],
	["title", "function"],
	["built_in", "function"],
	["number", "number"],
	["literal", "number"],
	["variable.constant", "number"],
	["comment", "comment"],
	["meta", "comment"],
	["quote", "comment"],
	["variable", "variable"],
	["template-variable", "variable"],
	["attr", "variable"],
	["attribute", "variable"],
	["selector-attr", "variable"],
	["property", "variable"],
	["addition", "added"],
	["deletion", "removed"],
	["subst", null],
]);

/**
 * The scope an element of highlight.js's tree draws, from its classes: `hljs-title` then `function_`
 * is `title.function`. None for an element that isn't one of its scopes.
 */
const scopeOf = (classes: ReadonlyArray<string>): string | undefined => {
	const [first, ...rest] = classes;

	return first?.startsWith("hljs-") === true
		? [first.slice("hljs-".length), ...rest.map((part) => part.replace(/_+$/, ""))].join(".")
		: undefined;
};

/** A scope's colour (`SCOPES`): its own, or its parent's; `undefined` where neither has one. */
const colourOfScope = (scope: string): Colour | null | undefined => {
	for (let parts = scope.split("."); parts.length > 0; parts = parts.slice(0, -1)) {
		const colour = SCOPES.get(parts.join("."));

		if (colour !== undefined) {
			return colour;
		}
	}

	return undefined;
};

/**
 * The tokens of highlight.js's tree of a text, in order: each run of its words with a colour, from
 * where it starts in the text, a run in the colour of the innermost scope around it that has one.
 * Runs of one colour that meet are one token.
 */
const tokensOfTree = (tree: HastRoot): ReadonlyArray<Token> => {
	const tokens: Array<Token> = [];
	let at = 0;

	const visit = (nodes: ReadonlyArray<HastNode>, colour: Colour | null) => {
		for (const node of nodes) {
			if (node.type === "text") {
				const end = at + node.value.length;
				const last = tokens.at(-1);

				if (colour !== null && end > at) {
					if (last?.colour === colour && last.end === at) {
						tokens[tokens.length - 1] = { ...last, end };
					} else {
						tokens.push({ start: at, end, colour });
					}
				}

				at = end;
			} else if (node.type === "element") {
				const scope = scopeOf(classesOf(node));
				const own = scope === undefined ? undefined : colourOfScope(scope);
				visit(node.children, own === undefined ? colour : own);
			}
		}
	};

	visit(tree.children, null);

	return tokens;
};

/** The grammars code is read by: lowlight's `common` set, highlight.js's 37 commonest languages. */
export type Grammars = ReturnType<typeof createLowlight>;

/** The grammars, once loaded. */
let grammars: Grammars | undefined;

/** The grammars as they load, the first time code is coloured. */
let loading: Promise<Grammars> | undefined;

/** The grammars, if they have loaded. */
export const loadedGrammars = (): Grammars | undefined => grammars;

/**
 * Loads the grammars, once: in a module of their own, as Mermaid and Graphviz are, so a page with no
 * code to colour never fetches them. Where they don't load, the next code to colour tries again.
 */
export const loadGrammars = (): Promise<Grammars> => {
	if (loading !== undefined) {
		return loading;
	}

	const load = import("lowlight").then(({ createLowlight, common }) => {
		grammars = createLowlight(common);

		return grammars;
	});

	loading = load;
	load.catch(() => {
		if (loading === load) {
			loading = undefined;
		}
	});

	return load;
};

/**
 * The most of a text that is coloured: 64,000 characters, as many whole lines as they hold, about
 * 2,000 lines of code. The rest is drawn plain. highlight.js read that much TypeScript in about 9 ms
 * on a laptop, and JSON, the densest in tokens, in about 14 ms, each token a range the page lays a
 * colour over; a phone takes a few times as long. A file of any size is read in that, and no more.
 */
const MOST_COLOURED = 64_000;

/** As much of `text` as is coloured (`MOST_COLOURED`): all of it, or its lines that end within it. */
const colouredPart = (text: string): string =>
	text.length <= MOST_COLOURED
		? text
		: text.slice(0, Math.max(0, text.lastIndexOf("\n", MOST_COLOURED)));

/**
 * The grammar a language's name, as an agent writes it, names: a code block's `language`, a fence's
 * first word, or a file's extension, as highlight.js knows each language's names (`ts`, `tsx`,
 * `typescript`; `sh`, `zsh`, `bash`). None for a name no grammar has.
 */
const grammarNamed = (loaded: Grammars, name: string): string | undefined => {
	const named = name.trim().toLowerCase();

	return named !== "" && loaded.registered(named) ? named : undefined;
};

/**
 * The language a file is in, by its name: a Makefile's, or the language its extension names. None for
 * a name with no extension. Whether any grammar knows it is for `tokensOf` to find.
 */
export const languageOfPath = (path: string | undefined): string | undefined => {
	if (path === undefined) {
		return undefined;
	}

	const { name } = splitPath(path);
	const dot = name.lastIndexOf(".");

	if (/^(?:gnu)?makefile$/i.test(name)) {
		return "makefile";
	}

	return dot <= 0 ? undefined : name.slice(dot + 1);
};

/**
 * The tokens of `text` in `language`, from where each starts in it, as far as it is coloured
 * (`MOST_COLOURED`); none where no grammar has the language, or highlight.js refuses the text. The
 * language is only ever the one the code is said to be in: nothing guesses one.
 */
export const tokensOf = (
	loaded: Grammars,
	language: string,
	text: string,
): ReadonlyArray<Token> => {
	const grammar = grammarNamed(loaded, language);

	if (grammar === undefined) {
		return [];
	}

	try {
		return tokensOfTree(loaded.highlight(grammar, colouredPart(text)));
	} catch {
		// A grammar highlight.js holds broken: the code is drawn plain.
		return [];
	}
};

/**
 * Tokens of `lines` written one after another, each with a line break after it, split by line: each
 * line's tokens from where the line starts, a token that runs over a line break cut in two there.
 */
export const byLine = (
	lines: ReadonlyArray<string>,
	tokens: ReadonlyArray<Token>,
): ReadonlyArray<ReadonlyArray<Token>> => {
	const lined: Array<Array<Token>> = lines.map(() => []);
	let start = 0;
	let line = 0;

	for (const token of tokens) {
		// The lines that end before the token starts have none of it.
		while (line < lines.length && start + (lines[line]?.length ?? 0) <= token.start) {
			start += (lines[line]?.length ?? 0) + 1;
			line++;
		}

		for (let at = line, from = start; at < lines.length && from < token.end; at++) {
			const length = lines[at]?.length ?? 0;
			const begins = Math.max(token.start, from) - from;
			const ends = Math.min(token.end, from + length) - from;

			if (ends > begins) {
				lined[at]?.push({ start: begins, end: ends, colour: token.colour });
			}

			from += length + 1;
		}
	}

	return lined;
};

/** The tokens of each of `lines`, in `language`, read as the one text they are. */
export const lineTokensOf = (
	loaded: Grammars,
	language: string,
	lines: ReadonlyArray<string>,
): ReadonlyArray<ReadonlyArray<Token>> =>
	byLine(lines, tokensOf(loaded, language, lines.join("\n")));

/** A line of a diff, as far as colouring it goes: what happened to it, and its words. */
export interface DiffWords {
	readonly kind: "context" | "added" | "removed";
	readonly text: string;
}

/**
 * The tokens of each of a file's diff lines, in `language`: its old lines (unchanged and removed) are
 * read as the one text they are, and its new lines (unchanged and added) as another, so a comment or a
 * string that runs over lines is read whole on each side. A removed line takes its old side's
 * tokens, and every other its new side's.
 */
export const diffTokensOf = (
	loaded: Grammars,
	language: string,
	lines: ReadonlyArray<DiffWords>,
): ReadonlyArray<ReadonlyArray<Token>> => {
	const old: Array<string> = [];
	const next: Array<string> = [];

	const places = lines.map((line) => {
		if (line.kind !== "added") {
			old.push(line.text);
		}

		if (line.kind !== "removed") {
			next.push(line.text);
		}

		return line.kind === "removed"
			? { old: true, at: old.length - 1 }
			: { old: false, at: next.length - 1 };
	});

	const oldTokens = lineTokensOf(loaded, language, old);
	const nextTokens = lineTokensOf(loaded, language, next);

	return places.map(({ old: isOld, at }) => (isOld ? oldTokens[at] : nextTokens[at]) ?? []);
};
