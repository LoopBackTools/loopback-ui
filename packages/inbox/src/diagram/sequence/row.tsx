import type { CSSProperties, ReactNode } from "react";
import { Characters } from "../../unseen.tsx";
import type { SequenceRow } from "../model.ts";
import { dividerOf, keywordOf, LINE_HEIGHT } from "./layout.ts";
import type { BandPlace, RowPlace } from "./layout.ts";

/**
 * How a sequence's row is drawn (spec §7.4, §7.9): a message's words over its arrow, its line and
 * heads as its Mermaid arrow says them, a loop where it goes to itself; a note's card; a band's chip.
 */

/**
 * What the person's own changes are drawn in, and what a change no one present made is titled (spec
 * §7.9); every colour of a change is presence's (`colorOf`).
 */
export const MINE = "var(--loopback-avatar-me, #f5f5f5)";
export const UNKNOWN_WORDS = "Changed before you opened it";

/** An arrow's grey, and its width; the person's own a little wider (spec §7.9). */
const ARROW_GREY = "#6b6b75";
const ARROW_WIDTH = 1.5;
export const MINE_WIDTH = 1.75;
export const DOTTED = "6 4";

/** A self-message's loop: how far it reaches out from its lifeline. */
export const LOOP = 44;

/** An arrow's end as Mermaid draws it: a closed head, an open one, a cross, half a head, or none. */
type Head =
	| { readonly kind: "none" }
	| { readonly kind: "closed" }
	| { readonly kind: "open" }
	| { readonly kind: "cross" }
	| { readonly kind: "half"; readonly filled: boolean; readonly side: "top" | "bottom" };

const NONE: Head = { kind: "none" };

/** A head written after the line (`>>`, `)`, `x`, `|\`, `|/`, `\\`, `//`). */
const tailHead = (core: string): Head => {
	if (core.endsWith(">>")) {
		return { kind: "closed" };
	}

	if (core.endsWith(")")) {
		return { kind: "open" };
	}

	if (core.endsWith("x")) {
		return { kind: "cross" };
	}

	if (core.endsWith("|\\")) {
		return { kind: "half", filled: true, side: "top" };
	}

	if (core.endsWith("|/")) {
		return { kind: "half", filled: true, side: "bottom" };
	}

	if (core.endsWith(String.raw`\\`)) {
		return { kind: "half", filled: false, side: "top" };
	}

	return core.endsWith("//") ? { kind: "half", filled: false, side: "bottom" } : NONE;
};

/** A head written before the line (`<<`, `/|`, `\|`, `//`, `\\`). */
const leadHead = (core: string): Head => {
	if (core.startsWith("<<")) {
		return { kind: "closed" };
	}

	if (core.startsWith("/|")) {
		return { kind: "half", filled: true, side: "top" };
	}

	if (core.startsWith(String.raw`\|`)) {
		return { kind: "half", filled: true, side: "bottom" };
	}

	if (core.startsWith("//")) {
		return { kind: "half", filled: false, side: "top" };
	}

	return core.startsWith(String.raw`\\`) ? { kind: "half", filled: false, side: "bottom" } : NONE;
};

/**
 * A message's line and heads as its Mermaid arrow says them: dotted where it has `--`, its heads at
 * either end, and a ring where it joins a lifeline's middle (`()`).
 */
const arrowOf = (arrow: string) => {
	const start = arrow.startsWith("()");
	const end = arrow.endsWith("()");
	const core = arrow.slice(start ? 2 : 0, end ? -2 : undefined);

	return {
		dotted: core.includes("--"),
		lead: leadHead(core),
		tail: tailHead(core),
		rings: { start, end },
	};
};

/** A head drawn at `x`, `y`, pointing along `dir` (1 rightwards, -1 leftwards). */
function HeadView({
	head,
	x,
	y,
	dir,
	colour,
}: {
	readonly head: Head;
	readonly x: number;
	readonly y: number;
	readonly dir: number;
	readonly colour: string;
}) {
	const back = x - 9 * dir;

	switch (head.kind) {
		case "none":
			return null;
		case "closed":
			return <path d={`M${x},${y} L${back},${y - 4.5} L${back},${y + 4.5} Z`} fill={colour} />;
		case "open":
			return (
				<path
					d={`M${back},${y - 5} L${x},${y} L${back},${y + 5}`}
					fill="none"
					stroke={colour}
					strokeWidth={1.5}
				/>
			);
		case "cross": {
			const at = x - 5 * dir;

			return (
				<path
					d={`M${at - 4},${y - 4} L${at + 4},${y + 4} M${at - 4},${y + 4} L${at + 4},${y - 4}`}
					stroke={colour}
					strokeWidth={1.5}
				/>
			);
		}

		case "half": {
			const edge = head.side === "top" ? y - 5 : y + 5;

			return head.filled ? (
				<path d={`M${x},${y} L${back},${edge} L${back},${y} Z`} fill={colour} />
			) : (
				<path d={`M${back},${edge} L${x},${y}`} stroke={colour} strokeWidth={1.5} fill="none" />
			);
		}
	}
}

