import { verdictProblem } from "@loopbacktools/client";
import type {
	Approved,
	Block,
	ChangesRequested,
	PermissionMode,
	ReviewAsk,
} from "@loopbacktools/client";
import { Check } from "@phosphor-icons/react";
import { useId, useMemo, useRef } from "react";
import type { ComponentType, ReactNode, RefObject } from "react";
import { carriedDiagrams } from "../asks.ts";
import { BODY, Prose, QuotedLine } from "../content.tsx";
import { useEdits } from "../diagram/working.ts";
import {
	AskBackButton,
	DismissButton,
	Dock,
	DockButton,
	DockField,
	DockRow,
	Keyless,
	SeeOnlyLine,
	answersThis,
	askTheAgent,
	useHeld,
	useSendKey,
} from "../dock.tsx";
import type { Keycaps } from "../dock.tsx";
import { CardHeader, CLOSED_TITLE, Frame, TITLE } from "../frame.tsx";
import { useWaitingDock } from "../waiting-dock.tsx";
import { useMoves, useSharee } from "../people.tsx";
import { FIELD_NAMES } from "../review/anchor.ts";
import { CommentingLayer, dockAside, useCommenting } from "../review/commenting.tsx";
import type { CommentsDockProps, Fences } from "../review/commenting.tsx";
import { verdictOf } from "../review/draft.ts";
import { REVIEW_LAYOUT } from "../review/notes.tsx";
import type { Layouts } from "../review/notes.tsx";
import { oversize, sizeWarning, useDraftedReply } from "../review/reply.ts";
import { OURS, VIEWS } from "../sight.ts";
import { Thread } from "../thread.tsx";

/**
 * The verdict ⌘↵ makes: approving, the box's words going with it as its comment, and replies and
 * resolves too; or with a change asked for (`changes`: a new comment drafted, or an edit to a
 * diagram), asking for changes. With a change asked for and words in the box, none: the keys never
 * ask for changes with words in the box, which only Request changes' own button sends that way, and
 * Approve isn't the main move then.
 */
const keyedOf = (changes: number, comment: string | undefined): "approve" | "changes" | null => {
	if (changes === 0) {
		return "approve";
	}

	return comment === undefined ? "changes" : null;
};

/**
 * How a verdict's button carries ⌘↵ (`Keycaps`): its keycaps on the verdict the keys make, Approve's
 * staying as words are typed; with a change asked for and words in the box, which leave them
 * pressing neither, kept hidden in their room on asking for changes, which they made before the
 * words, so no move changes width as the person types.
 */
const keycapsOf = (
	verdict: "approve" | "changes",
	changes: number,
	comment: string | undefined,
): Keycaps => {
	if (keyedOf(changes, comment) === verdict) {
		return true;
	}

	return keyedOf(changes, undefined) === verdict ? "held" : false;
};

/**
 * What ⌘↵ does with a new comment drafted and words in the box: nothing, and nothing of the browser's
 * on a button in focus.
 */
export const takeKeys = (): void => {};

/** What the dock docked over a review or a plan is given: what goes with its verdict, and where. */
export interface VerdictDockProps extends CommentsDockProps {
	readonly ask: ReviewAsk;
	readonly onReplied: () => void;
}

