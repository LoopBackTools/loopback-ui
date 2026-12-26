import { Text } from "@cloudflare/kumo";
import { mermaidFences, PICTURE_TYPES } from "@loopbacktools/client";
import type { Block, Spot } from "@loopbacktools/client";
import { createContext, createElement, Fragment, use, useMemo, useRef, useState } from "react";
import type { ComponentProps, ComponentType, MouseEvent, ReactNode } from "react";
import Markdown, { defaultUrlTransform } from "react-markdown";
import type { Components, ExtraProps, UrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Types } from "effect";
import { checking, ChecklistItem, checklistComponents } from "./checklist.tsx";
import { DiffBlock } from "./diff-view.tsx";
import type { LinePicks } from "./diff-view.tsx";
import { isNumber, isString } from "./guards.ts";
import { classesOf, elementOf, isTag, wordsOf } from "./hast.ts";
import type { HastElement, HastNode, HastRoot } from "./hast.ts";
import { planMarkdown } from "./hidden.ts";
import { Marked, markingWords, useHits } from "./hits.tsx";
import { marking, notesOf } from "./review/anchor.ts";
import type { Mark } from "./review/anchor.ts";
import type { Fences } from "./review/commenting.tsx";
import { CodeLines, CopyButton, PlainCode } from "./review/code.tsx";
import { Diagram } from "./review/diagram.tsx";
import { Picture, Video } from "./review/media.tsx";
import { useColouredWhole } from "./review/paint.ts";
import { languageOfPath } from "./review/syntax.ts";
import { Characters, markingUnseen } from "./unseen.tsx";

/** The code a fenced block holds, without the line break the fence ends it with. */
const fencedOf = (node: HastElement | undefined): string =>
	(elementOf(node)?.children ?? []).map(wordsOf).join("").replace(/\n$/, "");

/**
 * The language a fenced block names: its info string's first word, which markdown gives its code as
 * a class (`language-ts`). None for a fence that names none.
 */
const fenceLanguage = (node: HastElement | undefined): string | undefined => {
	const code = elementOf(node)?.children.find((child) => isTag(child, "code"));

	const named =
		code?.type === "element"
			? classesOf(code).find((name) => name.startsWith("language-"))
			: undefined;

	return named?.slice("language-".length);
};

/**
 * The sources a markdown image may keep. Both hold their bytes in the page, so drawing one never
 * fetches anything: a `blob:` the page made itself, and a `data:` picture an agent wrote into its
 * words, of a type an upload may be (`PICTURE_TYPES`), which SVG is not. How large one may be is the
 * ask's own limit (256 KB), which its bytes count towards as its words do.
 */
const UPLOADED = new RegExp(
	`^(?:blob:|(?:${PICTURE_TYPES.map(({ type }) => `data:${type}`).join("|")});base64,)`,
	"i",
);

/** A link's or image's URL as react-markdown keeps it, but an upload's image source kept as it is. */
const keepingUploads =
	(transform: (url: string) => string): UrlTransform =>
	(url, key, node) =>
		key === "src" && node.tagName === "img" && UPLOADED.test(url) ? url : transform(url);

/**
 * An uploaded picture in markdown. One that can't be drawn says so in its place, as an image's own
 * block does (`Image`), with what the agent called it: never nothing, which would pass for all of it.
 */
function InlinePicture({ src, alt }: { readonly src: string; readonly alt: string }) {
	const [failed, setFailed] = useState<string | null>(null);

	return failed === src ? (
		<Text variant="error" as="span">
			This image could not be loaded.
			{alt === "" ? null : (
				<>
					{" "}
					<Characters words={alt} />
				</>
			)}
		</Text>
	) : (
		<img src={src} alt={alt} onError={() => setFailed(src)} />
	);
}

