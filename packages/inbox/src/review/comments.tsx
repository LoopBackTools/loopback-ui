import { hasWords, plainText, saidAt } from "@loopbacktools/client";
import type { NoteNode, NoteTree } from "@loopbacktools/client";
import { X } from "@phosphor-icons/react";
import { Fragment, use, useId, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { AskRoom } from "../context.tsx";
import { isNumber } from "../guards.ts";
import {
	COMMENTS,
	commentsDefault,
	commentsRoomIn,
	commentsWidest,
	resizedTo,
	useCommentsWidth,
	useWindowWidth,
} from "../hooks.ts";
import { isMe, useMe } from "../people.tsx";
import { ResizeHandle } from "../resize.tsx";
import { BottomSheet } from "../sheet.tsx";
import { Characters } from "../unseen.tsx";
import type { DraftNote, useReviewDraft } from "./draft.ts";
import { ComposingContext, NoteCard, resolverOf } from "./notes.tsx";
import {
	blockAt,
	blockNumber,
	headHolds,
	isSaid,
	onProblem,
	placeOrder,
	contentOf,
	fieldWords,
	shownAt,
	shownOn,
} from "./place.ts";
import type { NotedAsk, On } from "./place.ts";
import { placeOf } from "./rounds.ts";

/**
 * One comment on an ask, sent or the person's own draft, and where it sits in the version shown:
 * an earlier round's comment moves with its words (`placeOf`), and one whose words are gone sits
 * nowhere in it (`sits` false), listed after the rest under the round it was made on.
 */
export interface Placed {
	/** A sent note's id (`n1`), or a draft's key (`d1`). */
	readonly id: string;
	readonly note: NoteNode | DraftNote;
	/** What it is on in the version shown: an earlier round's, in the block that holds its words now. */
	readonly on: On;
	readonly sits: boolean;
	/** The round (the version) it was made on. */
	readonly round: number;
	/** Whether the person reading wrote it: their pin is white, anyone else's blue. */
	readonly mine: boolean;
	readonly done: boolean;
}

/** Whether a comment is one of the person's own, not yet sent. */
export const isDraft = (comment: Placed): comment is Placed & { readonly note: DraftNote } =>
	"key" in comment.note;

/** Markdown's words as the reader sees them (`plainText`), read once for each text. */
const readText = new Map<string, string>();

/** How many texts' words are kept: the markdown of the asks on screen, and a few more. */
const KEPT = 32;

const wordsOf = (text: string): string => {
	const kept = readText.get(text);

	if (kept !== undefined) {
		return kept;
	}

	const words = plainText(text);
	readText.set(text, words);

	if (readText.size > KEPT) {
		readText.delete(readText.keys().next().value ?? text);
	}

	return words;
};

/** The markdown a comment's quote is of: a block's, a field's (the title's, the body's), or a message's. */
const wordsAt = (ask: NotedAsk, on: On): string | undefined => {
	if (isSaid(on)) {
		return saidAt(ask.thread, on.turn);
	}

	if (!isNumber(on.block)) {
		return fieldWords(ask.prompt, on.block);
	}

	const block = blockAt(contentOf(ask.prompt), on);

	return block?.type === "markdown" ? block.text : undefined;
};

/**
 * Where a sent comment sits in the version shown, as its anchor: as it was made, on this version; on an
 * earlier one, on the block its words are in now, or on a part named by a word (the title) or a
 * message while what it is on is there, one on the whole of a named part while it reads as it did
 * (`headHolds`). `undefined` where its words are gone.
 */
const sitsOn = (ask: NotedAsk, note: NoteNode): On | undefined => {
	const on = shownOn(note.on);

	if (note.version === ask.version) {
		return note.on;
	}

	if (on === undefined || blockNumber(on) === undefined) {
		return onProblem(ask, note.on) === null &&
			headHolds(note.on, shownAt(ask, note.version), ask.prompt)
			? note.on
			: undefined;
	}

	const block = placeOf(on, contentOf(ask.prompt));

	return block === undefined ? undefined : block === on.block ? on : { ...on, block };
};

/**
 * How far into its block a comment is, to list comments as the review reads: a quote by where its
 * words are, lines by the first, a moment by its time, a spot by how far down it is. A comment on a
 * whole part comes before anything in it.
 */
const depthIn = (ask: NotedAsk, on: On): number => {
	const words = wordsAt(ask, on);

	if (on.quote !== undefined && words !== undefined) {
		return Math.max(wordsOf(words).indexOf(on.quote.replaceAll(/\s+/g, " ").trim()), 0);
	}

	if (isSaid(on)) {
		return -1;
	}

	if (on.lines !== undefined) {
		return on.lines.start;
	}

	if (on.time !== undefined) {
		return on.time;
	}

	if (on.point !== undefined) {
		return on.point.y;
	}

	return -1;
};

/**
 * Every comment on an ask, as it reads: those that sit in the version shown, on its parts named by a
 * word (its title, its summary), its blocks and then the agent's messages, and by where in each, then
 * those whose words an earlier round had, by round. The person's own drafts are among them while the
 * ask is theirs to answer.
 */
export const commentsOf = (
	ask: NotedAsk,
	tree: NoteTree,
	drafts: ReadonlyArray<DraftNote>,
	me: string | undefined,
): ReadonlyArray<Placed> => {
	const sent = tree.notes.map((note): Placed => {
		const [first] = note.turns;
		const on = sitsOn(ask, note);

		return {
			id: note.id,
			note,
			on: on ?? note.on,
			sits: on !== undefined,
			round: note.version,
			mine: isMe(first?.author === "human" ? first.by : undefined, me),
			done: note.state === "done",
		};
	});

	const own =
		ask.status === "awaiting_human"
			? drafts.map((note): Placed => ({
					id: note.key,
					note,
					on: note.on,
					sits: true,
					round: ask.version,
					mine: true,
					done: false,
				}))
			: [];

	const all = [...sent, ...own];
	const depth = new Map(all.map((each) => [each.id, depthIn(ask, each.on)]));

	return all.toSorted((a, b) => {
		if (a.sits !== b.sits) {
			return a.sits ? -1 : 1;
		}

		if (!a.sits) {
			return a.round - b.round;
		}

		return placeOrder(a.on) - placeOrder(b.on) || (depth.get(a.id) ?? 0) - (depth.get(b.id) ?? 0);
	});
};

/**
 * Each pin's number on an image: the open comments with a spot that sit on it, counted down the
 * image. A resolved comment has no pin.
 */
export const pinsOf = (comments: ReadonlyArray<Placed>): ReadonlyMap<string, number> => {
	const numbers = new Map<string, number>();
	const counts = new Map<number, number>();

	for (const each of comments) {
		const block = blockNumber(each.on);

		if (each.done || !each.sits || block === undefined || shownOn(each.on)?.point === undefined) {
			continue;
		}

		const next = (counts.get(block) ?? 0) + 1;
		counts.set(block, next);
		numbers.set(each.id, next);
	}

	return numbers;
};

/** A comment's pin number, as a card's props take it: none where it has no pin. */
export const numbered = (
	pins: ReadonlyMap<string, number>,
	id: string,
): { readonly number?: number } => {
	const number = pins.get(id);

	return number === undefined ? {} : { number };
};

/** How many of a review's comments are open, and how many resolved. */
export interface Counts {
	readonly open: number;
	readonly resolved: number;
}

/**
 * How many comments are open and how many resolved, as the tabs count them. The person's own count
 * once they have words in them and they're not in their composer: a comment being written isn't one
 * yet, as A48-0 counts.
 */
export const countsOf = (
	comments: ReadonlyArray<Placed>,
	composing: string | undefined,
): Counts => ({
	open: comments.filter(
		(each) => !each.done && (!isDraft(each) || (hasWords(each.note.text) && each.id !== composing)),
	).length,
	resolved: comments.filter((each) => each.done).length,
});

/** That a comment is resolved: a tick in a soft circle, as B6C-0 marks one. */
function DoneMark() {
	return (
		<span
			aria-hidden
			className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--loopback-done,#16a34a)_15%,transparent)]"
		>
			<svg width="12" height="12" viewBox="0 0 24 24">
				<path
					d="M5 12.5l4.5 4.5L19 7.5"
					fill="none"
					stroke="var(--loopback-done, #16a34a)"
					strokeWidth="3"
					strokeLinecap="round"
					strokeLinejoin="round"
				/>
			</svg>
		</span>
	);
}

/** A folded row's edge and type, as B6C-0 draws "Resolved by Claude Code". */
const FOLDED =
	"flex w-full items-center gap-2.5 rounded-xl border border-(--loopback-comment-edge,var(--color-kumo-hairline)) px-3.5 py-3 text-left hover:bg-(--loopback-row-hover)";

/**
 * Resolved comments folded into one row, "2 resolved", that opens to show them: under their part of
 * a review, in Inline.
 */
export function ResolvedFold({
	count,
	children,
}: {
	readonly count: number;
	readonly children: ReactNode;
}) {
	const [open, setOpen] = useState(false);

	return (
		<div className="flex flex-col gap-3">
			<button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={FOLDED}>
				<DoneMark />
				<span className="text-[14px] leading-5 text-kumo-subtle">{count} resolved</span>
			</button>
			{open ? children : null}
		</div>
	);
}

/**
 * A resolved comment folded to who resolved it and its words, as B6C-0 ends the Open tab with one,
 * opening to the comment in full: with its moves, or without them where a turn of the thread says
 * what came back on it (`still`).
 */
export function FoldedNote({
	ask,
	note,
	draft,
	still = false,
}: {
	readonly ask: NotedAsk;
	readonly note: NoteNode;
	readonly draft: ReturnType<typeof useReviewDraft>;
	readonly still?: boolean;
}) {
	const me = useMe();
	const [open, setOpen] = useState(false);
	const by = resolverOf(ask, note, me);
	const [first] = note.turns;
	const words = first?.author === "human" ? (first.text ?? "") : "";

	return (
		<div className="flex flex-col gap-3">
			<button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={FOLDED}>
				<DoneMark />
				<span className="line-clamp-2 min-w-0 text-[14px] leading-5 text-kumo-subtle">
					{by === undefined ? "Resolved" : `Resolved by ${by}`}:{" "}
					<span className="text-(--loopback-body,var(--text-color-kumo-default))">
						<Characters words={words} />
					</span>
				</span>
			</button>
			{open ? <NoteCard ask={ask} note={note} draft={draft} column still={still} /> : null}
		</div>
	);
}

/** "On round 1": over the comments of an earlier round whose words the version shown no longer has. */
export function RoundHeading({
	round,
	level = "h3",
}: {
	readonly round: number;
	readonly level?: "h2" | "h3";
}) {
	const Heading = level;

	return (
		<Heading className="pt-1 text-[15px] leading-[22px] font-normal text-kumo-subtle">
			On round {round}
		</Heading>
	);
}

/**
 * Comments in the order `commentsOf` gives them, each drawn by `card`: those that sit in the version
 * shown, then each earlier round's whose words are gone, under the round.
 */
export function Listed({
	comments,
	card,
	level = "h3",
}: {
	readonly comments: ReadonlyArray<Placed>;
	readonly card: (comment: Placed) => ReactNode;
	readonly level?: "h2" | "h3";
}) {
	const rounds = new Map<number, Array<Placed>>();

	for (const each of comments) {
		if (each.sits) {
			continue;
		}

		rounds.set(each.round, [...(rounds.get(each.round) ?? []), each]);
	}

	return (
		<>
			{comments.filter((each) => each.sits).map(card)}
			{[...rounds].map(([round, gone]) => (
				<Fragment key={round}>
					<RoundHeading round={round} level={level} />
					{gone.map(card)}
				</Fragment>
			))}
		</>
	);
}

type Tab = "open" | "resolved";

/**
 * What a comment's card says of where it is, where its kind says more than its anchor's words: its
 * pin's number, and its place ("on the box Alert on-call", diagram mode's).
 */
export type Describe = (comment: Placed) => { readonly number?: number; readonly place?: string };

/** A review's comment tabs, and the panel of the tab picked. */
interface CommentTabs {
	readonly tabs: ReactNode;
	readonly panel: ReactNode;
}

/**
 * A review's comments with their Open and Resolved tabs, as the Comments column and a phone's sheet
 * both hold them: Open, the person's drafts and the comments still open, each resolved one folded
 * after them; Resolved, those resolved in full, an approval's among them.
 */
const useCommentTabs = (
	ask: NotedAsk,
	draft: ReturnType<typeof useReviewDraft>,
	comments: ReadonlyArray<Placed>,
	describe?: Describe,
): CommentTabs => {
	const ids = useId();
	const { composing } = use(ComposingContext);
	const counts = countsOf(comments, composing?.key);
	const pins = pinsOf(comments);
	const [chosen, choose] = useState<Tab | null>(null);
	const live = ask.status === "awaiting_human";

	// A comment being written is in Open, where the person reads it as they write.
	const writing =
		composing !== null && draft.draft.notes.some((note) => note.key === composing.key);

	const tab: Tab = writing
		? "open"
		: (chosen ?? (counts.open > 0 || live || counts.resolved === 0 ? "open" : "resolved"));

	const tabs: ReadonlyArray<readonly [Tab, string, number]> = [
		["open", "Open", counts.open],
		["resolved", "Resolved", counts.resolved],
	];

	const move = (event: KeyboardEvent<HTMLButtonElement>) => {
		if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
			return;
		}

		event.preventDefault();
		const next: Tab = tab === "open" ? "resolved" : "open";
		choose(next);
		document.getElementById(`${ids}-${next}`)?.focus();
	};

	const card = (comment: Placed) => (
		<NoteCard
			key={comment.id}
			ask={ask}
			note={comment.note}
			draft={draft}
			column
			{...(describe === undefined ? numbered(pins, comment.id) : describe(comment))}
		/>
	);

	const open = comments.filter((each) => !each.done);
	const done = comments.filter((each) => each.done);

	return {
		tabs: (
			<div
				role="tablist"
				aria-label="Comments"
				className="flex gap-1 rounded-[9px] bg-(--loopback-switch,var(--color-kumo-recessed)) p-[3px]"
			>
				{tabs.map(([value, label, count]) => (
					<button
						key={value}
						type="button"
						role="tab"
						id={`${ids}-${value}`}
						aria-selected={tab === value}
						aria-controls={`${ids}-panel`}
						tabIndex={tab === value ? 0 : -1}
						onClick={() => choose(value)}
						onKeyDown={move}
						className={`flex h-[30px] items-center rounded-[7px] px-2.5 text-[14px] leading-5 whitespace-nowrap ${
							tab === value
								? "bg-(--loopback-switch-on,var(--color-kumo-tint)) font-semibold text-kumo-strong"
								: "font-medium text-kumo-subtle hover:text-kumo-default"
						}`}
					>
						{count === 0 ? label : `${label} ${count}`}
					</button>
				))}
			</div>
		),
		panel: (
			<div
				role="tabpanel"
				id={`${ids}-panel`}
				aria-labelledby={`${ids}-${tab}`}
				className="flex flex-col gap-3 p-4"
			>
				{tab === "open" ? (
					<>
						<Listed comments={open} card={card} />
						{done.map((each) =>
							"key" in each.note ? null : (
								<FoldedNote key={each.id} ask={ask} note={each.note} draft={draft} />
							),
						)}
					</>
				) : (
					<Listed comments={done} card={card} />
				)}
			</div>
		),
	};
};

