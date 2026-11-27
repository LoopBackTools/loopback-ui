import { diffFiles, isHeadField, LIMITS } from "@loopbacktools/client";
import type { Block, HeadField, Spot } from "@loopbacktools/client";
import { Match } from "effect";
import { isElement, isString } from "../guards.ts";
import { STANDS_FOR_ATTRIBUTE } from "../hast.ts";
import type { PropertyValue } from "../hast.ts";
import { splitPath } from "../path.ts";
import type { Fell } from "./draft.ts";
import { isSaid } from "./place.ts";
import type { On } from "./place.ts";

/** A fraction from 0 to 1, to four places: as finely as a pointer can place a spot. */
const fraction = (value: number, of: number): number =>
	of <= 0 ? 0 : Math.round(Math.min(1, Math.max(0, value / of)) * 10_000) / 10_000;

/**
 * Where `x` and `y`, on the page, fall on `box`, an image's box on the page: as fractions of its width
 * and its height, each held to 0 to 1, so a spot past its edge is on its edge.
 */
export const pointOf = (
	box: {
		readonly left: number;
		readonly top: number;
		readonly width: number;
		readonly height: number;
	},
	x: number,
	y: number,
): Spot => ({ x: fraction(x - box.left, box.width), y: fraction(y - box.top, box.height) });

/**
 * What marks something drawn in a block that isn't the block's own: a comment, its composer, the
 * button that offers one. Words selected across one of these aren't a quote of the block.
 */
export const ASIDE = "data-aside";

/**
 * Words selected for a note, kept to the most Loopback takes of a quote (`LIMITS.quoteLength`): cut
 * where the last word that fits ends, so what the note is on still reads as words of the block, or at
 * the limit itself where one word runs past it.
 */
const capped = (words: string): string => {
	if (words.length <= LIMITS.quoteLength) {
		return words;
	}

	const end = words.lastIndexOf(" ", LIMITS.quoteLength);

	return words.slice(0, end > 0 ? end : LIMITS.quoteLength);
};

/** The elements that set their words apart from what is around them, as a reader sees a new line. */
const BLOCKS = new Set([
	"P",
	"LI",
	"UL",
	"OL",
	"H1",
	"H2",
	"H3",
	"H4",
	"H5",
	"H6",
	"BLOCKQUOTE",
	"PRE",
	"TABLE",
	"TR",
	"TD",
	"TH",
	"DL",
	"DT",
	"DD",
	"DIV",
	"FIGURE",
	"SECTION",
	"HR",
]);

/**
 * The words of what a selection holds, as the block has them: a mark drawn in place of a character
 * (`STANDS_FOR_ATTRIBUTE`) as the character it stands for, a line break as a new line, and each
 * block's words set apart by a space.
 */
const wordsIn = (node: Node): string => {
	if (node.nodeType === node.TEXT_NODE) {
		return node.textContent ?? "";
	}

	if (isElement(node)) {
		const stands = node.getAttribute(STANDS_FOR_ATTRIBUTE);

		if (stands !== null) {
			return stands;
		}

		if (node.tagName === "BR") {
			return "\n";
		}

		const words = [...node.childNodes].map(wordsIn).join("");

		return BLOCKS.has(node.tagName) ? ` ${words} ` : words;
	}

	return [...node.childNodes].map(wordsIn).join("");
};

/** Where a text's words are, in the reader's language, where the browser can say. */
const WORDS =
	"Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "word" }) : undefined;

/**
 * The word of `node`'s text that the character at `offset` is in, by where it starts and ends there;
 * `undefined` where the character is in none, or the node isn't text.
 */
const wordAround = (node: Node, offset: number) => {
	if (node.nodeType !== node.TEXT_NODE) {
		return undefined;
	}

	const at = WORDS?.segment(node.textContent ?? "").containing(offset);

	return at?.isWordLike === true
		? { start: at.index, end: at.index + at.segment.length }
		: undefined;
};

/**
 * `range` with the words it starts and ends inside taken in whole: a drag that starts past the middle
 * of a word's first letter leaves the letter out, as one that stops short of its last does.
 */