/** A row's words: a line each, at 14px; what follows them (its notes' pins) at their right. */
function Words({
	text,
	className,
	style,
	after,
}: {
	readonly text: string;
	readonly className: string;
	readonly style?: CSSProperties;
	readonly after?: ReactNode;
}) {
	return (
		<span className={`flex flex-col ${className}`} style={style}>
			{text.split("\n").map((line, index) => (
				<span
					key={index}
					data-row-words=""
					className="truncate text-[14px] leading-5 whitespace-pre"
				>
					{line === "" ? " " : <Characters words={line} />}
				</span>
			))}
			{after === undefined ? null : (
				<span className="absolute top-1/2 left-full ml-1.5 flex -translate-y-1/2">{after}</span>
			)}
		</span>
	);
}

/** A band's chip: its keyword, at 14px and 600, on a faint fill. */
function Chip({ word }: { readonly word: string }) {
	return (
		<span className="flex h-[22px] shrink-0 items-center rounded-md bg-[#ffffff14] px-1.5 text-[14px] leading-5 font-semibold text-kumo-strong">
			{word}
		</span>
	);
}

/** A note's card's place, edged in the tone of another person who changed it last, where one did. */
const noteStyle = (
	left: number,
	width: number,
	height: number,
	tone: string | undefined,
): CSSProperties => {
	const style: CSSProperties = { left, width, height };

	if (tone !== undefined) {
		style.borderColor = tone;
	}

	return style;
};

/**
 * What a row draws, from its top: a message's words over its arrow (a loop where it goes to itself);
 * a note's card over its columns; a band's chip and words.
 */
