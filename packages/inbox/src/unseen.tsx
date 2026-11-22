import { STANDS_FOR, STANDS_FOR_ATTRIBUTE } from "./hast.ts";
import type { HastNode, HastRoot } from "./hast.ts";

/**
 * A character that draws nothing and that nothing needs: default-ignorable, but for the joiner and
 * the selectors that shape an emoji. Bidi's controls are among them, which reorder the words around
 * them without drawing themselves, so that a command reads as other than it runs (Trojan Source). A
 * plan's line holding one flags, and wherever a person reads what an agent or another person wrote
 * each draws as its code point (`Characters`, `markingUnseen`).
 */
export const UNSEEN = /(?!\u200D|\uFE0E|\uFE0F)\p{Default_Ignorable_Code_Point}/u;

/** A code point as the page names it: "U+E0041". */
export const codePoint = (character: string): string =>
	`U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;

/** Whether any of some text holds a character that draws nothing (`UNSEEN`). */
export const holdsUnseen = (texts: ReadonlyArray<string | undefined>): boolean =>
	texts.some((text) => text !== undefined && UNSEEN.test(text));

/**
 * Text as `Characters` draws it, as plain text, for where the page can't draw a mark (a notification
 * or a tooltip the system draws): each character that draws nothing written as its code point.
 */
export const markedText = (text: string): string =>
	text.replaceAll(new RegExp(UNSEEN.source, "gu"), codePoint);

/** What a screen reader names a mark: the hidden character it stands for, by its code point. */
const nameOf = (character: string): string => `hidden character ${codePoint(character)}`;

/**
 * A mark of a character that draws nothing, in the hidden line's style, as plan Raw first drew one:
 * kept whole on one line, as a box that wraps anywhere would otherwise break it inside "U+2067".
 */
const MARK =
	"mx-px rounded-[4px] border border-(--loopback-caution-line-edge,#f2b65a59) bg-(--loopback-caution-line,#f2b65a1f) px-1 text-[14px] leading-5 whitespace-nowrap text-(--loopback-caution-text,#f7d8a0)";

/** A run of text as it draws: what shows, as it is, or one character that draws nothing. */
interface Run {
	readonly text: string;
	readonly unseen: boolean;
	/** Where it starts in the text: a key that stays its own. */
	readonly at: number;
}

/** Text in runs: what shows between each character that draws nothing, and each such character. */
const runsOf = (words: string): ReadonlyArray<Run> => {
	const runs: Array<Run> = [];
	let shown = "";
	let start = 0;
	let at = 0;

	for (const character of words) {
		if (UNSEEN.test(character)) {
			if (shown !== "") {
				runs.push({ text: shown, unseen: false, at: start });
			}

			runs.push({ text: character, unseen: true, at });
			shown = "";
			start = at + character.length;
		} else {
			shown += character;
		}

		at += character.length;
	}

	if (shown !== "") {
		runs.push({ text: shown, unseen: false, at: start });
	}

	return runs;
};

/**
 * Text an agent or another person wrote, as it is, each character that draws nothing (`UNSEEN`: a
 * bidi control, a tag character, a zero-width space) shown as its code point in the hidden line's
 * style, so nothing a person reads hides one or is reordered by one. The text itself is unchanged:
 * what copies it copies it as it came.
 */
export function Characters({ words }: { readonly words: string }) {
	if (!UNSEEN.test(words)) {
		return words;
	}

	return (
		<>
			{runsOf(words).map((run) =>
				run.unseen ? (
					<span
						key={run.at}
						{...{ [STANDS_FOR_ATTRIBUTE]: run.text }}
						role="img"
						aria-label={nameOf(run.text)}
						className={MARK}
					>
						{codePoint(run.text)}
					</span>
				) : (
					run.text
				),
			)}
		</>
	);
}

/** Text as nodes of the HTML tree: each character that draws nothing a mark that stands for it. */
const markedNodes = (text: string): Array<HastNode> =>
	runsOf(text).map((run) =>
		run.unseen
			? {
					type: "element",
					tagName: "span",
					properties: {
						[STANDS_FOR]: run.text,
						role: "img",
						ariaLabel: nameOf(run.text),
						className: MARK.split(" "),
					},
					children: [{ type: "text", value: codePoint(run.text) }],
				}
			: { type: "text", value: run.text },
	);

/**
 * A rehype plugin for markdown an agent or another person wrote: each character that draws nothing,
 * in its words and its inline code, is drawn as `Characters` draws it, a mark naming its code point
 * that stands for it (`STANDS_FOR`), so what is copied from the tree (`wordsOf`) is copied as it came.
 * Raw HTML, which the page shows as written, is marked as its text is. A fenced block is left as it
 * is: its own box draws it through `Characters`. It runs on what the page draws alone, after a plan's
 * comments are dropped, and never in `planMarkdown`, which `hiddenLines` measures.
 */
export const markingUnseen = () => (tree: HastRoot) => {
	const visit = (element: { children: Array<HastNode> }) => {
		element.children = element.children.flatMap((child): Array<HastNode> => {
			// Raw HTML is shown as it is written: react-markdown draws it as text once this has run.
			if (child.type === "text" || child.type === "raw") {
				return UNSEEN.test(child.value) ? markedNodes(child.value) : [child];
			}

			if (child.type === "element" && child.tagName !== "pre") {
				visit(child);
			}

			return [child];
		});
	};

	visit(tree);
};

/** The warning's mark, as D7B-0 draws it. */
function WarningMark() {
	return (
		<svg
			aria-hidden
			width="18"
			height="18"
			viewBox="0 0 24 24"
			className="shrink-0 text-(--loopback-caution-mark,#f2b65a)"
		>
			<path
				d="M12 3.5 21.5 20h-19L12 3.5Z"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinejoin="round"
			/>
			<path
				d="M12 10v4.5M12 17.2v.3"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
			/>
		</svg>
	);
}

/**
 * D7B-0's warning, above what holds something that doesn't show: a plan's hidden lines, or a tool
 * call's characters that draw nothing. Neither the waiting orange, nor a diff's green or red.
 */
export function Warning({ children }: { readonly children: string }) {
	return (
		<p className="flex items-center gap-3 rounded-[10px] border border-(--loopback-caution-edge,#f2b65a40) bg-(--loopback-caution,#f2b65a14) px-4 py-3 text-[15px] leading-[22px] text-(--loopback-caution-text,#f7d8a0)">
			<WarningMark />
			<span>{children}</span>
		</p>
	);
}
