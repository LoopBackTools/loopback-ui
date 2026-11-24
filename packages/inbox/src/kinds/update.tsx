import type { Block, UpdateAsk } from "@loopbacktools/client";
import { Check } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { BlockView, Prose } from "../content.tsx";
import { useInboxKeys } from "../context.tsx";
import { Marked } from "../hits.tsx";
import { AskBackButton, DismissButton, Dock, DockButton, DockField, useSendKey } from "../dock.tsx";
import { keptText, useDraft, useDraftKey } from "../drafts.ts";
import { CardHeader, CLOSED_TITLE, Frame, TITLE } from "../frame.tsx";
import { useWide } from "../hooks.ts";
import { useMoves } from "../people.tsx";
import { useSend } from "../send.ts";
import { Thread } from "../thread.tsx";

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
 * offers Got it, the main move with ⌘↵, which sends a read naming the version and closes it; Ask
 * back, with the box to write the question in, only while an agent follows the update, as no one
 * else would hear it; and Dismiss. With no agent following, there is no box: Got it and Dismiss
 * alone, unless the person has a note in the box from when one did, which is never dropped unasked:
 * the box stays, holding it, Ask back greyed out beside why, and Got it asks first, Discard your note
 * or Cancel. On the agent's move, after a question back, it offers Got it and Dismiss. Got it won't
 * drop a question written for the agent: it says the words go with Ask back, and ⌘↵ presses Ask back
 * once there are words. Someone it is shared with presses Got it only where its audience lets them
 * decide, and never dismisses it. Once closed it is `ClosedView`'s.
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
	const words = question.trim();
	// Only an agent that follows the update hears a question back, and none hears one on an update
	// its permissions say no one may ask back on, as an auto-mode block's: with none, there is no box.
	const follows = ask.waiting && ask.permissions?.askBack !== false;
	// What Got it refuses is said for as long as the words it refused are in the box, and an agent
	// follows to hear them with Ask back: once none does, Ask back can't take them either.
	const { sending, error, send, refuse } = useSend(ask, onReplied, follows ? question : undefined);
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

	// A question written for an agent that follows the update makes Ask back the main move, with
	// ⌘↵, so the keys never close it and drop the question, as A48-0 makes Request changes the main
	// move once something is drafted. Otherwise Got it is.
	const asking = follows && mayAskBack && words !== "";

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

	const read = () => void send("got-it", { outcome: "read", version: ask.version }).then(clear);

	// Got it closes the update, and would drop a question written for the agent: it goes with Ask
	// back. A note no agent follows to hear goes only once the person says to discard it.
	const gotIt = () => {
		if (follows && words !== "") {
			refuse("Your words go with Ask back.");

			return;
		}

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
			main={!asking}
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
				...(decide && !asking ? [gotItButton] : []),
				...(boxed ? [askButton] : []),
				...(decide && asking ? [gotItButton] : []),
				...(dismissable ? [dismissButton] : []),
			];

	return (
		<Frame
			dock={
				moves.length === 0 ? undefined : (
					<Dock
						phone={!wide}
						error={error}
						aside={boxed && !follows ? <span id={reason}>{NO_AGENT}</span> : null}
						field={
							boxed ? (
								<DockField
									ref={box}
									label="Ask a question back"
									placeholder="Ask a question back"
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