export function RowDrawing({
	place,
	band,
	strong,
	mine,
	tone,
	pins,
}: {
	readonly place: RowPlace;
	readonly band: BandPlace | undefined;
	/** Whether its arrow is white: it is selected, or the person's own. */
	readonly strong: boolean;
	readonly mine: boolean;
	/** The tone of another person who changed it last: their arrow is drawn in it (spec §7.9). */
	readonly tone?: string | undefined;
	/** Its notes' pins, after its words (d2). */
	readonly pins?: ReactNode;
}) {
	const { row } = place;

	if (row.kind === "message") {
		const from = place.from ?? 0;
		const to = place.to ?? 0;
		const colour = strong || mine ? MINE : (tone ?? ARROW_GREY);
		const width = mine || tone !== undefined ? MINE_WIDTH : ARROW_WIDTH;
		const drawn = arrowOf(row.arrow);
		const extra = LINE_HEIGHT * (place.lines - 1);
		const dash = drawn.dotted ? DOTTED : undefined;

		if (from === to) {
			const top = 26 + extra;
			const bottom = 40 + extra;

			return (
				<>
					<Words
						text={row.text}
						className="absolute top-1 -translate-x-1/2 items-center text-(--loopback-body)"
						// Over the loop's middle.
						style={{ left: from + LOOP / 2, maxWidth: 320 }}
						after={pins}
					/>
					<svg
						aria-hidden
						className="pointer-events-none absolute top-0 left-0 overflow-visible"
						width={1}
						height={1}
					>
						<path
							d={`M${from},${top} H${from + LOOP} V${bottom} H${from + 2}`}
							fill="none"
							stroke={colour}
							strokeWidth={width}
							strokeDasharray={dash}
						/>
						<HeadView head={drawn.tail} x={from} y={bottom} dir={-1} colour={colour} />
						<HeadView head={drawn.lead} x={from} y={top} dir={-1} colour={colour} />
					</svg>
				</>
			);
		}

		const dir = to > from ? 1 : -1;
		const y = 32 + extra;
		const span = Math.abs(to - from);

		return (
			<>
				<Words
					text={row.text}
					className="absolute top-2 -translate-x-1/2 items-center text-(--loopback-body)"
					style={{ left: (from + to) / 2, maxWidth: Math.max(span - 8, 160) }}
					after={pins}
				/>
				<svg
					aria-hidden
					className="pointer-events-none absolute top-0 left-0 overflow-visible"
					width={1}
					height={1}
				>
					<line
						x1={from}
						y1={y}
						x2={to - (drawn.tail.kind === "closed" ? 8 * dir : 0)}
						y2={y}
						stroke={colour}
						strokeWidth={width}
						strokeDasharray={dash}
					/>
					<HeadView head={drawn.tail} x={to} y={y} dir={dir} colour={colour} />
					<HeadView head={drawn.lead} x={from} y={y} dir={-dir} colour={colour} />
					{drawn.rings.start ? (
						<circle
							cx={from + 4 * dir}
							cy={y}
							r={3.5}
							fill="#0b0b0d"
							stroke={colour}
							strokeWidth={1.5}
						/>
					) : null}
					{drawn.rings.end ? (
						<circle
							cx={to - 4 * dir}
							cy={y}
							r={3.5}
							fill="#0b0b0d"
							stroke={colour}
							strokeWidth={1.5}
						/>
					) : null}
				</svg>
			</>
		);
	}

	if (row.kind === "note") {
		const left = place.left ?? 0;
		const right = place.right ?? left;

		return (
			<div
				className={`absolute top-2 flex items-center justify-center rounded-lg border bg-[#18191d] px-3 shadow-[0_4px_14px_#00000066] ${
					strong || mine ? "border-[#ffffff99]" : "border-[#ffffff1f]"
				}`}
				style={noteStyle(left, right - left, place.height - 16, strong || mine ? undefined : tone)}
			>
				<Words text={row.text} className="max-w-full items-center text-(--loopback-body)" />
				{pins === undefined ? null : (
					<span className="absolute top-0 right-0 translate-x-1/2 -translate-y-1/2">{pins}</span>
				)}
			</div>
		);
	}

	if (row.kind === "open" || row.kind === "divider") {
		return (
			<span
				className={`absolute flex w-max gap-2 ${place.lines > 1 ? "items-start" : "items-center"}`}
				style={{
					left: (band?.left ?? 0) + 12,
					top: 17,
					maxWidth: (band?.right ?? 0) - (band?.left ?? 0) - 24,
				}}
			>
				<Chip word={row.kind === "open" ? keywordOf(row.block) : dividerOf(row.block)} />
				{row.text === "" ? null : (
					<span
						data-title-words={place.nth}
						className="min-w-0 text-[14px] leading-5 wrap-anywhere text-(--loopback-body)"
					>
						<Characters words={row.text.replaceAll("\n", " ")} />
					</span>
				)}
				{pins}
			</span>
		);
	}

	return null;
}

/** Where a row's editor sits: over a message's words, a note's card, or a band's chip. */
export const editorPlace = (place: RowPlace, band: BandPlace | undefined): CSSProperties => {
	const { row, top } = place;

	if (row.kind === "message") {
		const from = place.from ?? 0;
		const to = place.to ?? 0;
		const middle = from === to ? from + LOOP / 2 : (from + to) / 2;
		const width = Math.max(Math.abs(to - from), 280);

		return { left: middle - width / 2, top: top - 2, width };
	}

	if (row.kind === "note") {
		const left = place.left ?? 0;

		return { left, top: top + 2, width: Math.max((place.right ?? 0) - left, 280) };
	}

	return { left: (band?.left ?? 0) + 4, top: top + 6, width: 320 };
};

/** Whether a row moves, duplicates and takes its grip: a message or a note. */
export const movable = (row: SequenceRow): boolean => row.kind === "message" || row.kind === "note";

/** What a row's editor edits: its field's name, and whether a statement can't be written without it. */
interface Wording {
	readonly label: string;
	readonly required: boolean;
}

const MESSAGE_WORDS: Wording = { label: "Message", required: true };
const NOTE_WORDS: Wording = { label: "Note", required: true };
const LABEL_WORDS: Wording = { label: "Label", required: false };

export const wordsOf = (row: SequenceRow): Wording => {
	switch (row.kind) {
		case "message":
			return MESSAGE_WORDS;
		case "note":
			return NOTE_WORDS;
		default:
			return LABEL_WORDS;
	}
};
