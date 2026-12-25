import { markedText } from "../../unseen.tsx";
import type { Size } from "./layout.ts";

/** How wide a line's label is at most, its pill and all: a longer one goes over more lines. */
const WIDEST = 240;

/**
 * How a line's label is set (spec §7.9): 14px in a pill, 8 either side of its words and a hairline edge,
 * 24 high on one line and 20 more for each line more.
 */
export const LABEL =
	"w-max max-w-[240px] rounded-md border px-2 py-px text-center text-[14px] leading-5 wrap-anywhere";

const LINE = 20;
const ONE_LINE = 24;
const BESIDE = 18;

/** How wide a label's pill is reckoned on one line: its words at about 7px a letter. */
export const labelWidth = (words: string): number => Math.ceil(words.length * 7) + BESIDE;

/** Text as wrapping sees it: how long each of its words is, and the longest of them, in letters. */
export interface Words {
	readonly lengths: ReadonlyArray<number>;
	readonly longest: number;
}

/** Read once for a box, however many sizes it is tried at: a label can be a whole file by mistake. */
export const wordsOf = (text: string): Words => {
	const lengths: Array<number> = [];
	let longest = 0;

	for (const { 0: word } of text.matchAll(/\S+/g)) {
		lengths.push(word.length);
		longest = Math.max(longest, word.length);
	}

	return { lengths, longest };
};

/**
 * How many lines words take in `width` pixels at `letter` pixels a letter: a line breaks between words,
 * and a word too long for a line breaks across lines, as the box's words wrap. One for no words.
 */
export const wrapped = ({ lengths }: Words, width: number, letter: number): number => {
	const room = Math.max(1, Math.floor(width / letter));
	let lines = 1;
	let used = 0;

	for (const length of lengths) {
		const needed = used === 0 ? length : used + 1 + length;

		if (needed <= room) {
			used = needed;
		} else if (length <= room) {
			lines += used === 0 ? 0 : 1;
			used = length;
		} else {
			// A word longer than a line goes on lines of its own, its last part beginning the next.
			lines += (used === 0 ? 0 : 1) + Math.ceil(length / room) - 1;
			used = length % room || room;
		}
	}

	return lines;
};

/** How many lines `text` takes in `width` pixels at `letter` pixels a letter (`wrapped`). */
export const linesOf = (text: string, width: number, letter: number): number =>
	wrapped(wordsOf(text), width, letter);

/** A label's size as it is reckoned, where nothing is laid out, as in a test. */
const reckoned = (words: string): Size => {
	const width = labelWidth(words);

	return width <= WIDEST
		? { width, height: ONE_LINE }
		: { width: WIDEST, height: ONE_LINE + LINE * (linesOf(words, WIDEST - BESIDE, 7) - 1) };
};

/**
 * How large a label's pill is drawn, read off the pill itself, set out of sight: the boxes are placed
 * by it, and so is the label, before anything is drawn.
 */
export const labelSize = (words: string): Size => {
	if (typeof document === "undefined") {
		return reckoned(words);
	}

	const pill = document.createElement("span");
	pill.className = LABEL;
	pill.textContent = markedText(words);
	pill.style.cssText = "position:absolute;top:0;left:0;visibility:hidden";
	document.body.append(pill);
	const { width, height } = pill.getBoundingClientRect();
	pill.remove();

	return width > 0 && height > 0
		? { width: Math.ceil(width), height: Math.ceil(height) }
		: reckoned(words);
};