const markdownComponents: Components = {
	a: ({ href, children }) => (
		<a href={href} target="_blank" rel="noreferrer noopener">
			{children}
		</a>
	),
	// An image is drawn only from bytes the page has already (`UPLOADED`). Any other source, a path on
	// the inbox's own origin included, would load as the person's browser (cookies and all), so it is
	// drawn as its alt text.
	img: ({ src, alt }) =>
		isString(src) && UPLOADED.test(src) ? (
			<InlinePicture src={src} alt={alt ?? ""} />
		) : (
			<Characters words={alt ?? ""} />
		),
	// A fenced block, with or without a language, on one line or several, in the colours of the
	// language it names. Code in a sentence stays in it: only a fence is drawn inside a `pre`.
	pre: ({ node }) => <PlainCode code={fencedOf(node)} language={fenceLanguage(node)} />,
	// A table in a box of its own, as CBS-0 boxes one, which scrolls sideways where the table is wider
	// than the card.
	table: ({ children }) => (
		<div className="loopback-table">
			<table>{children}</table>
		</div>
	),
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

const PASSAGE_TAGS: ReadonlyArray<Passage> = [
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
type Under = (keys: ReadonlyArray<string>, placed: boolean) => ReactNode;

/** How the markdown being drawn draws its comments, for the passages `marking` named them on. */
const UnderContext = createContext<Under | null>(null);

/** The comments `marking` hung on a passage, drawn as the markdown's `under` draws them. */
function NotesUnder({
	keys,
	placed,
	className,
}: {
	readonly keys: ReadonlyArray<string>;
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
				readonly node?: HastElement | undefined;
				readonly children?: ReactNode;
			}) => {
				const keys = notesOf(node);

				if (keys.length === 0) {
					return createElement(tag, props, children);
				}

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

/** Markdown's elements where comments are drawn in it, a review's and a plan's. */
const markedComponents: Components = { ...markdownComponents, ...passageComponents };

/**
 * Which of an action's steps the person has ticked, by each step's number (its list items counted
 * in order from 0), and how a tick is made or taken back. Ticks are the person's own: kept in their
 * browser, never sent.
 */
export interface Ticks {
	readonly ticked: ReadonlySet<number>;
	readonly toggle: (item: number) => void;
}

/** The ticks of the steps being drawn, read by each step. */
const TicksContext = createContext<Ticks | null>(null);

/** Where `stepping` writes a list item's number, and the words its box is named by. */
const STEP = "dataStep";
const STEP_NAME = "dataStepName";

/** What stands as a block in a list item: the rest is words, which `stepping` gathers into paragraphs. */
const BLOCKS = new Set([
	"p",
	"pre",
	"ul",
	"ol",
	"blockquote",
	"table",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"hr",
	"div",
]);

/** What in a list item is not its own words: a list of steps under it, a command, a message. */
const NOT_ITS_WORDS = new Set(["ul", "ol", "pre", "blockquote"]);

/** Whitespace as a reader sees it: each run one space, none at the ends. */
const collapse = (words: string): string => words.replaceAll(/\s+/g, " ").trim();

/**
 * Numbers an action's steps (every list item, in order, from 0, a step's own steps after it) and
 * names each by its own words, without the steps, command or message under it. A list item's words
 * are gathered into paragraphs, so they flow as a line beside its box, and markdown's own task box
 * gives way to the step's.
 */
const stepping = () => (tree: HastRoot) => {
	let next = 0;

	const visit = (node: HastNode) => {
		if (node.type !== "element") {
			return;
		}

		if (node.tagName === "li") {
			const children = node.children.filter(
				(child) => !(child.type === "element" && child.tagName === "input"),
			);

			node.properties[STEP] = next;
			node.properties[STEP_NAME] = collapse(
				children
					.filter((child) => !(child.type === "element" && NOT_ITS_WORDS.has(child.tagName)))
					.map(wordsOf)
					.join(" "),
			);
			next += 1;
			const gathered: Array<HastNode> = [];
			let words: Array<HastNode> = [];

			const flush = () => {
				if (words.map(wordsOf).join("").trim() !== "") {
					gathered.push({ type: "element", tagName: "p", properties: {}, children: words });
				}

				words = [];
			};

			for (const child of children) {
				if (child.type === "element" && BLOCKS.has(child.tagName)) {
					flush();
					gathered.push(child);
				} else {
					words.push(child);
				}
			}

			flush();
			node.children = gathered;
		}

		for (const child of node.children) {
			visit(child);
		}
	};

	for (const child of tree.children) {
		visit(child);
	}
};

/**
 * A box of something to copy whole, as BOQ-0 and C3K-0 draw a command and a message: on the figure's
 * dark ground, with Copy beside it, or under it on a phone (C8S-0).
 */
const COPYABLE =
	"flex flex-col items-start gap-2.5 rounded-[10px] border border-(--loopback-field-edge,var(--color-kumo-hairline)) bg-(--loopback-figure,var(--color-kumo-recessed)) px-3.5 py-3 md:flex-row md:flex-wrap md:gap-3 md:pr-3 md:pl-4";

/**
 * A command among an action's steps, as BOQ-0 draws one: with Copy, in the colours of the language
 * its fence names. Each character of it that draws nothing is drawn as its code point, and left out of
 * what Copy copies.
 */
function Command({ node }: { readonly node: HastElement | undefined }) {
	const command = fencedOf(node);
	const words = useRef<HTMLElement>(null);
	useColouredWhole(words, command, fenceLanguage(node));

	return (
		<figure aria-label="Command" className={`${COPYABLE} md:items-center`}>
			<pre className="loopback-code min-w-0 flex-1 text-[15px] leading-[22px] font-medium whitespace-pre-wrap text-kumo-default md:text-[16px] md:leading-6">
				<code ref={words}>
					<Characters words={command} />
				</code>
			</pre>
			<CopyButton text={command} />
		</figure>
	);
}

/**
 * A quote as a message to pass on, as C3K-0 draws one: its words in the box, with Copy, which copies
 * them as they are seen, each paragraph apart.
 */
function MessageQuote({
	node,
	children,
}: {
	readonly node?: HastElement | undefined;
	readonly children?: ReactNode;
}) {
	const message = (elementOf(node)?.children ?? [])
		.filter((child) => child.type === "element")
		.map((child) => wordsOf(child).trim())
		.filter((words) => words !== "")
		.join("\n\n");

	return (
		<figure aria-label="Message" className={`${COPYABLE} md:py-3.5`}>
			<div className="flex min-w-0 flex-1 flex-col gap-3 text-[15px] leading-[22px] text-(--loopback-comment-text,var(--text-color-kumo-default)) md:text-[16px] md:leading-6">
				{children}
			</div>
			<CopyButton text={message} />
		</figure>
	);
}

/**
 * An action's steps, as BOQ-0 sets them: each list item a step under a rule, with a box to tick in
 * place of its number, its words muted once ticked; a fenced block a command (`Command`), and a quote
 * a message to pass on, each with Copy, which copies it as it is seen.
 */
const stepComponents: Components = {
	...markdownComponents,
	ol: ({ children }) => <ol className="loopback-steps">{children}</ol>,
	ul: ({ children }) => <ul className="loopback-steps">{children}</ul>,
	li: ({ node, children }) => <Step node={node}>{children}</Step>,
	pre: ({ node }) => <Command node={node} />,
	blockquote: ({ node, children }) => <MessageQuote node={node}>{children}</MessageQuote>,
};

/**
 * What in a step's row acts on its own, or is there to copy, and so never ticks the step: its box,
 * which ticks it itself, a link, Copy, and a command or a message.
 */
const OWN_MOVES = "button, a, input, textarea, select, figure";

/** How far a hand may move between pressing and letting go, in pixels, and still click. */
const SLOP = 8;

/**
 * Whether a single click in a step's row ticks it: one on its words or the room around them, in this
 * step and not a step of its own under it, and not the end of selecting its words. A press whose
 * hand moved less than `SLOP` is a click, whatever letter it caught on the way.
 */
const ticksStep = (
	event: MouseEvent<HTMLLIElement>,
	pressed: { readonly x: number; readonly y: number } | null,
): boolean => {
	const { target, currentTarget } = event;

	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	if (!(target instanceof Element)) {
		return false;
	}

	if (target.closest("li[data-step]") !== currentTarget || target.closest(OWN_MOVES) !== null) {
		return false;
	}

	const selection = document.getSelection();

	if (
		selection === null ||
		selection.isCollapsed ||
		!currentTarget.contains(selection.anchorNode)
	) {
		return true;
	}

	const moved =
		pressed === null
			? Number.POSITIVE_INFINITY
			: Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y);

	if (moved >= SLOP) {
		return false;
	}

	selection.removeAllRanges();

	return true;
};

/**
 * One of an action's steps: its box, then its words and whatever is under them. The whole row ticks
 * it, its words and the room around them as well as its box, as a question's choice is picked from
 * anywhere in its row; the box alone is what the keyboard reaches.
 */
function Step({
	node,
	children,
}: {
	readonly node: HastElement | undefined;
	readonly children?: ReactNode;
}) {
	const ticks = use(TicksContext);
	const properties = elementOf(node)?.properties ?? {};
	const step = isNumber(properties[STEP]) ? properties[STEP] : -1;
	const name = isString(properties[STEP_NAME]) ? properties[STEP_NAME] : "";
	const on = ticks?.ticked.has(step) === true;
	// Where the pointer was pressed in the row, to tell a click from a drag that selects its words.
	const pressed = useRef<{ readonly x: number; readonly y: number } | null>(null);
	// Whether the last single click ticked or unticked the step, for a second click to undo.
	const clicked = useRef(false);

	return (
		// The box is the step's control, for the keyboard and assistive technology; the row only widens
		// what a pointer can hit, so it takes no role or key of its own.
		<li
			data-step={step}
			onPointerDown={(event) => {
				pressed.current = { x: event.clientX, y: event.clientY };
			}}
			onClick={(event) => {
				if (ticks === null) {
					return;
				}

				// A double click selects a word and a triple click the line, each of its clicks a click
				// of its own: the second undoes what the first did to the step, and neither it nor the
				// third touches it or what they selected.
				if (event.detail > 1) {
					if (event.detail === 2 && clicked.current) {
						ticks.toggle(step);
					}

					clicked.current = false;

					return;
				}

				clicked.current = ticksStep(event, pressed.current);

				if (clicked.current) {
					ticks.toggle(step);
				}
			}}
			className={`flex cursor-pointer items-start gap-3.5 border-t border-(--loopback-rule,var(--color-kumo-hairline)) py-3 md:gap-4 [&_figure]:cursor-auto ${
				on ? "text-(--loopback-label,var(--text-color-kumo-subtle))" : "text-kumo-default"
			}`}
		>
			<button
				type="button"
				// A box to tick is a button, as a question's ticked choices are, so every box in the inbox
				// works one way: named by its words, and pressed with the pointer, Space or Enter.
				role="checkbox"
				aria-checked={on}
				aria-label={name}
				onClick={() => ticks?.toggle(step)}
				className="flex h-[25px] w-6 shrink-0 cursor-pointer items-center justify-center rounded-md md:size-7"
			>
				<span
					aria-hidden
					className={`flex size-[22px] items-center justify-center rounded-md ${
						on
							? "bg-kumo-brand text-kumo-inverse"
							: "border-[1.5px] border-(--loopback-tick-edge,var(--color-kumo-line))"
					}`}
				>
					{on ? (
						<svg width="14" height="14" viewBox="0 0 24 24">
							<path
								d="M5 12.5l4.5 4.5L19 7.5"
								fill="none"
								stroke="currentColor"
								strokeWidth="3"
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						</svg>
					) : null}
				</span>
			</button>
			<div className="flex min-w-0 flex-1 flex-col gap-2.5 md:gap-3">{children}</div>
		</li>
	);
}

/** Markdown's elements where its checklists are live, as an update's progress is. */
const liveComponents: Components = { ...markdownComponents, ...checklistComponents };

/**
 * A live checklist's elements with what `marking` hangs on them, as `markedComponents` draws any
 * markdown's: an item a comment quotes, a checklist's or any list's, with its comments drawn inside
 * it, under its words.
 */
const markedLiveComponents: Components = {
	...markedComponents,
	li: ({ node, children }) => {
		const keys = notesOf(node);

		return (
			<ChecklistItem node={node}>
				{children}
				{keys.length === 0 ? null : <NotesUnder keys={keys} placed className="mt-3" />}
			</ChecklistItem>
		);
	},
};

/**
 * Markdown's elements with each quote a message to pass on, as an action's steps draw one, and the
 * comments on a quote's words drawn under its box.
 */
const copyingQuotes = (components: Components): Components => ({
	...components,
	blockquote: ({ node, children }) => {
		const keys = notesOf(node);

		return (
			<>
				<MessageQuote node={node}>{children}</MessageQuote>
				{keys.length === 0 ? null : <NotesUnder keys={keys} placed className="mt-3" />}
			</>
		);
	},
});

/** Each set of elements an agent's words are drawn with, beside the same with its quotes to copy. */
const QUOTES_COPIED = new Map(
	[markdownComponents, markedComponents, liveComponents, markedLiveComponents].map(
		(components) => [components, copyingQuotes(components)] as const,
	),
);

/**
 * A fenced block that names Mermaid drawn as the diagram it is, with Source on its figure opening its
 * source read only, as an update's diagram has; any other fence is code, as ever.
 */
const fencedDiagram: Components["pre"] = ({ node }) => {
	const code = fencedOf(node);
	const language = fenceLanguage(node);

	return language === "mermaid" ? (
		<Diagram block={{ type: "diagram", syntax: "mermaid", source: code }} withSource />
	) : (
		<PlainCode code={code} language={language} />
	);
};

/** Each set of elements words are drawn with, beside the same with their Mermaid fences drawn. */
const DIAGRAMS_DRAWN = new WeakMap<Components, Components>();

/** `components` with a Mermaid fence drawn as a diagram, made once for each set. */
const drawingDiagrams = (components: Components): Components => {
	const made = DIAGRAMS_DRAWN.get(components);

	if (made !== undefined) {
		return made;
	}

	const drawing: Components = { ...components, pre: fencedDiagram };
	DIAGRAMS_DRAWN.set(components, drawing);

	return drawing;
};

/** A plan's Mermaid fences, and the markdown they are numbered in, as `Prose` was given them. */
const FencesContext = createContext<{ readonly fences: Fences; readonly text: string } | null>(
	null,
);

/**
 * A fence's source with its lines set flush, as markdown takes the indent of what holds a fence off
 * them, and nothing empty at its end: of a fence that is never closed markdown drops the last lines
 * where they are empty, and the contract keeps them.
 */
const flush = (source: string): string =>
	source
		.replaceAll(/\r\n?/g, "\n")
		.replaceAll(/^[ \t]+/gm, "")
		.trimEnd();

/**
 * Which of `text`'s Mermaid fences, as the contract counts them (`mermaidFences`), `node` is drawn
 * from: the one that opens on its line and holds the same source. None for one the contract doesn't
 * count, such as a fence in a quote: an edit of it would be sent as another diagram's.
 */
const fenceNumber = (text: string, node: ExtraProps["node"]): number | undefined => {
	const line = node?.position?.start.line;
	const source = flush(fencedOf(node));

	return mermaidFences(text).find((fence) => fence.start === line && flush(fence.source) === source)
		?.fence;
};

/** What markdown gives the element a fenced block is drawn as. */
type FenceProps = ComponentProps<"pre"> & ExtraProps;

/**
 * A plan's fenced block that names Mermaid, drawn as the diagram it is, as an update's or a review's
 * is: Source on its figure, or Edit while the plan is the person's, and the source the person left it
 * with where they edited it. One the contract doesn't count (`fenceNumber`) has Source alone. Any
 * other fence is drawn as `drawn` draws it.
 */
function PlanFence({
	node,
	drawn,
	...props
}: FenceProps & { readonly drawn: ComponentType<FenceProps> | undefined }) {
	const given = use(FencesContext);

	if (given === null || fenceLanguage(node) !== "mermaid") {
		return drawn === undefined ? <pre {...props} /> : createElement(drawn, { node, ...props });
	}

	const { fences, text } = given;
	const fence = fenceNumber(text, node);
	const edited = fence === undefined ? undefined : fences.sourceOf?.(fence);
	const { onEdit } = fences;

	return (
		<Diagram
			block={{
				type: "diagram",
				syntax: "mermaid",
				source: edited ?? fencedOf(node),
			}}
			withSource
			{...(onEdit === undefined || fence === undefined ? {} : { onEdit: () => onEdit(fence) })}
		/>
	);
}

/** Each set of elements words are drawn with, beside the same with a plan's Mermaid fences drawn. */
const FENCES_DRAWN = new WeakMap<Components, Components>();

/** `components` with a plan's Mermaid fence drawn as a diagram (`PlanFence`), made once for each set. */
const drawingFences = (components: Components): Components => {
	const made = FENCES_DRAWN.get(components);

	if (made !== undefined) {
		return made;
	}

	// The elements drawn here each draw a fenced block with a component of their own.
	const drawn = isString(components.pre) ? undefined : components.pre;

	const drawing: Components = {
		...components,
		pre: (props) => <PlanFence {...props} drawn={drawn} />,
	};

	FENCES_DRAWN.set(components, drawing);

	return drawing;
};

const NO_MARKS: ReadonlyArray<Mark> = [];
const REMARK = [remarkGfm];
const NO_PLUGINS: [] = [];
const STEPPING = [stepping];
const CHECKING = [checking];

/**
 * Markdown an agent wrote. Links open in a new tab; fenced code is shown plain, with a Copy button;
 * HTML is shown as written. With `ticks`, it is an action's steps: each list item a step with a box
 * to tick, a fenced block a command and a quote a message to pass on, each with Copy. A review's
 * comments are never drawn on steps. With `live`, its task lists are checklists of work under way, as
 * CH3-0 draws an update's: what the agent ticked is done, and the first item it hasn't is in
 * progress; comments on its words are drawn as on any markdown's. With `plan`, it is a plan's, drawn
 * with `planMarkdown`: an HTML comment in it draws as nothing, the heading its title was taken from
 * is left out, and each link keeps the href its URL transform leaves, exactly as `hiddenLines`
 * measures. With `copyQuotes`, each quote
 * is a message to pass on, with Copy, as in an action's steps: anywhere but a plan's. With
 * `diagrams`, a fence naming Mermaid is drawn as a diagram, its source read only behind Source, as an
 * update's diagram is: a question's context, which has no parts to hold one. With `fences`, a plan's
 * Mermaid fence is drawn as a diagram as an update's or a review's is (`PlanFence`). In an ask opened from search, the words it looked for are bold (`useHits`), outside
 * code, as a last step `planMarkdown` never takes. Last of all, and always, each character that
 * draws nothing, in its words or its inline code, is marked by its code point (`markingUnseen`).
 */
export function Prose({
	text,
	className = "text-kumo-default",
	marks = NO_MARKS,
	under,
	ticks,
	live = false,
	plan,
	copyQuotes = false,
	diagrams = false,
	fences,
}: {
	readonly text: string;
	/** Size, weight and colour: body text by default, or a headline where the text is the ask. */
	readonly className?: string;
	/** Comments on its words: each quote underlined, and its comment drawn under its passage. */
	readonly marks?: ReadonlyArray<Mark>;
	/**
	 * Draws the comments `marks` names, by their keys: `placed` under the passage their quote is in,
	 * or else at the block's end.
	 */
	readonly under?: Under;
	/** The ticks on an action's steps, which makes the text its steps. */
	readonly ticks?: Ticks;
	/** Whether its task lists are live checklists, the first item not yet done in progress. */
	readonly live?: boolean;
	/** Whether it is a plan's, and the plan's title. */
	readonly plan?: { readonly title: string } | undefined;
	/** Whether each quote in it is a message to pass on, with Copy (never in a plan's). */
	readonly copyQuotes?: boolean;
	/** Whether a fence naming Mermaid is drawn as a diagram, with Source, rather than as code. */
	readonly diagrams?: boolean;
	/** A plan's Mermaid fences, each drawn as a diagram with Source, and Edit where it is the person's. */
	readonly fences?: Fences | undefined;
}) {
	// What the parse depends on: the text, the words its comments quote, whether it is steps, whether
	// its checklists are live, and whether its quotes are to copy. A comment being written, a tick, or anything else the person
	// does changes none of them, so the markdown is drawn once for them: the comments under its
	// passages and the steps' boxes read theirs from context, and redraw on their own.
	const steps = ticks !== undefined;
	const checklists = live && !steps;
	const title = plan?.title;

	const quoted =
		under === undefined || steps ? "" : JSON.stringify(marks.map(({ key, quote }) => [key, quote]));

	// The words a search looked for, while the ask was opened from its results.
	const hits = useHits();
	const looked = hits === null ? "" : [...hits].join(" ");

	// Whether a plan's Mermaid fences are drawn: what they do is read from context, so a new Edit or an
	// edited source redraws only the fences.
	const fenced = fences !== undefined;
	const numbered = useMemo(() => (fences === undefined ? null : { fences, text }), [fences, text]);

	const drawn = useMemo(() => {
		// SAFETY: `quoted` is this component's own JSON of each mark's key and quote, both strings.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- decoding it would add a refusal of what `quoted` holds, which this reads as written
		const keyed = quoted === "" ? [] : (JSON.parse(quoted) as Array<[string, string]>);
		const marked = keyed.map(([key, quote]): Mark => ({ key, quote }));

		// A live checklist's items are found before comments find their words in them.
		const own = steps
			? STEPPING
			: checklists
				? marked.length === 0
					? CHECKING
					: [checking, marking(marked, QUOTED)]
				: marked.length === 0
					? NO_PLUGINS
					: [marking(marked, QUOTED)];

		// Marked last, once comments have found their words and steps their items, and each character
		// that draws nothing after that, so a comment's quote is found as it was written.
		const rehype =
			looked === ""
				? [...own, markingUnseen]
				: [...own, markingWords(new Set(looked.split(" "))), markingUnseen];

		// A plan's is drawn as `hiddenLines` measures it, from the one definition both use.
		const pipeline = title === undefined ? undefined : planMarkdown(title);

		const components = steps
			? stepComponents
			: checklists
				? marked.length === 0
					? liveComponents
					: markedLiveComponents
				: marked.length === 0
					? markdownComponents
					: markedComponents;

		const quoting = (copyQuotes ? QUOTES_COPIED.get(components) : undefined) ?? components;
		const drawing = diagrams ? drawingDiagrams(quoting) : quoting;

		return (
			<Markdown
				remarkPlugins={pipeline?.remarkPlugins ?? REMARK}
				urlTransform={keepingUploads(pipeline?.urlTransform ?? defaultUrlTransform)}
				{...(pipeline === undefined ? {} : { remarkRehypeOptions: pipeline.remarkRehypeOptions })}
				rehypePlugins={pipeline === undefined ? rehype : [...pipeline.rehypePlugins, ...rehype]}
				components={fenced ? drawingFences(drawing) : drawing}
			>
				{text}
			</Markdown>
		);
	}, [text, quoted, steps, checklists, title, looked, copyQuotes, diagrams, fenced]);

	return (
		<div className={`loopback-markdown ${title === undefined ? "" : "loopback-plan"} ${className}`}>
			<UnderContext value={under ?? null}>
				<TicksContext value={ticks ?? null}>
					<FencesContext value={numbered}>{drawn}</FencesContext>
				</TicksContext>
			</UnderContext>
		</div>
	);
}

/** A part of a line of plain text as `QuotedLine` draws it: words, or words a comment is on. */
const quotedPart = (node: HastNode, at: number): ReactNode => {
	switch (node.type) {
		case "text":
			return (
				<Fragment key={at}>
					<Marked text={node.value} />
				</Fragment>
			);
		case "element":
			return (
				<span key={at} className={QUOTED} data-quote={String(node.properties["dataQuote"] ?? "")}>
					{node.children.map(quotedPart)}
				</span>
			);
		default:
			return null;
	}
};

/**
 * A line of plain text a review's comments quote, such as its title, never read as markdown: each
 * quote's first place underlined as a passage's is in markdown (`marking`, the one rule for both),
 * each part drawn as `Marked` draws text, inside the element `line` makes; then the comments on it,
 * drawn as `under` draws them, under the line, and after them those whose words it doesn't hold.
 */
export function QuotedLine({
	text,
	marks = NO_MARKS,
	under,
	line,
}: {
	readonly text: string;
	readonly marks?: ReadonlyArray<Mark> | undefined;
	readonly under?: Under | undefined;
	readonly line: (words: ReactNode) => ReactNode;
}) {
	const quoted = JSON.stringify(marks.map(({ key, quote }) => [key, quote]));

	const { words, placed, elsewhere } = useMemo(() => {
		// SAFETY: `quoted` is this component's own JSON of each mark's key and quote, both strings.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- decoding it would add a refusal of what `quoted` holds, which this reads as written
		const keyed = JSON.parse(quoted) as Array<[string, string]>;

		const passage: HastElement = {
			type: "element",
			tagName: "p",
			properties: {},
			children: [{ type: "text", value: text }],
		};

		const root: HastRoot = { children: [passage] };

		if (keyed.length > 0) {
			marking(
				keyed.map(([key, quote]): Mark => ({ key, quote })),
				QUOTED,
			)()(root);
		}

		return {
			words: passage.children.map(quotedPart),
			placed: notesOf(passage),
			elsewhere: root.children.flatMap((node) =>
				node !== passage && node.type === "element" ? notesOf(node) : [],
			),
		};
	}, [text, quoted]);

	return (
		<UnderContext value={under ?? null}>
			{line(words)}
			{placed.length === 0 ? null : <NotesUnder keys={placed} placed />}
			{elsewhere.length === 0 ? null : <NotesUnder keys={elsewhere} placed={false} />}
		</UnderContext>
	);
}

/** The file a block is from, named above it. */
function FileName({ children }: { readonly children: string }) {
	return (
		<p className="text-[15px] leading-[22px] text-kumo-subtle">
			<Characters words={children} />
		</p>
	);
}

/**
 * What a review's comments hang on a block, where the person can comment: a pick of its lines (a
 * diff's by their side), a spot on an image and the pins already on it, a moment of a video, a node
 * of a diagram, and the words of its markdown other comments quote, with those comments.
 */
export interface BlockHooks extends LinePicks {
	readonly onSpot?: (spot: Spot) => void;
	readonly pins?: ReactNode;
	/** Where a video is, as it plays or moves, and whether it has played or been moved yet. */
	readonly onTime?: (seconds: number, begun: boolean) => void;
	readonly onNode?: (id: string) => void;
	readonly marks?: ReadonlyArray<Mark>;
	readonly under?: (keys: ReadonlyArray<string>, placed: boolean) => ReactNode;
}

/**
 * Code from a file: named by the file, numbered from where it starts in it, with a Copy button, in
 * the colours of the language the block names, or else its file's extension does.
 */
function CodeBlock({
	block,
	onLine,
	marked,
}: { readonly block: Extract<Block, { type: "code" }> } & LinePicks) {
	// A code block's lines are all on the new side of one file. Made again only when the picks are, so
	// its lines are drawn again only then.
	const pick = useMemo(
		() =>
			onLine === undefined
				? {}
				: { onLine: (line: number, extend: boolean) => onLine(line, "new", extend, 0) },
		[onLine],
	);

	const marks = useMemo(
		() => (marked === undefined ? {} : { marked: (line: number) => marked(line, "new", 0) }),
		[marked],
	);

	return (
		<figure aria-label={block.filename ?? "Code"} className="flex flex-col gap-2">
			<div className="flex min-h-8 flex-wrap items-center gap-3">
				<span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
					{block.filename === undefined ? null : <FileName>{block.filename}</FileName>}
				</span>
				<CopyButton text={block.code} />
			</div>
			<CodeLines
				code={block.code}
				language={block.language ?? languageOfPath(block.filename)}
				{...(block.startLine === undefined ? {} : { startLine: block.startLine })}
				{...pick}
				{...marks}
			/>
		</figure>
	);
}

const NO_HOOKS: BlockHooks = {};

/**
 * One block of what an agent put up for review. `hooks` are a review's comments on it, where the
 * person can comment. Its markdown's quotes are messages to pass on, with Copy, as in all an agent's
 * words, but in a plan's.
 */
export function BlockView({
	block,
	hooks = NO_HOOKS,
	plan,
	live = false,
	withSource = false,
	onEdit,
	fences,
}: {
	readonly block: Block;
	readonly hooks?: BlockHooks;
	/** Whether its markdown is a plan's, and the plan's title (`Prose`'s `plan`). */
	readonly plan?: { readonly title: string } | undefined;
	/** Whether its markdown's task lists are live checklists (`Prose`'s `live`): an open update's. */
	readonly live?: boolean;
	/** Whether a Mermaid diagram has Source on its figure, opening its source read only: an update's. */
	readonly withSource?: boolean;
	/** A Mermaid diagram's Edit, on its figure, opening diagram mode on it: a review's. */
	readonly onEdit?: (() => void) | undefined;
	/** A plan's Mermaid fences (`Prose`'s `fences`). */
	readonly fences?: Fences | undefined;
}) {
	const { onLine, marked, onSpot, pins, onTime, onNode, marks, under } = hooks;
	const picks: Types.Mutable<Pick<BlockHooks, "onLine" | "marked">> = {};

	if (onLine !== undefined) {
		picks.onLine = onLine;
	}

	if (marked !== undefined) {
		picks.marked = marked;
	}

	const quoted: Types.Mutable<Pick<BlockHooks, "marks" | "under">> = {};

	if (marks !== undefined) {
		quoted.marks = marks;
	}

	if (under !== undefined) {
		quoted.under = under;
	}

	switch (block.type) {
		case "markdown":
			return block.filename === undefined ? (
				<Prose
					text={block.text}
					className={BODY}
					plan={plan}
					live={live}
					copyQuotes={plan === undefined}
					fences={fences}
					{...quoted}
				/>
			) : (
				// A file's document, as A48-0 sets a plan: under a rule, 24 above its first line, or a
				// plan's on a phone 20, as DDL-0 sets it. The file is named to a screen reader, not on screen.
				<section
					aria-label={block.filename}
					className={`flex flex-col ${plan === undefined ? "gap-4" : "gap-3.5 md:gap-4"}`}
				>
					<hr
						className={`${plan === undefined ? "mb-2" : "mb-1.5 md:mb-2"} border-0 border-t border-(--loopback-rule,var(--color-kumo-hairline))`}
					/>
					<Prose
						text={block.text}
						className={BODY}
						plan={plan}
						live={live}
						copyQuotes={plan === undefined}
						fences={fences}
						{...quoted}
					/>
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
			return (
				<Diagram
					block={block}
					withSource={withSource}
					{...(onEdit === undefined ? {} : { onEdit })}
					{...(onNode === undefined ? {} : { onNode })}
					{...(onLine === undefined
						? {}
						: { onLine: (line: number, extend: boolean) => onLine(line, "new", extend, 0) })}
				/>
			);
		case "unknown":
			return (
				<p className="text-[15px] leading-[22px] text-kumo-subtle">
					Part of this came from a newer version of Loopback and can&apos;t be shown here.
				</p>
			);
	}
}
