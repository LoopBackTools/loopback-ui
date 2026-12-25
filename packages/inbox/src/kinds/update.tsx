import { verdictProblem } from "@loopbacktools/client";
import type { EditedDiagram, Read, UpdateAsk } from "@loopbacktools/client";
import { Check } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import type { Types } from "effect";
import { Prose, QuotedLine } from "../content.tsx";
import { useInboxKeys } from "../context.tsx";
import {
	AskBackButton,
	answersThis,
	askTheAgent,
	DismissButton,
	Dock,
	DockButton,
	DockField,
	SeeOnlyLine,
	useSendKey,
} from "../dock.tsx";
import { keptText, useDraft, useDraftKey } from "../drafts.ts";
import { CardHeader, CLOSED_TITLE, Frame, TITLE } from "../frame.tsx";
import { carriedDiagrams, editsWords } from "../asks.ts";
import { useEdits } from "../diagram/working.ts";
import { useWide } from "../hooks.ts";
import { useMoves, useSharee } from "../people.tsx";
import { FIELD_NAMES } from "../review/anchor.ts";
import { CommentingLayer, CommentsSaid, dockAside, useCommenting } from "../review/commenting.tsx";
import type { Commenting } from "../review/commenting.tsx";
import { draftedOf } from "../review/draft.ts";
import type { Drafted } from "../review/draft.ts";
import { THREAD_LAYOUT } from "../review/notes.tsx";
import { useDraftedReply } from "../review/reply.ts";
import { Thread } from "../thread.tsx";
import { useAgentWaits } from "../waiting.tsx";

/** An update's words: 17/28 as CBS-0 sets them, 16/25 on a phone (CL3-0). */
const WORDS =
	"text-[16px] text-(--loopback-body,#d4d4d8) [--prose-leading:25px] md:text-[17px] md:[--prose-leading:28px]";

/**
 * A read that carries the update's diagrams as everyone edited them, as a review's verdict carries a
 * review's: the contract's read takes them from the server line that follows this one, and until a
 * client that knows them is vendored, they are not sent.
 */
type EditedRead = Read & { diagrams?: ReadonlyArray<EditedDiagram> };

/** No diagrams: what a read after the agent's answer carries, its turn over. */
const NO_DIAGRAMS: ReadonlyArray<EditedDiagram> = [];

/**
 * What the update says: who sent it and when (edited since, and Live, while the agent edits it), its
 * title, then its words and its parts, as CBS-0, CH3-0 and CP7-0 draw them: tables, checklists live
 * while it is open, charts as diagrams, and video. A closed update's has Archive at the right of
 * who sent it, and its agent's reason, where it closed it, under the title (`under`).
 *
 * Its title, its words and each of its parts are drawn through the layer of comments (`notes`), as a
 * review's are: where the person may comment, each takes one; the comments on each sit under it, or
 * in their column; and the Side | Inline switch is at the right of who sent it once there is one.
 */
export function Said({
	ask,
	notes,
	actions,
	under,
	onEdit,
}: {
	readonly ask: UpdateAsk;
	readonly notes: Commenting;
	readonly actions?: ReactNode;
	readonly under?: ReactNode;
	/** A Mermaid diagram's Edit, on its figure, opening diagram mode on it: an open update's, as a review's. */
	readonly onEdit?: ((block: number) => void) | undefined;
}) {
	const { title, body } = ask.prompt;
	// Its checklists are live while it is open, in its parts as in its words; a diagram has Source on
	// its figure, which opens its source read only (spec §7.7), and, while it is the person's, Edit.
	const live = ask.status !== "closed";
	const right = actions ?? notes.layoutSwitch;
	// As a review's: once the person's reply is in, each diagram it edited shows the source it carried;
	// until then, its working source, everyone's edits in it.
	const carried = carriedDiagrams(ask);
	const { diagrams: edited } = useEdits(ask);

	const working = new Map(
		ask.status === "awaiting_human" ? edited.map((each) => [each.block, each.source]) : [],
	);

	const content = (ask.prompt.content ?? []).map((block, index) => {
		const source = carried.get(index + 1) ?? working.get(index + 1);

		return source !== undefined && block.type === "diagram" ? { ...block, source } : block;
	});

	return (
		<>
			<header className="flex flex-col">
				<CardHeader ask={ask} {...(right === undefined ? {} : { actions: right })} />
				{notes.part({ block: "title" }, FIELD_NAMES.title, (hooks) => (
					<QuotedLine
						text={title}
						{...hooks}
						line={(words) => (
							<h1 className={ask.status === "closed" ? CLOSED_TITLE : TITLE}>{words}</h1>
						)}
					/>
				))}
				{under}
			</header>
			<CommentsSaid notes={notes} />
			{body === undefined && content.length === 0 ? null : (
				<div className="flex flex-col gap-3.5 pt-3 md:gap-4 md:pt-[18px]">
					{body === undefined
						? null
						: notes.part({ block: "body" }, FIELD_NAMES.body, (hooks) => (
								<Prose
									text={body}
									className={WORDS}
									live={ask.status !== "closed"}
									copyQuotes
									{...hooks}
								/>
							))}
					{content.map((block, index) =>
						notes.block(
							block,
							index,
							onEdit !== undefined && block.type === "diagram" && block.syntax === "mermaid"
								? { withSource: true, live, onEdit: () => onEdit(index + 1) }
								: { withSource: true, live },
						),
					)}
				</div>
			)}
			{notes.earlier}
			{notes.answered}
			{notes.closedComments === null ? null : <div className="pt-6">{notes.closedComments}</div>}
		</>
	);
}

