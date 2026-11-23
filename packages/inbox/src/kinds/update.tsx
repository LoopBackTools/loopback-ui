import type { ApiError, Ask, Block, UpdateAsk } from "@loopbacktools/client";
import { Check, WarningCircle } from "@phosphor-icons/react";
import { Effect } from "effect";
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { BlockView, Prose } from "../content.tsx";
import { Marked } from "../hits.tsx";
import { useClient } from "../context.tsx";
import type { InboxClient } from "../context.tsx";
import { AskBackButton, Dock, DockButton, DockField, useSendKey } from "../dock.tsx";
import { keptText, useDraft, useDraftKey } from "../drafts.ts";
import { CardHeader, CLOSED_TITLE, Frame, TITLE } from "../frame.tsx";
import { useWide } from "../hooks.ts";
import { useMe, useMoves } from "../people.tsx";
import { useSend } from "../send.ts";
import { Thread } from "../thread.tsx";
import { useWaitingDock } from "../waiting-dock.tsx";

/** An update's words: 17/28 as CBS-0 sets them, 16/25 on a phone (CL3-0). */
const WORDS =
	"text-[16px] text-(--loopback-body,#d4d4d8) [--prose-leading:25px] md:text-[17px] md:[--prose-leading:28px]";

const isUpdate = (ask: Ask): ask is UpdateAsk => ask.kind === "update";

/**
 * Marks every update read, each with a read naming the version it was read at, all sent at once:
 * what Updates' Mark all read does. It resolves once each has been answered, to the refusals, if any
 * were refused; the rest are read whatever became of those.
 */
export const markAllRead = (
	client: InboxClient,
	updates: ReadonlyArray<UpdateAsk>,
): Promise<ReadonlyArray<ApiError>> =>
	Effect.runPromise(
		Effect.map(
			Effect.partition(
				updates,
				(update) => client.reply(update, { outcome: "read", version: update.version }),
				{ concurrency: "unbounded" },
			),
			([, refused]) => refused,
		),
	);

/**
 * The Updates section's Mark all read, on the right of its heading, as CBS-0 draws it; under the
 * heading, how many weren't marked read, if any weren't, which stay in the section to try again.
 * It marks those the person may mark read, as the server stamps each (`Ask.permissions`), and is off
 * until Loopback says who they are.
 */
export function MarkAllRead({ updates }: { readonly updates: ReadonlyArray<Ask> }) {
	const client = useClient();
	const me = useMe();
	const [sending, setSending] = useState(false);
	const [missed, setMissed] = useState(0);

	const markAll = async () => {
		setSending(true);
		setMissed(0);

		try {
			// Only those the person may mark read: an update someone shares without letting them decide
			// stays for its owner to read.
			const theirs = updates.filter(isUpdate).filter((update) => update.permissions.decide);

			setMissed((await markAllRead(client, theirs)).length);
		} finally {
			setSending(false);
		}
	};

	return (
		<>
			<button
				type="button"
				disabled={sending || me === undefined}
				aria-busy={sending || undefined}
				onClick={() => void markAll()}
				className="ml-auto cursor-pointer text-[14px] leading-5 font-medium text-kumo-subtle transition-colors hover:text-kumo-default disabled:cursor-default disabled:opacity-35"
			>
				Mark all read
			</button>
			{missed === 0 ? null : (
				<p
					role="alert"
					className="order-last flex basis-full items-center gap-2 pt-1 text-[14px] leading-5 text-kumo-default"
				>
					<WarningCircle aria-hidden size={16} className="shrink-0" />
					{missed === 1 ? "1 update wasn't" : `${missed} updates weren't`} marked read. Try again.
				</p>
			)}
		</>
	);
}

/** One of an update's parts. */
const partAt = (block: Block, index: number) => (
	// The parts are an ordered snapshot of the version shown, with no ids: position is identity.
	<BlockView key={index} block={block} />
);

