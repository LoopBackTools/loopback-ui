import { createContext, use } from "react";
import type { HastNode, HastRoot } from "./hast.ts";
import { Characters } from "./unseen.tsx";
import { marked } from "./words.ts";
import type { Matched } from "./words.ts";

/**
 * The words a search looked for, folded (`queryWords`), while the ask on screen was opened from its
 * results: what that ask's view marks, as EJ6-0 bolds "Neon" in the ask it opened. `null` otherwise:
 * nothing is marked once search closes, nor in an ask opened any other way.
 */
export const HitsContext = createContext<ReadonlySet<string> | null>(null);

/** The words the ask on screen marks, or `null` while it marks none. */
export const useHits = (): ReadonlySet<string> | null => use(HitsContext);

/** A word a search found, as EJ6-0 bolds one: in white where `lit`, by its weight alone where not. */
const HIT = "font-bold text-(--loopback-hit,#ffffff)";

/**
 * Plain text the inbox draws of what an agent or another person wrote (a title, a choice, an answer,
 * a list row's title), each character of it that draws nothing as its code point (`Characters`), and
 * the words a search found in it bold while the ask was opened from its results.
 */
export function Marked({ text, lit = true }: { readonly text: string; readonly lit?: boolean }) {
	const hits = useHits();

	if (hits === null) {
		return <Characters words={text} />;
	}

	return placed(marked(text, hits)).map((part) =>
		part.hit ? (
			<strong key={part.at} data-hit="" className={lit ? HIT : "font-bold"}>
				<Characters words={part.text} />
			</strong>
		) : (
			<span key={part.at}>
				<Characters words={part.text} />
			</span>
		),
	);
}

/** A line's parts, each with where it starts in the line: a key that stays its own. */
export const placed = (
	line: Matched,
): ReadonlyArray<{ readonly text: string; readonly hit: boolean; readonly at: number }> => {
	let at = 0;

	return line.parts.map((part) => {
		const start = at;
		at += part.text.length;

		return { ...part, at: start };
	});
};

/** What markdown shows as code, which a search's words are never marked in. */
const CODE = new Set(["pre", "code"]);

/**
 * A rehype plugin for markdown an ask opened from search draws: each word that folds to one a search
 * looked for is wrapped in a `strong` marked `data-hit`, as EJ6-0 bolds it, outside code. It splits
 * text nodes and adds nothing else, so every word stays where it was, and it runs on the open view's
 * markdown alone, never in `planMarkdown`, which `hiddenLines` measures.
 */
export const markingWords = (words: ReadonlySet<string>) => {
	const split = (text: string): Array<HastNode> =>
		marked(text, words).parts.map((part) =>
			part.hit
				? {
						type: "element",
						tagName: "strong",
						properties: { dataHit: "", className: [HIT] },
						children: [{ type: "text", value: part.text }],
					}
				: { type: "text", value: part.text },
		);

	return () => (tree: HastRoot) => {
		const visit = (element: { children: Array<HastNode> }) => {
			element.children = element.children.flatMap((child): Array<HastNode> => {
				if (child.type === "text") {
					return split(child.value);
				}

				if (child.type === "element" && !CODE.has(child.tagName)) {
					visit(child);
				}

				return [child];
			});
		};

		visit(tree);
	};
};
