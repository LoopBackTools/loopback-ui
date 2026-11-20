import { Banner, Button } from "@cloudflare/kumo";
import { useAtomSet } from "@effect/atom-react";
import type { Ask } from "@loopbacktools/client";
import { ArrowClockwise, ArrowLeft, WarningCircle, X } from "@phosphor-icons/react";
import { Cause, Exit } from "effect";
import { Component, type ReactNode, useMemo, useState } from "react";
import { askKey, isPermission, isPlan, type KnownAsk } from "./asks.ts";
import { ShownAsk, useClient, useNavigation } from "./context.tsx";
import { ActionView } from "./kinds/action.tsx";
import { ClosedView } from "./kinds/closed.tsx";
import { PermissionView } from "./kinds/permission.tsx";
import { PlanView } from "./kinds/plan.tsx";
import { QuestionView } from "./kinds/question.tsx";
import { ReviewView } from "./kinds/review.tsx";
import { UpdateView } from "./kinds/update.tsx";
import type { Failure } from "./dock.tsx";
import { reloadPage } from "./page.ts";
import { useMe } from "./people.tsx";
import { FailureContext } from "./send.ts";
import { replyAtom } from "./state.ts";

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
	const me = useMe();
	// Only an ask's owner may dismiss it, or anyone where it is from before owners. Its audience
	// can't be read here, and no audience lets anyone else dismiss it anyway.
	const dismissable = ask.owner === undefined || me === undefined || ask.owner === me;
	const send = useAtomSet(replyAtom(useClient()), { mode: "promiseExit" });
	const [sending, setSending] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const dismiss = async () => {
		setSending(true);
		setFailed(null);
		const exit = await send({ ask, reply: { outcome: "dismissed" } });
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
				{ask.status === "closed" || !dismissable ? null : (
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
			<KeptFailure>
				<ShownAsk value={ask}>
					<ByKind ask={ask} onReplied={onReplied} />
				</ShownAsk>
			</KeptFailure>
		</Drawable>
	);
}

/**
 * Why the last reply to this ask didn't go, kept for as long as the ask is on screen, past the turns
 * that draw its view afresh (`FailureContext`).
 */
function KeptFailure({ children }: { readonly children: ReactNode }) {
	const [failure, setFailure] = useState<Failure | null>(null);
	const kept = useMemo(() => [failure, setFailure] as const, [failure]);
	return <FailureContext value={kept}>{children}</FailureContext>;
}

/**
 * The turns taken on an update: every entry of its thread but the agent's edits of what it says,
 * which a live update has many of, and which redraw it in place.
 */
const updateTurns = (ask: Extract<KnownAsk, { readonly kind: "update" }>): number =>
	ask.thread.filter((entry) => !(entry.author === "agent" && entry.replaced !== undefined)).length;

/**
 * Each kind of ask in its own view, drawn afresh after every turn so what was on its way is let go;
 * what the person wrote is kept as a draft. A plan is a review with a view of its own, and a
 * permission prompt a question with one. A new version of a question, a review or an action is a
 * turn of its own, which lets go of picks and anchors made on the last; an update's edits are not,
 * so a person writing a question back, a chart, and a clip that is playing all stay as they are
 * while the agent edits it. A closed ask of any kind is drawn as it ended, with no dock
 * (`ClosedView`).
 */
function ByKind({ ask, onReplied }: { readonly ask: KnownAsk; readonly onReplied: () => void }) {
	const turn = `${askKey(ask)}:${ask.kind === "update" ? updateTurns(ask) : ask.thread.length}`;
	if (ask.status === "closed") return <ClosedView key={turn} ask={ask} />;
	switch (ask.kind) {
		case "question":
			return isPermission(ask) ? (
				<PermissionView key={turn} ask={ask} onReplied={onReplied} />
			) : (
				<QuestionView key={turn} ask={ask} onReplied={onReplied} />
			);
		case "review":
			return isPlan(ask) ? (
				<PlanView key={turn} ask={ask} onReplied={onReplied} />
			) : (
				<ReviewView key={turn} ask={ask} onReplied={onReplied} />
			);
		case "action":
			return <ActionView key={turn} ask={ask} onReplied={onReplied} />;
		case "update":
			return <UpdateView key={turn} ask={ask} onReplied={onReplied} />;
	}
}
