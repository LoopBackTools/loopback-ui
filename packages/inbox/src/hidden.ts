import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

/**
 * Whether raw HTML in markdown is a comment: what a plan's markdown draws as nothing (`Prose`'s
 * `plan`), and so what `hiddenLines` picks out. Any other HTML is shown as it is written.
 */
export const isComment = (html: string): boolean => html.trimStart().startsWith("<!--");

/** A node of the markdown's tree, as far as finding what it draws as nothing reads it. */
interface Node {
	readonly type: string;
	readonly value?: string | undefined;
	readonly title?: string | null | undefined;
	readonly identifier?: string | undefined;
	readonly position?:
		| { readonly start: { readonly line: number }; readonly end: { readonly line: number } }
		| undefined;
	readonly children?: readonly Node[] | undefined;
}

/** Markdown's tree, parsed as `Prose` parses it to draw it: with GFM. */
export const markdownTree = (markdown: string) =>
	fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });

/** The words a node shows as text, however deep. */
const wordsOf = (node: Node): string =>
	node.type === "text" || node.type === "inlineCode"
		? (node.value ?? "")
		: (node.children ?? []).map(wordsOf).join("");

/**
 * Whether a node of markdown keeps something from the page as it is drawn: a comment; a link
 * reference definition; a link with no words to show; a link or an image with a title, which shows
 * only as a tooltip; an image, whose alt text doesn't show once it loads.
 */
const keepsFromThePage = (node: Node): boolean => {
	switch (node.type) {
		case "html":
			return isComment(node.value ?? "");
		case "definition":
		case "image":
		case "imageReference":
			return true;
		case "link":
			return wordsOf(node).trim() === "" || (node.title ?? "").trim() !== "";
		case "linkReference":
			return wordsOf(node).trim() === "";
		default:
			return false;
	}
};

/** A footnote's label, as markdown matches a reference to its definition. */
const labelOf = (node: Node): string => (node.identifier ?? "").toUpperCase();

/**
 * The lines (from 1) holding anything that renders to nothing, or only to a tooltip:
 *
 * - an HTML comment, in a block of its own or inside a sentence, which flags the sentence's line;
 * - a link reference definition;
 * - a footnote no footnote reference points to, from what is shown or from a footnote that is
 *   (only the first of two footnotes with one label is ever shown);
 * - a link with no words to show;
 * - a link or an image with a title;
 * - an image.
 *
 * Each such thing flags every line it spans. Code is never flagged: what a fence holds is code,
 * shown as it is. Referenced footnotes and ordinary links show, and aren't flagged.
 *
 * It parses as `Prose` does, so what it flags is what a plan's Rendered draws as nothing.
 */
export const hiddenLines = (markdown: string): readonly number[] => {
	const tree: Node = markdownTree(markdown);
	const lines = new Set<number>();
	const flag = (node: Node) => {
		if (node.position === undefined) return;
		for (let line = node.position.start.line; line <= node.position.end.line; line += 1) {
			lines.add(line);
		}
	};
	// The footnotes, the first with each label, and what each one points to; and what the shown
	// markdown, outside any footnote, points to.
	const footnotes = new Map<string, Node>();
	const unshown: Node[] = [];
	const pointsTo = new Map<Node | null, Set<string>>();
	const visit = (node: Node, within: Node | null) => {
		if (keepsFromThePage(node)) flag(node);
		let inside = within;
		if (node.type === "footnoteDefinition") {
			inside = node;
			if (footnotes.has(labelOf(node))) unshown.push(node);
			else footnotes.set(labelOf(node), node);
		}
		if (node.type === "footnoteReference") {
			pointsTo.set(within, (pointsTo.get(within) ?? new Set()).add(labelOf(node)));
		}
		for (const child of node.children ?? []) visit(child, inside);
	};
	visit(tree, null);
	// A footnote is shown where what is shown points to it, so one shown footnote shows the next.
	const shown = new Set<string>();
	const reach = (from: Node | null) => {
		for (const label of pointsTo.get(from) ?? []) {
			const footnote = footnotes.get(label);
			if (shown.has(label) || footnote === undefined) continue;
			shown.add(label);
			reach(footnote);
		}
	};
	reach(null);
	for (const [label, footnote] of footnotes) if (!shown.has(label)) flag(footnote);
	for (const footnote of unshown) flag(footnote);
	return [...lines].toSorted((a, b) => a - b);
};
