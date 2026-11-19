import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { type PluggableList, unified } from "unified";
import type { HastNode } from "./hast.ts";

/**
 * Whether raw HTML in markdown is a comment: what a plan's markdown draws as nothing. Any other HTML
 * is shown as it is written.
 */
export const isComment = (html: string): boolean => html.trimStart().startsWith("<!--");

/** A node of markdown's tree, or of the HTML tree drawn from it, as far as this file reads them. */
interface Node {
	readonly type: string;
	readonly tagName?: string;
	readonly value?: string;
	readonly lang?: string | null;
	readonly label?: string | null;
	readonly referenceType?: string;
	readonly position?:
		| {
				readonly start: { readonly line: number; readonly offset?: number | undefined };
				readonly end: { readonly line: number; readonly offset?: number | undefined };
		  }
		| undefined;
	readonly children?: Node[];
}

/** The words of some text: each run of letters and numbers. */
const WORD = /[\p{L}\p{N}]+/gu;

/** Whether text draws anything a person can see: a character that is neither space nor format. */
const drawsSomething = (text: string): boolean => /[^\s\p{Cf}]/u.test(text);

/** The words a node of markdown shows as text, however deep. */
const textOf = (node: Node): string =>
	node.type === "text" || node.type === "inlineCode"
		? (node.value ?? "")
		: (node.children ?? []).map(textOf).join("");

/**
 * Takes every HTML comment out of a plan's markdown, in a block of its own or inside a sentence, so
 * it draws as nothing, as a browser would draw it. Any other HTML is shown as it is written.
 */
const withoutComments = () => (tree: object) => {
	const visit = (node: { children?: HastNode[] }) => {
		if (node.children === undefined) return;
		node.children = node.children.filter(
			(child) => !(child.type === "raw" && isComment(child.value)),
		);
		for (const child of node.children) if (child.type === "element") visit(child);
	};
	visit(tree as { children?: HastNode[] });
};

/**
 * Leaves out of a plan's markdown the heading its title was taken from, as CVB-0 draws a plan under
 * its title: only a heading that is the plan's first line, made of nothing but words, whose words are
 * the title to the letter. A title the server cut short never matches, so a long heading shows whole.
 * The heading's node goes from the tree it was parsed into, so nothing around it is parsed again.
 */
const withoutTitle =
	(title: string) => () => (tree: { children: Node[] }, file: { readonly value: unknown }) => {
		const heading = tree.children[0];
		const at = heading?.position?.start.line;
		if (heading?.type !== "heading" || at === undefined) return;
		const first = String(file.value)
			.split(/\r\n|\r|\n/)
			.findIndex((line) => line.trim() !== "");
		if (at !== first + 1) return;
		if (!(heading.children ?? []).every((child) => child.type === "text")) return;
		if (textOf(heading).replace(/\s+/g, " ").trim() === title) tree.children.splice(0, 1);
	};

/**
 * How a plan's markdown is drawn, from its text to the HTML the page shows: GFM, the heading its
 * title was taken from left out, raw HTML kept as react-markdown keeps it (as text), and comments
 * taken out. `Prose` draws a plan with it, and `hiddenLines` measures it, so the two agree by
 * construction: there is no second copy to drift.
 */
export const planMarkdown = (title: string | undefined) => ({
	remarkPlugins: [
		remarkGfm,
		...(title === undefined ? [] : [withoutTitle(title)]),
	] as PluggableList,
	remarkRehypeOptions: { allowDangerousHtml: true } as const,
	rehypePlugins: [withoutComments] as PluggableList,
});

/** Where each line of a text starts, as markdown numbers lines: `\r\n`, `\r` and `\n` each end one. */
const lineStarts = (text: string): number[] => {
	const starts = [0];
	for (const match of text.matchAll(/\r\n|\r|\n/g)) starts.push(match.index + match[0].length);
	return starts;
};

/** A run of the source, from one offset up to another. */
type Span = readonly [number, number];

const spanOf = (node: Node | undefined): Span | undefined => {
	const start = node?.position?.start.offset;
	const end = node?.position?.end.offset;
	return start === undefined || end === undefined ? undefined : [start, end];
};

/** A fence's run of marks, at the start of a code block's source. */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/**
 * Where an inline link's destination is in the source: after the `](` that ends its text, up to the
 * space before its title or the `)` that ends it. Nothing for a link that isn't inline.
 */