/**
 * A review's comments in a column of their own, beside the card on a wide screen, as A48-0 and B6C-0
 * draw it: "Comments" with the Open and Resolved tabs, and the comments under them, scrolling on
 * their own. Its left edge resizes it as the list's right edge resizes the list: dragged, or focused
 * and moved with the arrow keys, its width remembered in this browser, and a double click setting it
 * back. By default it is 36% of the window between 280 and 360, as UX-7 set it, and the person can
 * set it from 280 to the larger of 360 and half the window (`commentsWidest`); never so wide that the
 * card beside it is narrower than its narrowest (`ASK_MIN`), so the dock keeps its moves to one row,
 * or two at most.
 *
 * With an `onClose` it is drawn over the card, as a phone's sheet is: the same column, with whatever is
 * being written in it, in a window that has become too narrow for both.
 */
export function CommentsColumn({
	ask,
	draft,
	comments,
	onClose,
}: {
	readonly ask: NotedAsk;
	readonly draft: ReturnType<typeof useReviewDraft>;
	/** The review's comments, as `commentsOf` places them. */
	readonly comments: ReadonlyArray<Placed>;
	/** Closes it, where it is drawn over the card. */
	readonly onClose?: (() => void) | undefined;
}) {
	const isOver = onClose !== undefined;
	const heading = useId();
	const { tabs, panel } = useCommentTabs(ask, draft, comments);
	const [chosen, resize] = useCommentsWidth();
	const windowWidth = useWindowWidth();
	const fallback = commentsDefault(windowWidth);
	const room = commentsRoomIn(use(AskRoom));
	// As wide as the person can set it in this window, where the card beside it keeps its narrowest.
	const widest = Math.max(COMMENTS.min, Math.min(commentsWidest(windowWidth), room));
	const width = Math.min(chosen ?? fallback, widest);

	return (
		<div
			data-comments=""
			className={isOver ? "contents" : "relative flex h-full shrink-0"}
			onKeyDown={(event) => {
				if (isOver && event.key === "Escape" && !event.defaultPrevented) {
					event.preventDefault();
					onClose();
				}
			}}
		>
			{isOver ? (
				<div
					aria-hidden
					onClick={onClose}
					className="fixed inset-0 z-40 bg-(--loopback-scrim,rgb(0_0_0/0.6))"
				/>
			) : (
				<ResizeHandle
					label="Resize the comments"
					edge="left"
					width={width}
					min={COMMENTS.min}
					max={widest}
					onResize={(next) =>
						resize(
							resizedTo(chosen ?? fallback, Math.min(next, commentsWidest(windowWidth)), widest),
						)
					}
					onReset={() => resize(null)}
				/>
			)}
			<aside
				aria-labelledby={heading}
				style={isOver ? undefined : { width }}
				className={
					isOver
						? "surface-sheet fixed inset-x-0 bottom-0 z-50 flex max-h-dvh flex-col overflow-y-auto"
						: "surface-card flex h-full flex-col overflow-hidden"
				}
			>
				{/* At its narrowest the tabs go under "Comments" rather than past the column's edge. */}
				<div className="flex min-h-16 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-(--loopback-rule,var(--color-kumo-hairline)) px-5 py-3">
					<h2 id={heading} className="text-[17px] leading-6 font-semibold text-kumo-strong">
						Comments
					</h2>
					<span className="flex-1" />
					{tabs}
					{isOver ? (
						<button
							type="button"
							aria-label="Close the comments"
							onClick={onClose}
							className="flex size-9 shrink-0 items-center justify-center rounded-lg text-kumo-subtle hover:text-kumo-default"
						>
							<X size={18} aria-hidden />
						</button>
					) : null}
				</div>
				<div className={isOver ? "" : "min-h-0 flex-1 overflow-y-auto"}>{panel}</div>
			</aside>
		</div>
	);
}

