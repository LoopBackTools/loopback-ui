import type { Block, Spot } from "@loopbacktools/client";
import { createContext, createElement, type ReactNode, use, useMemo } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { DiffBlock, type LinePicks } from "./diff-view.tsx";
import { type Mark, marking, notesOf } from "./review/anchor.ts";
import { CodeLines, CopyButton, PlainCode } from "./review/code.tsx";
import { Diagram } from "./review/diagram.tsx";
import { Picture, Video } from "./review/media.tsx";

/** The text inside a markdown node, which react-markdown hands over as children. */
const textOf = (node: ReactNode): string =>
	typeof node === "string" ? node : Array.isArray(node) ? node.map(textOf).join("") : "";

const markdownComponents: Components = {
	a: ({ href, children }) => (
		<a href={href} target="_blank" rel="noreferrer noopener">
			{children}
		</a>
	),
	pre: ({ children }) => <>{children}</>,
	code: ({ className, children }) => {
		const language = /language-(\S+)/.exec(className ?? "")?.[1];
		const source = textOf(children).replace(/\n$/, "");
		if (language === undefined && !source.includes("\n")) return <code>{children}</code>;
		return <PlainCode code={source} />;
	},
};

/**
 * The agent's words as body text: a question's context, a review's summary, and the markdown it puts
 * up for review, as A48-0 sets its document.
 */
export const BODY =
	"text-[16px] text-(--loopback-body) [--prose-leading:24px] md:text-[17px] md:[--prose-leading:28px]";

/**
 * Words a comment is on, underlined as BGS-0 underlines them: in the strong colour, a 2px line
 * 6px below.
 */
const QUOTED =
	"text-kumo-strong underline decoration-(--loopback-quoted,#ffffff8c) decoration-2 underline-offset-[6px]";

/** The passages whose comments are drawn inside them, under their words; the rest, after them. */
const HOLDING = new Set(["li", "td", "th", "blockquote", "dd"]);

type Passage =
	| "p"
	| "li"
	| "h1"
	| "h2"
	| "h3"
	| "h4"
	| "h5"
	| "h6"
	| "blockquote"
	| "td"
	| "th"
	| "dt"
	| "dd";

const PASSAGE_TAGS: readonly Passage[] = [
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
];

/** Draws a block's comments by their keys: `placed` under the passage their quote is in, or after. */
type Under = (keys: readonly string[], placed: boolean) => ReactNode;

/** How the markdown being drawn draws its comments, for the passages `marking` named them on. */
const UnderContext = createContext<Under | null>(null);

/** The comments `marking` hung on a passage, drawn as the markdown's `under` draws them. */
function NotesUnder({
	keys,
	placed,
	className,
}: {
	readonly keys: readonly string[];
	readonly placed: boolean;
	readonly className?: string;
}) {
	const under = use(UnderContext);
	const drawn = under === null ? null : under(keys, placed);
	// Where the comments are drawn elsewhere (beside the review, or in a phone's sheet), the words are
	// underlined and nothing is drawn under them, not even an empty space.
	return drawn === null || (Array.isArray(drawn) && drawn.length === 0) ? null : (
		<div data-aside="" className={className}>
			{drawn}
		</div>
	);
}

/**
 * The markdown's elements with what `marking` hangs on them: each passage a comment quotes, with its
 * comments drawn under it (inside it, for a list item or a cell), and the comments no passage holds
 * whole at the block's end. Made once, so each render keeps the same elements, and a comment being
 * written keeps its box.
 */
const passageComponents: Components = {
	...Object.fromEntries(
		PASSAGE_TAGS.map((tag) => [
			tag,
			({
				node,
				children,
				...props
			}: {
				readonly node?: unknown;
				readonly children?: ReactNode;
			}) => {
				const keys = notesOf(node);
				if (keys.length === 0) return createElement(tag, props, children);
				const holding = HOLDING.has(tag);
				const notes = <NotesUnder keys={keys} placed className={holding ? "mt-3" : ""} />;
				return holding ? (
					createElement(tag, props, children, notes)
				) : (
					<>
						{createElement(tag, props, children)}
						{notes}
					</>
				);
			},
		]),
	),
	aside: ({ node }) => <NotesUnder keys={notesOf(node)} placed={false} />,
};

/** Markdown's elements where a review's comments are drawn in it. */
const markedComponents: Components = { ...markdownComponents, ...passageComponents };

const NO_MARKS: readonly Mark[] = [];
const REMARK = [remarkGfm];
const NO_PLUGINS: [] = [];