const destinationOf = (markdown: string, link: Node): Span | undefined => {
	const span = spanOf(link);
	if (span === undefined) return undefined;
	const text = spanOf(link.children?.at(-1))?.[1] ?? span[0] + 1;
	const opens = markdown.indexOf("](", text);
	if (opens === -1 || opens >= span[1]) return undefined;
	let at = opens + 2;
	while (at < span[1] && /\s/.test(markdown[at] ?? "")) at += 1;
	const start = at;
	if (markdown[at] === "<") {
		while (at < span[1] && markdown[at] !== ">") at += markdown[at] === "\\" ? 2 : 1;
		return [start, Math.min(at + 1, span[1])];
	}
	let depth = 0;
	while (at < span[1]) {
		const mark = markdown[at] ?? "";
		if (mark === "\\") {
			at += 2;
			continue;
		}
		if (/\s/.test(mark) || (mark === ")" && depth === 0)) break;
		if (mark === "(") depth += 1;
		if (mark === ")") depth -= 1;
		at += 1;
	}
	return [start, at];
};

/**
 * The lines (from 1) of a plan's markdown that hold a word its Rendered never draws as text.
 *
 * It draws the markdown with `planMarkdown`, as `Prose` draws a plan, and measures what it drew, so
 * it agrees with Rendered by construction. A word of the source is shown where it lies inside the
 * source of a text node of the HTML tree. A text node with no source of its own shows the words it
 * holds inside its nearest element that has one; a code block's code, its code's lines alone, never
 * the words after its fence's language. The title's heading, where it is left out, counts as shown:
 * the card's header shows it.
 *
 * Some words are markdown's own syntax, neither drawn nor hidden: a link's destination, where the
 * link draws something to see; the labels of link and image references, and of footnote references
 * and definitions; a fence's language; a list item's number and a task's box.
 *
 * Every other word that isn't drawn as text flags its line: in a comment, a link reference
 * definition, a footnote that is never drawn, a table cell past its header's columns; a link's
 * destination where the link draws nothing to see, or only a zero-width character; a link's or an
 * image's title and an image's alt text and source, which are attributes, not text. A flagged line
 * takes in the lines around it that hold no words, as far as what holds the word reaches: a comment's
 * `<!--` and `-->` lines.
 */
