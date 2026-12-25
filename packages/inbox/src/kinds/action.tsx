import type { ActionAsk, ReplyBody } from "@loopbacktools/client";
import { Check, Prohibit, Warning } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { Types } from "effect";
import { lastChange } from "../asks.ts";
import { BODY, Prose } from "../content.tsx";
import type { Ticks } from "../content.tsx";
import { Marked } from "../hits.tsx";
import {
	AskBackButton,
	DismissButton,
	Dock,
	DockButton,
	DockField,
	SeeOnlyLine,
	answersThis,
	askTheAgent,
	useHeld,
	useSendKey,
} from "../dock.tsx";
import { keptText, keptYes, useDraft, useDraftKey, usePageDraft } from "../drafts.ts";
import { CardHeader, ChangedLine, CLOSED_TITLE, Frame, TITLE } from "../frame.tsx";
import { useWide } from "../hooks.ts";
import { useMoves, useSharee } from "../people.tsx";
import { looksLikeSecret, withoutSecrets } from "../secrets.ts";
import { useSend } from "../send.ts";
import { isJsonObject } from "../guards.ts";
import type { Json, JsonObject } from "../json.ts";
import { Thread } from "../thread.tsx";
import { useWaitingDock } from "../waiting-dock.tsx";

/** The steps' words: 17/28 as BOQ-0 sets them, 16/25 on a phone (C8S-0). */
const STEPS =
	"text-[16px] text-kumo-default [--prose-leading:25px] md:text-[17px] md:[--prose-leading:28px]";

/** Ticks as this browser keeps them: on the version of the steps they were made on. */
interface KeptTicks {
	readonly version: number;
	readonly items: ReadonlyArray<number>;
}

/** Ticks as they were kept, for `version`: none, where they were made on other steps. */
const keptTicks =
	(version: number) =>
	(kept: Json): KeptTicks => {
		// What the ticks kept, where they are an object: anything else keeps neither.
		const { version: on, items }: JsonObject = isJsonObject(kept) ? kept : {};

		return on === version && Array.isArray(items)
			? {
					version,
					items: items.filter((item): item is number => Number.isInteger(item) && item >= 0),
				}
			: { version, items: [] };
	};

/**
 * The person's ticks on an action's steps, kept in this browser (`useDraft` part `ticks`) and never
 * sent. They hold for the version they were made on: the agent's new steps start with none ticked.
 * The second of the pair takes every tick away.
 */
const useTicks = (ask: ActionAsk): readonly [Ticks, () => void] => {
	const empty = useMemo((): KeptTicks => ({ version: ask.version, items: [] }), [ask.version]);
	const [kept, keep] = useDraft(useDraftKey(ask, "ticks"), keptTicks(ask.version), empty);
	const ticked = new Set(kept.items);

	const toggle = (item: number) =>
		keep({
			version: ask.version,
			items: ticked.has(item)
				? kept.items.filter((each) => each !== item)
				: [...kept.items, item].toSorted((a, b) => a - b),
		});

	return [{ ticked, toggle }, () => keep(empty)];
};

/**
 * The top of an action's card: who asked and whose move it is; what changed, where the agent
 * changed the steps, above the title as C3K-0 places it; then the title, what to do. A closed
 * action's has Archive at the right of who asked, and its agent's reason, where it closed it, under
 * the title (`under`).
 */
export function ActionHead({
	ask,
	actions,
	under,
}: {
	readonly ask: ActionAsk;
	readonly actions?: ReactNode;
	readonly under?: ReactNode;
}) {
	return (
		<header className="flex flex-col">
			<CardHeader ask={ask} {...(actions === undefined ? {} : { actions })} />
			{lastChange(ask) === undefined ? null : (
				<div className="pb-4 md:pb-[22px]">
					<ChangedLine ask={ask} />
				</div>
			)}
			<h1 className={ask.status === "closed" ? CLOSED_TITLE : TITLE}>
				<Marked text={ask.prompt.title} />
			</h1>
			{under}
		</header>
	);
}

/** An action's steps once it is closed: only read, with no boxes to tick. */
export function ClosedSteps({ steps }: { readonly steps: string }) {
	return (
		<div className="pt-5 md:pt-7">
			<Prose text={steps} className={BODY} />
		</div>
	);
}

