import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";

/**
 * Whether raw HTML in markdown is a comment: what the inbox draws as nothing (`Prose`), and so what
 * `hiddenLines` picks out. Any other HTML is shown as it is written.
 */
export const isComment = (html: string): boolean => html.trimStart().startsWith("<!--");

/** A node of the markdown's tree, as far as finding what it draws as nothing reads it. */
interface Node {
	readonly type: string;
	readonly value?: string | undefined;
	readonly position?:
		| { readonly start: { readonly line: number }; readonly end: { readonly line: number } }
		| undefined;
	readonly children?: readonly Node[] | undefined;
}

/** Whether a node of markdown draws as nothing: a comment, or a link reference definition. */
const drawsNothing = (node: Node): boolean =>
	(node.type === "html" && isComment(node.value ?? "")) || node.type === "definition";

/** Markdown's tree, parsed as `Prose` parses it to draw it: with GFM. */
export const markdownTree = (markdown: string) =>
	fromMarkdown(markdown, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });

/**
 * The lines (from 1) holding anything that renders to nothing: an HTML comment, or a link reference
 * definition. A comment inside a sentence flags the sentence's line, and one over several lines flags
 * each of them. Code is never flagged: what a fence holds is code, shown as it is.
 *
 * It parses as `Prose` does, so what it flags is exactly what the inbox draws as nothing.
 */
export const hiddenLines = (markdown: string): readonly number[] => {
	const tree: Node = markdownTree(markdown);
	const lines = new Set<number>();
	const visit = (node: Node) => {
		if (drawsNothing(node) && node.position !== undefined) {
			for (let line = node.position.start.line; line <= node.position.end.line; line += 1) {
				lines.add(line);
			}
		}
		for (const child of node.children ?? []) visit(child);
	};
	visit(tree);
	return [...lines].toSorted((a, b) => a - b);
};