export const hiddenLines = (markdown: string, title?: string): readonly number[] => {
	const pipeline = planMarkdown(title);
	const processor = unified()
		.use(remarkParse)
		.use(pipeline.remarkPlugins)
		.use(remarkRehype, pipeline.remarkRehypeOptions)
		.use(pipeline.rehypePlugins);
	const parsed = processor.parse(markdown);
	const mdast = parsed as unknown as Node;
	const first = mdast.children?.[0];
	const html = processor.runSync(parsed, markdown) as unknown as Node;
	// Drawing it left the title's heading out of the markdown's tree, where it was the title's.
	const dropped = first !== undefined && mdast.children?.[0] !== first ? spanOf(first) : undefined;

	const starts = lineStarts(markdown);
	// The line an offset is on: the last line starting at or before it.
	const lineAt = (offset: number): number => {
		let low = 0;
		let high = starts.length - 1;
		while (low < high) {
			const middle = Math.ceil((low + high) / 2);
			if ((starts[middle] ?? Infinity) <= offset) low = middle;
			else high = middle - 1;
		}
		return low + 1;
	};
	const lineText = (line: number): string =>
		markdown.slice(starts[line - 1] ?? markdown.length, starts[line] ?? markdown.length);
	const wordless = (line: number): boolean => !/[\p{L}\p{N}]/u.test(lineText(line));

	const shown: Span[] = dropped === undefined ? [] : [dropped];
	const syntax: Span[] = [];

	/** A code block's code lines in the source: within its fences, or all of it where it has none. */
	const codeLines = (code: Node): Span | undefined => {
		const span = spanOf(code);
		if (span === undefined) return undefined;
		if (!FENCE.test(markdown.slice(span[0]))) return span;
		const top = lineAt(span[0]);
		const bottom = lineAt(span[1]);
		const end =
			bottom > top &&
			/(`{3,}|~{3,})[ \t]*$/.test(markdown.slice(starts[bottom - 1] ?? span[1], span[1]))
				? (starts[bottom - 1] ?? span[1])
				: span[1];
		const start = starts[top] ?? span[1];
		return start < end ? [start, end] : undefined;
	};

	// What the HTML tree draws as text: raw HTML that isn't a comment is drawn as text too.
	const draw = (node: Node, holder: Node | undefined, code: Node | undefined, pre: boolean) => {
		if (node.type === "text" || node.type === "raw") {
			const text = node.value ?? "";
			if (!/[\p{L}\p{N}]/u.test(text)) return;
			const own = spanOf(node);
			if (own !== undefined) {
				shown.push(own);
				return;
			}
			if (code !== undefined) {
				const lines = codeLines(code);
				if (lines !== undefined) shown.push(lines);
				return;
			}
			const within = spanOf(holder);
			if (within === undefined) return;
			let from = within[0];
			for (const match of text.matchAll(WORD)) {
				const at = markdown.indexOf(match[0], from);
				if (at === -1 || at + match[0].length > within[1]) break;
				shown.push([at, at + match[0].length]);
				from = at + match[0].length;
			}
			return;
		}
		// The root's source is the whole plan: it shows none of it.
		const holds = node.type !== "root" && spanOf(node) !== undefined ? node : holder;
		const isCode = pre && node.type === "element" && node.tagName === "code";
		for (const child of node.children ?? []) {
			draw(child, holds, isCode ? node : code, node.type === "element" && node.tagName === "pre");
		}
	};
	draw(html, undefined, undefined, false);

	// What of the source is markdown's own syntax.
	const mark = (node: Node) => {
		const span = spanOf(node);
		if (span !== undefined) {
			const opening = spanOf(node.children?.[0])?.[0] ?? span[1];
			switch (node.type) {
				case "listItem":
				case "footnoteDefinition":
					syntax.push([span[0], opening]);
					break;
				case "footnoteReference":
					syntax.push(span);
					break;
				case "link": {
					const destination = destinationOf(markdown, node);
					if (destination !== undefined && drawsSomething(textOf(node))) syntax.push(destination);
					break;
				}
				case "linkReference":
					syntax.push([spanOf(node.children?.at(-1))?.[1] ?? span[0], span[1]]);
					break;
				case "imageReference":
					if (node.referenceType === "full" && typeof node.label === "string") {
						syntax.push([span[1] - node.label.length - 2, span[1]]);
					}
					break;
				case "code": {
					const fence = FENCE.exec(markdown.slice(span[0]));
					if (fence !== null && typeof node.lang === "string" && node.lang !== "") {
						const at = markdown.indexOf(node.lang, span[0] + fence[0].length);
						if (at !== -1) syntax.push([at, at + node.lang.length]);
					}
					break;
				}
				default:
			}
		}
		for (const child of node.children ?? []) mark(child);
	};
	mark(mdast);

	// Every span shown or syntax, in order and run together, to find an offset among them by halves.
	const known = [...shown, ...syntax]
		.toSorted((a, b) => a[0] - b[0])
		.reduce<[number, number][]>((runs, [start, end]) => {
			const last = runs.at(-1);
			if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
			else runs.push([start, end]);
			return runs;
		}, []);
	const isKnown = (offset: number): boolean => {
		let low = 0;
		let high = known.length - 1;
		while (low <= high) {
			const middle = Math.floor((low + high) / 2);
			const [start, end] = known[middle] ?? [0, 0];
			if (offset < start) high = middle - 1;
			else if (offset >= end) low = middle + 1;
			else return true;
		}
		return false;
	};
	/** The innermost node of the markdown holding an offset. */
	const holderOf = (node: Node, offset: number): Node => {
		const child = (node.children ?? []).find((each) => {
			const span = spanOf(each);
			return span !== undefined && offset >= span[0] && offset < span[1];
		});
		return child === undefined ? node : holderOf(child, offset);
	};

	const lines = new Set<number>();
	for (const match of markdown.matchAll(WORD)) {
		if (isKnown(match.index)) continue;
		const line = lineAt(match.index);
		lines.add(line);
		const holder = holderOf(mdast, match.index);
		const span = holder === mdast ? undefined : spanOf(holder);
		if (span === undefined) continue;
		const top = lineAt(span[0]);
		const bottom = lineAt(Math.max(span[0], span[1] - 1));
		for (let up = line - 1; up >= top && wordless(up); up -= 1) lines.add(up);
		for (let down = line + 1; down <= bottom && wordless(down); down += 1) lines.add(down);
	}
	return [...lines].toSorted((a, b) => a - b);
};
