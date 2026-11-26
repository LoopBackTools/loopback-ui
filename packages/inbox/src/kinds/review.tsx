import {
	anchorProblem,
	diffFiles,
	foldNotes,
	hasWords,
	regionAt,
	verdictProblem,
} from "@loopbacktools/client";
import type {
	Anchor,
	Approved,
	Block,
	ChangesRequested,
	FollowUp,
	NoteTree,
	PermissionMode,
	ReplyBody,
	ReviewAsk,
} from "@loopbacktools/client";
import { ChatText, Check, WarningCircle } from "@phosphor-icons/react";
import {
	use,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { ComponentType, MouseEvent, ReactNode, RefObject } from "react";
import type { Types } from "effect";
import { BlockView, BODY, Prose, QuotedLine } from "../content.tsx";
import type { BlockHooks } from "../content.tsx";
import { AskRoom, useRailWhile } from "../context.tsx";
import {
	AskBackButton,
	DismissButton,
	Dock,
	DockButton,
	DockField,
	Keyless,
	SeeOnlyLine,
	answersThis,
	askTheAgent,
	useSendKey,
} from "../dock.tsx";
import type { DockAside, Keycaps } from "../dock.tsx";
import { CardHeader, CLOSED_TITLE, Frame, TITLE } from "../frame.tsx";
import { useWaitingDock } from "../waiting-dock.tsx";
import { usePageDraft } from "../drafts.ts";
import { isJsonObject, isNumber, isString } from "../guards.ts";
import type { Json } from "../json.ts";
import { COMMENTS, commentsRoomIn, useWide } from "../hooks.ts";
import { useMe, useMoves, useSharee } from "../people.tsx";
import {
	ASIDE,
	blockName,
	lineOf,
	linesIn,
	passageOf,
	quoteIn,
	timeLabel,
} from "../review/anchor.ts";
import type { PickedLines } from "../review/anchor.ts";
import { cameBack } from "../review/came-back.tsx";
import {
	CommentsButton,
	CommentsColumn,
	CommentsSheet,
	commentsOf,
	countsOf,
	numbered,
	pinsOf,
	ResolvedFold,
	RoundHeading,
} from "../review/comments.tsx";
import type { Placed } from "../review/comments.tsx";
import { useReviewDraft, verdictOf } from "../review/draft.ts";
import { isSaid, onProblem, placeKey, shownOn } from "../review/place.ts";
import type { On } from "../review/place.ts";
import {
	ComposingContext,
	DroppedNotice,
	LayoutSwitch,
	NoteCard,
	Pin,
	useReviewLayout,
} from "../review/notes.tsx";
import type { Composing, ReviewLayout } from "../review/notes.tsx";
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

			if (moments.get(block) === whole) {
				return;
			}

			moments.set(block, whole);

			for (const listener of listeners) {
				listener();
			}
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

/**
 * What the person selected in a part of the review, the words of one or the lines of code or a diff,
 * and where beside it to offer a comment.
 */
interface Offer {
	/** The part it is in, as `placeKey` marks it. */
	readonly place: string;
	readonly on: { readonly quote: string } | { readonly lines: PickedLines };
	readonly left: number;
	readonly top: number;
}

/** The selection's last line on the page, to offer a comment beside, where the browser can say. */
const lastLineOf = (range: Range): DOMRect | undefined => {
	// oxlint-disable-next-line anti-slop/no-runtime-typeof -- whether the browser's Range has getClientRects at all, which jsdom's hasn't: Effect's Predicate.isFunction would take the method unbound, which unbound-method refuses, and comparing it with undefined would call one that isn't a function, so only typeof tests it as it was
	if (typeof range.getClientRects !== "function") {
		return undefined;
	}

	const rects = range.getClientRects();

	return rects.item(rects.length - 1) ?? undefined;
};

/**
 * What the person selects in a block of a review, words in markdown or lines of code or a diff, with
 * where beside it to offer a comment on it; `null` while nothing is selected there. Only while `live`.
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
				was.place === next.place &&
				JSON.stringify(was.on) === JSON.stringify(next.on) &&
				was.left === next.left &&
				was.top === next.top);

		if (same) {
			return;
		}

		shown.current = next;
		setOffer(next);
	}, []);

	useEffect(() => {
		if (!live) {
			return undefined;
		}

		const changed = () => {
			const selection = document.getSelection();

			if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
				offerOf(null);

				return;
			}

			// A triple-clicked passage's selection, as it ends where the passage does: the Comment button
			// goes under its last line, not the next one's.
			const range = passageOf(selection.getRangeAt(0));
			const start = range.startContainer;

			// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
			const at = start instanceof Element ? start : start.parentElement;
			const inCode = lineOf(start) !== null;

			const host = at?.closest<HTMLElement>(inCode ? "[data-block]" : "[data-quotable]") ?? null;

			const lines = host === null || !inCode ? undefined : linesIn(host, selection);
			const quote = host === null || inCode ? undefined : quoteIn(host, selection);
			const on = lines !== undefined ? { lines } : quote !== undefined ? { quote } : undefined;

			if (host === null || on === undefined) {
				offerOf(null);

				return;
			}

			const box = host.getBoundingClientRect();
			const line = lastLineOf(range);
			offerOf({
				place: host.dataset.block ?? "",
				on,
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

/** The lines a comment is on, as its anchor names them. */
type Lines = NonNullable<Anchor["lines"]>;

/**
 * Whether a comment's lines take in `line`, on `side` (a code block's are on the new side), in the
 * file `file` of a diff of several, which a comment on one names (`filesOf`). One that names no
 * file, as none did before notes could, takes in that line of every file.
 */
const covers = (
	lines: Lines,
	line: number,
	side: "old" | "new",
	file: string | undefined,
): boolean =>
	(lines.side ?? "new") === side &&
	(lines.file === undefined || lines.file === file) &&
	line >= lines.start &&
	line <= lines.end;

/**
 * The files lines of a block can be in, as a comment on them names each, by its place: in a diff of
 * several files, which number their lines each from its own start, the path of each, as the diff
 * names it now (`diffFiles`); in a diff of one file, or any other block, none.
 */
const filesOf = (block: Block): ReadonlyArray<string> => {
	if (block.type !== "diff") {
		return [];
	}

	const files = diffFiles(block.diff, block.filename);

	return files.length > 1 ? files.map((file) => file.path) : [];
};

/** Which side and file of block `block` lines are on, as a comment on them names it. */
const sidedIn = (block: Block, side: "old" | "new", file: number) => {
	const path = filesOf(block)[file];
	const sided: Types.Mutable<Pick<NonNullable<Anchor["lines"]>, "side" | "file">> = {};

	if (block.type === "diff") {
		sided.side = side;

		if (path !== undefined) {
			sided.file = path;
		}
	}

	return sided;
};

/**
 * The verdict ⌘↵ makes: approving, the box's words going with it as its comment, and replies and
 * resolves too; or with a new comment drafted, asking for changes. With a new comment drafted and words
 * in the box, none: the keys never ask for changes with words in the box, which only Request changes'
 * own button sends that way, and Approve isn't the main move then.
 */
const keyedOf = (notes: number, comment: string | undefined): "approve" | "changes" | null => {
	if (notes === 0) {
		return "approve";
	}

	return comment === undefined ? "changes" : null;
};

/**
 * How a verdict's button carries ⌘↵ (`Keycaps`): its keycaps on the verdict the keys make, Approve's
 * staying as words are typed; with a new comment drafted and words in the box, which leave them
 * pressing neither, kept hidden in their room on asking for changes, which they made before the
 * words, so no move changes width as the person types.
 */
const keycapsOf = (
	verdict: "approve" | "changes",
	notes: number,
	comment: string | undefined,
): Keycaps => {
	if (keyedOf(notes, comment) === verdict) {
		return true;
	}

	return keyedOf(notes, undefined) === verdict ? "held" : false;
};

/**
 * What ⌘↵ does with a new comment drafted and words in the box: nothing, and nothing of the browser's
 * on a button in focus.
 */
export const takeKeys = (): void => {};

/** A verdict, or a question back, as a reply's body is written: its notes and replies in lists of their own. */
const bodyOf = (verdict: Approved | ChangesRequested | FollowUp): ReplyBody => {
	const { notes, replies, ...rest } = verdict;

	const body: Types.Mutable<
		Extract<ReplyBody, { readonly outcome: "approved" | "changes_requested" | "follow_up" }>
	> = { ...rest };

	if (notes !== undefined) {
		body.notes = [...notes];
	}

	if (replies !== undefined) {
		body.replies = [...replies];
	}

	return body;
};

/** The comment being written, as kept for the page: `null` where none is, or it was kept unread. */
const keptComposing = (kept: Json): Composing | null => {
	if (!isJsonObject(kept) || !isString(kept.key)) {
		return null;
	}

	const composing: Types.Mutable<Composing> = {
		key: kept.key,
		was: isString(kept.was) ? kept.was : null,
	};

	if (isNumber(kept.file)) {
		composing.file = kept.file;
	}

	return composing;
};

/**
 * Where a review's comments are drawn: under what each is on (Inline), in a column beside the review
 * (Side), or on a phone, which has room for neither, in a sheet the dock opens.
 */
export type Mode = "inline" | "side" | "phone";

/** What the dock docked over a review or a plan is given: what goes with its verdict, and where. */
export interface VerdictDockProps {
	readonly ask: ReviewAsk;
	readonly tree: NoteTree;
	readonly draft: ReturnType<typeof useReviewDraft>;
	readonly mode: Mode;
	/** Every comment the review's sheet holds, on a phone. */
	readonly comments: number;
	readonly onComments: () => void;
	readonly onReplied: () => void;
}

/**
 * The moves of a dock that sends a verdict on what is drafted: a review's, and a plan's. Each verdict
 * is checked before it goes, and what stops it is the dock's error for as long as the draft is as it
 * was. `changing` says whether a new comment is drafted, which makes asking for changes the main move,
 * as A48-0 draws it; replies and resolves alone don't, as an approval carries them,
 * and nor do words in the box, which go with an approval as well. `count` is how many comments and
 * replies are drafted, and `drafted` says whether there is any of these or words in the box. `keyed` is
 * the verdict ⌘↵ makes, approving with the box's words as its comment, none with a new comment drafted
 * and words in the box (`keyedOf`), and `keycaps` how each verdict's button carries them (`keycapsOf`).
 * Ask back sends the same, with the box's words as a question, or with nothing drafted goes to the
 * box. After a move that went, the draft is let go.
 */
export const useVerdicts = (
	{ ask, draft, onReplied }: Pick<VerdictDockProps, "ask" | "draft" | "onReplied">,
	{
		box,
	}: {
		/** The dock's box, which Ask back takes the person to while nothing is drafted. */
		readonly box: RefObject<HTMLTextAreaElement | null>;
	},
) => {
	// Why the last verdict the person tried can't go is said for as long as the draft is as it was then.
	const { sending, error, send, refuse } = useSend(ask, onReplied, JSON.stringify(draft.draft));
	const drafted = verdictOf(draft.draft, "changes_requested");
	const notes = drafted.notes?.length ?? 0;
	const count = notes + (drafted.replies?.length ?? 0);

	const decide = (
		verdict: Approved | ChangesRequested | FollowUp,
		as: string = verdict.outcome,
	) => {
		const stopped = verdictProblem(ask.prompt, ask.thread, verdict);

		if (stopped !== null) {
			refuse(stopped);

			return;
		}

		void send(as, bodyOf(verdict)).then((went) => {
			if (went) {
				draft.clear();
			}
		});
	};

	return {
		sending,
		busy: sending !== null,
		error,
		changing: notes > 0,
		drafted: count > 0 || drafted.comment !== undefined,
		keyed: keyedOf(notes, drafted.comment),
		keycaps: (verdict: "approve" | "changes") => keycapsOf(verdict, notes, drafted.comment),
		count,
		/** Approves, with what goes with an approval beyond the draft: the mode a plan is worked in. */
		approve: (extra?: { readonly mode: PermissionMode }) =>
			decide({ ...verdictOf(draft.draft, "approved"), ...extra }),
		requestChanges: () => decide(verdictOf(draft.draft, "changes_requested")),
		askBack: () => {
			if (count === 0 && drafted.comment === undefined) {
				box.current?.focus();

				return;
			}

			decide(verdictOf(draft.draft, "follow_up"), "ask");
		},
		dismiss: () =>
			void send("dismiss", { outcome: "dismissed" }).then((went) => {
				if (went) {
					draft.clear();
				}
			}),
	};
};

/**
 * What the dock says on the left of its moves (`Dock`'s `aside`): what goes with the verdict ("2
 * comments"); in Side, with nothing drafted, the comments still open ("2 open comments", B6C-0). A
 * phone's has "2 comments" there as the way to the review's comments, in their sheet (ASS-0), which
 * stays while the workspace is walled (`Dock`'s `comments`).
 */
export const dockAside = ({
	mode,
	tree,
	comments,
	onComments,
	count,
}: Pick<VerdictDockProps, "mode" | "tree" | "comments" | "onComments"> & {
	readonly count: number;
}): DockAside => {
	const open = tree.open.length;

	if (mode === "phone") {
		return comments === 0
			? {}
			: { comments: <CommentsButton count={comments} onClick={onComments} /> };
	}

	if (count > 0) {
		return { aside: count === 1 ? "1 comment" : `${count} comments` };
	}

	if (mode === "side" && open > 0) {
		return { aside: open === 1 ? "1 open comment" : `${open} open comments` };
	}

	return {};
};

/**
 * The reply docked over a review: the dock's box, a comment on the whole review or a question back;
 * then Approve and Request changes, Ask back and Dismiss, always in that order, so none moves from under
 * the person. Approve is the main move, with ⌘↵, until they draft a new comment, when Request changes
 * is, where it stands; replies and resolves go with either, so they leave Approve the main move. Words
 * in the box go with the approval ⌘↵ makes, as its comment, as they go with a click on Approve; with a
 * new comment drafted they leave the keys pressing neither, which is said, as the keys never ask for
 * changes with words in the box. Someone the review is shared with gives a verdict only where its
 * audience lets them decide, and never dismisses it (`useMoves`).
 */
function ReviewDock(props: VerdictDockProps) {
	const { draft, mode } = props;
	const box = useRef<HTMLTextAreaElement | null>(null);
	const verdicts = useVerdicts(props, { box });
	const { sending, busy, changing, drafted, keyed, keycaps, approve, requestChanges } = verdicts;
	const { askBack: mayAskBack, decide, dismiss } = useMoves(props.ask);
	const sharee = useSharee(props.ask);
	// Someone who can't give a verdict asks back with ⌘↵ once they've drafted something to ask, and
	// someone it is shared with who can ask back does from the first, as on every ask.
	const asking = mayAskBack && !decide && (drafted || sharee !== null);
	const keys = { approve: () => approve(), changes: requestChanges };
	useSendKey(
		decide ? (keyed === null ? takeKeys : keys[keyed]) : asking ? verdicts.askBack : null,
		busy,
	);

	const approveButton = (
		<DockButton
			tone={changing ? "secondary" : "primary"}
			icon={<Check size={16} weight="bold" />}
			keys={keycaps("approve")}
			loading={sending === "approved"}
			disabled={busy}
			onClick={() => approve()}
		>
			Approve
		</DockButton>
	);

	const changesButton = (
		<DockButton
			tone={changing ? "primary" : "secondary"}
			keys={keycaps("changes")}
			loading={sending === "changes_requested"}
			disabled={busy}
			onClick={requestChanges}
		>
			Request changes
		</DockButton>
	);

	if (sharee !== null && !sharee.canAsk) {
		return <SeeOnlyLine owner={sharee.owner} />;
	}

	return (
		<Dock
			phone={mode === "phone"}
			error={verdicts.error}
			{...dockAside({ ...props, count: verdicts.count })}
			{...(sharee === null ? {} : { aside: answersThis(sharee.owner) })}
			field={
				<>
					<DockField
						ref={box}
						label="Comment on the review"
						placeholder={
							sharee === null ? "Add a comment, or ask a question back" : askTheAgent(sharee.owner)
						}
						value={draft.draft.comment}
						onChange={draft.comment}
						disabled={busy}
					/>
					<Keyless said={decide && keyed === null && mode !== "phone"} />
				</>
			}
		>
			{decide ? (
				<>
					{approveButton}
					{changesButton}
				</>
			) : null}
			<AskBackButton
				main={asking}
				loading={sending === "ask"}
				disabled={busy || !mayAskBack}
				onClick={verdicts.askBack}
			/>
			{dismiss ? (
				<DismissButton loading={sending === "dismiss"} disabled={busy} onClick={verdicts.dismiss} />
			) : null}
		</Dock>
	);
}

/**
 * A review: what the agent wants looked at, its comments, the thread so far, and the moves left.
 *
 * While it is the person's to answer, they comment on any part of it: words they select in markdown
 * (Comment, beside the selection), lines of code or of a diff so too, or by a number (Shift for a run of
 * them), a spot on an image (in the smallest region holding it), a moment of a video ("Comment at
 * 0:42"), a node of a diagram, or a whole part from the keyboard. Each anchor is checked against its
 * block before its composer opens, and what stops it shows there. What they write is a draft, kept
 * in this browser until it goes with their verdict or Ask back, and carried to a new version as far as it fits.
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
 *
 * When the agent answers, the latest of its turns in the thread, where the review opens, says what
 * came back on the comments (`cameBack`): each it replied on with the reply under it, each it
 * resolved folded to one line, and how many are still open, under its message and its round.
 */
export function ReviewView({
	ask,
	onReplied,
	closed,
}: {
	readonly ask: ReviewAsk;
	readonly onReplied: () => void;
	/** What a closed review's card adds (`ClosedView`). */
	readonly closed?: ClosedParts;
}) {
	return (
		<Commented
			ask={ask}
			onReplied={onReplied}
			layoutFallback="side"
			dock={ReviewDock}
			{...(closed === undefined ? {} : { closed })}
		/>
	);
}

/**
 * What a closed review's card adds to it, as `ClosedView` draws one: Archive in its header, the
 * agent's reason under its title where the agent closed it, its content under a heading of its own
 * as E40-0 sets it apart, and the person's last words under it.
 */
export interface ClosedParts {
	/** At the far right of the header: Archive, or Unarchive. */
	readonly actions: ReactNode;
	/** Right under the title: the agent's reason, where it closed the review. */
	readonly reason?: ReactNode;
	/**
	 * Over the content, where the agent closed the review, what it is as it closed: "The review when
	 * it closed". The content then sits in a box of its own, its round and comments counted beside.
	 */
	readonly snapshot?: string;
	/** Under the review: what the person last wrote on it. */
	readonly after?: ReactNode;
}

/** A closed review's round and its comments, in words. */
interface RoundAndComments {
	readonly round?: string;
	readonly comments?: string;
}

/**
 * A closed review's round and its comments, as E40-0 counts them beside its content: "Round 2" and
 * "2 comments, both resolved" (E40-0's words; one is "1 comment, resolved", more "N comments, all
 * resolved"). Nothing is owed on a closed review, so its comments are all done.
 */
const roundAndComments = (ask: ReviewAsk, tree: NoteTree): RoundAndComments => {
	const total = tree.notes.length;
	const resolved = tree.notes.filter((note) => note.state === "done").length;

	const comments =
		total === 0
			? undefined
			: `${total === 1 ? "1 comment" : `${total} comments`}${
					resolved === 0
						? ""
						: resolved < total
							? `, ${resolved} resolved`
							: total === 1
								? ", resolved"
								: total === 2
									? ", both resolved"
									: ", all resolved"
				}`;

	const said: Types.Mutable<RoundAndComments> = {};

	if (ask.version > 1) {
		said.round = `Round ${ask.version}`;
	}

	if (comments !== undefined) {
		said.comments = comments;
	}

	return said;
};

/**
 * What is commented on as a review is, the way `ReviewView` describes, around what draws it: a
 * review, or a plan (`kinds/plan.tsx`), which brings its own dock and what it draws under the title,
 * and may draw a block its own way.
 */
export function Commented({
	ask,
	onReplied,
	layoutFallback,
	head,
	plan,
	asWritten,
	dock: VerdictDock,
	closed,
}: {
	readonly ask: ReviewAsk;
	readonly onReplied: () => void;
	/** Where the comments sit until the person chooses: beside a review, inline on a plan. */
	readonly layoutFallback: ReviewLayout;
	/** Under the title: a plan's file, and its Rendered | Raw switch. */
	readonly head?: ReactNode;
	/** Whether its markdown is a plan's, and the plan's title: drawn as `Prose`'s `plan` draws it. */
	readonly plan?: { readonly title: string };
	/**
	 * Draws a block as it is written, in place of drawing it, as a plan's Raw does: its words can't be
	 * selected to comment on, so its comments all sit under it. `undefined` draws it as usual.
	 */
	readonly asWritten?: (block: Block, number: number) => ReactNode;
	/** The dock, while the review is the person's to answer. */
	readonly dock: ComponentType<VerdictDockProps>;
	/**
	 * What a closed review's card adds (`ClosedView`). Its comments, all done, fold into the line that
	 * counts them ("2 comments, both resolved", E40-0), which opens them out in full under what each is
	 * on, as Inline's "2 resolved" row does; there is no column to hold them. A phone opens them in
	 * their sheet.
	 */
	readonly closed?: ClosedParts;
}) {
	const live = ask.status === "awaiting_human";
	// While it is the agent's move: Dismiss, for a review whose agent has gone.
	const waitingDock = useWaitingDock(ask, onReplied);
	// Someone the review is shared with who can't give a verdict (`useMoves`) has nothing to comment on,
	// only the dock's box to ask back with, and on a plan, which a hook opened, not even that: it is
	// theirs only to see, with one line for a dock (`SeeOnlyLine`).
	const { decide } = useMoves(ask);
	const commenting = live && decide;
	const snapshotId = useId();
	// Whether a closed review's comments, folded into the line that counts them, are opened out.
	const [unfolded, setUnfolded] = useState(false);
	const wide = useWide();
	const me = useMe();
	const [layout, setLayout] = useReviewLayout(layoutFallback);
	const tree = useMemo(() => foldNotes(ask.thread), [ask.thread]);
	const draft = useReviewDraft(ask);

	// The comment being written, kept for the page while the review is at this turn, so going to
	// another ask and back finds it open; on the next, its words are a draft like any other.
	const [composingAt, setComposing] = usePageDraft(ask, "composing", keptComposing, null);

	const [problem, setProblem] = useState<{ readonly place: string; readonly text: string } | null>(
		null,
	);

	const [offer, dropOffer] = useSelectionOffer(commenting);
	const [moments] = useState(momentsStore);
	const [sheet, setSheet] = useState(false);
	const { content } = ask.prompt;
	const { notes: drafts } = draft.draft;
	// A review with comments, or open to them: one closed with none has nothing to lay out.
	const takes = live || tree.notes.length > 0;

	// Side folds the list to its rail while the review is open, and needs room beside it for the card
	// at its narrowest and the comments at theirs. With the list opened out in a narrow window there is
	// none: the comments are drawn Inline, the list stays as the person opened it, and folding it again
	// gives the review its Side back. Meanwhile there is no switch to offer Side.
	const wantsSide = wide && closed === undefined && layout === "side" && takes;
	const room = use(AskRoom);
	const sideFits = room === null || commentsRoomIn(room) >= COMMENTS.min;
	const mode: Mode = !wide ? "phone" : wantsSide && sideFits ? "side" : "inline";

	useRailWhile(wantsSide);

	// A composer whose comment the draft no longer has, as a new version drops it, is closed.
	const composing =
		composingAt !== null && drafts.some((note) => note.key === composingAt.key)
			? composingAt
			: null;

	// A closed review's comments are drawn, all in full as they are all done, once the line that
	// counts them is opened; a phone opens them in their sheet instead.
	const drawnClosed = closed !== undefined && mode !== "phone" && unfolded;
	// Placed once for what they depend on: a key typed in the dock's box moves none of them.
	const comments = useMemo(() => commentsOf(ask, tree, drafts, me), [ask, tree, drafts, me]);

	// A closed review pins every comment with a spot, done as they all are.
	const pins = pinsOf(
		closed === undefined ? comments : comments.map((each) => ({ ...each, done: false })),
	);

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
		if (composing === null) {
			return;
		}

		const open = drafts.find((note) => note.key === composing.key);

		if (open !== undefined && !hasWords(open.text)) {
			if (composing.was === null) {
				draft.drop(open.key);
			} else {
				draft.write(open.key, composing.was);
			}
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
	const begin = (on: On, file?: number) => {
		const stopped = onProblem(ask, on);

		leaveComposer();

		if (stopped !== null) {
			setProblem({ place: placeKey(on), text: stopped });

			return;
		}

		setProblem(null);
		const composing: Types.Mutable<Composing> = { key: draft.add(on), was: null };

		if (file !== undefined) {
			composing.file = file;
		}

		setComposing(composing);
	};

	/** A new comment on what the person selected in a block: its words, or its lines of code. */
	const onSelected = (number: number, block: Block, on: Offer["on"]) => {
		if ("quote" in on) {
			begin({ block: number, quote: on.quote });

			return;
		}

		const { start, end, side, file } = on.lines;
		const at: Anchor = { block: number, lines: { start, end, ...sidedIn(block, side, file) } };
		const stopped = anchorProblem(block, at);

		if (stopped === null) {
			begin(at, file);
		} else {
			setProblem({ place: `${number}`, text: stopped });
		}
	};

	/**
	 * A pick of a line: a new comment on it, or with Shift, the open one's lines run on to it, within
	 * its file. A diff of several files numbers each from its own start, so a run across two would
	 * name lines of both.
	 */
	const onLine =
		(number: number, block: Block) =>
		(line: number, side: "old" | "new", extend: boolean, file: number) => {
			const sided = sidedIn(block, side, file);

			const open =
				composing === null ? undefined : drafts.find((note) => note.key === composing.key);

			const at = open === undefined ? undefined : shownOn(open.on);
			const lines = at?.lines;

			if (
				extend &&
				open !== undefined &&
				at?.block === number &&
				composing?.file === file &&
				lines !== undefined &&
				(lines.side ?? "new") === side
			) {
				const on = {
					block: number,
					lines: { start: Math.min(lines.start, line), end: Math.max(lines.end, line), ...sided },
				};

				const stopped = anchorProblem(block, on);

				if (stopped === null) {
					draft.place(open.key, on);
				} else {
					setProblem({ place: `${number}`, text: stopped });
				}

				return;
			}

			begin({ block: number, lines: { start: line, end: line, ...sided } }, file);
		};

	/** The comments on the part at `place`, as `placeKey` names it. */
	const commentsAt = (place: string): ReadonlyArray<Placed> =>
		comments.filter((comment) => comment.sits && placeKey(comment.on) === place);

	/**
	 * The comments drawn as open on the part at `place`: a closed review's are all done, and all drawn as
	 * an open one is, once opened out.
	 */
	const openAt = (place: string): ReadonlyArray<Placed> => {
		const here = commentsAt(place);

		return closed === undefined ? here.filter((comment) => !comment.done) : drawnClosed ? here : [];
	};

	// Each block's lines are marked where its open comments are on them, and picked for a new one, by
	// functions made again only when those lines or the content change: a block of thousands of lines
	// is then drawn again only when its marks do, not for each key the person types.
	const lineKey = JSON.stringify(
		content.map((_, index) =>
			openAt(`${index + 1}`).flatMap((each) => {
				const lines = shownOn(each.on)?.lines;

				return lines === undefined ? [] : [lines];
			}),
		),
	);

	const lineMarks = useMemo(() => {
		// SAFETY: `lineKey` is this component's own JSON of each block's open comments' lines.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- decoding it would add a refusal of what `lineKey` holds, which this reads as written
		const marked = JSON.parse(lineKey) as ReadonlyArray<ReadonlyArray<Lines>>;

		return content.map((block, index) => {
			const files = filesOf(block);
			const on = marked[index] ?? [];

			return (line: number, side: "old" | "new", file: number) =>
				on.some((lines) => covers(lines, line, side, files[file]));
		});
	}, [content, lineKey]);

	const picking = useRef(onLine);
	useLayoutEffect(() => {
		picking.current = onLine;
	});

	const linePicks = useMemo(
		() =>
			content.map(
				(block, index) => (line: number, side: "old" | "new", extend: boolean, file: number) =>
					picking.current(index + 1, block)(line, side, extend, file),
			),
		[content],
	);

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
	const folded = (done: ReadonlyArray<Placed>) =>
		done.length === 0 ? null : (
			<div {...{ [ASIDE]: "" }}>
				<ResolvedFold count={done.length}>
					<div className="flex flex-col gap-3">{done.map((each) => card(each, false))}</div>
				</ResolvedFold>
			</div>
		);

	/** What draws the comments on words of a part under the passages they are on. */
	const marksOf = (quoted: ReadonlyArray<Placed>): Pick<BlockHooks, "marks" | "under"> => {
		if (quoted.length === 0) {
			return {};
		}

		const byId = new Map(quoted.map((each) => [each.id, each]));

		return {
			marks: quoted.map((each) => ({ key: each.id, quote: each.on.quote ?? "" })),
			under: (keys: ReadonlyArray<string>, placed: boolean) =>
				keys.flatMap((key) => {
					const comment = byId.get(key);

					return comment === undefined || !onPage(comment) ? [] : [card(comment, placed)];
				}),
		};
	};

	/**
	 * What is drawn under the part at `place`: why it took no comment there, the comment offered on what
	 * the person selected in it, the comments on it, and Inline, those resolved.
	 */
	const besides = (
		place: string,
		under: ReadonlyArray<Placed>,
		selected: (on: Offer["on"]) => void,
	): ReactNode => (
		<>
			{problem?.place === place ? (
				<p role="alert" className="flex items-center gap-2 text-[14px] leading-5 text-kumo-default">
					<WarningCircle aria-hidden size={16} className="shrink-0" />
					{problem.text}
				</p>
			) : null}
			{offer?.place === place ? (
				<button
					type="button"
					{...{ [ASIDE]: "" }}
					// Keeps the selection: it is what the comment is on.
					onMouseDown={(event: MouseEvent) => event.preventDefault()}
					onClick={() => {
						selected(offer.on);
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
			{mode === "inline" && closed === undefined
				? folded(commentsAt(place).filter((each) => each.done))
				: null}
		</>
	);

	const blockAt = (block: Block, index: number): ReactNode => {
		const number = index + 1;
		const written = asWritten?.(block, number);
		// Whether its words are drawn, to select and to underline a comment's quote in.
		const worded = written === undefined && block.type === "markdown";
		const open = openAt(`${number}`);
		const quoted = worded ? open.filter((each) => each.on.quote !== undefined) : [];
		const under = open.filter((each) => !quoted.includes(each) && onPage(each));
		const pinned = open.filter((each) => shownOn(each.on)?.point !== undefined);
		const marked = lineMarks[index];
		const picked = linePicks[index];
		const hooks: Types.Mutable<BlockHooks> = {};

		if (marked !== undefined) {
			hooks.marked = marked;
		}

		Object.assign(hooks, marksOf(quoted));

		if (pinned.length !== 0) {
			hooks.pins = pinned.map((each) => {
				const at = shownOn(each.on)?.point;

				return at === undefined ? null : (
					<Pin key={each.id} number={pins.get(each.id) ?? 0} mine={each.mine} at={at} />
				);
			});
		}

		if (commenting) {
			if (picked !== undefined) {
				hooks.onLine = picked;
			}

			hooks.onSpot = (spot) => {
				const region = block.type === "image" ? regionAt(block, spot) : undefined;
				const at: Types.Mutable<Anchor> = { block: number, point: spot };

				if (region !== undefined) {
					at.region = region.id;
				}

				begin(at);
			};

			hooks.onTime = (seconds) => moments.set(number, seconds);
			hooks.onNode = (id) => begin({ block: number, region: id });
		}

		return (
			<div
				// Blocks are an ordered snapshot that never changes and has no ids: position is identity.
				key={index}
				data-block={number}
				{...(commenting && worded ? { "data-quotable": number } : {})}
				className="relative flex flex-col gap-3"
			>
				{commenting ? (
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
				{written ?? <BlockView block={block} hooks={hooks} plan={plan} />}
				{commenting && block.type === "video" ? (
					<MomentButton
						moments={moments}
						block={number}
						onPick={(seconds) => begin({ block: number, time: seconds })}
					/>
				) : null}
				{besides(`${number}`, under, (on) => onSelected(number, block, on))}
			</div>
		);
	};

	/**
	 * A part of the review beside its blocks, around what draws it: its title, its summary, or one of the
	 * agent's messages, whose words take a comment as a block's do.
	 */
	const partAt = (
		whole: On,
		name: string,
		marks: boolean,
		draw: (hooks: Pick<BlockHooks, "marks" | "under">) => ReactNode,
	): ReactNode => {
		const place = placeKey(whole);
		const open = openAt(place);
		const quoted = marks ? open.filter((each) => each.on.quote !== undefined) : [];

		return (
			<div
				data-block={place}
				{...(commenting ? { "data-quotable": place } : {})}
				className="relative flex flex-col gap-3"
			>
				{commenting ? (
					<button
						type="button"
						{...{ [ASIDE]: "" }}
						onClick={() => begin(whole)}
						className={`sr-only focus:not-sr-only ${BLOCK_MOVE}`}
					>
						Comment on {name}
					</button>
				) : null}
				{draw(marksOf(quoted))}
				{besides(
					place,
					open.filter((each) => !quoted.includes(each) && onPage(each)),
					(on) => {
						if ("quote" in on) {
							begin({ ...whole, quote: on.quote });
						}
					},
				)}
			</div>
		);
	};

	// A closed review draws no thread, so its comments on the agent's answers are drawn after the rest.
	const onAnswers = drawnClosed ? comments.filter((each) => each.sits && isSaid(each.on)) : [];

	// Inline, an earlier round's comments whose words the version shown no longer has, by round.
	const gone = new Map<number, Array<Placed>>();

	if (mode === "inline") {
		for (const each of comments) {
			if (!each.sits) {
				gone.set(each.round, [...(gone.get(each.round) ?? []), each]);
			}
		}
	}

	const open = tree.open.length;
	// The open comments, counted above the review where Inline draws them in it.
	const openLine = mode === "inline" && open > 0;

	const earlier =
		closed !== undefined && !drawnClosed
			? null
			: [...gone].map(([round, list]) => (
					<section key={round} className="flex flex-col gap-3 pt-6">
						<RoundHeading round={round} level="h2" />
						{(closed === undefined ? list.filter((each) => !each.done) : list).map((each) =>
							card(each, false),
						)}
						{closed === undefined ? folded(list.filter((each) => each.done)) : null}
					</section>
				));

	const answered =
		onAnswers.length === 0 ? null : (
			<section aria-label="Comments on the agent's answers" className="flex flex-col gap-3 pt-6">
				{onAnswers.map((each) => card(each, false))}
			</section>
		);

	// A closed review's round and comments: E40-0's line, its comments' part opening them out on a wide
	// screen, as Inline's "2 resolved" row does; a phone's, which opens them in their sheet, only says.
	const { round: roundWords, comments: commentWords } =
		closed === undefined ? {} : roundAndComments(ask, tree);

	const countLine =
		roundWords === undefined && commentWords === undefined ? null : (
			<p className="text-[15px] leading-[22px] text-(--loopback-label,#8b8b93)">
				{roundWords}
				{roundWords !== undefined && commentWords !== undefined ? " · " : null}
				{commentWords === undefined ? null : mode === "phone" ? (
					commentWords
				) : (
					<button
						type="button"
						aria-expanded={unfolded}
						onClick={() => setUnfolded(!unfolded)}
						className="rounded-sm hover:text-kumo-default"
					>
						{commentWords}
					</button>
				)}
			</p>
		);

	// Where the agent didn't close it, the line sits over the content, as Inline counts open comments.
	const lineOver = closed?.snapshot === undefined && mode !== "phone" && commentWords !== undefined;

	const blocks = (
		<div
			className={`flex flex-col gap-4 text-[17px] ${
				closed?.snapshot !== undefined ? "" : openLine || lineOver ? "pt-4" : "pt-6 md:pt-7"
			}`}
		>
			{content.map(blockAt)}
		</div>
	);

	return (
		<ComposingContext value={{ composing, setComposing }}>
			<Frame
				{...(live
					? {
							dock: (
								<VerdictDock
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
					: waitingDock === undefined
						? {}
						: { dock: waitingDock })}
				{...(mode === "side"
					? { aside: <CommentsColumn ask={ask} draft={draft} comments={comments} /> }
					: {})}
			>
				<header className="flex flex-col">
					<CardHeader
						ask={ask}
						{...(closed !== undefined
							? { actions: closed.actions }
							: wide && takes && sideFits
								? { actions: <LayoutSwitch layout={layout} onChange={setLayout} /> }
								: {})}
					/>
					{partAt({ block: "title" }, "the title", true, (hooks) => (
						<QuotedLine
							text={ask.prompt.title}
							{...hooks}
							line={(words) => (
								<h1 className={closed === undefined ? TITLE : CLOSED_TITLE}>{words}</h1>
							)}
						/>
					))}
					{closed?.reason}
					{head}
					{ask.prompt.summary === undefined ? null : (
						<div className="pt-3 md:pt-[18px]">
							{partAt({ block: "summary" }, "the summary", true, (hooks) => (
								<Prose text={ask.prompt.summary ?? ""} className={BODY} {...hooks} />
							))}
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
				{lineOver ? <div className="pt-6 md:pt-7">{countLine}</div> : null}
				{closed?.snapshot === undefined ? (
					<>
						{blocks}
						{earlier}
						{answered}
					</>
				) : (
					// E40-0's review as it closed: under its own heading, its round and comments counted
					// beside, in a box of its own, its words set quieter than an open review's.
					<section aria-labelledby={snapshotId} className="flex flex-col gap-2.5 pt-6">
						<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
							<h2
								id={snapshotId}
								className="text-[15px] leading-[22px] font-semibold text-kumo-subtle"
							>
								{closed.snapshot}
							</h2>
							{countLine}
						</div>
						<div className="flex flex-col rounded-xl border border-(--loopback-rule,#ffffff14) px-5 py-5 [--loopback-body:var(--loopback-closed-text,#a1a1a6)] [--text-color-kumo-strong:var(--loopback-closed-strong,#e4e4e7)] md:px-6 md:py-[22px]">
							{blocks}
							{earlier}
							{answered}
						</div>
					</section>
				)}
				{mode === "phone" && !live && counts.open + counts.resolved > 0 ? (
					// A closed review has no dock to open its comments from.
					<div className="pt-6">
						<CommentsButton count={counts.open + counts.resolved} onClick={() => showSheet(true)} />
					</div>
				) : null}
				{closed === undefined ? (
					<Thread
						ask={ask}
						notesShown
						around={(turn) => (words) => partAt({ turn }, "the agent's answer", true, words)}
						cameBack={(entry) => cameBack({ ask, entry, comments, draft })}
					/>
				) : (
					closed.after
				)}
			</Frame>
			{mode === "phone" ? (
				<CommentsSheet
					ask={ask}
					draft={draft}
					comments={comments}
					open={sheet}
					onClose={() => showSheet(false)}
				/>
			) : null}
		</ComposingContext>
	);
}
