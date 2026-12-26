import { Banner } from "@cloudflare/kumo";
import { hasWords, questionKey } from "@loopbacktools/client";
import type { QuestionAsk, UpdateAsk } from "@loopbacktools/client";
import { CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { Cause, Effect, Exit } from "effect";
import type { Types } from "effect";
import { use, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { endingOf, isDiagramReview, isPermission, isPlan, lastWords, outcomeOf } from "../asks.ts";
import type { KnownAsk } from "../asks.ts";
import { busyButton } from "../busy.ts";
import { Prose } from "../content.tsx";
import { sweepDrafts } from "../drafts.ts";
import { PutAway, TellAsk, useClient, useWallOver } from "../context.tsx";
import { Frame } from "../frame.tsx";
import { focusHeading } from "../heading.ts";
import { useNow } from "../hooks.ts";
import { asker, Avatar, useMe } from "../people.tsx";
import { CommentingLayer, CommentsSaid, useCommenting } from "../review/commenting.tsx";
import { THREAD_LAYOUT } from "../review/notes.tsx";
import { stampLabel } from "../time.ts";
import { Characters } from "../unseen.tsx";
import { ActionHead, ClosedSteps } from "./action.tsx";
import { DiagramReviewView } from "./diagram.tsx";
import { DenyIcon, PermissionHead, ToolCall } from "./permission.tsx";
import type { PermissionAsk } from "./permission.tsx";
import { PlanView } from "./plan.tsx";
import { answerLine, Folded, labelOf, QuestionHead, RULE, Waiting } from "./question.tsx";
import { reasonOf } from "../refusal.ts";
import { useArrival } from "../send.ts";
import type { Arrival } from "../send.ts";
import { ReviewView } from "./review.tsx";
import type { ClosedParts } from "./review.tsx";
import { Said } from "./update.tsx";

const nothing = () => {};

/** The archive box the boards draw on Archive and Unarchive: a lid over a box with a slot. */
function ArchiveIcon() {
	return (
		<svg aria-hidden width="16" height="16" viewBox="0 0 24 24" className="shrink-0">
			<rect
				x="3"
				y="4"
				width="18"
				height="5"
				rx="1.5"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
			/>
			<path
				d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/**
 * Archive, or Unarchive once the person has archived the ask, at the far right of a closed ask's
 * header, as DXI-0, E40-0 and EJ6-0 draw it; on a phone, its box alone. Once archived, the person is
 * back at the inbox's home (`PutAway`), as after a snooze; an unarchive leaves them on the ask. The
 * ask the call answers with is told to the card (`TellAsk`), so where it is still open it is drawn as
 * it now is, though archiving takes it out of Recent and out of everything the inbox's feeds hold.
 * Where the call fails, it says so beside the button.
 */
export function ArchiveButton({ ask }: { readonly ask: KnownAsk }) {
	const client = useClient();
	const tell = use(TellAsk);
	const home = use(PutAway);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const walled = useWallOver(ask) !== null;
	const archived = ask.archivedAt !== undefined;
	const move = archived ? "Unarchive" : "Archive";

	const toggle = async () => {
		setBusy(true);
		setFailed(null);

		const exit = await Effect.runPromiseExit(
			archived ? client.unarchive(ask) : client.archive(ask),
		);

		setBusy(false);

		if (Exit.isSuccess(exit)) {
			tell(exit.value);

			if (!archived) {
				home();
			}

			return;
		}

		setFailed(reasonOf(Cause.squash(exit.cause)));
	};

	// Nothing moves on a walled ask.
	if (walled) {
		return null;
	}

	return (
		<>
			{failed === null ? null : (
				<span
					role="alert"
					className="flex min-w-0 items-center gap-1.5 text-[14px] leading-5 text-kumo-default"
				>
					<WarningCircle aria-hidden size={16} className="shrink-0" />
					<span>
						It was not {archived ? "unarchived" : "archived"}. {failed}
					</span>
				</span>
			)}
			<button
				type="button"
				{...busyButton({ busy, disabled: false, onClick: () => void toggle() })}
				className="flex size-9 shrink-0 items-center justify-center gap-2 rounded-lg border border-(--loopback-header-edge,#ffffff26) bg-(--loopback-button,#ffffff0d) text-[15px] leading-[22px] font-medium text-(--loopback-header-button,#e4e4e7) transition-colors enabled:hover:bg-(--loopback-row-on,#ffffff17) aria-busy:cursor-not-allowed aria-busy:opacity-60 aria-busy:hover:bg-(--loopback-button,#ffffff0d) md:w-auto md:px-3"
			>
				<ArchiveIcon />
				<span className="max-md:sr-only">{move}</span>
			</button>
		</>
	);
}

/** What heads the person's own words where no agent will read them. */
const UNSENT = "What didn't go through";

/** A box of its own under the title. */
const NOTE_BOX =
	"flex flex-col gap-1.5 rounded-xl border border-(--loopback-rule,#ffffff14) bg-(--loopback-note,#ffffff0a) px-5 py-4 md:px-[22px] md:py-[18px]";

/**
 * Which reply closed the thread, where one of the person's may have been lost: said as the dock says it,
 * which a closed ask hasn't. What they wrote that didn't go through is under it, to be copied, as no box
 * holds it any more.
 */
function Arrived({ arrival: { failure, unsent } }: { readonly arrival: Arrival }) {
	const line = useRef<HTMLDivElement>(null);
	const said = [failure.title, failure.rest].filter(hasWords).join(" ");

	// The person stood at the choice they pressed, or in the dock, and either has gone. If the focus was
	// there, it is nowhere now, or on the thread as a whole, which says nothing.
	useEffect(() => {
		const thread = line.current?.closest("article") ?? null;
		line.current?.scrollIntoView({ block: "nearest" });

		const { activeElement } = document;

		if (activeElement === document.body || activeElement === thread) {
			focusHeading(thread);
		}
	}, [said]);

	return (
		<div className="mt-5 flex flex-col gap-3">
			<div ref={line} className="scroll-mt-[calc(4rem+env(safe-area-inset-top))] scroll-mb-4">
				<Banner
					role="alert"
					variant="secondary"
					icon={<CheckCircle />}
					className="text-kumo-default"
				>
					<p className="leading-snug font-medium">{said}</p>
				</Banner>
			</div>
			{unsent === undefined ? null : (
				<section aria-label={UNSENT} className={NOTE_BOX}>
					<h2 className="text-[15px] leading-[22px] font-semibold text-kumo-subtle">{UNSENT}</h2>
					<p className="text-[17px] leading-7 whitespace-pre-line text-(--loopback-body,#d4d4d8)">
						<Characters words={unsent} />
					</p>
				</section>
			)}
		</div>
	);
}

/** The box a close's reason sits in, under the title. */
const REASON_BOX = `mt-5 ${NOTE_BOX}`;

const REASON_WORDS = "text-[17px] text-kumo-strong [--prose-leading:28px]";

/**
 * Why the ask closed, under the title and before anything else: the agent's reason in its words, as
 * E40-0 draws "Claude Code's reason"; where the server closed it, the close's own line alone, with no
 * heading, as it words it.
 */
function Reason({
	ask,
	reason,
	server,
}: {
	readonly ask: KnownAsk;
	readonly reason: string;
	/** Whether the server closed it: its reason is then the close's own words, no agent's. */
	readonly server: boolean;
}) {
	const me = useMe();

	if (server) {
		return (
			<div className={REASON_BOX}>
				<Prose text={reason} className={REASON_WORDS} />
			</div>
		);
	}

	const label = `${asker(ask, me)}'s reason`;

	return (
		<section aria-label={label} className={REASON_BOX}>
			<h2 className="text-[15px] leading-[22px] font-semibold text-kumo-subtle">{label}</h2>
			<Prose text={reason} className={REASON_WORDS} />
		</section>
	);
}

/**
 * What the person last wrote on a closed ask, under a rule, beside their avatar, their name and when,
 * as DXI-0 shows the comment sent with its answers. Nothing where they wrote nothing.
 */
function LastWords({ ask, spaced = false }: { readonly ask: KnownAsk; readonly spaced?: boolean }) {
	const me = useMe();
	const now = useNow();
	const said = lastWords(ask);

	if (said === undefined) {
		return null;
	}

	return (
		<div className={`flex gap-3.5 pt-[22px] ${RULE} ${spaced ? "mt-6 md:mt-7" : ""}`}>
			<Avatar actor={said.who} me={me} large />
			<div className="flex min-w-0 flex-1 flex-col gap-1">
				<p className="flex flex-wrap items-baseline gap-x-2.5">
					<span className="text-[15px] leading-[22px] font-semibold text-kumo-strong">
						{said.who?.name ?? "You"}
					</span>
					<span className="text-[15px] leading-[22px] text-(--loopback-label,#8b8b93)">
						{stampLabel(said.at, new Date(now))}
					</span>
				</p>
				<p className="text-[17px] leading-7 whitespace-pre-line text-(--loopback-body,#d4d4d8)">
					<Characters words={said.words} />
				</p>
			</div>
		</div>
	);
}

/**
 * A closed question ask, as DXI-0 draws one answered: each question folded to the answer it closed
 * with, under its header, then the person's comment. One closed without an answer lists its
 * questions, where it has several, as they were asked.
 */
function ClosedQuestion({
	ask,
	actions,
	under,
}: {
	readonly ask: QuestionAsk;
	readonly actions: ReactNode;
	readonly under: ReactNode;
}) {
	const ending = endingOf(ask);

	const answers =
		ending?.by === "person" && ending.reply.outcome === "answered" ? ending.reply.answers : [];

	const byKey = new Map(answers.map((answer) => [answer.question, answer]));
	const { questions } = ask.prompt;
	// Its comments, all done, folded into the line that counts them, which opens them out.
	const notes = useCommenting(ask, { commenting: false, layout: THREAD_LAYOUT, closed: true });

	return (
		<CommentingLayer notes={notes}>
			<Frame>
				<QuestionHead ask={ask} notes={notes} actions={actions} under={under} />
				<CommentsSaid notes={notes} />
				{answers.length > 0 ? (
					<ol aria-label="Answers" className="flex flex-col pt-5">
						{questions.map((question, index) => {
							const key = questionKey(question, index);
							const answer = byKey.get(key);

							return answer === undefined ? (
								<Waiting key={key} number={index + 1} question={question} />
							) : (
								<Folded key={key} label={labelOf(question, index)} answer={answerLine(answer)} />
							);
						})}
					</ol>
				) : questions.length > 1 ? (
					<ol aria-label="Questions" className="flex flex-col pt-5 md:pt-7">
						{questions.map((question, index) => (
							<Waiting key={questionKey(question, index)} number={index + 1} question={question} />
						))}
					</ol>
				) : null}
				{notes.earlier}
				{notes.answered}
				{notes.closedComments === null ? null : <div className="pt-6">{notes.closedComments}</div>}
				<LastWords ask={ask} spaced={answers.length === 0} />
			</Frame>
		</CommentingLayer>
	);
}

/** A closed update, as it was read, its comments, all done, folded into the line that counts them. */
function ClosedUpdate({
	ask,
	actions,
	under,
}: {
	readonly ask: UpdateAsk;
	readonly actions: ReactNode;
	readonly under: ReactNode;
}) {
	const notes = useCommenting(ask, { commenting: false, layout: THREAD_LAYOUT, closed: true });

	return (
		<CommentingLayer notes={notes}>
			<Frame>
				<Said ask={ask} notes={notes} actions={actions} under={under} />
				<LastWords ask={ask} spaced />
			</Frame>
		</CommentingLayer>
	);
}

/**
 * How the person answered a permission prompt, under its call, as DXI-0 folds an answer: a green tick
 * by "Allowed", which is a success, and a grey barred circle by "Denied".
 */
function Decision({ allowed }: { readonly allowed: boolean }) {
	return (
		<div className="pt-5">
			<p className={`flex items-center gap-3 py-[18px] md:gap-4 ${RULE}`}>
				<span
					aria-hidden
					className={`flex size-7 shrink-0 items-center justify-center rounded-full ${
						allowed
							? "bg-(--loopback-done-tint,#5fd49a26) text-(--loopback-done,#5fd49a)"
							: "bg-(--loopback-note,#ffffff0a) text-kumo-subtle"
					}`}
				>
					{allowed ? (
						<svg width="16" height="16" viewBox="0 0 24 24">
							<path
								d="M5 12.5l4.5 4.5L19 7.5"
								fill="none"
								stroke="currentColor"
								strokeWidth="2.5"
								strokeLinecap="round"
								strokeLinejoin="round"
							/>
						</svg>
					) : (
						<DenyIcon />
					)}
				</span>
				<span className="text-[17px] leading-[26px] font-semibold text-kumo-default">
					{allowed ? "Allowed" : "Denied"}
				</span>
			</p>
		</div>
	);
}

/**
 * A closed permission prompt: its call as the open prompt drew it, then how the person answered it,
 * "Allowed" or "Denied", and the reason they gave, beside their avatar, name and time. One closed
 * without their answer, as when the terminal answered first, has its reason first, under the title,
 * as an agent's close has.
 */
function ClosedPermission({
	ask,
	actions,
	under,
}: {
	readonly ask: PermissionAsk;
	readonly actions: ReactNode;
	readonly under: ReactNode;
}) {
	const outcome = outcomeOf(ask);
	const decided = outcome === "Allowed" || outcome === "Denied";

	return (
		<Frame>
			<PermissionHead ask={ask} actions={actions} under={under} />
			<ToolCall ask={ask} />
			{decided ? <Decision allowed={outcome === "Allowed"} /> : null}
			<LastWords ask={ask} spaced={!decided} />
		</Frame>
	);
}

/**
 * A closed ask, as it ended, with no dock: the header says how and when it ended ("You answered at
 * 14:10", "Closed by Claude Code at 09:12", and "Archived" once archived), with Archive or Unarchive
 * at the far right. Where the agent closed it, its reason comes first, under the title (E40-0); then
 * the content as it closed:
 *
 * - a question's chosen answers, each under its question's header, and the person's comment, as
 *   DXI-0 draws them;
 * - a permission prompt's call, as its open view draws it, then "Allowed" or "Denied" and the
 *   person's reason; where the terminal answered it first, its reason first, as an agent's close;
 * - a review's or a plan's content, its comments, all done, folded into the line that counts them
 *   ("2 comments, both resolved"), which opens them out in full under what each is on, or on a phone
 *   in the sheet its "N comments" opens; where the agent closed it, under "The review when it
 *   closed", that line beside; a review of one diagram in diagram mode, drawing the source it
 *   closed with;
 * - an action's steps, and the person's done note or why they couldn't;
 * - an update as it was read.
 *
 * Each kind draws its content with its own view's parts.
 */
export function ClosedView({ ask }: { readonly ask: KnownAsk }) {
	// Nothing kept for a closed ask will be sent, as one opened from search or a link shows.
	useEffect(() => sweepDrafts([ask]), [ask]);
	const ending = endingOf(ask);

	const arrival = useArrival(ask);

	const why = ending?.by === "agent" ? ending.reason : undefined;

	const reason =
		why === undefined && arrival === undefined ? undefined : (
			<>
				{arrival === undefined ? null : <Arrived arrival={arrival} />}
				{ending?.by === "agent" && why !== undefined ? (
					<Reason ask={ask} reason={why} server={ending.server === true} />
				) : null}
			</>
		);

	const actions = <ArchiveButton ask={ask} />;

	switch (ask.kind) {
		case "question":
			return isPermission(ask) ? (
				<ClosedPermission ask={ask} actions={actions} under={reason} />
			) : (
				<ClosedQuestion ask={ask} actions={actions} under={reason} />
			);
		case "review": {
			const parts: Types.Mutable<ClosedParts> = { actions };

			if (reason !== undefined) {
				parts.reason = reason;
			}

			if (ending?.by === "agent") {
				parts.snapshot = isPlan(ask) ? "The plan when it closed" : "The review when it closed";
			}

			parts.after = <LastWords ask={ask} spaced />;

			if (isPlan(ask)) {
				return <PlanView ask={ask} onReplied={nothing} closed={parts} />;
			}

			return isDiagramReview(ask) ? (
				<DiagramReviewView ask={ask} onReplied={nothing} closed={parts} />
			) : (
				<ReviewView ask={ask} onReplied={nothing} closed={parts} />
			);
		}

		case "action":
			return (
				<Frame>
					<ActionHead ask={ask} actions={actions} under={reason} />
					{ask.prompt.steps === undefined ? null : <ClosedSteps steps={ask.prompt.steps} />}
					<LastWords ask={ask} spaced />
				</Frame>
			);
		case "update":
			return <ClosedUpdate ask={ask} actions={actions} under={reason} />;
	}
}
