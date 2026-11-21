import { hasWords, questionKey } from "@loopbacktools/client";
import type { Ask, Block, Entry, Question } from "@loopbacktools/client";
import remarkGfm from "remark-gfm";
import { headline } from "./asks.ts";
import remarkParse from "remark-parse";
import { stemmer } from "stemmer";
import { unified } from "unified";

/**
 * Words as the server's search finds them (loopback-server's `core/domain/search.ts`): split where
 * `ftsQuery` splits a query and the index's `unicode61` tokenizer splits what it holds, at anything
 * that isn't a letter, a number or a mark that combines with one; folded as `unicode61` folds them,
 * accents and case aside; and stemmed as FTS5's `porter` tokenizer stems them, so "retries" finds
 * "retry". The UI marks the words a search found with these, and so bolds what the server matched.
 */

/** Anything that isn't a letter, a number or a combining mark: where words part. */
const BETWEEN_WORDS = /[^\p{L}\p{N}\p{M}]+/u;

/** A word: a run of letters, numbers and combining marks. */
const WORD = /[\p{L}\p{N}\p{M}]+/gu;

/** A text's words, as `ftsQuery` splits a query: punctuation and FTS5's own syntax part them. */
export const splitWords = (text: string): ReadonlyArray<string> =>
	text.split(BETWEEN_WORDS).filter((word) => word !== "");

/** A word without its accents and in lower case, as `unicode61` holds it (`remove_diacritics`). */
export const fold = (word: string): string =>
	word.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();

const encoder = new TextEncoder();

/**
 * A folded word's stem, as FTS5's porter tokenizer takes it. FTS5 leaves a token of fewer than 3 or
 * more than 64 bytes as it is; `stemmer` leaves one of fewer than 3 characters as it is.
 */
const stem = (folded: string): string =>
	encoder.encode(folded).length > 64 ? folded : stemmer(folded);

/** The stem a word is found by. */
const stemOf = (word: string): string => stem(fold(word));

/** The stems of a query's words: what the index matches each word of what it holds against. */
export const queryStems = (query: string): ReadonlySet<string> =>
	new Set(splitWords(query).map(stemOf));

/** A line of text in parts, each one of the query's words or what lies between them. */
export interface Matched {
	readonly parts: ReadonlyArray<{ readonly text: string; readonly hit: boolean }>;
}