/**
 * The moves of a dock that sends a verdict on what is drafted: a review's, and a plan's. Each verdict
 * is checked before it goes, and what stops it is the dock's error for as long as the draft is as it
 * was (`useDraftedReply`). `changing` says whether a change is asked for, a new comment drafted or an
 * edit made to a diagram (everyone's, as `edits` counts them), which makes asking for changes the main
 * move, as A48-0 and d1 draw it; replies and resolves alone don't, as an approval carries them,
 * and nor do words in the box, which go with an approval as well, or boxes only moved,
 * which an approval carries too. `count` is how many comments and replies are drafted, and `drafted`
 * says whether there is any of these or words in the box. `keyed` is the verdict ⌘↵ makes, approving
 * with the box's words as its comment, none with a change asked for and words in the box (`keyedOf`),
 * and `keycaps` how each verdict's button carries them (`keycapsOf`). Each verdict, and Ask back,
 * carries the review's edited diagrams as everyone left them, once the tab's own edits are the room's
 * (`useEdits`), where the person may decide; someone who can only ask back sends none (spec §5.4).
 * Ask back sends the same, with the box's words as a question, or with nothing drafted or edited goes
 * to the box. After a move that went, the draft is let go; the diagrams' working sources stay the
 * room's.
 *
 * With edited diagrams, the replies the three moves would send are measured as the draft changes and
 * as edits arrive, everyone's: `tooLarge` is the largest in bytes where it is larger than a reply may
 * be (`oversize`), so no move the dock leaves on can send what the server refuses, and `null` where
 * all three fit.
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
	const all = useEdits(ask);
	// Edits go only from someone who may decide: someone who can only ask back sends none.
	const { decide } = useMoves(ask);
	const edits = decide ? all : undefined;

	const reply = useDraftedReply<Approved | ChangesRequested>(
		{ ask, draft, onReplied },
		{
			box,
			words: draft.draft.comment,
			problem: (verdict) => verdictProblem(ask, ask.thread, verdict),
			edits,
		},
	);

	const { notes, comment } = reply;
	const edited = edits?.count ?? 0;
	const changes = notes + edited;
	const diagrams = edits?.diagrams;

	const tooLarge = useMemo(
		() =>
			diagrams === undefined || diagrams.length === 0
				? null
				: // What Approve, Request changes and Ask back would each send now.
					oversize([
						verdictOf(draft.draft, "approved", diagrams),
						verdictOf(draft.draft, "changes_requested", diagrams),
						verdictOf(draft.draft, "follow_up", diagrams),
					]),
		[draft.draft, diagrams],
	);

	return {
		sending: reply.sending,
		busy: reply.busy,
		error: reply.error,
		changing: changes > 0,
		drafted: reply.drafted,
		keyed: keyedOf(changes, comment),
		keycaps: (verdict: "approve" | "changes") => keycapsOf(verdict, changes, comment),
		count: reply.count,
		/** Everyone's edits to the review's diagrams, as the agent is told them. */
		edits: edited,
		tooLarge,
		/** Approves, with what goes with an approval beyond the draft: the mode a plan is worked in. */
		approve: (extra?: { readonly mode: PermissionMode }) =>
			void reply.send((diagrams) => ({
				...verdictOf(draft.draft, "approved", diagrams),
				...extra,
			})),
		requestChanges: () =>
			void reply.send((diagrams) => verdictOf(draft.draft, "changes_requested", diagrams)),
		askBack: () => void reply.askBack(),
		dismiss: () => void reply.dismiss(),
	};
};

/**
 * The reply docked over a review: the dock's box, a comment on the whole review or a question back;
 * then Approve and Request changes, Ask back and Dismiss, always in that order, so none moves from under
 * the person. Approve is the main move, with ⌘↵, until they draft a new comment or anyone edits a
 * diagram, when Request changes is, where it stands; replies and resolves go with either, so they
 * leave Approve the main move. Words in the box go with the approval ⌘↵ makes, as its comment, as they
 * go with a click on Approve; with a change asked for they leave the keys pressing neither, which is
 * said, as the keys never ask for changes with words in the box. Beside the moves, what goes with the
 * reply: "2 edits, 1 comment" (`dockAside`). On a phone, once a diagram is edited, Request changes and
 * Approve share the first row, the main move first, and Ask back and Dismiss the one under them (d5).
 * Someone the review is shared with gives a verdict only where its audience lets them decide, and never
 * dismisses it (`useMoves`). Diagram mode docks the same (`kinds/diagram.tsx`).
 *
 * While the reply the edits go with is larger than a reply may be (`tooLarge`), the warning takes the
 * hint's place (`sizeWarning`), and Approve, Request changes and Ask back are held, with ⌘↵, until
 * edits are undone; each names the warning as why. Dismiss stays.
 *
 * Its box says what it is for (`placeholder`): diagram mode's says "Tell Claude Code what to change",
 * as d1 to d4 draw it; a review's, "Add a comment, or ask a question back".
 */
