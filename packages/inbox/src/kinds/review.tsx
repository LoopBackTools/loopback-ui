import {
	type Anchor,
	anchorProblem,
	type Approved,
	type Block,
	type ChangesRequested,
	foldNotes,
	hasWords,
	type NoteTree,
	regionAt,
	type ReplyBody,
	type ReviewAsk,
	verdictProblem,
} from "@loopbacktools/client";
import { ChatTeardropText, ChatText, Check, WarningCircle } from "@phosphor-icons/react";
import {
	type MouseEvent,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import { type BlockHooks, BlockView, BODY, Prose } from "../content.tsx";
import { useRailWhile } from "../context.tsx";
import { DismissButton, Dock, DockButton, DockField, useSendKey } from "../dock.tsx";
import { CardHeader, Frame, HEADLINE } from "../frame.tsx";
import { useWide } from "../hooks.ts";
import { useMe } from "../people.tsx";
import { ASIDE, blockName, quoteIn, timeLabel } from "../review/anchor.ts";
import {
	CommentsButton,
	CommentsColumn,
	CommentsSheet,
	commentsOf,
	countsOf,
	numbered,
	type Placed,
	pinsOf,
	ResolvedFold,
	RoundHeading,
} from "../review/comments.tsx";
import { approvalProblem, useReviewDraft, verdictOf } from "../review/draft.ts";
import {
	type Composing,
	ComposingContext,
	DroppedNotice,
	LayoutSwitch,
	NoteCard,
	Pin,
	useReviewLayout,
} from "../review/notes.tsx";
import { useSend } from "../send.ts";
import { Thread } from "../thread.tsx";

/**
 * Where each video is, a whole second at a time, for its "Comment at" button: only that button
 * redraws as the video plays, not the review around it.
 */
const momentsStore = () => {
	const moments = new Map<number, number>();
	const listeners = new Set<() => void>();
	return {
		set: (block: number, seconds: number) => {
			const whole = Math.max(0, Math.floor(seconds));
			if (moments.get(block) === whole) return;
			moments.set(block, whole);
			for (const listener of listeners) listener();
		},
		get: (block: number) => moments.get(block) ?? 0,
		subscribe: (listener: () => void) => {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
	};
};

/** A quiet move on a block, in words: "Comment at 0:42" under a video. */
const BLOCK_MOVE =
	"flex h-8 w-fit items-center gap-1.5 rounded-lg px-1 text-[14px] leading-5 font-medium text-kumo-subtle hover:text-kumo-default";

/** "Comment at 0:42" under a video, at the moment it is at. */
function MomentButton({
	moments,
	block,
	onPick,
}: {
	readonly moments: ReturnType<typeof momentsStore>;
	readonly block: number;
	readonly onPick: (seconds: number) => void;
}) {
	const seconds = useSyncExternalStore(moments.subscribe, () => moments.get(block));
	return (
		<button type="button" className={BLOCK_MOVE} onClick={() => onPick(seconds)}>
			<ChatText aria-hidden size={16} />
			Comment at {timeLabel(seconds)}
		</button>
	);
}

/** Words the person selected in a markdown block, and where beside them to offer a comment. */
interface Offer {
	readonly block: number;
	readonly quote: string;
	readonly left: number;
	readonly top: number;
}

/** The selection's last line on the page, to offer a comment beside, where the browser can say. */
const lastLineOf = (range: Range): DOMRect | undefined => {
	if (typeof range.getClientRects !== "function") return undefined;
	const rects = range.getClientRects();
	return rects.item(rects.length - 1) ?? undefined;
};

/**
 * The words the person selects in a markdown block of a review, with where beside them to offer a
 * comment on them; `null` while nothing is selected there. Only while `live`.
 */
const useSelectionOffer = (live: boolean): readonly [Offer | null, () => void] => {
	const [offer, setOffer] = useState<Offer | null>(null);
	// What is offered now, read by the listener: a selection fires its change on every step of a drag,
	// and the review is drawn again only when what it offers changes.
	const shown = useRef<Offer | null>(null);
	const offerOf = useCallback((next: Offer | null) => {
		const was = shown.current;
		const same =
			was === next ||
			(was !== null &&
				next !== null &&
				was.block === next.block &&
				was.quote === next.quote &&
				was.left === next.left &&
				was.top === next.top);
		if (same) return;
		shown.current = next;
		setOffer(next);
	}, []);
	useEffect(() => {
		if (!live) return undefined;
		const changed = () => {
			const selection = document.getSelection();
			if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
				offerOf(null);
				return;
			}
			const range = selection.getRangeAt(0);
			const start = range.startContainer;
			const host = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>(
				"[data-quotable]",
			);
			const quote = host == null ? undefined : quoteIn(host, selection);
			if (host == null || quote === undefined) {
				offerOf(null);
				return;
			}
			const box = host.getBoundingClientRect();
			const line = lastLineOf(range);
			offerOf({
				block: Number(host.dataset.quotable),
				quote,
				left:
					line === undefined ? 0 : Math.max(0, Math.min(line.right - box.left, box.width - 120)),
				top: line === undefined ? 0 : line.bottom - box.top + 8,
			});
		};
		document.addEventListener("selectionchange", changed);
		return () => document.removeEventListener("selectionchange", changed);
	}, [live, offerOf]);
	return [offer, () => offerOf(null)];
};

/** Whether a comment's lines take in `line`, on `side` (a code block's are on the new side). */
const covers = (on: Anchor, line: number, side: "old" | "new"): boolean =>
	on.lines !== undefined &&
	(on.lines.side ?? "new") === side &&
	line >= on.lines.start &&
	line <= on.lines.end;

/** A verdict as a reply's body is written: its notes and replies in lists of their own. */
const bodyOf = (verdict: Approved | ChangesRequested): ReplyBody => {
	if (verdict.outcome === "approved") {
		const { notes, ...rest } = verdict;
		return { ...rest, ...(notes === undefined ? {} : { notes: [...notes] }) };
	}
	const { notes, replies, ...rest } = verdict;
	return {
		...rest,
		...(notes === undefined ? {} : { notes: [...notes] }),
		...(replies === undefined ? {} : { replies: [...replies] }),
	};
};

/**
 * Where a review's comments are drawn: under what each is on (Inline), in a column beside the review
 * (Side), or on a phone, which has room for neither, in a sheet the dock opens.
 */
type Mode = "inline" | "side" | "phone";

/**
 * The reply docked over a review: the dock's box, a comment on the whole review or a question back;
 * then Request changes and Approve, Ask back and Dismiss. Approve is the main move, with ⌘↵, until
 * the person drafts a comment, a reply or words in the box, when Request changes is, as A48-0 draws
 * it. Each verdict is checked before it goes, and what stops it is the dock's error.
 *
 * On its left it counts what goes with the verdict ("2 comments"); in Side, with nothing drafted,
 * the comments still open ("2 open comments", B6C-0). A phone's has "2 comments" as the way to the
 * review's comments, in their sheet (ASS-0).
 */
function ReviewDock({
	ask,
	tree,
	draft,
	mode,
	comments,
	onComments,
	onReplied,
}: {
	readonly ask: ReviewAsk;
	readonly tree: NoteTree;
	readonly draft: ReturnType<typeof useReviewDraft>;
	readonly mode: Mode;
	/** Every comment the review's sheet holds, on a phone. */
	readonly comments: number;
	readonly onComments: () => void;
	readonly onReplied: () => void;
}) {
	const box = useRef<HTMLTextAreaElement | null>(null);
	const { sending, error, send } = useSend(ask, onReplied);
	const busy = sending !== null;
	const drafted = verdictOf(draft.draft, "changes_requested");
	const count = (drafted.notes?.length ?? 0) + (drafted.replies?.length ?? 0);
	const changing = count > 0 || drafted.comment !== undefined;
	const open = tree.open.length;
	// Why the last verdict the person tried can't go, for as long as the draft is as it was then.
	const [problem, setProblem] = useState<{ readonly text: string; readonly of: string } | null>(
		null,
	);
	const snapshot = JSON.stringify(draft.draft);
	const shown = problem !== null && problem.of === snapshot ? { title: problem.text } : error;
	const decide = (outcome: "approved" | "changes_requested") => {
		const verdict = verdictOf(draft.draft, outcome);
		const stopped =
			(outcome === "approved" ? approvalProblem(draft.draft) : null) ??
			verdictProblem(ask.prompt.content, tree, verdict);
		if (stopped !== null) {
			setProblem({ text: stopped, of: snapshot });
			return;
		}
		setProblem(null);
		void send(outcome, bodyOf(verdict)).then((went) => {
			if (went) draft.clear();
		});
	};
	const approve = () => decide("approved");
	const requestChanges = () => decide("changes_requested");
	const askBack = () => {
		const words = draft.draft.comment.trim();
		if (words === "") {
			box.current?.focus();
			return;
		}
		void send("ask", { outcome: "follow_up", question: words }).then((went) => {
			if (went) draft.comment("");
		});
	};
	useSendKey(changing ? requestChanges : approve, busy);
	const approveButton = (
		<DockButton
			key="approve"
			tone={changing ? "secondary" : "primary"}
			icon={<Check size={16} weight="bold" />}
			keys={!changing}
			loading={sending === "approved"}
			disabled={busy}
			onClick={approve}
		>
			Approve
		</DockButton>
	);
	const changesButton = (
		<DockButton
			key="changes"
			tone={changing ? "primary" : "secondary"}
			keys={changing}
			loading={sending === "changes_requested"}
			disabled={busy}
			onClick={requestChanges}
		>
			Request changes
		</DockButton>
	);
	const aside =
		mode === "phone" ? (
			comments === 0 ? null : (
				<CommentsButton count={comments} onClick={onComments} />
			)
		) : count > 0 ? (
			count === 1 ? (
				"1 comment"
			) : (
				`${count} comments`
			)
		) : mode === "side" && open > 0 ? (
			open === 1 ? (
				"1 open comment"
			) : (
				`${open} open comments`
			)
		) : null;
	return (
		<Dock
			phone={mode === "phone"}
			error={shown}
			aside={aside}
			field={
				<DockField
					ref={box}
					label="Comment on the review"
					placeholder="Add a comment, or ask a question back"
					value={draft.draft.comment}
					onChange={draft.comment}
					disabled={busy}
				/>
			}
		>
			{changing ? [changesButton, approveButton] : [approveButton, changesButton]}
			<DockButton
				tone="secondary"
				icon={<ChatTeardropText size={16} />}
				loading={sending === "ask"}
				disabled={busy}
				onClick={askBack}
			>
				Ask back
			</DockButton>
			<DismissButton
				loading={sending === "dismiss"}
				disabled={busy}
				onClick={() =>
					void send("dismiss", { outcome: "dismissed" }).then((went) => {
						if (went) draft.clear();
					})
				}
			/>
		</Dock>
	);
}

/**
 * A review: what the agent wants looked at, its comments, the thread so far, and the moves left.
 *
 * While it is the person's to answer, they comment on any part of it: words they select in markdown
 * (Comment, beside the selection), a line of code or of a diff by its number (Shift for a run of
 * them), a spot on an image (in the smallest region holding it), a moment of a video ("Comment at
 * 0:42"), a node of a diagram, or a whole part from the keyboard. Each anchor is checked against its
 * block before its composer opens, and what stops it shows there. What they write is a draft, kept
 * in this browser until it goes with their verdict, and carried to a new version as far as it fits.
 *
 * The comments are laid out as the person last chose, with the switch in the card's header:
 *
 * - Side, the first way: the list folds to its rail, and the comments sit in a column beside the
 *   review, under Open and Resolved, while the words of each open one are underlined in the review.
 * - Inline: every open comment sits under what it is on, a quote under its passage; those resolved
 *   fold into one "2 resolved" row under their part.
 *
 * A phone has room for neither: its words are underlined, a new comment is written where it is on,
 * and the dock's "2 comments" opens them all in a sheet.
 *
 * A comment from an earlier round sits where its words are now (`placeOf`), named by its round; one
 * whose words are gone is listed after the rest, under "On round 1".
 */
export function ReviewView({
	ask,
	onReplied,
}: {
	readonly ask: ReviewAsk;
	readonly onReplied: () => void;
}) {
	const live = ask.status === "awaiting_human";
	const wide = useWide();
	const me = useMe();
	const [layout, setLayout] = useReviewLayout();
	const tree = useMemo(() => foldNotes(ask.thread), [ask.thread]);
	const draft = useReviewDraft(ask);
	const [composingAt, setComposing] = useState<Composing | null>(null);
	const [problem, setProblem] = useState<{ readonly block: number; readonly text: string } | null>(
		null,
	);
	const [offer, dropOffer] = useSelectionOffer(live);
	const [moments] = useState(momentsStore);
	const [sheet, setSheet] = useState(false);
	const { content } = ask.prompt;
	const { notes: drafts } = draft.draft;
	// A review with comments, or open to them: one closed with none has nothing to lay out.
	const takes = live || tree.notes.length > 0;
	const mode: Mode = !wide ? "phone" : layout === "side" && takes ? "side" : "inline";
	useRailWhile(mode === "side");
	// A composer whose comment the draft no longer has, as a new version drops it, is closed.
	const composing =
		composingAt !== null && drafts.some((note) => note.key === composingAt.key)
			? composingAt
			: null;
	const comments = commentsOf(ask, tree, drafts, me);
	const pins = pinsOf(comments);
	const counts = countsOf(comments, composing?.key);

	/**
	 * Whether the review itself draws an open comment's card where it is on: Inline, every one; a
	 * phone, only a new one while it is written; Side, none, as the column holds them.
	 */
	const onPage = (comment: Placed): boolean =>
		mode === "inline" ||
		(mode === "phone" && composing?.key === comment.id && composing.was === null);

	/** Closes the open composer: one never written in is let go, an edit emptied goes back. */
	const leaveComposer = () => {
		if (composing === null) return;
		const open = drafts.find((note) => note.key === composing.key);
		if (open !== undefined && !hasWords(open.text)) {
			if (composing.was === null) draft.drop(open.key);
			else draft.write(open.key, composing.was);
		}
		setComposing(null);
	};

	/** Opens or closes a phone's sheet of comments, letting go of a composer on the way. */
	const showSheet = (open: boolean) => {
		leaveComposer();
		setSheet(open);
	};

	/**
	 * Opens a composer on `on`, once its block can take a comment there; else says why, there. `file`
	 * is the diff's file a pick of lines is in.
	 */
	const begin = (on: Anchor, file?: number) => {
		const block = content[on.block - 1];
		const stopped =
			block === undefined ? `This review has no block ${on.block}.` : anchorProblem(block, on);
		leaveComposer();
		if (stopped !== null) {
			setProblem({ block: on.block, text: stopped });
			return;
		}
		setProblem(null);
		setComposing({ key: draft.add(on), was: null, ...(file === undefined ? {} : { file }) });
	};

	/**
	 * A pick of a line: a new comment on it, or with Shift, the open one's lines run on to it, within
	 * its file. A diff of several files numbers each from its own start, so a run across two would
	 * name lines of both.
	 */
	const onLine =
		(number: number, block: Block) =>
		(line: number, side: "old" | "new", extend: boolean, file: number) => {
			const sided = block.type === "diff" ? { side } : {};
			const open =
				composing === null ? undefined : drafts.find((note) => note.key === composing.key);
			const lines = open?.on.lines;
			if (
				extend &&
				open !== undefined &&
				open.on.block === number &&
				composing?.file === file &&
				lines !== undefined &&
				(lines.side ?? "new") === side
			) {
				const on = {
					block: number,
					lines: { start: Math.min(lines.start, line), end: Math.max(lines.end, line), ...sided },
				};
				const stopped = anchorProblem(block, on);
				if (stopped === null) draft.place(open.key, on);
				else setProblem({ block: number, text: stopped });
				return;
			}
			begin({ block: number, lines: { start: line, end: line, ...sided } }, file);
		};

	const card = (comment: Placed, placed: boolean) => (
		<NoteCard
			key={comment.id}
			ask={ask}
			note={comment.note}
			draft={draft}
			placed={placed}
			{...numbered(pins, comment.id)}
		/>
	);

	/** Resolved comments, folded into one row that opens to them, as Inline draws them. */
	const folded = (done: readonly Placed[]) =>
		done.length === 0 ? null : (
			<div {...{ [ASIDE]: "" }}>
				<ResolvedFold count={done.length}>
					<div className="flex flex-col gap-3">{done.map((each) => card(each, false))}</div>
				</ResolvedFold>
			</div>
		);

	const blockAt = (block: Block, index: number): ReactNode => {
		const number = index + 1;
		const here = comments.filter((comment) => comment.sits && comment.on.block === number);
		const open = here.filter((comment) => !comment.done);
		const quoted =
			block.type === "markdown" ? open.filter((each) => each.on.quote !== undefined) : [];
		const under = open.filter((each) => !quoted.includes(each) && onPage(each));
		const pinned = open.filter((each) => each.on.point !== undefined);
		const byId = new Map(open.map((each) => [each.id, each]));
		const hooks: BlockHooks = {
			marked: (line, side) => open.some((each) => covers(each.on, line, side)),
			...(quoted.length === 0
				? {}
				: {
						marks: quoted.map((each) => ({ key: each.id, quote: each.on.quote ?? "" })),
						under: (keys: readonly string[], placed: boolean) =>
							keys.flatMap((key) => {
								const comment = byId.get(key);
								return comment === undefined || !onPage(comment) ? [] : [card(comment, placed)];
							}),
					}),
			...(pinned.length === 0
				? {}
				: {
						pins: pinned.map((each) =>
							each.on.point === undefined ? null : (
								<Pin
									key={each.id}
									number={pins.get(each.id) ?? 0}
									mine={each.mine}
									at={each.on.point}
								/>
							),
						),
					}),
			...(live
				? {
						onLine: onLine(number, block),
						onSpot: (spot) => {
							const region = block.type === "image" ? regionAt(block, spot) : undefined;
							begin({
								block: number,
								point: spot,
								...(region === undefined ? {} : { region: region.id }),
							});
						},
						onTime: (seconds) => moments.set(number, seconds),
						onNode: (id) => begin({ block: number, region: id }),
					}
				: {}),
		};
		return (
			<div
				// Blocks are an ordered snapshot that never changes and has no ids: position is identity.
				key={index}
				data-block={number}
				{...(live && block.type === "markdown" ? { "data-quotable": number } : {})}
				className="relative flex flex-col gap-3"
			>
				{live ? (
					// For the keyboard, which can't select words or point at a spot: a comment on the whole
					// part, its button shown only while it has focus.
					<button
						type="button"
						{...{ [ASIDE]: "" }}
						onClick={() => begin({ block: number })}
						className={`sr-only focus:not-sr-only ${BLOCK_MOVE}`}
					>
						Comment on {blockName(block, number)}
					</button>
				) : null}
				<BlockView block={block} hooks={hooks} />
				{live && block.type === "video" ? (
					<MomentButton
						moments={moments}
						block={number}
						onPick={(seconds) => begin({ block: number, time: seconds })}
					/>
				) : null}
				{problem?.block === number ? (
					<p
						role="alert"
						className="flex items-center gap-2 text-[14px] leading-5 text-kumo-default"
					>
						<WarningCircle aria-hidden size={16} className="shrink-0" />
						{problem.text}
					</p>
				) : null}
				{offer?.block === number ? (
					<button
						type="button"
						{...{ [ASIDE]: "" }}
						// Keeps the selection: it is what the comment is on.
						onMouseDown={(event: MouseEvent) => event.preventDefault()}
						onClick={() => {
							begin({ block: number, quote: offer.quote });
							dropOffer();
							document.getSelection()?.removeAllRanges();
						}}
						style={{ left: offer.left, top: offer.top }}
						className="absolute z-10 flex h-[34px] items-center gap-1.5 rounded-lg bg-kumo-brand px-3 text-[14px] leading-5 font-semibold text-kumo-inverse shadow-[0_4px_10px_#00000040] hover:bg-kumo-brand-hover"
					>
						<ChatText aria-hidden size={16} />
						Comment
					</button>
				) : null}
				{under.length === 0 ? null : (
					<div {...{ [ASIDE]: "" }} className="flex flex-col gap-3">
						{under.map((each) => card(each, false))}
					</div>
				)}
				{mode === "inline" ? folded(here.filter((each) => each.done)) : null}
			</div>
		);
	};

	// Inline, an earlier round's comments whose words the version shown no longer has, by round.
	const gone = new Map<number, Placed[]>();
	if (mode === "inline") {
		for (const each of comments) {
			if (!each.sits) gone.set(each.round, [...(gone.get(each.round) ?? []), each]);
		}
	}

	const open = tree.open.length;
	// The open comments, counted above the review where Inline draws them in it.
	const openLine = mode === "inline" && open > 0;
	return (
		<ComposingContext value={{ composing, setComposing }}>
			<Frame
				{...(live
					? {
							dock: (
								<ReviewDock
									ask={ask}
									tree={tree}
									draft={draft}
									mode={mode}
									comments={counts.open + counts.resolved}
									onComments={() => showSheet(true)}
									onReplied={onReplied}
								/>
							),
						}
					: {})}
				{...(mode === "side" ? { aside: <CommentsColumn ask={ask} draft={draft} /> } : {})}
			>
				<header className="flex flex-col">
					<CardHeader
						ask={ask}
						{...(wide && takes
							? { actions: <LayoutSwitch layout={layout} onChange={setLayout} /> }
							: {})}
					/>
					<h1 className={HEADLINE}>{ask.prompt.title}</h1>
					{ask.prompt.summary === undefined ? null : (
						<div className="pt-3 md:pt-[18px]">
							<Prose text={ask.prompt.summary} className={BODY} />
						</div>
					)}
				</header>
				{live && draft.dropped.length > 0 ? (
					<div className="pt-6 md:pt-7">
						<DroppedNotice ask={ask} notes={draft.dropped} />
					</div>
				) : null}
				{openLine ? (
					<p className="pt-6 text-[15px] leading-[22px] text-kumo-subtle md:pt-7">
						{open === 1 ? "1 open comment" : `${open} open comments`}
					</p>
				) : null}
				<div className={`flex flex-col gap-4 text-[17px] ${openLine ? "pt-4" : "pt-6 md:pt-7"}`}>
					{content.map(blockAt)}
				</div>
				{[...gone].map(([round, list]) => (
					<section key={round} className="flex flex-col gap-3 pt-6">
						<RoundHeading round={round} level="h2" />
						{list.filter((each) => !each.done).map((each) => card(each, false))}
						{folded(list.filter((each) => each.done))}
					</section>
				))}
				{mode === "phone" && !live && counts.open + counts.resolved > 0 ? (
					// A closed review has no dock to open its comments from.
					<div className="pt-6">
						<CommentsButton count={counts.open + counts.resolved} onClick={() => showSheet(true)} />
					</div>
				) : null}
				<Thread ask={ask} notesShown />
			</Frame>
			{mode === "phone" ? (
				<CommentsSheet ask={ask} draft={draft} open={sheet} onClose={() => showSheet(false)} />
			) : null}
		</ComposingContext>
	);
}
