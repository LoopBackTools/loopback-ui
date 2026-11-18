import { Banner, Button } from "@cloudflare/kumo";
import { useAtomSet } from "@effect/atom-react";
import type { Ask, ReplyBody, ReviewAsk } from "@loopbacktools/client";
import {
	ArrowClockwise,
	ArrowLeft,
	Check,
	ChatTeardropText,
	WarningCircle,
	X,
} from "@phosphor-icons/react";
import { Cause, Exit } from "effect";
import { Component, type ReactNode, useState } from "react";
import { askKey, type KnownAsk } from "./asks.ts";
import { Blocks, BODY, Prose } from "./content.tsx";
import { ReviewDiffs } from "./diff-view.tsx";
import { useClient, useNavigation } from "./context.tsx";
import { DismissButton, Dock, DockButton, DockField, useSendKey } from "./dock.tsx";
import { draftKey, keptText, useDraft } from "./drafts.ts";
import { CardHeader, Frame, HEADLINE } from "./frame.tsx";
import { useWide } from "./hooks.ts";
import { QuestionView } from "./kinds/question.tsx";
import { reloadPage } from "./page.ts";
import { useSend } from "./send.ts";
import { replyAtom } from "./state.ts";
import { Thread } from "./thread.tsx";

/**
 * The reply docked over a review: a box for a note, then approving, asking for changes, asking
 * back and dismissing. Approving is ⌘↵ and the main move until the person writes something, when
 * asking for changes becomes the main one; ⌘↵ still approves, with what they wrote as its comment.
 */
function ReviewDock({
	ask,
	onReplied,
}: {
	readonly ask: ReviewAsk;
	readonly onReplied: () => void;
}) {
	const wide = useWide();
	const [text, setText] = useDraft(draftKey(ask, "comment"), keptText, "");
	const { sending, error, send } = useSend(ask, onReplied);
	const busy = sending !== null;
	const words = text.trim();
	const changing = words !== "";
	const { version } = ask;
	/** A move that sends `reply`, and lets go of what was written once it has gone. */
	const move = (key: string, reply: () => ReplyBody) => () =>
		void send(key, reply()).then((went) => {
			if (went) setText("");
		});
	const approve = move("approve", () => ({
		outcome: "approved",
		version,
		...(words === "" ? {} : { comment: words }),
	}));
	useSendKey(approve, busy);
	return (
		<Dock
			phone={!wide}
			error={error}
			field={
				<DockField
					label="Note or feedback"
					placeholder="Add a note about the whole change"
					value={text}
					onChange={setText}
					disabled={busy}
				/>
			}
		>
			<DockButton
				tone={changing ? "secondary" : "primary"}
				icon={<Check size={16} weight="bold" />}
				keys
				loading={sending === "approve"}
				disabled={busy}
				onClick={approve}
			>
				Approve
			</DockButton>
			<DockButton
				tone={changing ? "primary" : "secondary"}
				loading={sending === "changes"}
				disabled={busy || !changing}
				onClick={move("changes", () => ({ outcome: "changes_requested", version, comment: words }))}
			>
				Request changes
			</DockButton>
			<DockButton
				tone="secondary"
				icon={<ChatTeardropText size={16} />}
				loading={sending === "ask"}
				disabled={busy || !changing}
				onClick={move("ask", () => ({ outcome: "follow_up", question: words }))}
			>
				Ask back
			</DockButton>
			<DismissButton
				loading={sending === "dismiss"}
				disabled={busy}
				onClick={move("dismiss", () => ({ outcome: "dismissed" }))}
			/>
		</Dock>
	);
}

const nothing = () => {};

/**
 * An ask the inbox could not draw, with the moves still open to the person: dismissing it, and, for
 * one sent by a newer version of Loopback than this page, reloading to see it.
 */