const wholeWords = (range: Range): Range => {
	const whole = range.cloneRange();
	const first = wordAround(range.startContainer, range.startOffset);
	const last = wordAround(range.endContainer, range.endOffset - 1);

	if (first !== undefined) {
		whole.setStart(range.startContainer, first.start);
	}

	if (last !== undefined) {
		whole.setEnd(range.endContainer, last.end);
	}

	return whole;
};

/** What a triple click selects one of: a paragraph, a list item, a heading, a quote, a cell. */
const PASSAGE = "p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, dt, dd";

/**
 * `range`, ending where the words of the passage it starts in end, where it runs on past them only to
 * the very start of what follows, taking nothing of it but what the inbox drew beside them (`ASIDE`), as
 * a triple click selects a passage: Chrome ends it at the start of the next element, which may be in
 * another part, in none, or in the comment drawn under a list item's or a cell's words, inside it. A
 * passage's words end before that comment, or else at its end. Otherwise `range` as it is.
 */
export const passageOf = (range: Range): Range => {
	const start = range.startContainer;
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	const element = start instanceof Element ? start : start.parentElement;
	const passage = element?.closest(PASSAGE);

	if (passage === null || passage === undefined) {
		return range;
	}

	// Where the passage's own words end: before a comment drawn inside it, or at its end.
	const ownEnd = document.createRange();
	const drawn = passage.querySelector(`:scope > [${ASIDE}]`);

	if (drawn === null) {
		ownEnd.setStart(passage, passage.childNodes.length);
	} else {
		ownEnd.setStartBefore(drawn);
	}

	if (ownEnd.comparePoint(range.endContainer, range.endOffset) <= 0) {
		return range;
	}

	const past = ownEnd.cloneRange();
	past.setEnd(range.endContainer, range.endOffset);
	const taken = past.cloneContents();

	for (const aside of taken.querySelectorAll(`[${ASIDE}]`)) {
		aside.remove();
	}

	if ((taken.textContent ?? "").trim() !== "") {
		return range;
	}

	const kept = range.cloneRange();
	kept.setEnd(ownEnd.startContainer, ownEnd.startOffset);

	return kept;
};

/**
 * The words selected in `block`, each whole (`wholeWords`), whitespace as a reader sees it (each run one
 * space, none at the ends), when the selection lies inside the block, a triple-clicked passage's
 * ending where the passage does (`passageOf`), and nothing the inbox drew beside
 * its words is in it, kept to the most a quote may hold (`capped`). `undefined` otherwise. A character that draws
 * nothing, which the block draws as a mark of its code point, is quoted as the character it is, so
 * the quote is the block's own words.
 */
export const quoteIn = (block: HTMLElement, selection: Selection): string | undefined => {
	if (selection.rangeCount === 0 || selection.isCollapsed) {
		return undefined;
	}

	const range = passageOf(selection.getRangeAt(0));

	if (!block.contains(range.startContainer) || !block.contains(range.endContainer)) {
		return undefined;
	}

	for (const aside of block.querySelectorAll(`[${ASIDE}]`)) {
		if (range.intersectsNode(aside)) {
			return undefined;
		}
	}

	const words = wordsIn(wholeWords(range).cloneContents()).replaceAll(/\s+/g, " ").trim();

	return words === "" ? undefined : capped(words);
};

/** Lines of a code block or a diff, picked: from which to which, on a diff's side, in its nth file. */
export interface PickedLines {
	readonly start: number;
	readonly end: number;
	readonly side: "old" | "new";
	readonly file: number;
}

/** The line of code `node` is in, as its row says it (`data-line`). */
export const lineOf = (node: Node): HTMLElement | null => {
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	const element = node instanceof Element ? node : node.parentElement;

	return element?.closest<HTMLElement>("[data-line]") ?? null;
};

/** The part of `node`'s contents that `range` takes in: empty where it takes in none of them. */
const partOf = (range: Range, node: Node): Range => {
	const part = document.createRange();
	part.selectNodeContents(node);

	if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) {
		part.setStart(range.startContainer, range.startOffset);
	}

	if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) {
		part.setEnd(range.endContainer, range.endOffset);
	}

	return part;
};