/** Markdown an agent wrote. Links open in a new tab; fenced code is shown plain, with a Copy button. */
export function Prose({
	text,
	className = "text-kumo-default",
	marks = NO_MARKS,
	under,
}: {
	readonly text: string;
	/** Size, weight and colour: body text by default, or a headline where the text is the ask. */
	readonly className?: string;
	/** Comments on its words: each quote underlined, and its comment drawn under its passage. */
	readonly marks?: readonly Mark[];
	/**
	 * Draws the comments `marks` names, by their keys: `placed` under the passage their quote is in,
	 * or else at the block's end.
	 */
	readonly under?: Under;
}) {
	// What the parse depends on: the text, and the words its comments quote. A comment being written,
	// or anything else the person types, changes neither, so the markdown is drawn once for them: the
	// comments under its passages read `under` from context, and redraw on their own.
	const quoted =
		under === undefined ? "" : JSON.stringify(marks.map(({ key, quote }) => [key, quote]));
	const drawn = useMemo(() => {
		const keyed = quoted === "" ? [] : (JSON.parse(quoted) as [string, string][]);
		const marked = keyed.map(([key, quote]): Mark => ({ key, quote }));
		return (
			<Markdown
				remarkPlugins={REMARK}
				rehypePlugins={marked.length === 0 ? NO_PLUGINS : [marking(marked, QUOTED)]}
				components={marked.length === 0 ? markdownComponents : markedComponents}
			>
				{text}
			</Markdown>
		);
	}, [text, quoted]);
	return (
		<div className={`loopback-markdown ${className}`}>
			<UnderContext value={under ?? null}>{drawn}</UnderContext>
		</div>
	);
}

/** The file a block is from, named above it. */
function FileName({ children }: { readonly children: string }) {
	return <p className="text-[15px] leading-[22px] text-kumo-subtle">{children}</p>;
}

/**
 * What a review's comments hang on a block, where the person can comment: a pick of its lines (a
 * diff's by their side), a spot on an image and the pins already on it, a moment of a video, a node
 * of a diagram, and the words of its markdown other comments quote, with those comments.
 */
export interface BlockHooks extends LinePicks {
	readonly onSpot?: (spot: Spot) => void;
	readonly pins?: ReactNode;
	readonly onTime?: (seconds: number) => void;
	readonly onNode?: (id: string) => void;
	readonly marks?: readonly Mark[];
	readonly under?: (keys: readonly string[], placed: boolean) => ReactNode;
}

/** Code from a file: named by the file, numbered from where it starts in it, with a Copy button. */
function CodeBlock({
	block,
	onLine,
	marked,
}: { readonly block: Extract<Block, { type: "code" }> } & LinePicks) {
	return (
		<figure aria-label={block.filename ?? "Code"} className="flex flex-col gap-2">
			<div className="flex min-h-8 items-center gap-3">
				<span className="min-w-0 flex-1 truncate">
					{block.filename === undefined ? null : <FileName>{block.filename}</FileName>}
				</span>
				<CopyButton text={block.code} />
			</div>
			<CodeLines
				code={block.code}
				{...(block.startLine === undefined ? {} : { startLine: block.startLine })}
				{...(onLine === undefined
					? {}
					: { onLine: (line, extend) => onLine(line, "new", extend, 0) })}
				{...(marked === undefined ? {} : { marked: (line) => marked(line, "new") })}
			/>
		</figure>
	);
}

const NO_HOOKS: BlockHooks = {};

/**
 * One block of what an agent put up for review. `hooks` are a review's comments on it, where the
 * person can comment.
 */
export function BlockView({
	block,
	hooks = NO_HOOKS,
}: {
	readonly block: Block;
	readonly hooks?: BlockHooks;
}) {
	const { onLine, marked, onSpot, pins, onTime, onNode, marks, under } = hooks;
	const picks = {
		...(onLine === undefined ? {} : { onLine }),
		...(marked === undefined ? {} : { marked }),
	};
	const quoted = {
		...(marks === undefined ? {} : { marks }),
		...(under === undefined ? {} : { under }),
	};
	switch (block.type) {
		case "markdown":
			return block.filename === undefined ? (
				<Prose text={block.text} className={BODY} {...quoted} />
			) : (
				// A file's document, as A48-0 sets a plan: under a rule, 24 above its first line. The file
				// is named to a screen reader, not on screen.
				<section aria-label={block.filename} className="flex flex-col gap-4">
					<hr className="mb-2 border-0 border-t border-(--loopback-rule,var(--color-kumo-hairline))" />
					<Prose text={block.text} className={BODY} {...quoted} />
				</section>
			);
		case "code":
			return <CodeBlock block={block} {...picks} />;
		case "diff":
			return <DiffBlock block={block} {...picks} />;
		case "image":
			return (
				<Picture
					block={block}
					{...(onSpot === undefined ? {} : { onSpot })}
					{...(pins === undefined ? {} : { pins })}
				/>
			);
		case "video":
			return <Video block={block} {...(onTime === undefined ? {} : { onTime })} />;
		case "diagram":
			return <Diagram block={block} {...(onNode === undefined ? {} : { onNode })} />;
		case "unknown":
			return (
				<p className="text-[15px] leading-[22px] text-kumo-subtle">
					Part of this came from a newer version of Loopback and can't be shown here.
				</p>
			);
	}
}