/** A review's comments on a phone, in a sheet from the foot of the screen, as BCL-0 draws it. */
export function CommentsSheet({
	ask,
	draft,
	comments,
	open,
	onClose,
	describe,
}: {
	readonly ask: NotedAsk;
	readonly draft: ReturnType<typeof useReviewDraft>;
	/** The review's comments, as `commentsOf` places them. */
	readonly comments: ReadonlyArray<Placed>;
	readonly open: boolean;
	readonly onClose: () => void;
	/** What each card says of where it is, past its anchor's words (`Describe`). */
	readonly describe?: Describe;
}) {
	const { tabs, panel } = useCommentTabs(ask, draft, comments, describe);

	return (
		<BottomSheet open={open} onClose={onClose} title="Comments" actions={tabs}>
			{panel}
		</BottomSheet>
	);
}

/**
 * "2 comments", which opens them in their sheet: a phone's way to a review's comments, as ASS-0 has it.
 * `inline` draws it as the end of a line of the dock's words ("0 of 3 answered · 1 comment ›"): in
 * their size, without its icon.
 */
export function CommentsButton({
	count,
	onClick,
	inline = false,
}: {
	readonly count: number;
	readonly onClick: () => void;
	readonly inline?: boolean;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={
				inline
					? "-my-2 inline-flex items-center gap-1 py-2 align-middle font-medium text-(--loopback-body,var(--text-color-kumo-default))"
					: "flex min-h-9 max-w-full items-center gap-2 text-[15px] leading-[22px] font-medium text-(--loopback-body,var(--text-color-kumo-default)) max-[16rem]:min-w-0 max-[16rem]:text-left max-[16rem]:wrap-anywhere"
			}
		>
			{inline ? null : (
				<svg
					aria-hidden
					width="16"
					height="16"
					viewBox="0 0 24 24"
					className="shrink-0 max-[16rem]:hidden"
				>
					<path
						d="M21 12a8.5 8.5 0 0 1-12.6 7.4L3 21l1.6-5.4A8.5 8.5 0 1 1 21 12Z"
						fill="none"
						stroke="currentColor"
						strokeWidth="2"
						strokeLinejoin="round"
					/>
				</svg>
			)}
			{count === 1 ? "1 comment" : `${count} comments`}
			<svg
				aria-hidden
				width="14"
				height="14"
				viewBox="0 0 24 24"
				className={`shrink-0 text-kumo-subtle ${inline ? "" : "max-[10rem]:hidden"}`}
			>
				<path
					d="m9 6 6 6-6 6"
					fill="none"
					stroke="currentColor"
					strokeWidth="2.25"
					strokeLinecap="round"
					strokeLinejoin="round"
				/>
			</svg>
		</button>
	);
}