export function ReviewDock(
	props: VerdictDockProps & {
		readonly placeholder?: string;
		/** Shows a diagram on its stage as its text (`useHeld`). */
		readonly asText?: () => void;
	},
) {
	const { draft, mode } = props;
	const box = useRef<HTMLTextAreaElement | null>(null);
	const verdicts = useVerdicts(props, { box });

	const { sending, busy, changing, drafted, keyed, keycaps, approve, requestChanges, edits } =
		verdicts;

	const warned = useId();
	const held = verdicts.tooLarge !== null;
	const why = held ? { describedBy: warned } : {};

	// While the moves are held, ⌘↵ presses none: the main move's keycaps keep their room, hidden.
	const capsOf = (verdict: "approve" | "changes"): Keycaps => {
		const caps = keycaps(verdict);

		return held && caps === true ? "held" : caps;
	};

	const warning =
		verdicts.tooLarge === null ? undefined : (
			<span id={warned} role="status">
				{sizeWarning(verdicts.tooLarge, drafted)}
			</span>
		);

	const { askBack: mayAskBack, decide, dismiss } = useMoves(props.ask);
	const sharee = useSharee(props.ask);
	// Someone who can't give a verdict asks back with ⌘↵ once they've drafted something to ask, and
	// someone it is shared with who can ask back does from the first, as on every ask.
	const asking = mayAskBack && !decide && (drafted || sharee !== null);
	const keys = { approve: () => approve(), changes: requestChanges };
	// While the moves are held, ⌘↵ makes none of them, as while one is on its way.
	useSendKey(
		decide ? (keyed === null ? takeKeys : keys[keyed]) : asking ? verdicts.askBack : null,
		busy || held,
	);

	const waits = useHeld(props.asText);
	// A reply too large to go says that of its moves, and nothing else.
	const waiting = decide && !held ? waits : null;

	const approveButton = (
		<DockButton
			key="approve"
			held={waiting?.id}
			yes="Approve"
			tone={changing ? "secondary" : "primary"}
			icon={<Check size={16} weight="bold" />}
			keys={capsOf("approve")}
			loading={sending === "approved"}
			disabled={busy || held}
			{...why}
			onClick={() => approve()}
		>
			Approve
		</DockButton>
	);

	const changesButton = (
		<DockButton
			key="changes"
			tone={changing ? "primary" : "secondary"}
			keys={capsOf("changes")}
			loading={sending === "changes_requested"}
			disabled={busy || held}
			{...why}
			onClick={requestChanges}
		>
			Request changes
		</DockButton>
	);

	const askBackButton = (
		<AskBackButton
			main={asking}
			loading={sending === "ask"}
			disabled={busy || !mayAskBack || held}
			{...why}
			onClick={verdicts.askBack}
		/>
	);

	const dismissButton = dismiss ? (
		<DismissButton loading={sending === "dismiss"} disabled={busy} onClick={verdicts.dismiss} />
	) : null;

	if (sharee !== null && !sharee.canAsk) {
		return <SeeOnlyLine owner={sharee.owner} />;
	}

	return (
		<Dock
			phone={mode === "phone"}
			error={verdicts.error}
			held={waiting}
			mayWait={decide && !held}
			offersText={props.asText !== undefined}
			{...dockAside({ ...props, count: verdicts.count, edits, warning })}
			{...(sharee === null ? {} : { aside: answersThis(sharee.owner) })}
			field={
				<>
					<DockField
						ref={box}
						label="Comment on the review"
						placeholder={
							sharee === null
								? (props.placeholder ?? "Add a comment, or ask a question back")
								: askTheAgent(sharee.owner)
						}
						value={draft.draft.comment}
						onChange={draft.comment}
						disabled={busy}
					/>
					<Keyless said={decide && keyed === null && mode !== "phone" && !held} />
				</>
			}
		>
			{/* d5: with edits, a phone's moves take a row each two, and the main one leads its row. */}
			{decide ? (
				<DockRow split={edits > 0}>
					{mode === "phone" && edits > 0
						? [changesButton, approveButton]
						: [approveButton, changesButton]}
				</DockRow>
			) : null}
			<DockRow split={edits > 0}>
				{askBackButton}
				{dismissButton}
			</DockRow>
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
 *
 * Each Mermaid diagram is drawn in place with Edit at its figure's top right (`onEdit`), which opens
 * diagram mode on it (spec §7.1), while the review is open: the review's dock, draft and notes go with
 * it, and come back with it. Edited there, it is drawn here as everyone left it. Once the person's
 * verdict carried edits to its diagrams, each shows the source it carried, while the move is the
 * agent's and once an approval closed it (`carriedDiagrams`). Where it has no Edit, a closed review's
 * among them, it has Source there, opening its source read only, as an update's diagram does.
 */
export function ReviewView({
	ask,
	onReplied,
	closed,
	onEdit,
}: {
	readonly ask: ReviewAsk;
	readonly onReplied: () => void;
	/** What a closed review's card adds (`ClosedView`). */
	readonly closed?: ClosedParts;
	/** Opens diagram mode on the Mermaid diagram that is block `block`, from 1. */
	readonly onEdit?: (block: number) => void;
}) {
	return (
		<Commented
			ask={ask}
			onReplied={onReplied}
			layout={REVIEW_LAYOUT}
			dock={ReviewDock}
			{...(closed === undefined ? {} : { closed })}
			{...(closed === undefined && onEdit !== undefined ? { onEdit } : {})}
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

/**
 * What is commented on as a review is, the way `ReviewView` describes, around what draws it: a
 * review, or a plan (`kinds/plan.tsx`), which brings its own dock and what it draws under the title,
 * and may draw a block its own way. The comments are taken and laid out by `useCommenting`; this draws
 * the review's card through it.
 */
export function Commented({
	ask,
	onReplied,
	layout,
	head,
	plan,
	asWritten,
	dock: VerdictDock,
	closed,
	onEdit,
	fences,
}: {
	readonly ask: ReviewAsk;
	readonly onReplied: () => void;
	/** A plan's Mermaid fences in its markdown, drawn as diagrams with Source, and Edit (`Fences`). */
	readonly fences?: Fences | undefined;
	/** How the comments are laid out: beside a review until the person chooses, inline on a plan. */
	readonly layout: Layouts;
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
	/**
	 * A Mermaid diagram's Edit, opening diagram mode on block `block` (`ReviewView`). Every Mermaid
	 * diagram is given Source on its figure as well, opening its source read only (`withSource`), so
	 * one with no Edit, a closed review's or plan's, still has its source a press away.
	 */
	readonly onEdit?: (block: number) => void;
}) {
	const live = ask.status === "awaiting_human";
	// While it is the agent's move: Dismiss, for a review whose agent has gone.
	const waitingDock = useWaitingDock(ask, onReplied);
	// Someone the review is shared with who can't give a verdict (`useMoves`) has nothing to comment on,
	// only the dock's box to ask back with, and on a plan, which a hook opened, not even that: it is
	// theirs only to see, with one line for a dock (`SeeOnlyLine`).
	const { decide } = useMoves(ask);
	const snapshotId = useId();

	const notes = useCommenting(ask, {
		commenting: live && decide,
		layout,
		closed: closed !== undefined,
	});

	const { mode, openLine } = notes;

	// Once the person's verdict is in, each diagram it edited shows the source it carried; until then,
	// each one edited in diagram mode, its working source, everyone's edits in it.
	const carried = carriedDiagrams(ask);
	const { diagrams: edited } = useEdits(ask);

	const content = useMemo(() => {
		const working = new Map(live ? edited.map((each) => [each.block, each.source]) : []);

		return carried.size === 0 && working.size === 0
			? ask.prompt.content
			: ask.prompt.content.map((block, index) => {
					const source = carried.get(index + 1) ?? working.get(index + 1);

					return source !== undefined && block.type === "diagram" ? { ...block, source } : block;
				});
	}, [ask.prompt.content, carried, edited, live]);

	// Where the agent didn't close it, the line sits over the content, as Inline counts open comments.
	const lineOver = closed?.snapshot === undefined && mode !== "phone" && notes.countsComments;

	const blocks = (
		<div
			{...(plan === undefined
				? {}
				: { [VIEWS]: asWritten === undefined ? "content/rendered" : "content/raw" })}
			className={`flex flex-col gap-4 text-[17px] ${
				closed?.snapshot !== undefined
					? ""
					: openLine !== null || lineOver
						? "pt-4"
						: "pt-6 md:pt-7"
			}`}
		>
			{content.map((block, index) =>
				notes.block(block, index, {
					written: asWritten?.(block, index + 1),
					plan,
					withSource: true,
					fences: block.type === "markdown" ? fences : undefined,
					onEdit:
						onEdit !== undefined && block.type === "diagram" && block.syntax === "mermaid"
							? () => onEdit(index + 1)
							: undefined,
				}),
			)}
		</div>
	);

	return (
		<CommentingLayer notes={notes}>
			<Frame
				{...(live
					? {
							dock: <VerdictDock ask={ask} onReplied={onReplied} {...notes.dock} />,
						}
					: waitingDock === undefined
						? {}
						: { dock: waitingDock })}
				{...notes.frame}
			>
				<header className="flex flex-col">
					<CardHeader
						ask={ask}
						{...(closed !== undefined
							? { actions: closed.actions }
							: notes.layoutSwitch === undefined
								? {}
								: { actions: notes.layoutSwitch })}
					/>
					{notes.part({ block: "title" }, FIELD_NAMES.title, (hooks) => (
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
							{notes.part({ block: "summary" }, FIELD_NAMES.summary, (hooks) => (
								<Prose text={ask.prompt.summary ?? ""} className={BODY} {...hooks} />
							))}
						</div>
					)}
				</header>
				{notes.dropped === null ? null : (
					<div {...{ [OURS]: "" }} className="pt-6 md:pt-7">
						{notes.dropped}
					</div>
				)}
				{openLine === null ? null : (
					<p
						{...{ [OURS]: "" }}
						className="pt-6 text-[15px] leading-[22px] text-kumo-subtle md:pt-7"
					>
						{openLine}
					</p>
				)}
				{lineOver ? <div className="pt-6 md:pt-7">{notes.countLine}</div> : null}
				{closed?.snapshot === undefined ? (
					<>
						{blocks}
						{notes.earlier}
						{notes.answered}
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
							{notes.countLine}
						</div>
						<div className="flex flex-col rounded-xl border border-(--loopback-rule,#ffffff14) px-5 py-5 [--loopback-body:var(--loopback-closed-text,#a1a1a6)] [--text-color-kumo-strong:var(--loopback-closed-strong,#e4e4e7)] md:px-6 md:py-[22px]">
							{blocks}
							{notes.earlier}
							{notes.answered}
						</div>
					</section>
				)}
				{notes.closedComments === null ? null : <div className="pt-6">{notes.closedComments}</div>}
				{closed === undefined ? <Thread ask={ask} {...notes.thread} /> : closed.after}
			</Frame>
		</CommentingLayer>
	);
}
