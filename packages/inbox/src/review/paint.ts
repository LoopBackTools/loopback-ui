import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { RefObject } from "react";
import { isElement } from "../guards.ts";
import { STANDS_FOR_ATTRIBUTE } from "../hast.ts";
import { diffTokensOf, lineTokensOf, loadedGrammars, loadGrammars, tokensOf } from "./syntax.ts";
import type { Colour, DiffWords, Grammars, Token } from "./syntax.ts";

/*
 * Code in colour, laid over its words as highlights of the page (the CSS Custom Highlight API): each
 * colour is a highlight, `loopback-code-keyword` and so on, which the inbox's stylesheet colours
 * (`::highlight()`), and each token a range of a text node in it. Nothing is added to the page, no
 * element and no attribute: a line's elements and words are exactly as plain code's are, which
 * selecting words, picking lines and commenting on them read. A browser without the API (and jsdom)
 * draws code plain, and never loads the grammars.
 */

/** The page's own highlights and how one is made, as far as colouring code goes. */
interface Painting {
	readonly CSS?: { readonly highlights?: HighlightRegistry | undefined } | undefined;
	readonly Highlight?: (new () => Highlight) | undefined;
}

/** The page's registry of highlights and how one is made, where the browser has them. */
const painting = ():
	| { readonly registry: HighlightRegistry; readonly Made: new () => Highlight }
	| undefined => {
	const page: Painting = globalThis;
	const registry = page.CSS?.highlights;
	const Made = page.Highlight;

	return registry === undefined || Made === undefined ? undefined : { registry, Made };
};

/** The page's highlight a colour is laid by, made and named the first time it is laid. */
const highlightOf = (
	{ registry, Made }: NonNullable<ReturnType<typeof painting>>,
	colour: Shade,
): Highlight => {
	const name = `loopback-code-${colour}`;
	const found = registry.get(name);

	if (found !== undefined) {
		return found;
	}

	const made = new Made();
	registry.set(name, made);

	return made;
};

/**
 * The grammars code is read by, once loaded, where `wanted`: there is a language to colour, and the
 * page can lay colours. Loading starts the first time they are wanted; `undefined` until then.
 */
const useGrammars = (wanted: boolean): Grammars | undefined => {
	const [loaded, setLoaded] = useState(loadedGrammars);
	const can = wanted && painting() !== undefined;

	useEffect(() => {
		if (!can || loaded !== undefined) {
			return undefined;
		}

		let live = true;
		loadGrammars().then(
			(grammars) => {
				if (live) {
					setLoaded(grammars);
				}
			},
			// The grammars didn't load: the code stays plain, and the next to want them tries again.
			() => {},
		);

		return () => {
			live = false;
		};
	}, [can, loaded]);

	return can ? loaded : undefined;
};

/**
 * What the page lays a token's words in: its colour, but for a comment on a line a comment is on,
 * which is drawn in a lighter grey (`comment-noted`), as the comment grey falls under 4.5:1 on the
 * noted line's tint.
 */
type Shade = Colour | "comment-noted";

/**
 * A line as the page draws it, the tokens of its words, and whether a comment is on it (`noted`);
 * `null` for one left as it is drawn.
 */
type Painted = {
	readonly text: string;
	readonly tokens: ReadonlyArray<Token>;
	readonly noted: boolean;
} | null;

/** The shade a token of a line is laid in (`Shade`). */
const shadeOf = (colour: Colour, noted: boolean): Shade =>
	noted && colour === "comment" ? "comment-noted" : colour;

/** Whether a node is text. */
const isText = (node: Node): node is Text => node.nodeType === node.TEXT_NODE;

/**
 * The ranges the tokens of a line are laid over, in the element its words are drawn in: each token's
 * words in each text node of the element, a mark drawn in place of a character that draws nothing
 * (`STANDS_FOR_ATTRIBUTE`) keeping its own colours. None where the element's words aren't the line's,
 * so a colour is never laid over words it wasn't read from.
 */
const rangesIn = (
	element: Element,
	{ text, tokens, noted }: NonNullable<Painted>,
): ReadonlyArray<readonly [Shade, StaticRange]> => {
	if (tokens.length === 0) {
		return [];
	}

	const pieces: Array<{ readonly node: Text; readonly start: number }> = [];
	let written = "";

	const walk = (node: Node) => {
		for (const child of node.childNodes) {
			if (isText(child)) {
				pieces.push({ node: child, start: written.length });
				written += child.data;
			} else if (isElement(child)) {
				const stands = child.getAttribute(STANDS_FOR_ATTRIBUTE);

				if (stands === null) {
					walk(child);
				} else {
					written += stands;
				}
			}
		}
	};

	walk(element);

	if (written !== text) {
		return [];
	}

	const ranges: Array<readonly [Shade, StaticRange]> = [];
	let first = 0;

	for (const token of tokens) {
		// The pieces that end before the token starts have none of it.
		while (first < pieces.length) {
			const piece = pieces[first];

			if (piece === undefined || piece.start + piece.node.length > token.start) {
				break;
			}

			first++;
		}

		for (let at = first; at < pieces.length; at++) {
			const { node, start } = pieces[at] ?? { node: undefined, start: token.end };

			if (node === undefined || start >= token.end) {
				break;
			}

			const from = Math.max(token.start, start) - start;
			const to = Math.min(token.end, start + node.length) - start;

			if (to > from) {
				ranges.push([
					shadeOf(token.colour, noted),
					new StaticRange({
						startContainer: node,
						startOffset: from,
						endContainer: node,
						endOffset: to,
					}),
				]);
			}
		}
	}

	return ranges;
};