/**
 * The lines of code in `block` the selection takes in, where it starts on one and takes in nothing but
 * lines of one file there. A line it only touches the edge of isn't one of them, as a triple click's
 * selection touches what follows the line clicked. A comment is on lines of one side, so one that runs
 * over both a diff's old lines and its new ones is on the new. `undefined` for a selection of anything
 * else.
 */
export const linesIn = (block: HTMLElement, selection: Selection): PickedLines | undefined => {
	if (selection.rangeCount === 0 || selection.isCollapsed) {
		return undefined;
	}

	const range = selection.getRangeAt(0);

	const rows = [...block.querySelectorAll<HTMLElement>("[data-line]")].filter(
		(row) => partOf(range, row.querySelector("code") ?? row).toString() !== "",
	);

	const [first] = rows;
	const last = rows.at(-1);

	if (first === undefined || last === undefined) {
		return undefined;
	}

	// What follows the last line, up to where the selection ends, less what the inbox drew there, the
	// offer to comment itself among it: words there are no line's.
	const after = range.cloneRange();
	after.setStartAfter(last);
	const following = after.cloneContents();

	for (const aside of following.querySelectorAll(`[${ASIDE}]`)) {
		aside.remove();
	}

	if (
		lineOf(range.startContainer) === null ||
		(lineOf(range.endContainer) === null && following.textContent.trim() !== "") ||
		(lineOf(range.endContainer) !== null && !block.contains(range.endContainer)) ||
		rows.some((row) => row.dataset.file !== first.dataset.file)
	) {
		return undefined;
	}

	const side = rows.some((row) => row.dataset.side !== "old") ? "new" : "old";

	const numbers = rows.flatMap((row) =>
		(row.dataset.side ?? "new") === side ? [Number(row.dataset.line)] : [],
	);

	return {
		start: Math.min(...numbers),
		end: Math.max(...numbers),
		side,
		file: Number(first.dataset.file ?? 0),
	};
};

/** A number at two digits at least, as a clock writes its minutes and seconds. */
const two = (value: number) => String(value).padStart(2, "0");

/** A moment of a video, as its player shows one: "0:42", "12:05", "1:02:09". */
export const timeLabel = (seconds: number): string => {
	const whole = Math.max(0, Math.floor(seconds));
	const hours = Math.floor(whole / 3600);
	const minutes = Math.floor((whole % 3600) / 60);

	return hours > 0
		? `${hours}:${two(minutes)}:${two(whole % 60)}`
		: `${minutes}:${two(whole % 60)}`;
};

/**
 * Each field of what an ask shows beside its blocks, as a person would name it: a comment on the whole
 * of one says it is on it ("The title"), and its "Comment on …" button names it.
 */
export const FIELD_NAMES = {
	title: "the title",
	summary: "the summary",
	body: "the update's words",
	context: "the context",
} as const satisfies Record<HeadField, string>;

/**
 * A block as a person would name it: by its file or caption, or else by its place among the
 * review's parts ("part 3").
 */
export const blockName = (block: Block, number: number): string => {
	switch (block.type) {
		case "markdown":
		case "code":
		case "diff":
			return block.filename ?? `part ${number}`;
		case "image":
		case "video":
		case "diagram":
			return block.caption ?? `part ${number}`;
		default:
			return `part ${number}`;
	}
};

/** What a comment fell from, as its card says (`fellWords`). */
const FELL_WORDS: Readonly<Record<Fell, string>> = {
	quote: "The words you commented on changed",
	lines: "The lines you commented on changed",
	spot: "The spot you commented on changed",
	moment: "The moment you commented on changed",
	region: "The part you commented on changed",
};

/**
 * What a comment's card says where an edit took away what it was on and it fell to the whole of its
 * part (`Fell`), in one sentence: "The words you commented on changed, so this comment now covers all
 * of the update's words." `block` is the block it is on now, where it is on one.
 */