/**
 * Something an agent wants the person to know, needing only their reading it. On their move the dock
 * offers Got it, the main move with ⌘↵, which sends a read naming the version, with the box's words if
 * there are any, and closes it; Ask back, which sends those words as a question, only while an agent
 * follows the update, as no one else would hear it; and Dismiss. With no agent following, there is no box: Got it and Dismiss
 * alone, unless the person has a note in the box from when one did, which is never dropped unasked:
 * the box stays, holding it, Ask back greyed out beside why, and Got it asks first, Discard your note
 * or Cancel. On the agent's move, after a question back, it offers Got it and Dismiss. Someone it is
 * shared with presses Got it only where its audience lets them decide, and never dismisses it: where
 * they may only ask back, that is the main move. One who can't decide it gets the dock every other
 * ask gives them (`useSharee`): while an agent follows it, the box asks the owner's agent, the line
 * beside it says whose answer it is, and Ask back is the main move from the first; with none
 * following and no note kept, one line says who can answer (`SeeOnlyLine`). Once closed it is
 * `ClosedView`'s.
 */
export function UpdateView({
	ask,
	onReplied,
	onEdit,
}: {
	readonly ask: UpdateAsk;
	readonly onReplied: () => void;
	/** Opens diagram mode on block `block`, a Mermaid diagram of the update, while it is the person's. */
	readonly onEdit?: (block: number) => void;
}) {
	if (ask.status === "awaiting_human") {
		return <Yours ask={ask} onReplied={onReplied} onEdit={onEdit} />;
	}

	return <Agents ask={ask} onReplied={onReplied} />;
}

/** Got it, which sends a read of the version the update is at: the main move, with ⌘↵. */
function GotItButton({
	main,
	loading,
	disabled,
	ref,
	onClick,
}: {
	readonly main: boolean;
	readonly loading: boolean;
	readonly disabled: boolean;
	readonly ref?: RefObject<HTMLButtonElement | null>;
	readonly onClick: () => void;
}) {
	return (
		<DockButton
			{...(ref === undefined ? {} : { ref })}
			tone={main ? "primary" : "secondary"}
			icon={<Check size={16} weight="bold" />}
			keys={main}
			loading={loading}
			disabled={disabled}
			onClick={onClick}
		>
			Got it
		</DockButton>
	);
}

/**
 * The read Got it sends, naming the version: with what the person wrote for the agent to hear, the
 * box's words (`words`, trimmed) as its comment, what is drafted on the update's parts, its
 * comments and replies (`drafted`), and its diagrams as everyone edited them (`diagrams`), as a
 * review's verdict carries them; with nothing for it to hear, alone.
 */
const readOf = (
	ask: UpdateAsk,
	words: string,
	drafted: Drafted | undefined,
	diagrams: ReadonlyArray<EditedDiagram>,
): EditedRead => {
	const said: Types.Mutable<EditedRead> = { outcome: "read", version: ask.version };

	if (drafted === undefined) {
		return said;
	}

	if (words !== "") {
		said.comment = words;
	}

	if (drafted.notes !== undefined) {
		said.notes = drafted.notes;
	}

	if (drafted.replies !== undefined) {
		said.replies = drafted.replies;
	}

	if (diagrams.length > 0) {
		said.diagrams = diagrams;
	}

	return said;
};

/**
 * An update the agent is answering a question back on: Got it, which closes it and settles the
 * answer the agent owed, and Dismiss, with no box and no Ask back. No dock where the person may do
 * neither. What the person kept from their turn, the box's words, comments and replies, goes with
 * Got it to the agent, which hears it on its move as on theirs; Dismiss lets it go.
 */