/**
 * What the update says: who sent it and when (edited since, and Live, while the agent edits it), its
 * title, then its words and its parts, as CBS-0, CH3-0 and CP7-0 draw them: tables, checklists live
 * while it is unread, charts as diagrams, and video. A closed update's has Archive at the right of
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
 * Something an agent wants the person to know, needing no answer. While it is unread the dock marks
 * it read, or asks the agent a question back, which only an agent that follows the update hears,
 * so Ask back is off while none does; there is no Dismiss. Mark as read won't drop words written in
 * the box: it says they go with Ask back, or, with no agent following, to clear the box. Someone it
 * is shared with marks it read only where its audience lets them decide. ⌘↵ presses the main move:
 * Mark as read, or Ask back once a question is written for an agent that follows. While the agent
 * answers, it is only read; once read, it is `ClosedView`'s.
 */
export function UpdateView({
	ask,
	onReplied,
}: {
	readonly ask: UpdateAsk;
	readonly onReplied: () => void;
}) {
	if (ask.status === "awaiting_human") {
		return <Unread ask={ask} onReplied={onReplied} />;
	}

	return <Agents ask={ask} onReplied={onReplied} />;
}

/** An update the agent is answering: only read, with Dismiss for the one whose agent has gone. */
function Agents({ ask, onReplied }: { readonly ask: UpdateAsk; readonly onReplied: () => void }) {
	const dock = useWaitingDock(ask, onReplied);

	return (
		<Frame dock={dock}>
			<Said ask={ask} />
			<Thread ask={ask} />
		</Frame>
	);
}

function Unread({ ask, onReplied }: { readonly ask: UpdateAsk; readonly onReplied: () => void }) {
	const [question, setQuestion] = useDraft(useDraftKey(ask, "comment"), keptText, "");
	// Someone it is shared with marks it read only where its audience lets them decide.
	const { askBack: mayAskBack, decide } = useMoves(ask);
	// What Mark as read refuses is said for as long as the words it refused are in the box.
	const { sending, error, send, refuse } = useSend(ask, onReplied, question);
	const busy = sending !== null;
	const words = question.trim();
	const wide = useWide();
	const box = useRef<HTMLTextAreaElement | null>(null);
	// A question written for an agent that follows the update makes Ask back the main move, with
	// ⌘↵, so the keys never mark it read and drop the question, as A48-0 makes Request changes the
	// main move once something is drafted. Otherwise Mark as read is.
	const asking = mayAskBack && ask.waiting && words !== "";

	// Marking it read closes it, and would drop what is written: the words go with Ask back while an
	// agent follows the update, and while none does, there is no one to hear them.
	const read = () => {
		if (words !== "") {
			refuse(
				ask.waiting
					? "Your words go with Ask back."
					: "No agent is following this update. Clear the box to mark it read.",
			);

			return;
		}

		void send("read", { outcome: "read", version: ask.version });
	};

	// With no words yet, Ask back takes the person to the box to write them, as on every ask.
	const askBack = () => {
		if (!ask.waiting) {
			return;
		}

		if (words === "") {
			box.current?.focus();

			return;
		}

		void send("ask", { outcome: "follow_up", question: words }).then((went) => {
			if (went) {
				setQuestion("");
			}
		});
	};

	useSendKey(asking ? askBack : decide ? read : null, busy);

	const readButton = (
		<DockButton
			key="read"
			tone={asking ? "secondary" : "primary"}
			icon={<Check size={16} weight="bold" />}
			keys={!asking}
			loading={sending === "read"}
			disabled={busy}
			onClick={read}
		>
			Mark as read
		</DockButton>
	);

	const askButton = (
		<AskBackButton
			key="ask"
			main={asking}
			loading={sending === "ask"}
			// No one hears a question back but an agent that follows the update.
			disabled={busy || !ask.waiting || !mayAskBack}
			onClick={askBack}
		/>
	);

	return (
		<Frame
			dock={
				<Dock
					phone={!wide}
					error={error}
					field={
						<DockField
							ref={box}
							label="Ask a question back"
							placeholder="Ask a question back"
							value={question}
							onChange={setQuestion}
							disabled={busy}
						/>
					}
				>
					{!decide ? askButton : asking ? [askButton, readButton] : [readButton, askButton]}
				</Dock>
			}
		>
			<Said ask={ask} />
			<Thread ask={ask} />
		</Frame>
	);
}
