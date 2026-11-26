import { foldWord, plainLines, questionKey, searchWords, splitWords } from "@loopbacktools/client";
import type { Ask, Entry, Question, SearchWords } from "@loopbacktools/client";
import { headline } from "./asks.ts";

/**
 * Words as the server's search finds them: an ask's words as the contract reads them
 * (`searchWords`), split as it splits them (`splitWords`) and folded as it folds them, case and
 * accents aside (`foldWord`), each found as written, never stemmed. The UI marks the words a search
 * found with these, and so bolds what the server matched.
 */

/** A word: a run of letters, numbers and combining marks. */
const WORD = /[\p{L}\p{N}\p{M}]+/gu;

/** A query's words, folded: what the server matches each word of an ask against. */
export const queryWords = (query: string): ReadonlySet<string> =>
	new Set(splitWords(query).map(foldWord));

/** A line of text in parts, each one of the query's words or what lies between them. */
export interface Matched {
	readonly parts: ReadonlyArray<{ readonly text: string; readonly hit: boolean }>;
}

/** `text` in parts: each word that folds to one of `words` is a hit, the rest as it is between them. */
export const marked = (text: string, words: ReadonlySet<string>): Matched => {
	const parts: Array<{ text: string; hit: boolean }> = [];
	let from = 0;

	for (const match of text.matchAll(WORD)) {
		if (!words.has(foldWord(match[0]))) {
			continue;
		}

		if (match.index > from) {
			parts.push({ text: text.slice(from, match.index), hit: false });
		}

		parts.push({ text: match[0], hit: true });
		from = match.index + match[0].length;
	}

	if (from < text.length) {
		parts.push({ text: text.slice(from), hit: false });
	}

	return { parts };
};

/** Markdown the person wrote, as it reads, a block a line (`plainLines`): none where there is none. */
const prose = (markdown: string | undefined): ReadonlyArray<string> =>
	markdown === undefined ? [] : plainLines(markdown);

/** Whether a reply is the person's own: theirs by name, or in an inbox that names no one. */
const isMine = (entry: Entry, me: string | undefined): boolean =>
	entry.author === "human" && (entry.by === undefined || me === undefined || entry.by.id === me);

/**
 * The person's answers as EJ6-0 phrases them: in an ask of one question, "You chose <labels>" and
 * their own words; in one of several, each under its question, "Database: Neon, on the Scale plan".
 */
const answersOf = (ask: Ask, me: string | undefined): ReadonlyArray<string> => {
	if (ask.kind !== "question") {
		return [];
	}

	const entry = ask.thread.findLast(
		(each) => isMine(each, me) && each.author === "human" && each.reply.outcome === "answered",
	);

	if (entry?.author !== "human" || entry.reply.outcome !== "answered") {
		return [];
	}

	const { questions } = ask.prompt;
	const single = questions.length === 1;
	const byKey = new Map(entry.reply.answers.map((answer) => [answer.question, answer]));

	// Each question by its label, as the closed ask shows it: its header, or its number.
	const asked: Array<{ readonly label: string; readonly key: string }> = questions.map(
		(question: Question, index) => ({
			label: question.header ?? `Question ${index + 1}`,
			key: questionKey(question, index),
		}),
	);

	// An answer that names no question the ask holds goes last, under the name it gives.
	const rest = entry.reply.answers
		.filter((answer) => !asked.some((question) => question.key === answer.question))
		.map((answer) => ({ label: answer.question, key: answer.question }));

	return [...asked, ...rest].flatMap(({ label, key }) => {
		const answer = byKey.get(key);

		if (answer === undefined) {
			return [];
		}

		const labels = answer.selected.join(", ");
		const chose = labels === "" ? [] : [single ? `You chose ${labels}` : `${label}: ${labels}`];
		const words = prose(answer.text).map((line) => (single ? line : `${label}: ${line}`));

		return [...chose, ...words];
	});
};

/** An ask's words as the index holds them, read once for each copy of an ask: copies never change. */
const read = new WeakMap<Ask, SearchWords>();

const wordsOf = (ask: Ask): SearchWords => {
	const held = read.get(ask);

	if (held !== undefined) {
		return held;
	}

	const words = searchWords(ask);
	read.set(ask, words);

	return words;
};

/**
 * What an ask shows, in the index's order, its title left out: the title carries its own bold. A
 * question ask is titled by its question where it has one (`headline`), whose lines are then left
 * out too.
 */
const shownWords = (ask: Ask, words: SearchWords): ReadonlyArray<string> => {
	if (ask.kind !== "question") {
		return words.shown;
	}

	const title = new Set(plainLines(headline(ask)));

	return words.shown.filter((line) => !title.has(line));
};

/** A line's sentences: each ends at a full stop, a question mark or an exclamation mark. */
const sentencesOf = (line: string): Array<string> =>
	line
		.split(/(?<=[.!?])\s+/)
		.map((sentence) => sentence.trim())
		.filter((sentence) => sentence !== "");

/** The longest line a result shows. */
const LONGEST = 120;

/**
 * A sentence cut to LONGEST characters at the edges of words: from its start, or where its first hit
 * would fall past the end, from a word early enough to keep that hit.
 */
const cut = (sentence: string, hit: { readonly start: number; readonly end: number }): string => {
	if (sentence.length <= LONGEST) {
		return sentence;
	}

	const words = [...sentence.matchAll(WORD)].map((match) => ({
		start: match.index,
		end: match.index + match[0].length,
	}));

	const from =
		hit.end <= LONGEST
			? 0
			: (words.find((word) => word.start >= hit.end - LONGEST && word.start <= hit.start)?.start ??
				hit.start);

	const to = words.findLast((word) => word.end <= from + LONGEST && word.end > from)?.end;

	return sentence.slice(from, to ?? from + LONGEST);
};

/**
 * The line a result shows under its title: the first candidate line holding a query word, cut to its
 * sentence, at most 120 characters, ending at a word.
 *
 * The candidates, in order: the person's answers as EJ6-0 phrases them; then every reply's words,
 * notes and the agent's messages in the thread, newest first; then what the ask shows, as the server
 * indexes it (context, questions, choices, summary, markdown, steps, body, captions and region
 * labels), the title left out. Markdown is read block by block as it is drawn, never a comment it
 * hides; each block, and each line of anything else, is then read a sentence at a time. A word is a
 * hit where it folds to one of the query's words. With no hit anywhere, there is no line: the
 * title carries the bold.
 */
export const matchedLine = (
	ask: Ask,
	query: string,
	me: string | undefined,
): Matched | undefined => {
	const looked = queryWords(query);

	if (looked.size === 0) {
		return undefined;
	}

	const words = wordsOf(ask);
	const thread = words.turns.toReversed().flat();
	const candidates = [...answersOf(ask, me), ...thread, ...shownWords(ask, words)];

	for (const candidate of candidates) {
		for (const line of candidate.split("\n")) {
			for (const sentence of sentencesOf(line)) {
				const hit = [...sentence.matchAll(WORD)].find((match) => looked.has(foldWord(match[0])));

				if (hit === undefined) {
					continue;
				}

				return marked(cut(sentence, { start: hit.index, end: hit.index + hit[0].length }), looked);
			}
		}
	}

	return undefined;
};