export const fellWords = (fell: Fell, on: On, block: Block | undefined): string => {
	const part = isSaid(on)
		? "the agent's answer"
		: isHeadField(on.block)
			? FIELD_NAMES[on.block]
			: block === undefined
				? `part ${on.block}`
				: blockName(block, on.block);

	return `${FELL_WORDS[fell]}, so this comment now covers all of ${part}.`;
};

/** "line 42", "lines 42 to 44". */
const linesWords = (start: number, end: number): string =>
	start === end ? `line ${start}` : `lines ${start} to ${end}`;

/** A sentence's start with its first letter a capital. */
const capital = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/**
 * The file in a diff a line is in, by the number its side gives it: the file a comment on it names,
 * or else the first file with that line. A diff of several files numbers each from its own start,
 * so a number can be in more than one.
 */
const diffFileOf = (
	block: Extract<Block, { type: "diff" }>,
	line: number,
	side: "old" | "new",
): string | undefined =>
	diffFiles(block.diff, block.filename).find((file) => file[side].has(line))?.path;

/**
 * What a comment is on, in words, for its card: the quote, the lines and their file ("retry.ts, lines
 * 23 to 24"), the region's label, the moment ("At 0:42") or the node; or that it
 * is on a part named by a word (the title, the summary) or an answer of the agent's. `undefined` for a comment on a whole block, or on a spot no region holds, which its place says enough about.
 */
export const anchorWords = (block: Block | undefined, on: On): string | undefined => {
	if (on.quote !== undefined) {
		return on.quote;
	}

	if (isSaid(on)) {
		return "The agent's answer";
	}

	if (isHeadField(on.block)) {
		return capital(FIELD_NAMES[on.block]);
	}

	if (on.lines !== undefined) {
		const picked = on.lines;
		const { start, end, side } = picked;
		const lines = linesWords(start, end);

		const file = Match.value(block).pipe(
			Match.when({ type: "code" }, (code) => code.filename),
			Match.when({ type: "diff" }, (diff) => picked.file ?? diffFileOf(diff, start, side ?? "new")),
			Match.orElse(() => undefined),
		);

		const named = side === "old" ? `removed ${lines}` : lines;

		return file === undefined ? capital(named) : `${splitPath(file).name}, ${named}`;
	}

	if (on.region !== undefined) {
		return block?.type === "image"
			? (block.regions?.find((region) => region.id === on.region)?.label ?? on.region)
			: on.region;
	}

	if (on.time !== undefined) {
		return `At ${timeLabel(on.time)}`;
	}

	return undefined;
};

/** A comment on words of a markdown block, as the block's marks need it: its key and its quote. */
export interface Mark {
	readonly key: string;
	readonly quote: string;
}

/**
 * The parts of rendered markdown a marked passage's comments are read from. Only what the plugin
 * touches: a text, or an element and what it holds.
 */
interface HastText {
	readonly type: "text";
	value: string;
}

interface HastElement {
	readonly type: "element";
	tagName: string;
	properties: Record<string, PropertyValue>;
	children: Array<HastNode>;
}

type HastNode = HastText | HastElement | { readonly type: "comment" | "doctype" | "raw" };

interface HastRoot {
	children: Array<HastNode>;
}

/** What a quote can lie in and its comments be drawn under: a paragraph, a list item, a heading. */
const PASSAGES = new Set([
	"p",
	"li",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"blockquote",
	"td",
	"th",
	"dt",
	"dd",
]);

/** The hast property that names the comments drawn under a passage: `data-notes` on the page. */
export const NOTES = "dataNotes";

/** The comments a passage of rendered markdown has under it, by the hast property `NOTES` names. */
export const notesOf = (node: HastElement | undefined): ReadonlyArray<string> => {
	const properties = node?.properties;
	const notes = properties?.[NOTES];

	return isString(notes) ? notes.split(" ").filter((key) => key !== "") : [];
};

/** Whitespace as a reader sees it: each run one space, none at the ends. */
const collapse = (words: string): string => words.replaceAll(/\s+/g, " ").trim();

/** An element's words, and where each of their characters is in its texts. */
interface Flattened {
	readonly words: string;
	readonly at: ReadonlyArray<{ node: HastText; offset: number }>;
}