/**
 * How many steps an action has, as they are drawn: every list item of its steps, which is every box
 * to tick. Counted once they are on screen, before the screen is painted.
 */
const useStepCount = (steps: string | undefined) => {
	const drawn = useRef<HTMLDivElement | null>(null);
	const [count, setCount] = useState(0);
	useLayoutEffect(() => {
		setCount(
			steps === undefined ? 0 : (drawn.current?.querySelectorAll("[data-step]").length ?? 0),
		);
	}, [steps]);

	return [drawn, count] as const;
};

/**
 * An ask to do something outside the inbox. Its steps carry boxes the person ticks as they go, kept
 * in this browser alone; a command and a message to pass on each have Copy. While it is the person's
 * move the dock takes a note with Done, or why with Can't do this; Ask back and Dismiss as every ask
 * has. Once the agent finds another way after a "can't", the Changed line says when it changed; the
 * can't and the agent's answer stay in the thread.
 */
export function ActionView({
	ask,
	onReplied,
}: {
	readonly ask: ActionAsk;
	readonly onReplied: () => void;
}) {
	if (ask.status === "awaiting_human") {
		return <Doing ask={ask} onReplied={onReplied} />;
	}

	return <Settled ask={ask} onReplied={onReplied} />;
}

/**
 * An action that is the agent's move: the steps still tick while it owes the next one. A closed
 * action is `ClosedView`'s.
 */
function Settled({ ask, onReplied }: { readonly ask: ActionAsk; readonly onReplied: () => void }) {
	const [ticks] = useTicks(ask);
	const dock = useWaitingDock(ask, onReplied);
	const { steps } = ask.prompt;

	return (
		<Frame dock={dock}>
			<ActionHead ask={ask} />
			<Thread ask={ask} />
			{steps === undefined ? null : (
				<div data-answer="" className="pt-5 md:pt-7">
					<Prose text={steps} className={STEPS} ticks={ticks} />
				</div>
			)}
		</Frame>
	);
}

