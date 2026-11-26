import type { Block, UpdateAsk } from "@loopbacktools/client";
import { Check } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { BlockView, Prose } from "../content.tsx";
import { useInboxKeys } from "../context.tsx";
import { Marked } from "../hits.tsx";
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
import { useWide } from "../hooks.ts";
import { useMoves, useSharee } from "../people.tsx";
import { useSend } from "../send.ts";
import { Thread } from "../thread.tsx";
import { useAgentWaits } from "../waiting.tsx";

/** An update's words: 17/28 as CBS-0 sets them, 16/25 on a phone (CL3-0). */
const WORDS =
	"text-[16px] text-(--loopback-body,#d4d4d8) [--prose-leading:25px] md:text-[17px] md:[--prose-leading:28px]";

/** One of an update's parts. */
const partAt = (block: Block, index: number) => (
	// The parts are an ordered snapshot of the version shown, with no ids: position is identity.
	<BlockView key={index} block={block} />
);

/**
 * What the update says: who sent it and when (edited since, and Live, while the agent edits it), its
 * title, then its words and its parts, as CBS-0, CH3-0 and CP7-0 draw them: tables, checklists live
 * while it is open, charts as diagrams, and video. A closed update's has Archive at the right of
 * who sent it, and its agent's reason, where it closed it, under the title (`under`).
 */
export function Said({
	ask,
	actions,
	under,
}: {
	readonly ask: UpdateAsk;
	readonly actions?: ReactNode;
	readonly under?: ReactNode;
}) {
	const { title, body, content = [] } = ask.prompt;

	return (
		<>
			<header className="flex flex-col">
				<CardHeader ask={ask} {...(actions === undefined ? {} : { actions })} />
				<h1 className={ask.status === "closed" ? CLOSED_TITLE : TITLE}>
					<Marked text={title} />
				</h1>
				{under}
			</header>
			{body === undefined && content.length === 0 ? null : (
				<div className="flex flex-col gap-3.5 pt-3 md:gap-4 md:pt-[18px]">
					{body === undefined ? null : (
						<Prose text={body} className={WORDS} live={ask.status !== "closed"} />
					)}
					{content.map(partAt)}
				</div>
			)}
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
}: {
	readonly ask: UpdateAsk;
	readonly onReplied: () => void;
}) {
	if (ask.status === "awaiting_human") {
		return <Yours ask={ask} onReplied={onReplied} />;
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
 * An update the agent is answering a question back on: Got it, which closes it and settles the
 * answer the agent owed, and Dismiss, with no box and no Ask back. No dock where the person may do
 * neither.
 */
function Agents({ ask, onReplied }: { readonly ask: UpdateAsk; readonly onReplied: () => void }) {
	const { decide, dismiss } = useMoves(ask);
	const wide = useWide();
	const { sending, error, send } = useSend(ask, onReplied);
	const busy = sending !== null;
	const gotIt = () => void send("got-it", { outcome: "read", version: ask.version });
	useSendKey(decide ? gotIt : null, busy);

	return (
		<Frame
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
								onClick={() => void send("dismiss", { outcome: "dismissed" })}
							/>
						) : null}
					</Dock>
				) : undefined
			}
		>
			<Said ask={ask} />
			<Thread ask={ask} />
		</Frame>
	);
}

/** Why Ask back is greyed out where a note is kept for an agent that no longer follows the update. */
const NO_AGENT = "No agent is following this update now.";

function Yours({ ask, onReplied }: { readonly ask: UpdateAsk; readonly onReplied: () => void }) {
	const [question, setQuestion] = useDraft(useDraftKey(ask, "comment"), keptText, "");
	// Someone it is shared with presses Got it only where its audience lets them decide, and never
	// dismisses it.
	const { askBack: mayAskBack, decide, dismiss: dismissable } = useMoves(ask);
	const sharee = useSharee(ask);
	const words = question.trim();
	// Only an agent that follows the update hears a question back, and none hears one on an update
	// its permissions say no one may ask back on, as an auto-mode block's: with none, there is no box.
	const follows = useAgentWaits(ask) && ask.permissions?.askBack !== false;
	const { sending, error, send } = useSend(ask, onReplied);
	const busy = sending !== null;
	const wide = useWide();
	const box = useRef<HTMLTextAreaElement | null>(null);
	const gotItRef = useRef<HTMLButtonElement | null>(null);
	const cancelRef = useRef<HTMLButtonElement | null>(null);
	const reason = useId();
	// A note written while an agent followed is the person's still once none does: the box stays,
	// holding it, and once it has, for the rest of this visit, emptied or not, so it never goes from
	// under them as they edit it. With no note, as with none on arriving, there is no box.
	const noted = !follows && words !== "";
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

	// Got it is the main move, with ⌘↵, words or none. Where the person may only ask back, Ask back is,
	// once there are words, and for someone it is shared with who can't decide it from the first, as
	// on every ask.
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

	const read = () =>
		void send("got-it", {
			outcome: "read",
			version: ask.version,
			...(follows && words !== "" ? { comment: words } : undefined),
		}).then(clear);

	// Got it closes the update, the box's words going with it to the agent that follows. A note no agent
	// follows to hear goes only once the person says to discard it.
	const gotIt = () => {
		if (noted) {
			step(true);

			return;
		}

		read();
	};

	// With no words yet, Ask back takes the person to the box to write them, as on every ask.
	const askBack = () => {
		if (!follows) {
			return;
		}

		if (words === "") {
			box.current?.focus();

			return;
		}

		void send("ask", { outcome: "follow_up", question: words }).then(clear);
	};

	const dismiss = () => void send("dismiss", { outcome: "dismissed" }).then(clear);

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

	return (
		<Frame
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
							) : sharee === null ? null : (
								answersThis(sharee.owner)
							)
						}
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
			<Said ask={ask} />
			<Thread ask={ask} />
		</Frame>
	);
}