/**
 * Lays each line's colours over the words it is drawn in, once it is on the page: with `each`, line
 * `at` of `lines` in the `at`th element the box draws a line's words in (`.loopback-code`), or else
 * the one line in the box itself. Nothing is laid where the box draws more or fewer lines than
 * `lines`, and the colours are taken up again as what is drawn changes, or goes.
 */
const usePaint = (
	box: RefObject<HTMLElement | null>,
	lines: ReadonlyArray<Painted> | undefined,
	each: boolean,
): void => {
	useLayoutEffect(() => {
		const page = painting();
		const drawn = box.current;

		if (page === undefined || drawn === null || lines === undefined) {
			return undefined;
		}

		const elements = each ? [...drawn.querySelectorAll(".loopback-code")] : [drawn];

		if (elements.length !== lines.length) {
			return undefined;
		}

		const laid: Array<readonly [Highlight, StaticRange]> = [];

		for (const [at, line] of lines.entries()) {
			const element = elements[at];

			if (line === null || element === undefined) {
				continue;
			}

			for (const [colour, range] of rangesIn(element, line)) {
				const highlight = highlightOf(page, colour);
				highlight.add(range);
				laid.push([highlight, range]);
			}
		}

		return () => {
			for (const [highlight, range] of laid) {
				highlight.delete(range);
			}
		};
	}, [box, lines, each]);
};

/**
 * Colours code drawn whole in `box`, one element of words, a snippet in markdown or a command, as
 * `language` reads it; nothing where it names none.
 */
export const useColouredWhole = (
	box: RefObject<HTMLElement | null>,
	text: string,
	language: string | undefined,
): void => {
	const grammars = useGrammars(language !== undefined);

	const painted = useMemo(
		() =>
			grammars === undefined || language === undefined
				? undefined
				: [{ text, tokens: tokensOf(grammars, language, text), noted: false }],
		[grammars, language, text],
	);

	usePaint(box, painted, false);
};

/**
 * Colours lines of code drawn in `box`, each in an element of its own, as `language` reads them, read
 * as the one text they are; nothing where it names none. A line `noted` says, by where it is among
 * them, a comment is on, keeps its colours, a comment in it in the noted grey (`Shade`).
 */
export const useColouredLines = (
	box: RefObject<HTMLElement | null>,
	lines: ReadonlyArray<string>,
	language: string | undefined,
	noted: ((at: number) => boolean) | undefined,
): void => {
	const grammars = useGrammars(language !== undefined);

	const tokens = useMemo(
		() =>
			grammars === undefined || language === undefined
				? undefined
				: lineTokensOf(grammars, language, lines),
		[grammars, language, lines],
	);

	const painted = useMemo(
		() =>
			tokens?.map((line, at): Painted => ({
				text: lines[at] ?? "",
				tokens: line,
				noted: noted?.(at) === true,
			})),
		[tokens, lines, noted],
	);

	usePaint(box, painted, true);
};

/** A file's lines of a diff, and the language its name says they are in, if any. */
export interface DiffPart {
	readonly language: string | undefined;
	readonly lines: ReadonlyArray<DiffWords>;
}

/**
 * Colours the lines of a diff drawn in `box`, each in an element of its own, file after file, each
 * file's as its language reads its old and new sides (`diffTokensOf`); a file whose name names none
 * is left plain. A line `noted` says, by where it is among all of them, a comment is on, keeps its
 * colours, a comment in it in the noted grey (`Shade`).
 */
export const useColouredDiff = (
	box: RefObject<HTMLElement | null>,
	parts: ReadonlyArray<DiffPart>,
	noted: ((at: number) => boolean) | undefined,
): void => {
	const grammars = useGrammars(parts.some((part) => part.language !== undefined));

	// Read again only as the diff changes, not as the lines a comment is on do.
	const tokens = useMemo(
		() =>
			grammars === undefined
				? undefined
				: parts.flatMap(({ language, lines }) =>
						language === undefined ? lines.map(() => []) : diffTokensOf(grammars, language, lines),
					),
		[grammars, parts],
	);

	const painted = useMemo(() => {
		const lines = parts.flatMap((part) => part.lines);

		return tokens === undefined
			? undefined
			: lines.map((line, at): Painted => ({
					text: line.text,
					tokens: tokens[at] ?? [],
					noted: noted?.(at) === true,
				}));
	}, [tokens, parts, noted]);

	usePaint(box, painted, true);
};