function Doing({ ask, onReplied }: { readonly ask: ActionAsk; readonly onReplied: () => void }) {
	const [ticks, untick] = useTicks(ask);
	const [comment, setComment] = useDraft(useDraftKey(ask, "comment"), keptText, "");
	// Whether the dock asks why the person can't: its box then takes the reason, and Send sends it.
	// Kept for the page while the action is at this turn, so going to another ask and back finds the
	// dock still asking, and the agent's answer, or its next version, opens with Done.
	const [cant, setCant] = usePageDraft(ask, "cant", keptYes, false);
	const { sending, error, send } = useSend(ask, onReplied, comment);
	const busy = sending !== null;
	// Someone it is shared with says Done or can't only where its audience lets them decide, and
	// never dismisses it.
	const { askBack: mayAskBack, decide, dismiss: dismissable } = useMoves(ask);
	const sharee = useSharee(ask);
	const words = comment.trim();
	const wide = useWide();
	const { steps } = ask.prompt;
	const [drawn, count] = useStepCount(steps);
	const ticked = [...ticks.ticked].filter((item) => item < count).length;

	// The box takes focus as the dock turns to asking why and back, and when a move needs words in
	// it: after the render that turns it, so the box is the one now asking.
	const box = useRef<HTMLTextAreaElement | null>(null);
	const focusBox = useRef(false);
	// No dependency list: it runs after every render, for the one that turns the box.
	useEffect(() => {
		if (!focusBox.current) {
			return;
		}

		focusBox.current = false;
		box.current?.focus();
	}, undefined);

	const turn = (asking: boolean) => {
		focusBox.current = true;
		setCant(asking);
	};

	const clear = () => {
		setComment("");
		untick();
	};

	const reply = async (key: string, body: ReplyBody, after: () => void) => {
		if (await send(key, body)) {
			after();
		}
	};

	const done = () => {
		const body: Types.Mutable<Extract<ReplyBody, { readonly outcome: "done" }>> = {
			outcome: "done",
			version: ask.version,
		};

		if (words !== "") {
			body.note = words;
		}

		void reply("done", body, clear);
	};

	const cantDo = () => {
		if (words === "") {
			return;
		}

		void reply("cant", { outcome: "cant_do", version: ask.version, reason: words }, clear);
	};

	const askBack = () => {
		if (words === "") {
			box.current?.focus();

			return;
		}

		void reply("ask", { outcome: "follow_up", question: words }, () => setComment(""));
	};

	const dismiss = () => void reply("dismiss", { outcome: "dismissed" }, clear);
	useSendKey(
		!decide
			? sharee?.canAsk === true
				? askBack
				: null
			: cant
				? words === ""
					? null
					: cantDo
				: done,
		busy,
	);

	const held = useHeld();

	const warning = looksLikeSecret(comment) ? (
		// An output is a status: assistive technology says the warning as it appears.
		<output className="flex items-center gap-2.5 rounded-[10px] border border-(--loopback-caution-edge,#f2b65a40) bg-(--loopback-caution,#f2b65a14) px-3 py-2.5">
			<Warning
				aria-hidden
				size={18}
				weight="bold"
				className="shrink-0 text-(--loopback-caution-mark,#f2b65a)"
			/>
			<span className="min-w-0 flex-1 text-[15px] leading-[22px] text-(--loopback-caution-text,#f7d8a0)">
				That looks like a secret. Replies are stored, so it&apos;s safer left out.
			</span>
			<button
				type="button"
				onClick={() => {
					setComment(withoutSecrets(comment));
					box.current?.focus();
				}}
				className="shrink-0 cursor-pointer text-[15px] leading-[22px] font-semibold text-kumo-default hover:underline"
			>
				Remove it
			</button>
		</output>
	) : null;

	return (
		<Frame
			dock={
				sharee !== null && !sharee.canAsk ? (
					<SeeOnlyLine owner={sharee.owner} />
				) : (
					<Dock
						phone={!wide}
						error={error}
						held={decide && !cant ? held : null}
						mayWait={decide && !cant}
						aside={
							sharee !== null ? (
								answersThis(sharee.owner)
							) : cant ? (
								<span className="text-[15px] leading-5 font-semibold text-kumo-default">
									Can&apos;t do this
								</span>
							) : count > 0 ? (
								`${ticked} of ${count} ${count === 1 ? "step" : "steps"} ticked`
							) : null
						}
						field={
							<>
								<DockField
									ref={box}
									label={cant ? "Can't do this" : "Comment"}
									placeholder={
										sharee !== null
											? askTheAgent(sharee.owner)
											: cant
												? "Why can't you?"
												: "Add a comment, or ask a question back"
									}
									value={comment}
									onChange={setComment}
									disabled={busy}
									tall={cant}
								/>
								{warning}
							</>
						}
					>
						{cant ? (
							<>
								<DockButton
									tone="primary"
									keys
									loading={sending === "cant"}
									disabled={busy || words === ""}
									onClick={cantDo}
								>
									Send
								</DockButton>
								<DockButton
									tone="ghost"
									answers={false}
									disabled={busy}
									onClick={() => turn(false)}
								>
									Cancel
								</DockButton>
							</>
						) : (
							<>
								{decide ? (
									<>
										<DockButton
											tone="primary"
											held={held?.id}
											yes="Done"
											icon={<Check size={16} weight="bold" />}
											keys
											loading={sending === "done"}
											disabled={busy}
											onClick={done}
										>
											Done
										</DockButton>
										<DockButton
											tone="secondary"
											icon={<Prohibit size={16} />}
											answers={false}
											disabled={busy}
											onClick={() => turn(true)}
										>
											Can&apos;t do this
										</DockButton>
									</>
								) : null}
								<AskBackButton
									main={sharee?.canAsk === true}
									loading={sending === "ask"}
									disabled={busy || !mayAskBack}
									onClick={askBack}
								/>
								{dismissable ? (
									<DismissButton
										loading={sending === "dismiss"}
										disabled={busy}
										onClick={dismiss}
									/>
								) : null}
							</>
						)}
					</Dock>
				)
			}
		>
			<ActionHead ask={ask} />
			<Thread ask={ask} />
			{steps === undefined ? null : (
				<div ref={drawn} data-answer="" className="pt-5 md:pt-7">
					<Prose text={steps} className={STEPS} ticks={ticks} />
				</div>
			)}
		</Frame>
	);
}