/**
 * An element's words as a reader sees them, and where each of their characters is in its texts.
 * Code blocks are left out: they are drawn whole, not as the words they hold.
 */
const flatten = (element: HastElement): Flattened => {
	let words = "";
	const at: Array<{ node: HastText; offset: number }> = [];

	const visit = (node: HastNode) => {
		if (node.type === "text") {
			for (let offset = 0; offset < node.value.length; offset++) {
				const char = node.value.charAt(offset);
				const space = /\s/.test(char);

				if (space && (words === "" || words.endsWith(" "))) {
					continue;
				}

				words += space ? " " : char;
				at.push({ node, offset });
			}
		} else if (node.type === "element" && node.tagName !== "pre") {
			for (const child of node.children) {
				visit(child);
			}
		}
	};

	for (const child of element.children) {
		visit(child);
	}

	return { words, at };
};

/**
 * Underlines `quote`'s first place in `passage`, as BGS-0 underlines what a comment is on: each text
 * it runs through split, and the part in it wrapped in a span named by the comment (`data-quote`).
 */
const underline = (passage: HastElement, quote: string, key: string, className: string) => {
	const { words, at } = flatten(passage);
	const start = words.indexOf(quote);

	if (start === -1) {
		return;
	}

	const covered = new Map<HastText, { from: number; to: number }>();

	for (const { node, offset } of at.slice(start, start + quote.length)) {
		const was = covered.get(node);
		covered.set(node, { from: was?.from ?? offset, to: offset + 1 });
	}

	const split = (node: HastText): Array<HastNode> => {
		const part = covered.get(node);

		if (part === undefined) {
			return [node];
		}

		return [
			...(part.from > 0 ? [{ type: "text" as const, value: node.value.slice(0, part.from) }] : []),
			{
				type: "element",
				tagName: "span",
				properties: { className: [className], dataQuote: key },
				children: [{ type: "text", value: node.value.slice(part.from, part.to) }],
			},
			...(part.to < node.value.length
				? [{ type: "text" as const, value: node.value.slice(part.to) }]
				: []),
		];
	};

	const visit = (element: HastElement) => {
		element.children = element.children.flatMap((child) => {
			if (child.type === "text") {
				return split(child);
			}

			if (child.type === "element" && child.tagName !== "pre") {
				visit(child);
			}

			return [child];
		});
	};

	visit(passage);
};

/**
 * A rehype plugin for markdown a review's comments quote: each quote underlined (with `className`)
 * in the deepest passage that holds it, a list item's paragraph rather than its list, and the
 * passage named by its comments (`NOTES`), so they can be drawn under it. Comments whose quote no
 * passage holds whole, one that runs from one paragraph into the next, say, are named by an `aside`
 * at the block's end.
 */
export const marking =
	(marks: ReadonlyArray<Mark>, className: string) =>
	() =>
	(root: HastRoot): void => {
		const passages: Array<{ readonly element: HastElement; readonly depth: number }> = [];

		const collect = (node: HastNode, depth: number) => {
			if (node.type !== "element" || node.tagName === "pre") {
				return;
			}

			if (PASSAGES.has(node.tagName)) {
				passages.push({ element: node, depth });
			}

			for (const child of node.children) {
				collect(child, depth + 1);
			}
		};

		for (const child of root.children) {
			collect(child, 0);
		}

		const elsewhere: Array<string> = [];

		for (const { key, quote } of marks) {
			const words = collapse(quote);
			let best: { readonly element: HastElement; readonly depth: number } | undefined;

			for (const passage of passages) {
				if (
					(best === undefined || passage.depth > best.depth) &&
					words !== "" &&
					flatten(passage.element).words.includes(words)
				) {
					best = passage;
				}
			}

			if (best === undefined) {
				elsewhere.push(key);
				continue;
			}

			underline(best.element, words, key, className);
			best.element.properties[NOTES] = [...notesOf(best.element), key].join(" ");
		}

		if (elsewhere.length > 0) {
			root.children.push({
				type: "element",
				tagName: "aside",
				properties: { [NOTES]: elsewhere.join(" ") },
				children: [],
			});
		}
	};