function CannotShow({
	ask,
	onReplied,
	newer = false,
}: {
	readonly ask: Ask;
	readonly onReplied: () => void;
	/** Whether it is an ask of a kind this page doesn't know, from a newer version. */
	readonly newer?: boolean;
}) {
	const { onSelect } = useNavigation();
	const send = useAtomSet(replyAtom(useClient()), { mode: "promiseExit" });
	const [sending, setSending] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const dismiss = async () => {
		setSending(true);
		setFailed(null);
		const exit = await send({ askId: ask.id, reply: { outcome: "dismissed" } });
		setSending(false);
		if (Exit.isSuccess(exit)) {
			onReplied();
			return;
		}
		const failure = Cause.squash(exit.cause);
		setFailed(failure instanceof Error ? failure.message : "no reason given");
	};
	return (
		<article className="mx-auto flex w-full max-w-[49rem] flex-col gap-4 px-5 py-4 md:px-8 md:pt-12">
			<button
				type="button"
				onClick={() => onSelect(null)}
				className="inline-flex min-h-11 w-fit items-center gap-1.5 text-[17px] text-kumo-default md:hidden"
			>
				<ArrowLeft size={20} /> Inbox
			</button>
			<Banner
				variant="error"
				icon={<WarningCircle />}
				title="This ask can't be shown"
				description={
					newer
						? "It came from a newer version of Loopback than this page. Reload the page to see it."
						: "It doesn't match what this inbox knows how to draw, perhaps because it was sent while Loopback was being updated. Dismiss it, and the agent can send it again."
				}
			/>
			{failed === null ? null : (
				<Banner
					role="alert"
					variant="error"
					icon={<WarningCircle />}
					title="It was not dismissed"
					description={failed}
				/>
			)}
			<div className="flex gap-2">
				{newer ? (
					<Button
						className="w-fit"
						variant="secondary"
						size="lg"
						icon={<ArrowClockwise />}
						onClick={reloadPage}
					>
						Reload
					</Button>
				) : null}
				{ask.status === "closed" ? null : (
					<Button
						className="w-fit"
						variant="ghost"
						size="lg"
						icon={<X />}
						loading={sending}
						onClick={() => void dismiss()}
					>
						Dismiss
					</Button>
				)}
			</div>
		</article>
	);
}

/** Keeps one ask that cannot be drawn from taking the whole inbox down with it. */
class Drawable extends Component<
	{ readonly ask: Ask; readonly onReplied: () => void; readonly children: ReactNode },
	{ readonly failed: boolean }
> {
	override state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	override componentDidCatch(error: unknown) {
		console.error(`Ask ${this.props.ask.id} could not be shown:`, error);
	}

	override render() {
		return this.state.failed ? (
			<CannotShow ask={this.props.ask} onReplied={this.props.onReplied} />
		) : (
			this.props.children
		);
	}
}

export function AskDetail({
	ask,
	onReplied = nothing,
}: {
	readonly ask: Ask;
	/** Called once a reply is sent: the inbox moves on to whatever is next. */
	readonly onReplied?: () => void;
}) {
	if (ask.kind === "unknown") return <CannotShow ask={ask} onReplied={onReplied} newer />;
	return (
		<Drawable key={askKey(ask)} ask={ask} onReplied={onReplied}>
			<ByKind ask={ask} onReplied={onReplied} />
		</Drawable>
	);
}

/**
 * Each kind of ask in its own view, drawn afresh after every turn so what was on its way is let go;
 * what the person wrote is kept as a draft. An action and an update are not drawn yet, and go to
 * `CannotShow`.
 */
function ByKind({ ask, onReplied }: { readonly ask: KnownAsk; readonly onReplied: () => void }) {
	const turn = `${askKey(ask)}:${ask.thread.length}`;
	switch (ask.kind) {
		case "question":
			return <QuestionView key={turn} ask={ask} onReplied={onReplied} />;
		case "review":
			return <ReviewView key={turn} ask={ask} onReplied={onReplied} />;
		default:
			return <CannotShow ask={ask} onReplied={onReplied} />;
	}
}

/** A review: what the agent wants looked at, the thread so far, and the moves left. */
function ReviewView({
	ask,
	onReplied,
}: {
	readonly ask: ReviewAsk;
	readonly onReplied: () => void;
}) {
	return (
		<Frame
			{...(ask.status === "awaiting_human"
				? { dock: <ReviewDock ask={ask} onReplied={onReplied} /> }
				: {})}
		>
			<header className="flex flex-col">
				<CardHeader ask={ask} />
				<h1 className={HEADLINE}>{ask.prompt.title}</h1>
				{ask.prompt.summary === undefined ? null : (
					<div className="pt-3 md:pt-[18px]">
						<Prose text={ask.prompt.summary} className={BODY} />
					</div>
				)}
			</header>
			<div className="pt-6 text-[17px] md:pt-7">
				<ReviewDiffs blocks={ask.prompt.content} prefix={`ask-${askKey(ask)}`}>
					<Blocks blocks={ask.prompt.content} />
				</ReviewDiffs>
			</div>
			<Thread ask={ask} />
		</Frame>
	);
}