/** `text` in parts: each word that stems as one of `stems` is a hit, the rest as it is between them. */
export const marked = (text: string, stems: ReadonlySet<string>): Matched => {
	const parts: Array<{ text: string; hit: boolean }> = [];
	let from = 0;

	for (const match of text.matchAll(WORD)) {
		if (!stems.has(stemOf(match[0]))) {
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

/** A node of markdown's tree, as far as reading its words goes. */
interface MarkdownNode {
	readonly type: string;
	readonly value?: string | undefined;
	readonly alt?: string | null | undefined;
	readonly children?: ReadonlyArray<MarkdownNode> | undefined;
}

/** Markdown's parser, as the inbox draws markdown: CommonMark with GitHub's tables and the rest. */
const parser = unified().use(remarkParse).use(remarkGfm);

/**
 * The words a node shows, as markdown draws it: its text and code, a link's words, an image's alt,
 * a line break as a space. HTML shows none: the server's `plainText` drops comments and tags, so no
 * word a comment hides is a line, and a tag's words between its two halves stay.
 */
const shownOf = (node: MarkdownNode): string => {
	switch (node.type) {
		case "text":
		case "inlineCode":
			return node.value ?? "";
		case "html":
		case "footnoteReference":
			return "";
		case "break":
			return " ";
		case "image":
		case "imageReference":
			return node.alt ?? "";
		default:
			return (node.children ?? []).map(shownOf).join("");
	}
};

/** Whitespace as a reader sees it: each run one space, none at either end. */
const collapsed = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

/**
 * The lines markdown reads as, block by block, as it is drawn: each paragraph and heading one line,
 * however its source is wrapped, so each list item is one; a table a line a row; code a line a line.
 * HTML, definitions and footnotes, which `plainText` leaves out, give none.
 */
const blocksOf = (node: MarkdownNode): Array<string> => {
	switch (node.type) {
		case "paragraph":
		case "heading":
			return [collapsed(shownOf(node))];
		case "tableRow":
			return [collapsed((node.children ?? []).map(shownOf).join(" "))];
		case "code":
			return (node.value ?? "").split("\n");
		case "html":
		case "definition":
		case "footnoteDefinition":
		case "thematicBreak":
			return [];
		default:
			return (node.children ?? []).flatMap(blocksOf);
	}
};

/** The lines of markdown already read, by its text: a result reads the same asks on every key. */
const read = new Map<string, ReadonlyArray<string>>();

/** How many markdown texts `read` holds before it starts again. */
const READ_HELD = 500;

/** Markdown as it reads, a block at a time, as it is drawn: its lines with words in them. */
const prose = (markdown: string | undefined): ReadonlyArray<string> => {
	if (markdown === undefined || !hasWords(markdown)) {
		return [];
	}

	const held = read.get(markdown);

	if (held !== undefined) {
		return held;
	}

	const lines = blocksOf(parser.parse(markdown)).filter(hasWords);

	if (read.size >= READ_HELD) {
		read.clear();
	}

	read.set(markdown, lines);

	return lines;
};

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

/** What one turn of the thread says, as the index holds it: every reply, note and message in it. */
const turnWords = (entry: Entry): ReadonlyArray<string> => {
	if (entry.author === "agent") {
		return [
			...prose(entry.message),
			...(entry.notes ?? []).flatMap((move) => prose(move.reply)),
			...prose(entry.closed),
		];
	}

	const { reply } = entry;

	switch (reply.outcome) {
		case "answered":
			return [
				...reply.answers.flatMap((answer) => [...answer.selected, ...prose(answer.text)]),
				...prose(reply.comment),
			];
		case "approved":
			return [...prose(reply.comment), ...(reply.notes ?? []).flatMap((note) => prose(note.text))];
		case "changes_requested":
			return [
				...prose(reply.comment),
				...(reply.notes ?? []).flatMap((note) => prose(note.text)),
				...(reply.replies ?? []).flatMap((item) => prose(item.text)),
			];
		case "done":
			return prose(reply.note);
		case "cant_do":
			return prose(reply.reason);
		case "follow_up":
			return prose(reply.question);
		default:
			return [];
	}
};

/** What a block shows that the index finds by words: markdown as it reads, captions, region labels. */
const blockWords = (block: Block): ReadonlyArray<string> => {
	switch (block.type) {
		case "markdown":
			return prose(block.text);
		case "image":
			return [...prose(block.caption), ...(block.regions ?? []).map((region) => region.label)];
		case "video":
		case "diagram":
			return prose(block.caption);
		default:
			return [];
	}
};

/**
 * What an ask shows, in the index's order, its title left out: the title carries its own bold. A
 * question ask is titled by its question where it has one (`headline`), which is then left out too.
 */
const shownWords = (ask: Ask): ReadonlyArray<string> => {
	switch (ask.kind) {
		case "question": {
			const title = headline(ask);

			return [
				...prose(ask.prompt.context),
				...ask.prompt.questions.flatMap((question) => [
					...(question.header === undefined ? [] : [question.header]),
					...(question.question === title ? [] : prose(question.question)),
					...(question.options ?? []).flatMap((option) => [
						option.label,
						...prose(option.description),
					]),
				]),
			];
		}

		case "review":
			return [...prose(ask.prompt.summary), ...ask.prompt.content.flatMap(blockWords)];
		case "action":
			return prose(ask.prompt.steps);
		case "update":
			return [...prose(ask.prompt.body), ...(ask.prompt.content ?? []).flatMap(blockWords)];
		default:
			return [];
	}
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
 * hit where it stems as one of the query's words does. With no hit anywhere, there is no line: the
 * title carries the bold.
 */
export const matchedLine = (
	ask: Ask,
	query: string,
	me: string | undefined,
): Matched | undefined => {
	const stems = queryStems(query);

	if (stems.size === 0) {
		return undefined;
	}

	const thread = ask.kind === "unknown" ? [] : ask.thread.toReversed().flatMap(turnWords);
	const candidates = [...answersOf(ask, me), ...thread, ...shownWords(ask)];

	for (const candidate of candidates) {
		for (const line of candidate.split("\n")) {
			for (const sentence of sentencesOf(line)) {
				const hit = [...sentence.matchAll(WORD)].find((match) => stems.has(stemOf(match[0])));

				if (hit === undefined) {
					continue;
				}

				return marked(cut(sentence, { start: hit.index, end: hit.index + hit[0].length }), stems);
			}
		}
	}

	return undefined;
};
