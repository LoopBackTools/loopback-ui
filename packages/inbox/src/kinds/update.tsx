import type { Block, UpdateAsk } from "@loopbacktools/client";
import { Check } from "@phosphor-icons/react";
import { useRef } from "react";
import type { ReactNode } from "react";
import { BlockView, Prose } from "../content.tsx";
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
 * alone. On the agent's move, after a question back, it offers Got it and Dismiss. Got it won't drop
 * a question written for the agent: it says the words go with Ask back, and ⌘↵ presses Ask back
 * once there are words. Someone it is shared with presses Got it only where its audience lets them
 * decide, and never dismisses it. One who can't decide it gets the dock every other ask gives them
 * (`useSharee`): while an agent follows it, the box asks the owner's agent, the line beside it says
 * whose answer it is, and Ask back is the main move; with none following, one line says who can
 * answer (`SeeOnlyLine`). Once closed it is `ClosedView`'s.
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
	onClick,
}: {
	readonly main: boolean;
	readonly loading: boolean;
	readonly disabled: boolean;
	readonly onClick: () => void;
}) {
	return (
		<DockButton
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

function Yours({ ask, onReplied }: { readonly ask: UpdateAsk; readonly onReplied: () => void }) {
	const [question, setQuestion] = useDraft(useDraftKey(ask, "comment"), keptText, "");
	// Someone it is shared with presses Got it only where its audience lets them decide, and never
	// dismisses it.
	const { askBack: mayAskBack, decide, dismiss: dismissable } = useMoves(ask);
	const sharee = useSharee(ask);
	// What Got it refuses is said for as long as the words it refused are in the box.
	const { sending, error, send, refuse } = useSend(ask, onReplied, question);
	const busy = sending !== null;
	const words = question.trim();
	const wide = useWide();
	const box = useRef<HTMLTextAreaElement | null>(null);
	// Only an agent that follows the update hears a question back, and none hears one on an update
	// its permissions say no one may ask back on, as an auto-mode block's: with none, there is no box.
	const follows = ask.waiting && ask.permissions?.askBack !== false;
	// A question written for an agent that follows the update makes Ask back the main move, with
	// ⌘↵, so the keys never close it and drop the question, as A48-0 makes Request changes the main
	// move once something is drafted. Otherwise Got it is, but for someone it is shared with who can't
	// decide it, whose one move Ask back is, as on every ask.
	const asking = follows && mayAskBack && (words !== "" || sharee !== null);

	const clear = (went: boolean) => {
		if (went) {
			setQuestion("");
		}
	};

	// Got it closes the update, and would drop a question written for the agent: it goes with Ask back.
	const gotIt = () => {
		if (follows && words !== "") {
			refuse("Your words go with Ask back.");

			return;
		}

		void send("got-it", { outcome: "read", version: ask.version }).then(clear);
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

	useSendKey(asking ? askBack : decide ? gotIt : null, busy);

	const gotItButton = (
		<GotItButton
			key="got-it"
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
			disabled={busy || !mayAskBack}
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

	const moves = [
		...(decide && !asking ? [gotItButton] : []),
		...(follows ? [askButton] : []),
		...(decide && asking ? [gotItButton] : []),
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
						aside={sharee === null ? null : answersThis(sharee.owner)}
						field={
							follows ? (
								<DockField
									ref={box}
									label="Ask a question back"
									placeholder={sharee === null ? "Ask a question back" : askTheAgent(sharee.owner)}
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