function Agents({ ask, onReplied }: { readonly ask: UpdateAsk; readonly onReplied: () => void }) {
	const [words, setWords] = useDraft(useDraftKey(ask, "comment"), keptText, "");
	const { decide, dismiss } = useMoves(ask);
	const wide = useWide();
	// The comments the person sent with their question back, under what each is on: nothing to write
	// now, as it is the agent's move.
	const notes = useCommenting(ask, { commenting: false, layout: THREAD_LAYOUT, closed: false });
	// No box is drawn on the agent's move, so nothing is ever asked back from here.
	const box = useRef<HTMLTextAreaElement | null>(null);

	const reply = useDraftedReply<Read>(
		{ ask, draft: notes.draft, onReplied },
		{ box, words, problem: (made) => verdictProblem(ask, ask.thread, made) },
	);

	const { sending, busy, error } = reply;

	const clear = (went: boolean) => {
		if (went) {
			setWords("");
		}
	};

	const gotIt = () =>
		void reply
			.send(() => readOf(ask, words.trim(), draftedOf(notes.draft.draft), NO_DIAGRAMS), "got-it")
			.then(clear);

	useSendKey(decide ? gotIt : null, busy);

	return (
		<CommentingLayer notes={notes}>
			<Frame
				{...notes.frame}
				dock={
					decide || dismiss ? (
						<Dock phone={!wide} error={error}>
							{decide ? (
								<GotItButton main loading={sending === "got-it"} disabled={busy} onClick={gotIt} />
							) : null}
							{dismiss ? (
								<DismissButton
									loading={sending === "dismiss"}
									disabled={busy}
									onClick={() => void reply.dismiss().then(clear)}
								/>
							) : null}
						</Dock>
					) : undefined
				}
			>
				<Said ask={ask} notes={notes} />
				<Thread ask={ask} {...notes.thread} />
			</Frame>
		</CommentingLayer>
	);
}

/** Why Ask back is greyed out where a note is kept for an agent that no longer follows the update. */
const NO_AGENT = "No agent is following this update now.";

