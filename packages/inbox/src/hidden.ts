import { parse, postprocess, preprocess } from "micromark";
import { decodeString } from "micromark-util-decode-string";
import { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import type { PluggableList } from "unified";
import { isString } from "./guards.ts";
import type { HastNode, HastRoot, PropertyValue } from "./hast.ts";
import { UNSEEN } from "./unseen.tsx";

/**
 * Whether raw HTML in markdown is a comment: what a plan's markdown draws as nothing. Any other HTML
 * is shown as it is written.
 */
export const isComment = (html: string): boolean => html.trimStart().startsWith("<!--");

/** A node of markdown's tree, or of the HTML tree drawn from it, as far as this file reads them. */
interface Node {
	readonly type: string;
	readonly tagName?: string | undefined;
	readonly value?: string | undefined;
	readonly lang?: string | null | undefined;
	readonly label?: string | null | undefined;
	readonly url?: string | undefined;
	readonly referenceType?: string | undefined;
	readonly ordered?: boolean | null | undefined;
	readonly start?: number | null | undefined;
	readonly checked?: boolean | null | undefined;
	readonly properties?: Readonly<Record<string, PropertyValue>> | undefined;
	readonly position?:
		| {
				readonly start: { readonly line: number; readonly offset?: number | undefined };
				readonly end: { readonly line: number; readonly offset?: number | undefined };
		  }
		| undefined;
	readonly children?: Array<Node> | undefined;
}

/** The words of some text: each run of letters and numbers. */
const WORD = /[\p{L}\p{N}]+/gu;

/**
 * A character a person can't see: space, a format or default-ignorable character, a mark (which
 * draws only on what it marks), or the braille blank.
 */
const INVISIBLE = /[\s\p{Cf}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u;

/**
 * Whitespace a character reference may stand for and have its own letters and digits count as shown:
 * space, tab, the no-break space, the spaces from U+2000 to U+200A, and the ideographic space. They
 * draw as the space they are.
 */
const SPACE = /^[ \t\u00A0\u2000-\u200A\u3000]+$/u;

/** Whether text draws a letter or a digit a person can see. */
const drawsAWord = (text: string): boolean =>
	Array.from(text).some(
		(character) => /[\p{L}\p{N}]/u.test(character) && !INVISIBLE.test(character),
	);

/**
 * The languages a fence may name and have its name taken as syntax: the first word of its info
 * string, on its opening line. Any other word there flags the line, as the page never draws it.
 */
const LANGUAGES = new Set([
	"ts",
	"tsx",
	"typescript",
	"js",
	"jsx",
	"javascript",
	"json",
	"jsonc",
	"bash",
	"sh",
	"shell",
	"zsh",
	"console",
	"diff",
	"md",
	"markdown",
	"yaml",
	"yml",
	"toml",
	"ini",
	"sql",
	"html",
	"css",
	"scss",
	"python",
	"py",
	"go",
	"rust",
	"rs",
	"ruby",
	"rb",
	"java",
	"kotlin",
	"swift",
	"c",
	"cpp",
	"csharp",
	"cs",
	"php",
	"text",
	"txt",
	"plaintext",
	"dockerfile",
	"graphql",
	"xml",
	"mermaid",
	"dot",
	"hcl",
	"tsp",
	"env",
	"dotenv",
	"http",
	"tf",
	"terraform",
	"prisma",
	"jsonl",
	"ndjson",
	"makefile",
	"make",
	"nginx",
	"proto",
	"protobuf",
	"vue",
	"svelte",
	"astro",
	"lua",
	"elixir",
	"ex",
	"scala",
	"haskell",
	"hs",
	"perl",
	"powershell",
	"ps1",
	"bat",
	"cmd",
	"csv",
	"tsv",
	"log",
	"gitignore",
	"r",
]);

/** The words a node of markdown shows as text, however deep. */
const textOf = (node: Node): string =>
	node.type === "text" || node.type === "inlineCode"
		? (node.value ?? "")
		: (node.children ?? []).map(textOf).join("");

/**
 * Takes every HTML comment out of a plan's markdown, in a block of its own or inside a sentence, so
 * it draws as nothing, as a browser would draw it. Any other HTML is shown as it is written.
 */
const withoutComments = () => (tree: HastRoot) => {
	const visit = (node: { children?: Array<HastNode> }) => {
		if (node.children === undefined) {
			return;
		}

		node.children = node.children.filter(
			(child) => !(child.type === "raw" && isComment(child.value)),
		);

		for (const child of node.children) {
			if (child.type === "element") {
				visit(child);
			}
		}
	};

	visit(tree);
};

/**
 * Leaves out of a plan's markdown the heading its title was taken from, as CVB-0 draws a plan under
 * its title: only a heading that is the plan's first line, made of nothing but words, whose words are
 * the title to the letter. A title the server cut short never matches, so a long heading shows whole.
 * The heading's node goes from the tree it was parsed into, so nothing around it is parsed again.
 */
const withoutTitle =
	(title: string) => () => (tree: { children: Array<Node> }, file: { readonly value: unknown }) => {
		const heading = tree.children[0];
		const at = heading?.position?.start.line;

		if (heading?.type !== "heading" || at === undefined) {
			return;
		}

		const first = String(file.value)
			.split(/\r\n|\r|\n/)
			.findIndex((line) => line.trim() !== "");

		if (at !== first + 1) {
			return;
		}

		if (!(heading.children ?? []).every((child) => child.type === "text")) {
			return;
		}

		if (textOf(heading).replaceAll(/\s+/g, " ").trim() === title) {
			tree.children.splice(0, 1);
		}
	};

/** The plugins and options a plan's markdown is drawn with (`planMarkdown`). */
export interface PlanMarkdown {
	readonly remarkPlugins: PluggableList;
	readonly remarkRehypeOptions: { readonly allowDangerousHtml: true };
	readonly rehypePlugins: PluggableList;
	readonly urlTransform: typeof defaultUrlTransform;
}

/**
 * How a plan's markdown is drawn, from its text to the HTML the page shows: GFM, the heading its
 * title was taken from left out, raw HTML kept as react-markdown keeps it (as text), comments taken
 * out, and each link's href as react-markdown's own transform leaves it (blank for a scheme other
 * than http(s), irc(s), mailto or xmpp). `Prose` draws a plan with it, and `hiddenLines` measures
 * it, so the two agree by construction: there is no second copy to drift.
 */
export const planMarkdown = (title: string | undefined): PlanMarkdown => ({
	remarkPlugins: [remarkGfm, ...(title === undefined ? [] : [withoutTitle(title)])],
	remarkRehypeOptions: { allowDangerousHtml: true } as const,
	rehypePlugins: [withoutComments],
	urlTransform: defaultUrlTransform,
});

/** Where each line of a text starts, as markdown numbers lines: `\r\n`, `\r` and `\n` each end one. */
const lineStarts = (text: string): Array<number> => {
	const starts = [0];

	for (const match of text.matchAll(/\r\n|\r|\n/g)) {
		starts.push(match.index + match[0].length);
	}

	return starts;
};

/** A run of the source, from one offset up to another. */
type Span = readonly [number, number];

/** Spans run together, in order, to find an offset among them by halves. */
const runsOf = (spans: ReadonlyArray<Span>): ReadonlyArray<Span> =>
	spans
		.toSorted((a, b) => a[0] - b[0])
		.reduce<Array<[number, number]>>((runs, [start, end]) => {
			const last = runs.at(-1);

			if (last !== undefined && start <= last[1]) {
				last[1] = Math.max(last[1], end);
			} else {
				runs.push([start, end]);
			}

			return runs;
		}, []);

/** Whether an offset is inside one of some runs. */
const inRuns = (runs: ReadonlyArray<Span>, offset: number): boolean => {
	let low = 0;
	let high = runs.length - 1;

	while (low <= high) {
		const middle = Math.floor((low + high) / 2);
		const [start, end] = runs[middle] ?? [0, 0];

		if (offset < start) {
			high = middle - 1;
		} else if (offset >= end) {
			low = middle + 1;
		} else {
			return true;
		}
	}

	return false;
};

/** A fence's run of marks, at the start of a code block's source. */
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** How many digits a list number has that a plan draws wider than its column: from 1000 on. */
const WIDEST_NUMBER = 4;

/**
 * The lines (from 1) of a plan's markdown that hold a word its Rendered never draws as text, or a
 * character nothing draws.
 *
 * It draws the markdown with `planMarkdown`, as `Prose` draws a plan, and measures what it drew. A
 * word of the source is shown where it lies inside the source of a text node of the HTML tree. Text
 * with no source of its own (a footnote's number, a back-reference, GFM's quoted `www.` links) shows
 * nothing, but for a code block's code, which shows its code's lines, never its fence's opening line.
 * The title's heading, where it is left out, counts as shown: the card's header shows it.
 *
 * A character reference (`&#x200B;`, `&shy;`) counts as the character it stands for. Its own letters
 * and digits are shown only where it stands for a character a person can see, for whitespace that
 * draws as itself (`SPACE`) or for a non-joiner its word is spelled with, and one standing for a
 * character in `UNSEEN` or for a letter nobody can see flags its line. Raw shows it as written.
 *
 * Markdown's own syntax is neither drawn nor hidden, but only where the page draws what it stands
 * for:
 *
 * - a link's destination, where micromark finds it, when the link is drawn with an href the page
 *   keeps (`planMarkdown`'s `urlTransform`), its own text (not a link inside it) draws a letter or a
 *   digit a person can see, and its destination holds no space;
 * - a footnote's label of digits, on a reference or a definition that is drawn;
 * - a link reference's label, where it is the link's own text (`[text][]`, `[text][text]`);
 * - a list item's number, where it is the number the list draws as written (its first plus the
 *   item's place) or its first again, and a task's box right after its marker;
 * - a fence's language, on its opening line, where it is one of `LANGUAGES`.
 *
 * Every other word that isn't drawn as text flags its line: in a comment, a link reference
 * definition, a footnote or a table cell that is never drawn, a label or a list number that never
 * draws (leading zeros included) or that draws with four digits or more (it hangs past a phone's
 * edge, which clips it), a fence's other info words; a destination the page blanks or
 * behind a link that draws nothing to see; a link's or an image's title and an image's source, which
 * are never drawn (an image's alt text is drawn as text, but the line holding the image is flagged
 * for its source). So does a line holding a character in `UNSEEN`. A flagged
 * line takes in the lines around it that hold no words, as far as what holds the word reaches: a
 * comment's `<!--` and `-->` lines.
 */
export const hiddenLines = (markdown: string, title?: string): ReadonlyArray<number> => {
	const pipeline = planMarkdown(title);

	const processor = unified()
		.use(remarkParse)
		.use(pipeline.remarkPlugins)
		.use(remarkRehype, pipeline.remarkRehypeOptions)
		.use(pipeline.rehypePlugins);

	const parsed = processor.parse(markdown);
	const mdast: Node = parsed;
	const first = mdast.children?.[0];
	const html: Node = processor.runSync(parsed, markdown);

	// micromark leaves a leading byte order mark out of every offset it gives, so each is one short.
	const shift = markdown.startsWith("\uFEFF") ? 1 : 0;

	const spanOf = (node: Node | undefined): Span | undefined => {
		const start = node?.position?.start.offset;
		const end = node?.position?.end.offset;

		return start === undefined || end === undefined ? undefined : [start + shift, end + shift];
	};

	// Drawing it left the title's heading out of the markdown's tree, where it was the title's.
	const dropped = first !== undefined && mdast.children?.[0] !== first ? spanOf(first) : undefined;

	const starts = lineStarts(markdown);

	// The line an offset is on: the last line starting at or before it.
	const lineAt = (offset: number): number => {
		let low = 0;
		let high = starts.length - 1;

		while (low < high) {
			const middle = Math.ceil((low + high) / 2);

			if ((starts[middle] ?? Infinity) <= offset) {
				low = middle;
			} else {
				high = middle - 1;
			}
		}

		return low + 1;
	};

	const lineText = (line: number): string =>
		markdown.slice(starts[line - 1] ?? markdown.length, starts[line] ?? markdown.length);

	const wordless = (line: number): boolean => !/[\p{L}\p{N}]/u.test(lineText(line));

	const lines = new Set<number>();
	const shown: Array<Span> = dropped === undefined ? [] : [dropped];
	const syntax: Array<Span> = [];
	// Where a word is never shown, whatever covers it: a reference that draws nothing to see.
	const unshown: Array<Span> = [];

	// What micromark, the tokenizer remark-parse runs, finds in the markdown, run again with the
	// extensions the processor gave remark-parse: each inline link's destination, by where its link
	// ends; each reference's `[label]` or `[]`, by where its link ends; and each character reference.
	const destinations = new Map<number, Span>();
	const labels = new Map<number, Span>();
	const references: Array<{ readonly span: Span; readonly stands: string }> = [];

	const events = postprocess(
		parse({ extensions: processor.data("micromarkExtensions") ?? [] })
			.document()
			.write(preprocess()(markdown, undefined, true)),
	);

	const open: Array<{ readonly type: string; readonly end: number }> = [];

	for (const [kind, token] of events) {
		if (kind === "exit") {
			open.pop();
			continue;
		}

		const span: Span = [token.start.offset + shift, token.end.offset + shift];

		if (token.type === "resourceDestinationString") {
			const resource = open.findLast((each) => each.type === "resource");

			if (resource !== undefined) {
				destinations.set(resource.end, span);
			}
		} else if (token.type === "reference") {
			labels.set(span[1], span);
		} else if (token.type === "characterReference") {
			references.push({ span, stands: decodeString(markdown.slice(span[0], span[1])) });
		}

		open.push({ type: token.type, end: span[1] });
	}

	// The markdown with what each reference stands for in its place, and where that is: whether the
	// non-joiner is one of `UNSEEN` is told by the letters beside it, which may be references too.
	let written = "";
	let read = 0;

	const placed = references.map(({ span, stands }) => {
		const from = written.length + span[0] - read;
		written += markdown.slice(read, span[0]) + stands;
		read = span[1];

		return { span, stands, at: Array.from({ length: stands.length }, (_, each) => from + each) };
	});

	written += markdown.slice(read);

	const unseenAt = new Set(
		Array.from(written.matchAll(new RegExp(UNSEEN.source, "gu")), ({ index }) => index),
	);

	for (const { span, stands, at } of placed) {
		const characters = Array.from(stands);
		const unseen = at.some((each) => unseenAt.has(each));
		// A non-joiner its word is spelled with: seen by how the letters beside it are drawn.
		const spells = !unseen && UNSEEN.test(stands);

		if (
			unseen ||
			characters.some((character) => /[\p{L}\p{N}]/u.test(character) && INVISIBLE.test(character))
		) {
			lines.add(lineAt(span[0]));
		}

		if (
			!spells &&
			!characters.some((character) => !INVISIBLE.test(character)) &&
			!SPACE.test(stands)
		) {
			unshown.push(span);
		}
	}

	// The elements the page draws that have a source, by tag and where their source starts: what of
	// the markdown is drawn at all.
	const elements = new Map<string, Node>();

	const index = (node: Node) => {
		const start = node.position?.start.offset;

		if (node.type === "element" && start !== undefined) {
			elements.set(`${node.tagName}@${start}`, node);
		}

		for (const child of node.children ?? []) {
			index(child);
		}
	};

	index(html);

	const drawnAs = (tagName: string, node: Node): Node | undefined => {
		const start = node.position?.start.offset;

		return start === undefined ? undefined : elements.get(`${tagName}@${start}`);
	};

	/** The text an element of the page draws as its own, however deep: not a link's inside it. */
	const ownText = (node: Node): string =>
		(node.children ?? [])
			.map((child) =>
				child.type === "text" || child.type === "raw"
					? (child.value ?? "")
					: child.type === "element" && child.tagName === "a"
						? ""
						: ownText(child),
			)
			.join("");

	/** A code block's code lines in the source: within its fences, or all of it where it has none. */
	const codeLines = (code: Node): Span | undefined => {
		const span = spanOf(code);

		if (span === undefined) {
			return undefined;
		}

		if (!FENCE.test(markdown.slice(span[0]))) {
			return span;
		}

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

	// What the HTML tree draws as text: raw HTML that isn't a comment is drawn as text too. Text with
	// no source of its own covers nothing, but for a code block's code.
	const draw = (node: Node, code: Node | undefined, pre: boolean) => {
		if (node.type === "text" || node.type === "raw") {
			if (!/[\p{L}\p{N}]/u.test(node.value ?? "")) {
				return;
			}

			const own = spanOf(node);
			const within = own === undefined && code !== undefined ? codeLines(code) : undefined;

			if (own !== undefined) {
				shown.push(own);
			} else if (within !== undefined) {
				shown.push(within);
			}

			return;
		}

		const isCode = pre && node.type === "element" && node.tagName === "code";

		for (const child of node.children ?? []) {
			draw(child, isCode ? node : code, node.type === "element" && node.tagName === "pre");
		}
	};

	draw(html, undefined, false);

	// What of the source is markdown's own syntax, where the page draws what it stands for.
	const mark = (node: Node, parent: Node | undefined, place: number) => {
		const span = spanOf(node);

		if (span !== undefined) {
			const opening = spanOf(node.children?.[0])?.[0] ?? span[1];
			const digits = node.label !== null && node.label !== undefined && /^\d+$/.test(node.label);

			switch (node.type) {
				case "listItem": {
					if (drawnAs("li", node) === undefined) {
						break;
					}

					const marker = /^([ \t]*)(?:(\d{1,9})[.)]|[-*+])([ \t]+)/.exec(markdown.slice(span[0]));

					if (marker === null) {
						break;
					}

					const [whole, indent = "", number] = marker;
					const from = parent?.start ?? 1;

					// A number of four digits or more is drawn wider than its column, and on a phone past
					// the card's edge, where it is clipped: its line shows in Raw.
					if (parent?.ordered === true && String(from + place).length >= WIDEST_NUMBER) {
						lines.add(lineAt(span[0]));
					}

					if (
						number !== undefined &&
						parent?.ordered === true &&
						(number === String(from + place) || number === String(from))
					) {
						syntax.push([span[0] + indent.length, span[0] + indent.length + number.length]);
					}

					if (
						node.checked !== null &&
						node.checked !== undefined &&
						/^\[[ xX]\]/.test(markdown.slice(span[0] + whole.length))
					) {
						syntax.push([span[0] + whole.length, span[0] + whole.length + 3]);
					}

					break;
				}

				case "footnoteReference":
					if (digits && drawnAs("sup", node) !== undefined) {
						syntax.push(span);
					}

					break;
				case "footnoteDefinition":
					if (digits && drawnAs("li", node) !== undefined) {
						syntax.push([span[0], opening]);
					}

					break;
				case "link": {
					const drawn = drawnAs("a", node);
					const destination = destinations.get(span[1]);
					const href = drawn?.properties?.href;

					if (
						drawn !== undefined &&
						destination !== undefined &&
						isString(href) &&
						pipeline.urlTransform(href) !== "" &&
						drawsAWord(ownText(drawn)) &&
						!/\s/.test(node.url ?? " ")
					) {
						syntax.push(destination);
					}

					break;
				}

				case "linkReference": {
					const label = labels.get(span[1]);

					if (
						label !== undefined &&
						drawnAs("a", node) !== undefined &&
						(node.referenceType === "collapsed" ||
							(node.referenceType === "full" && node.label === textOf(node)))
					) {
						syntax.push(label);
					}

					break;
				}

				case "code": {
					const line = markdown.slice(span[0]).split(/\r\n|\r|\n/, 1)[0] ?? "";
					const info = /^( {0,3}(?:`{3,}|~{3,})[ \t]*)([^\s`]+)/.exec(line);

					if (
						info !== null &&
						info[2] !== undefined &&
						LANGUAGES.has(info[2].toLowerCase()) &&
						drawnAs("code", node) !== undefined
					) {
						const at = span[0] + (info[1]?.length ?? 0);
						syntax.push([at, at + info[2].length]);
					}

					break;
				}

				default:
			}
		}

		(node.children ?? []).forEach((child, at) => mark(child, node, at));
	};

	mark(mdast, undefined, 0);

	const known = runsOf([...shown, ...syntax]);
	const never = runsOf(unshown);

	/** The innermost node of the markdown holding an offset. */
	const holderOf = (node: Node, offset: number): Node => {
		const child = (node.children ?? []).find((each) => {
			const span = spanOf(each);

			return span !== undefined && offset >= span[0] && offset < span[1];
		});

		return child === undefined ? node : holderOf(child, offset);
	};

	// A character nothing draws flags its line, wherever it is.
	for (const match of markdown.matchAll(new RegExp(UNSEEN.source, "gu"))) {
		lines.add(lineAt(match.index));
	}

	for (const match of markdown.matchAll(WORD)) {
		if (inRuns(known, match.index) && !inRuns(never, match.index)) {
			continue;
		}

		const line = lineAt(match.index);
		lines.add(line);
		const holder = holderOf(mdast, match.index);
		const span = holder === mdast ? undefined : spanOf(holder);

		if (span === undefined) {
			continue;
		}

		const top = lineAt(span[0]);
		const bottom = lineAt(Math.max(span[0], span[1] - 1));

		for (let up = line - 1; up >= top && wordless(up); up -= 1) {
			lines.add(up);
		}

		for (let down = line + 1; down <= bottom && wordless(down); down += 1) {
			lines.add(down);
		}
	}

	return [...lines].toSorted((a, b) => a - b);
};
