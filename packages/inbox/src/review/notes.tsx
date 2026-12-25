import { Tooltip } from "@cloudflare/kumo";
import { hasWords, listNotes } from "@loopbacktools/client";
import type { Actor, Block, NoteNode, NoteTurn, Spot } from "@loopbacktools/client";
import { createContext, Fragment, use, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import type { Replaced } from "../diagram/working.ts";
import { fit } from "../dock.tsx";
import { age, useNow, useWide } from "../hooks.ts";
import {
	AgentAvatar,
	Avatar,
	asker,
	isMe,
	personTone,
	useMe,
	useMoves,
	useMyself,
} from "../people.tsx";
import { countTone } from "../tone.ts";
import { Characters } from "../unseen.tsx";
import { anchorWords, fellWords } from "./anchor.ts";
import { blockAt, contentOf, shownAt } from "./place.ts";
import type { NotedAsk, On } from "./place.ts";
import type { DraftNote, useReviewDraft } from "./draft.ts";

/** Where an ask's comments sit: beside the card, in a column of their own, or under what each is on. */
export type ReviewLayout = "inline" | "side";

/**
 * How a kind lays its comments out: where the person's choice is kept in this browser, where the
 * comments sit until they choose, and whether its comments wait for the person to choose to make one
 * (`onDemand`): the Side | Inline switch, and Side with it, until the ask has its first comment, and
 * a video's "Comment at" until it has played or been moved, so nothing new shows before then.
 */
export interface Layouts {
	readonly key: string;
	readonly fallback: ReviewLayout;
	readonly onDemand: boolean;
}

/** A review's: beside it, as A48-0 lays them out, the switch there while it is open. */
export const REVIEW_LAYOUT: Layouts = {
	key: "loopback.review.layout",
	fallback: "side",
	onDemand: false,
};

/** A plan's: kept with a review's, inline under what each is on, as the plan boards (CVB-0) open one. */
export const PLAN_LAYOUT: Layouts = { ...REVIEW_LAYOUT, fallback: "inline" };

/**
 * Diagram mode's (`kinds/diagram.tsx`): kept apart from a review's, inline, with no switch. Its stage
 * takes everything beside the list, so the comments never take a column of their own, and a review's
 * Side, which folds the list to its rail, can't reach it: the list stays as the person left it.
 */
export const DIAGRAM_LAYOUT: Layouts = {
	key: "loopback.diagram.layout",
	fallback: "inline",
	onDemand: false,
};

/**
 * An update's and a question's, which the person comments on only when they choose to: kept apart
 * from a review's, so Side chosen there never folds the list as they start a comment here; inline
 * until they choose; and no switch until the ask has a comment, nor a video's "Comment at" until it
 * has played or been moved.
 */
export const THREAD_LAYOUT: Layouts = {
	key: "loopback.thread.layout",
	fallback: "inline",
	onDemand: true,
};

/** The layout the person chose in this browser under `key`, if they have. */
const keptLayout = (key: string): ReviewLayout | undefined => {
	try {
		const kept = localStorage.getItem(key);

		return kept === "inline" || kept === "side" ? kept : undefined;
	} catch {
		return undefined;
	}
};

/**
 * Where an ask's comments sit, as the person last left it in this browser for its kind (`Layouts`);
 * until they choose, its kind's fallback.
 */
export const useReviewLayout = ({
	key,
	fallback,
}: Layouts): readonly [ReviewLayout, (next: ReviewLayout) => void] => {
	const [layout, setLayout] = useState<ReviewLayout>(() => keptLayout(key) ?? fallback);

	const choose = (next: ReviewLayout) => {
		setLayout(next);

		try {
			localStorage.setItem(key, next);
		} catch {
			// Remembered for this tab only.
		}
	};

	return [layout, choose] as const;
};

/**
 * One way of a two-way switch, with its icon where it has one: Side or Inline as BGS-0 draws them,
 * Rendered or Raw as CVB-0 does. A phone's is 30 high, as BCL-0 draws a phone's Open | Resolved. An
 * `iconOnly` one, on the folded list's rail, draws its icon alone and gives its words as its name and
 * its tooltip. A `count` above nothing follows its words, or its icon, as a list's section heading
 * draws how many it holds, and is part of its name: "Team agents 1".
 */
export function SwitchChoice({
	on,
	onClick,
	icon,
	iconOnly = false,
	count = 0,
	mark,
	children,
}: {
	readonly on: boolean;
	readonly onClick: () => void;
	readonly icon?: ReactNode;
	readonly iconOnly?: boolean;
	readonly count?: number;
	/** An attribute the button carries, for what looks for it on the page. */
	readonly mark?: string | undefined;
	readonly children: string;
}) {
	const wide = useWide();
	const counted = count > 0;
	const counting = counted ? <span className={`font-normal ${countTone}`}>{count}</span> : null;
	const name = counted ? `${children} ${count}` : children;

	const className = `flex items-center justify-center gap-1.5 rounded-[7px] text-[14px] leading-5 ${
		iconOnly ? "px-0" : "px-2.5"
	} ${wide ? "h-7" : "h-[30px]"} ${
		on
			? "bg-(--loopback-switch-on,#ffffff1a) font-semibold text-kumo-strong"
			: "font-medium text-kumo-subtle hover:text-kumo-default"
	}`;

	if (iconOnly) {
		return (
			<Tooltip
				side="right"
				delay={150}
				content={<span className="text-[14px] leading-5">{name}</span>}
				render={
					<button
						type="button"
						{...(mark === undefined ? {} : { [mark]: "" })}
						aria-pressed={on}
						aria-label={name}
						onClick={onClick}
						className={className}
					/>
				}
			>
				{icon}
				{counting}
			</Tooltip>
		);
	}

	return (
		<button
			type="button"
			{...(mark === undefined ? {} : { [mark]: "" })}
			aria-pressed={on}
			aria-label={counted ? name : undefined}
			onClick={onClick}
			className={className}
		>
			{icon}
			{children}
			{counting}
		</button>
	);
}

/** A 24-square drawing for a switch's way, at the switch's 14. */
function SwitchIcon({ children }: { readonly children: ReactNode }) {
	return (
		<svg aria-hidden width="14" height="14" viewBox="0 0 24 24" className="shrink-0">
			{children}
		</svg>
	);
}

/**
 * A two-way switch on its track, named for a screen reader by what it switches: "Comments". A `full`
 * track spans what holds it, as the list's My agents | Team agents does: each way half of it
 * where both fit their words, otherwise each as wide as its words and the rest shared, and one under
 * the other where even that is too wide, as on a phone zoomed to 200%. A `stacked`
 * track puts one way over the other, as that switch does on the folded list's rail.
 */
export function Switch({
	legend,
	track = "fit",
	children,
}: {
	readonly legend: string;
	readonly track?: "fit" | "full" | "stacked";
	readonly children: ReactNode;
}) {
	return (
		<fieldset
			className={`${TRACKS[track]} shrink-0 gap-0.5 rounded-[9px] bg-(--loopback-switch,#ffffff0a) p-[3px]`}
		>
			<legend className="sr-only">{legend}</legend>
			{children}
		</fieldset>
	);
}

const TRACKS = {
	fit: "flex",
	full: "flex w-full flex-wrap *:flex-1",
	stacked: "grid w-full grid-flow-row",
} as const;

/** The card header's Side | Inline switch, as A48-0 and BGS-0 draw it. */
export function LayoutSwitch({
	layout,
	onChange,
}: {
	readonly layout: ReviewLayout;
	readonly onChange: (next: ReviewLayout) => void;
}) {
	return (
		<Switch legend="Comments">
			<SwitchChoice
				on={layout === "side"}
				onClick={() => onChange("side")}
				icon={
					<SwitchIcon>
						<rect
							x="3"
							y="4"
							width="18"
							height="16"
							rx="3"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
						/>
						<path d="M15 4v16" fill="none" stroke="currentColor" strokeWidth="2" />
					</SwitchIcon>
				}
			>
				Side
			</SwitchChoice>
			<SwitchChoice
				on={layout === "inline"}
				onClick={() => onChange("inline")}
				icon={
					<SwitchIcon>
						<path
							d="M4 5h16M4 19h16"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeLinecap="round"
						/>
						<rect
							x="7"
							y="9"
							width="13"
							height="6"
							rx="2"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
						/>
					</SwitchIcon>
				}
			>
				Inline
			</SwitchChoice>
		</Switch>
	);
}

/**
 * The draft comment being written in its composer, and its words before, to go back to on Cancel:
 * `null` for a new comment, which Cancel takes away.
 */
export interface Composing {
	readonly key: string;
	readonly was: string | null;
	/** For a comment on lines of a diff, which of its files they are in, so Shift stays in it. */
	readonly file?: number;
}

/** Which comment's composer is open, for its card to draw the composer in its place. */
export const ComposingContext = createContext<{
	readonly composing: Composing | null;
	readonly setComposing: (next: Composing | null) => void;
}>({ composing: null, setComposing: () => {} });

/** A comment's border and ground, as BGS-0 draws one. */
const CARD =
	"flex flex-col rounded-xl border border-(--loopback-comment-edge,var(--color-kumo-hairline)) bg-(--loopback-comment,var(--color-kumo-elevated))";

/** A comment the person is writing on, in a column: brighter, with a clearer edge, as B6C-0 has it. */
const CARD_ON =
	"flex flex-col rounded-xl border border-(--loopback-comment-on-edge,var(--color-kumo-line)) bg-(--loopback-composer,var(--color-kumo-elevated))";

/** What someone wrote on a comment, under its passage, and in a column. */
const WORDS =
	"text-[16px] leading-6 whitespace-pre-wrap text-(--loopback-comment-text,var(--text-color-kumo-default))";

const COLUMN_WORDS =
	"text-[15px] leading-[22px] whitespace-pre-wrap text-(--loopback-comment-text,var(--text-color-kumo-default))";

/** A comment's quiet text: an age, its state, what it is on. */
const QUIET = "text-[14px] leading-5 text-(--loopback-label,var(--text-color-kumo-subtle))";

/** What a comment is on, in words, as A48-0 and B2F-0 set it. */
const ON = "text-[14px] leading-5 text-kumo-subtle";

/** A move on a comment, in words: Reply, Resolve, Edit, Delete. */
const MOVE =
	"flex h-7 items-center gap-1.5 rounded-md text-[14px] leading-5 font-medium text-kumo-subtle hover:text-kumo-default";

/** A tick, for Resolve. */
function Tick() {
	return (
		<svg aria-hidden width="14" height="14" viewBox="0 0 24 24">
			<path
				d="M5 12.5l4.5 4.5L19 7.5"
				fill="none"
				stroke="currentColor"
				strokeWidth="2.5"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/** A comment's number on an image, in its author's colours: the pin's, beside what it is on. */
function PinNumber({ number, mine }: { readonly number: number; readonly mine: boolean }) {
	return (
		<span
			className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[14px] leading-5 font-bold ${personTone(mine)}`}
		>
			{number}
		</span>
	);
}

/**
 * What a comment is on, above it where its place doesn't already say: a quote, lines, a region, a
 * moment, a node, set off by a rule on its left as A48-0 sets a quote; or, on an image, its pin's
 * number and the part it is on, as B2F-0 does. `block` is the part as the comment's round showed
 * it. A comment being written on is set brighter, as A48-0 and B6C-0 set the one in hand.
 */
function AnchorLine({
	block,
	on,
	number,
	mine,
	focused = false,
	place,
}: {
	readonly block: Block | undefined;
	readonly on: On;
	readonly number: number | undefined;
	readonly mine: boolean;
	readonly focused?: boolean;
	/** Where it is, in its kind's words ("on the box Alert on-call"), in place of its anchor's. */
	readonly place?: string | undefined;
}) {
	const words = place ?? anchorWords(block, on);

	if (number !== undefined) {
		return (
			<div className="flex items-center gap-2">
				<PinNumber number={number} mine={mine} />
				<span className={ON}>
					<Characters
						words={words ?? (block?.type === "image" ? block.caption : undefined) ?? "On the image"}
					/>
				</span>
			</div>
		);
	}

	return words === undefined ? null : (
		<p
			className={`border-l-2 pl-2.5 text-[14px] leading-5 ${
				focused
					? "border-(--loopback-quote-on-edge,var(--color-kumo-brand)) text-(--loopback-body,var(--text-color-kumo-default))"
					: "border-(--loopback-quote-edge,var(--color-kumo-line)) text-kumo-subtle"
			}`}
		>
			<Characters words={words} />
		</p>
	);
}

/** Words under a note's place line: set in from its number, under its author, as d1 sets them. */
const PLACED_WORDS =
	"text-[15px] leading-[22px] whitespace-pre-wrap text-(--loopback-comment-text,var(--text-color-kumo-default))";

/**
 * A note as d1 and d2 list one in the card, its first line: its pin's number, in its author's
 * colours, where it has a pin; who wrote it, "You" for the person's own, as d1 and d2 say it; where it
 * is ("on the arrow retrier → DEAD_LETTERS"); what else is known of it, quietly; and its moves at the
 * line's end.
 */
function PlaceLine({
	number,
	mine,
	name,
	place,
	states = NOTHING_KNOWN,
	children,
}: {
	readonly number: number | undefined;
	readonly mine: boolean;
	readonly name: string;
	readonly place: string;
	readonly states?: ReadonlyArray<string>;
	readonly children?: ReactNode;
}) {
	// The moves keep the line's end, however long the place: it wraps under itself.
	return (
		<div className="flex items-start gap-2.5">
			{number === undefined ? null : <PinNumber number={number} mine={mine} />}
			<p className="min-w-0 flex-1 text-[14px] leading-6">
				<span className="mr-2.5 font-semibold text-kumo-strong">{mine ? "You" : name}</span>
				<span className="text-kumo-subtle">
					<Characters words={place} />
				</span>
				{states.map((state) => (
					<span key={state} className="text-(--loopback-label,var(--text-color-kumo-subtle))">
						<span aria-hidden> · </span>
						{state}
					</span>
				))}
			</p>
			{children === undefined ? null : (
				<span className="flex h-6 shrink-0 items-center">{children}</span>
			)}
		</div>
	);
}

/** How far a note's words are set in under its place line: past its number, where it has one. */
const placedIn = (number: number | undefined): string => (number === undefined ? "" : "pl-[34px]");

/** A byline that says nothing of its comment past who wrote it and when. */
const NOTHING_KNOWN: ReadonlyArray<string> = [];

/**
 * Who wrote a turn on a comment, and when, then what is known of the comment (its round, whose move
 * it is), kept together as the line wraps, and what follows them on the line.
 */
function Byline({
	avatar,
	name,
	when,
	states = NOTHING_KNOWN,
	children,
}: {
	readonly avatar: ReactNode;
	readonly name: string;
	readonly when: string;
	readonly states?: ReadonlyArray<string>;
	readonly children?: ReactNode;
}) {
	return (
		<div className="flex min-h-7 flex-wrap items-center gap-x-2.5 gap-y-1">
			{avatar}
			<span className="text-[15px] leading-[22px] font-semibold text-kumo-strong">{name}</span>
			<span className={`flex items-center gap-2 whitespace-nowrap ${QUIET}`}>
				<span>{when}</span>
				{states.map((state) => (
					<Fragment key={state}>
						<span aria-hidden>·</span>
						<span>{state}</span>
					</Fragment>
				))}
			</span>
			{children}
		</div>
	);
}

/** A person as a comment names them: by their name where the deployment gave one, as BGS-0 does. */
const nameOf = (actor: Actor | undefined): string => actor?.name ?? "You";

/**
 * One turn after a comment's first: a reply from the agent or the person, or that it was resolved.
 * In a column, set as B6C-0 sets them, a little smaller.
 */
function Turn({
	ask,
	turn,
	now,
	column,
}: {
	readonly ask: NotedAsk;
	readonly turn: NoteTurn;
	readonly now: number;
	readonly column: boolean;
}) {
	const me = useMe();
	const agent = asker(ask, me);
	const said = column ? "flex flex-col gap-1.5" : "flex flex-col gap-1.5 pt-1";
	const words = column ? COLUMN_WORDS : WORDS;

	if (turn.author === "agent") {
		return turn.done ? (
			<p className={QUIET}>
				Resolved by {agent} · {age(turn.at, now)}
			</p>
		) : (
			<div className={said}>
				<Byline avatar={<AgentAvatar />} name={agent} when={age(turn.at, now)} />
				<p className={words}>
					<Characters words={turn.reply ?? ""} />
				</p>
			</div>
		);
	}

	return (
		<>
			{hasWords(turn.text) ? (
				<div className={said}>
					<Byline
						avatar={<Avatar actor={turn.by} me={me} />}
						name={nameOf(turn.by)}
						when={age(turn.at, now)}
					/>
					<p className={words}>
						<Characters words={turn.text ?? ""} />
					</p>
				</div>
			) : null}
			{turn.resolved ? (
				<p className={QUIET}>
					Resolved by {nameOf(turn.by)} · {age(turn.at, now)}
				</p>
			) : null}
		</>
	);
}

/** A comment's state, in words: whose move it is, or that it is done. */
const stateOf = (ask: NotedAsk, note: NoteNode, me: string | undefined): string => {
	switch (note.state) {
		case "with_agent":
			return `With ${asker(ask, me)}`;
		case "with_person":
			return "With you";
		case "done":
			return "Done";
	}
};

/** Who resolved a comment, by name, where a turn says: the agent, or a person. */
export const resolverOf = (
	ask: NotedAsk,
	note: NoteNode,
	me: string | undefined,
): string | undefined => {
	const last = note.turns.findLast((turn) => (turn.author === "agent" ? turn.done : turn.resolved));

	if (last === undefined) {
		return undefined;
	}

	return last.author === "agent" ? asker(ask, me) : nameOf(last.by);
};

/** How big a box for words on a comment is drawn. */
type BoxSize = "comment" | "column" | "reply";

const BOX_SIZE: Record<BoxSize, string> = {
	// BGS-0's, under a passage.
	comment: "min-h-[46px] py-2.5 text-[16px] leading-6",
	// A48-0's, in the column.
	column: "min-h-[68px] py-2.5 text-[15px] leading-[22px]",
	// B6C-0's, for a reply.
	reply: "min-h-10 py-[8px] text-[15px] leading-[22px]",
};

/**
 * A box for what the person writes on a comment: the comment itself, or a reply. It grows with what
 * is written, to eight lines.
 */
function CommentBox({
	label,
	value,
	onChange,
	onKeyDown,
	focus,
	size,
}: {
	readonly label: string;
	readonly value: string;
	readonly onChange: (value: string) => void;
	readonly onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
	/** Whether it takes focus as it opens: when the person opened it to write in. */
	readonly focus: boolean;
	readonly size: BoxSize;
}) {
	return (
		<textarea
			ref={(element) => {
				if (element !== null) {
					fit(element, 8 * 24 + 22);
				}
			}}
			// It opens because the person asked to write in it.
			autoFocus={focus}
			aria-label={label}
			placeholder={label}
			value={value}
			rows={1}
			onChange={(event) => onChange(event.target.value)}
			{...(onKeyDown === undefined ? {} : { onKeyDown })}
			className={`block w-full resize-none rounded-lg border border-(--loopback-field-edge) bg-(--loopback-field) px-3 text-kumo-strong outline-none placeholder:text-(--loopback-placeholder,var(--text-color-kumo-placeholder)) focus:border-kumo-line ${BOX_SIZE[size]}`}
		/>
	);
}

/**
 * That an edit took away what a draft comment was on, and it fell to the whole of its part, said on
 * its card in plain words (`fellWords`), so it is never moved without the person knowing. Nothing for
 * a comment still where it was made.
 */
function FellLine({ ask, note }: { readonly ask: NotedAsk; readonly note: DraftNote }) {
	if (note.fell === undefined) {
		return null;
	}

	return (
		<p className={QUIET}>
			<Characters words={fellWords(note.fell, note.on, blockAt(contentOf(ask.prompt), note.on))} />
		</p>
	);
}

/**
 * A comment being written, as BGS-0 draws one under its passage and A48-0 in the column: its box,
 * then Comment, which keeps it in the draft, and Cancel. ⌘↵ in the box is Comment, not the dock's
 * move, and Escape is Cancel.
 */
function Composer({
	ask,
	note,
	draft,
	number,
	placed,
	column,
	place,
}: {
	readonly ask: NotedAsk;
	readonly note: DraftNote;
	readonly draft: ReturnType<typeof useReviewDraft>;
	readonly number: number | undefined;
	readonly placed: boolean;
	readonly column: boolean;
	readonly place: string | undefined;
}) {
	const { composing, setComposing } = use(ComposingContext);
	const myself = useMyself();
	const ready = hasWords(note.text);

	const save = () => {
		if (ready) {
			setComposing(null);
		}
	};

	const cancel = () => {
		if (composing?.was === null || composing?.was === undefined) {
			draft.drop(note.key);
		} else {
			draft.write(note.key, composing.was);
		}

		setComposing(null);
	};

	return (
		<div
			data-note={note.key}
			className={`flex flex-col gap-3 rounded-xl border border-(--loopback-composer-edge,var(--color-kumo-line)) bg-(--loopback-composer,var(--color-kumo-elevated)) ${
				column ? "p-3.5" : "p-3"
			}`}
		>
			<FellLine ask={ask} note={note} />
			{place !== undefined && !column ? (
				<PlaceLine number={number} mine name={nameOf(myself)} place={place} />
			) : placed ? null : (
				<AnchorLine
					block={blockAt(contentOf(ask.prompt), note.on)}
					on={note.on}
					number={number}
					mine
					focused={column}
					place={place}
				/>
			)}
			<CommentBox
				label="Comment"
				value={note.text}
				onChange={(text) => draft.write(note.key, text)}
				focus
				size={column ? "column" : "comment"}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
						// The comment's own move, not the dock's.
						event.preventDefault();
						event.stopPropagation();
						save();
					} else if (event.key === "Escape") {
						event.preventDefault();
						// The comment's own move: a sheet it is written in stays open.
						event.stopPropagation();
						cancel();
					}
				}}
			/>
			<div className="flex items-center gap-2">
				<button
					type="button"
					disabled={!ready}
					onClick={save}
					className="flex h-[34px] items-center rounded-lg bg-kumo-brand px-3.5 text-[14px] leading-5 font-semibold text-kumo-inverse enabled:hover:bg-kumo-brand-hover disabled:cursor-not-allowed disabled:opacity-35"
				>
					Comment
				</button>
				<button
					type="button"
					onClick={cancel}
					className="flex h-[34px] items-center rounded-lg px-2.5 text-[14px] leading-5 font-medium text-(--loopback-ghost) hover:bg-(--loopback-row-hover)"
				>
					Cancel
				</button>
			</div>
		</div>
	);
}

/**
 * A comment of the person's own, not yet sent: what it is on, their words, and Edit and Delete; at
 * the right of its first line under a passage, under its words in a column.
 */
function DraftCard({
	ask,
	note,
	draft,
	number,
	placed,
	column,
	place,
}: {
	readonly ask: NotedAsk;
	readonly note: DraftNote;
	readonly draft: ReturnType<typeof useReviewDraft>;
	readonly number: number | undefined;
	readonly placed: boolean;
	readonly column: boolean;
	readonly place: string | undefined;
}) {
	const { composing, setComposing } = use(ComposingContext);
	const myself = useMyself();

	if (composing?.key === note.key) {
		return (
			<Composer
				ask={ask}
				note={note}
				draft={draft}
				number={number}
				placed={placed}
				column={column}
				place={place}
			/>
		);
	}

	const moves = (
		<>
			<button
				type="button"
				className={MOVE}
				onClick={() => setComposing({ key: note.key, was: note.text })}
			>
				Edit
			</button>
			<button type="button" className={MOVE} onClick={() => draft.drop(note.key)}>
				Delete
			</button>
		</>
	);

	const byline = (
		<Byline avatar={<Avatar actor={myself} me={myself?.id} />} name={nameOf(myself)} when="Draft">
			{column ? null : (
				<>
					<span className="flex-1" />
					{moves}
				</>
			)}
		</Byline>
	);

	if (place !== undefined && !column) {
		return (
			<div data-note={note.key} className="flex flex-col gap-1">
				<FellLine ask={ask} note={note} />
				<PlaceLine number={number} mine name={nameOf(myself)} place={place}>
					<span className="flex items-center gap-3">{moves}</span>
				</PlaceLine>
				<p className={`${PLACED_WORDS} ${placedIn(number)}`}>{note.text}</p>
			</div>
		);
	}

	const anchor = placed ? null : (
		<AnchorLine
			block={blockAt(contentOf(ask.prompt), note.on)}
			on={note.on}
			number={number}
			mine
			place={place}
		/>
	);

	if (column) {
		return (
			<div data-note={note.key} className={`${CARD} gap-2.5 p-3.5`}>
				<FellLine ask={ask} note={note} />
				{anchor}
				{byline}
				<p className={COLUMN_WORDS}>{note.text}</p>
				<div className="-my-1 flex items-center gap-4">{moves}</div>
			</div>
		);
	}

	return (
		<div data-note={note.key} className={`${CARD} gap-2 px-[18px] py-3.5`}>
			<FellLine ask={ask} note={note} />
			{anchor}
			{byline}
			<p className={WORDS}>{note.text}</p>
		</div>
	);
}

/**
 * A comment sent on the review: what it is on, its author, when, then its words and each turn on it
 * since. Under a passage, its first line also says its round, if an earlier one, and whose move it is
 * now, with Reply and Resolve at its right, as BGS-0 draws it. In a column, as A48-0 and B6C-0 draw
 * it: Reply and Resolve under its turns, and while the person replies, its box, Resolve beside it,
 * and the card set brighter. Resolve shows once the agent has answered it; what the person writes
 * goes with their verdict or Ask back. A card that only says what came back on the comment (`still`) has no
 * moves: they are on the comment's own card.
 */
function SentCard({
	ask,
	note,
	draft,
	number,
	placed,
	column,
	still,
	place,
}: {
	readonly ask: NotedAsk;
	readonly note: NoteNode;
	readonly draft: ReturnType<typeof useReviewDraft>;
	readonly number: number | undefined;
	readonly placed: boolean;
	readonly column: boolean;
	readonly still: boolean;
	readonly place: string | undefined;
}) {
	const me = useMe();
	const now = useNow();
	const [first, ...turns] = note.turns;
	const author = first?.author === "human" ? first.by : undefined;
	// Someone who can't give a verdict has the dock's box to ask back with, and nothing to write here.
	const { decide } = useMoves(ask);
	const live = !still && ask.status === "awaiting_human" && decide;
	const reply = draft.draft.replies.find((each) => each.note === note.id);
	const [replying, setReplying] = useState(false);
	const writing = live && (replying || (reply !== undefined && reply.text !== ""));
	const resolved = reply?.resolved === true;
	const resolvable = live && note.state === "with_person";
	// The part as the round the comment was made on showed it, which an earlier round's may not be.
	const block = blockAt(contentOf(shownAt(ask, note.version) ?? ask.prompt), note.on);

	const anchor = placed ? null : (
		<AnchorLine
			block={block}
			on={note.on}
			number={number}
			mine={isMe(author, me)}
			focused={column && writing}
			place={place}
		/>
	);

	const words =
		first?.author === "human" && hasWords(first.text) ? (
			<p className={column ? COLUMN_WORDS : WORDS}>
				<Characters words={first.text ?? ""} />
			</p>
		) : null;

	const replyBox = writing ? (
		<CommentBox
			label="Reply"
			value={reply?.text ?? ""}
			onChange={(text) => draft.reply(note.id, text)}
			focus={replying}
			size="reply"
		/>
	) : null;

	const states = [
		...(note.version < ask.version ? [`Round ${note.version}`] : []),
		stateOf(ask, note, me),
	];

	const replyMoves = live ? (
		<span className="flex items-center gap-4">
			<button type="button" className={MOVE} onClick={() => setReplying(true)}>
				Reply
			</button>
			{resolvable ? (
				<button
					type="button"
					aria-pressed={resolved}
					className={`${MOVE} ${resolved ? "text-kumo-strong" : ""}`}
					onClick={() => draft.resolve(note.id)}
				>
					{resolved ? <Tick /> : null}
					Resolve
				</button>
			) : null}
		</span>
	) : undefined;

	if (place !== undefined && !column) {
		return (
			<div {...(still ? {} : { "data-note": note.id })} className="flex flex-col gap-1">
				<PlaceLine
					number={number}
					mine={isMe(author, me)}
					name={nameOf(author)}
					place={place}
					states={states}
				>
					{replyMoves}
				</PlaceLine>
				<div className={`flex flex-col gap-1.5 ${placedIn(number)}`}>
					{first?.author === "human" && hasWords(first.text) ? (
						<p className={PLACED_WORDS}>
							<Characters words={first.text ?? ""} />
						</p>
					) : null}
					{turns.map((turn, at) => (
						// Its place, as in the column below.
						<Turn key={at} ask={ask} turn={turn} now={now} column />
					))}
					{replyBox === null ? null : <div className="pt-1">{replyBox}</div>}
				</div>
			</div>
		);
	}

	if (column) {
		const grouped = turns.length > 0;

		return (
			<div
				{...(still ? {} : { "data-note": note.id })}
				className={`${writing ? CARD_ON : CARD} p-3.5 ${grouped ? "gap-3" : "gap-2.5"}`}
			>
				{anchor}
				<div className={`flex flex-col ${grouped ? "gap-1.5" : "gap-2.5"}`}>
					<Byline
						avatar={<Avatar actor={author} me={me} />}
						name={nameOf(author)}
						when={first === undefined ? "" : age(first.at, now)}
					/>
					{words}
				</div>
				{turns.map((turn, place) => (
					// A note's turns only grow, so a turn's place is its own; two from the same moment
					// would share an author and a time.
					<Turn key={place} ask={ask} turn={turn} now={now} column />
				))}
				{replyBox}
				{live ? (
					writing ? (
						resolvable ? (
							<div className="flex items-center gap-4">
								<button
									type="button"
									aria-pressed={resolved}
									className={`flex h-[34px] items-center gap-1.5 rounded-lg border px-3 text-[14px] leading-5 font-medium ${
										resolved
											? "border-transparent bg-kumo-brand text-kumo-inverse"
											: "border-(--loopback-button-edge,var(--color-kumo-line)) bg-(--loopback-button,transparent) text-kumo-strong"
									}`}
									onClick={() => draft.resolve(note.id)}
								>
									<Tick />
									Resolve
								</button>
							</div>
						) : null
					) : (
						<div className="-my-1 flex items-center gap-4">
							<button type="button" className={MOVE} onClick={() => setReplying(true)}>
								Reply
							</button>
							{resolvable ? (
								<button
									type="button"
									aria-pressed={resolved}
									className={`${MOVE} ${resolved ? "text-kumo-strong" : ""}`}
									onClick={() => draft.resolve(note.id)}
								>
									{resolved ? <Tick /> : null}
									Resolve
								</button>
							) : null}
						</div>
					)
				) : null}
			</div>
		);
	}

	return (
		<div {...(still ? {} : { "data-note": note.id })} className={`${CARD} gap-2 px-[18px] py-3.5`}>
			{anchor}
			<Byline
				avatar={<Avatar actor={author} me={me} />}
				name={nameOf(author)}
				when={first === undefined ? "" : age(first.at, now)}
				states={states}
			>
				<span className="flex-1" />
				{replyMoves ?? null}
			</Byline>
			{words}
			{turns.map((turn, place) => (
				// Its place, as in the column above.
				<Turn key={place} ask={ask} turn={turn} now={now} column={false} />
			))}
			{replyBox === null ? null : <div className="pt-1">{replyBox}</div>}
		</div>
	);
}

/**
 * A comment on a review: one sent, with its turns, Reply and Resolve; or one of the person's own not
 * yet sent, in its composer while they write it. Under what it is on, as Inline draws it, or in the
 * Comments column or a phone's sheet (`column`). `number` is its pin's on an image. `placed` says its
 * quote is underlined in the passage it is drawn under, so the card needn't repeat what it is on.
 * `still` draws a sent one without its moves, where a turn of the thread says what came back on it.
 */
export function NoteCard({
	ask,
	note,
	draft,
	number,
	placed = false,
	column = false,
	still = false,
	place,
}: {
	readonly ask: NotedAsk;
	readonly note: NoteNode | DraftNote;
	readonly draft: ReturnType<typeof useReviewDraft>;
	readonly number?: number;
	readonly placed?: boolean;
	readonly column?: boolean;
	readonly still?: boolean;
	/**
	 * Where it is, in its kind's words: diagram mode's "on the box Alert on-call". Under what it is
	 * on, the card then reads as d1 lists a note: its number, its author and its place on one line, its
	 * moves at that line's end, its words under it; in a column, its place is what it is on.
	 */
	readonly place?: string | undefined;
}) {
	return "key" in note ? (
		<DraftCard
			ask={ask}
			note={note}
			draft={draft}
			number={number}
			placed={placed}
			column={column}
			place={place}
		/>
	) : (
		<SentCard
			ask={ask}
			note={note}
			draft={draft}
			number={number}
			placed={placed}
			column={column}
			still={still}
			place={place}
		/>
	);
}

/** A comment's pin on an image, at its spot, numbered and in its author's colours, as B2F-0 pins them. */
export function Pin({
	number,
	mine,
	at,
}: {
	readonly number: number;
	readonly mine: boolean;
	readonly at: Spot;
}) {
	return (
		// Its number is the card's, which says what the comment is on.
		<span
			aria-hidden
			className={`pointer-events-none absolute flex size-[30px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-[14px] leading-5 font-bold shadow-[0_4px_10px_#00000040] ${personTone(
				mine,
			)} ${mine ? "border-(--loopback-pin-me-edge,#1c1d22)" : "border-(--loopback-pin-edge,#ffffff)"}`}
			style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }}
		>
			{number}
		</span>
	);
}

/**
 * What a review's new round replaced of the person's diagram edits, unsent (spec §7.7): "Edits to
 * diagram 1 were on round 1. Round 2 replaces them."
 */
const replacedWords = ({ round, blocks }: Replaced, now: number): string =>
	`Edits to ${blocks.length === 1 ? "diagram" : "diagrams"} ${listNotes(
		blocks.map(String),
	)} were on round ${round}. Round ${now} replaces them.`;

/**
 * What a new version of the ask took from the person's draft: a review's diagram edits a new round
 * replaced, which no verdict carried (`replaced`), and the draft comments it couldn't hold, as they
 * wrote them: what each was on, and their words, to write again where they still apply. Nothing is
 * said while there is neither.
 */
export function DroppedNotice({
	ask,
	notes,
	replaced = null,
}: {
	readonly ask: NotedAsk;
	readonly notes: ReadonlyArray<DraftNote>;
	readonly replaced?: Replaced | null;
}) {
	if (notes.length === 0 && replaced === null) {
		return null;
	}

	return (
		// A notice that the review changed under the person's draft: `output` is for a calculation's
		// result, which this isn't.
		<div
			role="status"
			className="flex flex-col gap-3 rounded-[10px] border border-(--loopback-field-edge,var(--color-kumo-hairline)) bg-(--loopback-note,var(--color-kumo-elevated)) px-4 py-3.5"
		>
			{replaced === null ? null : (
				<p className="text-[16px] leading-[26px] font-semibold text-kumo-default">
					{replacedWords(replaced, ask.version)}
				</p>
			)}
			{notes.length === 0 ? null : (
				<p className="text-[16px] leading-[26px] font-semibold text-kumo-default">
					{notes.length === 1
						? `The agent changed what your comment was on, so it's no longer on the ${ask.kind}.`
						: `The agent changed what ${notes.length} of your comments were on, so they're no longer on the ${ask.kind}.`}
				</p>
			)}
			{notes.map((note) => {
				const words = anchorWords(blockAt(contentOf(ask.prompt), note.on), note.on);

				return (
					<div key={note.key} className="flex flex-col gap-1">
						{words === undefined ? null : (
							<p
								className={`border-l-2 border-(--loopback-quote-edge,var(--color-kumo-line)) pl-2.5 ${ON}`}
							>
								<Characters words={words} />
							</p>
						)}
						<p className={WORDS}>{note.text}</p>
					</div>
				);
			})}
		</div>
	);
}