function Yours({
	ask,
	onReplied,
	onEdit,
}: {
	readonly ask: UpdateAsk;
	readonly onReplied: () => void;
	readonly onEdit?: ((block: number) => void) | undefined;
}) {
	// The box's words are kept where they always were, so words written before stay.
	const [question, setQuestion] = useDraft(useDraftKey(ask, "comment"), keptText, "");
	// Someone it is shared with presses Got it only where its audience lets them decide, and never
	// dismisses it.
	const { askBack: mayAskBack, decide, dismiss: dismissable } = useMoves(ask);
	const sharee = useSharee(ask);
	const words = question.trim();
	// Only an agent that follows the update hears a question back, and none hears one on an update
	// its permissions say no one may ask back on, as an auto-mode block's: with none, there is no box.
	const follows = useAgentWaits(ask) && ask.permissions?.askBack !== false;

	// Comments too go only to an agent that follows, from someone who may decide the update.
	const notes = useCommenting(ask, {
		commenting: decide && follows,
		layout: THREAD_LAYOUT,
		closed: false,
	});

	const box = useRef<HTMLTextAreaElement | null>(null);
	// Its diagrams, edited in diagram mode as a review's are, go with the reply to an agent that
	// follows, from someone who may decide the update.
	const all = useEdits(ask);
	const edits = decide && follows ? all : undefined;

	const reply = useDraftedReply<EditedRead>(
		{ ask, draft: notes.draft, onReplied },
		{ box, words: question, problem: (made) => verdictProblem(ask, ask.thread, made), edits },
	);

	const { sending, busy, error, count } = reply;
	const edited = edits?.count ?? 0;
	const wide = useWide();
	const gotItRef = useRef<HTMLButtonElement | null>(null);
	const cancelRef = useRef<HTMLButtonElement | null>(null);
	const reason = useId();
	// A note, words in the box or comments, written while an agent followed is the person's still once
	// none does: the box stays, holding the words, and once it has, for the rest of this visit, emptied
	// or not, so it never goes from under them as they edit it. With no note, as with none on arriving,
	// there is no box.
	const noted = !follows && (words !== "" || count > 0);
	const [held, setHeld] = useState(false);

	if (noted && !held) {
		setHeld(true);
	}

	const boxed = follows || held || noted;
	// Got it over that note asks first, in the dock's row: Discard your note, or Cancel. Only for as
	// long as there is a note no agent will hear.
	const [discarding, setDiscarding] = useState(false);

	if (discarding && !noted) {
		setDiscarding(false);
	}

	// Got it is the main move, with ⌘↵, words, comments or none. Where the person may only ask back,
	// Ask back is, once there are words, and for someone it is shared with who can't decide it from the
	// first, as on every ask.
	const asking = follows && mayAskBack && !decide && (words !== "" || sharee !== null);

	// The button that takes focus as the row turns to asking and back: Cancel, the way out, as the
	// step opens, and Got it again as it is cancelled.
	const focusNext = useRef<RefObject<HTMLButtonElement | null> | null>(null);
	// No dependency list: it runs after every render, for the one that turns the row.
	useEffect(() => {
		const next = focusNext.current;

		if (next === null) {
			return;
		}

		focusNext.current = null;
		next.current?.focus();
	}, undefined);

	const step = (open: boolean) => {
		focusNext.current = open ? cancelRef : gotItRef;
		setDiscarding(open);
	};

	const clear = (went: boolean) => {
		if (went) {
			setQuestion("");
		}
	};

	// To an agent that follows, the box's words and what is drafted go with the read; with no agent to
	// hear them, it goes alone.
	const read = () =>
		void reply
			.send(
				(diagrams) =>
					readOf(ask, words, follows ? draftedOf(notes.draft.draft) : undefined, diagrams),
				"got-it",
			)
			.then(clear);

	// Got it closes the update, what is written going with it to the agent that follows. A note no
	// agent follows to hear goes only once the person says to discard it.
	const gotIt = () => {
		if (noted) {
			step(true);

			return;
		}

		read();
	};

	// With nothing drafted, Ask back takes the person to the box to write in, as on every ask.
	const askBack = () => {
		if (!follows) {
			return;
		}

		void reply.askBack().then(clear);
	};

	const dismiss = () => void reply.dismiss().then(clear);

	// While the row asks, ⌘↵ presses nothing, so the keys pressed twice never discard the note, and
	// Escape is Cancel.
	useSendKey(asking ? askBack : decide && !discarding ? gotIt : null, busy);
	useInboxKeys((event) => {
		if (discarding && !busy && event.key === "Escape") {
			event.preventDefault();
			step(false);
		}
	});

	const gotItButton = (
		<GotItButton
			key="got-it"
			ref={gotItRef}
			main
			loading={sending === "got-it"}
			disabled={busy}
			onClick={gotIt}
		/>
	);

	const askButton = (
		<AskBackButton
			key="ask"
			main={asking}
			loading={sending === "ask"}
			disabled={busy || !mayAskBack || !follows}
			{...(follows ? {} : { describedBy: reason })}
			onClick={askBack}
		/>
	);

	const dismissButton = (
		<DismissButton
			key="dismiss"
			loading={sending === "dismiss"}
			disabled={busy}
			onClick={dismiss}
		/>
	);

	const moves = discarding
		? [
				<DockButton
					key="discard"
					tone="danger"
					loading={sending === "got-it"}
					disabled={busy}
					onClick={read}
				>
					Discard your note
				</DockButton>,
				<DockButton
					key="cancel"
					ref={cancelRef}
					tone="secondary"
					answers={false}
					disabled={busy}
					onClick={() => step(false)}
				>
					Cancel
				</DockButton>,
			]
		: [
				...(decide ? [gotItButton] : []),
				...(boxed ? [askButton] : []),
				...(dismissable ? [dismissButton] : []),
			];

	// What goes with the reply, counted beside the moves, or on a phone the way to the comments' sheet.
	const counted = dockAside({ ...notes.dock, count });

	return (
		<CommentingLayer notes={notes}>
			<Frame
				{...notes.frame}
				dock={
					sharee !== null && moves.length === 0 ? (
						<SeeOnlyLine owner={sharee.owner} />
					) : moves.length === 0 ? undefined : (
						<Dock
							phone={!wide}
							error={error}
							aside={
								boxed && !follows ? (
									<span id={reason}>{NO_AGENT}</span>
								) : sharee === null ? (
									edited > 0 ? (
										<span>{`Your diagram edits go with your reply: ${editsWords(edited)}`}</span>
									) : (
										(counted.aside ?? null)
									)
								) : (
									answersThis(sharee.owner)
								)
							}
							{...(counted.comments === undefined ? {} : { comments: counted.comments })}
							field={
								boxed ? (
									<DockField
										ref={box}
										label={decide ? "Comment on the update" : "Ask a question back"}
										placeholder={
											decide
												? "Add a comment, or ask a question back"
												: sharee === null
													? "Ask a question back"
													: askTheAgent(sharee.owner)
										}
										value={question}
										onChange={setQuestion}
										disabled={busy}
									/>
								) : null
							}
						>
							{moves}
						</Dock>
					)
				}
			>
				<Said ask={ask} notes={notes} onEdit={edits === undefined ? undefined : onEdit} />
				<Thread ask={ask} {...notes.thread} />
			</Frame>
		</CommentingLayer>
	);
}
