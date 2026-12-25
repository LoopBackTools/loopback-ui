import { Loader, Text } from "@cloudflare/kumo";
import {
	answersProblem,
	hasWords,
	plainText,
	questionKey,
	verdictProblem,
} from "@loopbacktools/client";
import type {
	Answered,
	Choice,
	Question,
	QuestionAnswer,
	QuestionAsk,
} from "@loopbacktools/client";
import { PaperPlaneRight } from "@phosphor-icons/react";
import { AsyncResult } from "effect/reactivity";
import { use, useEffect, useId, useRef, useState } from "react";
import type { ReactNode, Ref } from "react";
import type { Types } from "effect";
import { headline, lastChange } from "../asks.ts";
import { BODY, Prose } from "../content.tsx";
import { Marked } from "../hits.tsx";
import { FocusTaken, useInboxKeys, WalledContext } from "../context.tsx";
import {
	AskBackButton,
	DismissButton,
	Dock,
	DockButton,
	DockField,
	SeeOnlyLine,
	answersThis,
	askTheAgent,
	fit,
	useSendKey,
} from "../dock.tsx";
import { keptText, useDraft, useDraftKey, usePageDraft } from "../drafts.ts";
import { CardHeader, ChangedLine, CLOSED_HEADLINE, Frame, HEADLINE } from "../frame.tsx";
import { useWide } from "../hooks.ts";
import { ANSWERS } from "../presses.ts";
import { useMoves, useSharee } from "../people.tsx";
import { isJsonObject, isString } from "../guards.ts";
import { FIELD_NAMES } from "../review/anchor.ts";
import { CommentingLayer, CommentsSaid, dockAside, useCommenting } from "../review/commenting.tsx";
import type { Commenting } from "../review/commenting.tsx";
import { CommentsButton } from "../review/comments.tsx";
import { draftedOf } from "../review/draft.ts";
import { useUpload } from "../review/media.tsx";
import { THREAD_LAYOUT } from "../review/notes.tsx";
import { useDraftedReply } from "../review/reply.ts";
import { Thread } from "../thread.tsx";
import { useWaitingDock } from "../waiting-dock.tsx";
import { parseJson } from "../json.ts";
import type { Json, JsonObject } from "../json.ts";
import { busyButton } from "../busy.ts";
import { buttonTone } from "../tone.ts";

/** What the person has picked and written for one question, and not yet sent. */
export interface AnswerDraft {
	readonly selected: ReadonlyArray<string>;
	readonly text: string;
}

/** Every question's draft answer, by its `questionKey`. */
export type AnswerDrafts = Readonly<Record<string, AnswerDraft>>;

/** Which of several questions are folded, and the one the person opened, as kept for the page. */
interface Opened {
	readonly folded: ReadonlyArray<string>;
	readonly chosen: string | null;
}

/** What was kept of which questions were open; `null` where nothing was, or it reads as nothing. */
const keptOpened = (kept: Json): Opened | null => {
	if (!isJsonObject(kept) || !Array.isArray(kept.folded)) {
		return null;
	}

	return {
		folded: kept.folded.filter(isString),
		chosen: isString(kept.chosen) ? kept.chosen : null,
	};
};

const NO_ANSWERS: AnswerDrafts = {};
const NO_ANSWER: AnswerDraft = { selected: [], text: "" };

/** Draft answers as they were kept, read as leniently as another version of this page may have left them. */
const keptAnswers = (kept: Json) => {
	if (!isJsonObject(kept)) {
		return NO_ANSWERS;
	}

	return Object.fromEntries(
		Object.entries(kept).flatMap(([key, value]) => {
			if (!isJsonObject(value) && !Array.isArray(value)) {
				return [];
			}

			// What the answer kept, where it is an object: an array keeps neither.
			const { selected, text }: JsonObject = isJsonObject(value) ? value : {};

			// Each choice once, as the person sees it ticked and Loopback takes it.
			const draft: AnswerDraft = {
				selected: Array.isArray(selected) ? [...new Set(selected.filter(isString))] : [],
				text: isString(text) ? text : "",
			};

			return [[key, draft]];
		}),
	);
};

/** Two drafts of words as one, the first first, a blank line between where both have any. */
const joined = (first: string, second: string): string =>
	first === "" ? second : second === "" ? first : `${first}\n\n${second}`;

/** The drafts with one question's answer set, leaving out an answer with neither a pick nor words. */
const withAnswer = (drafts: AnswerDrafts, key: string, answer: AnswerDraft): AnswerDrafts => {
	const { [key]: _was, ...rest } = drafts;

	return answer.selected.length === 0 && answer.text === "" ? rest : { ...rest, [key]: answer };
};

/**
 * One question's answer as it would be sent: picks of choices it no longer offers dropped, and only
 * the first pick where it takes one. `null` with neither a pick nor words.
 */
const answerOf = (
	question: Question,
	key: string,
	draft: AnswerDraft | undefined,
): QuestionAnswer | null => {
	const offered = new Set((question.options ?? []).map((option) => option.label));
	const picked = (draft?.selected ?? []).filter((label) => offered.has(label));
	const selected = question.multiSelect === true ? picked : picked.slice(0, 1);
	const text = (draft?.text ?? "").trim();

	if (selected.length === 0 && text === "") {
		return null;
	}

	return text === "" ? { question: key, selected } : { question: key, selected, text };
};

/** Every question's answer as it would be sent: picks no longer offered dropped; a question with neither a pick nor words left out. */
export const answersOf = (
	questions: ReadonlyArray<Question>,
	drafts: AnswerDrafts,
): Array<QuestionAnswer> =>
	questions.flatMap((question, index) => {
		const key = questionKey(question, index);
		const answer = answerOf(question, key, drafts[key]);

		return answer === null ? [] : [answer];
	});

/** The choices the agent's latest change added, as `${questionKey}:${label}`, read from the newest AgentEntry whose `replaced.kind` is "question". */
export const newChoices = (ask: QuestionAsk): ReadonlySet<string> => {
	let before: ReadonlyArray<Question> | undefined;

	for (const entry of ask.thread.toReversed()) {
		if (entry.author === "agent" && entry.replaced?.kind === "question") {
			before = entry.replaced.prompt.questions;
			break;
		}
	}

	if (before === undefined) {
		return new Set();
	}

	const offered = new Map(
		before.map((question, index) => [
			questionKey(question, index),
			new Set((question.options ?? []).map((option) => option.label)),
		]),
	);

	return new Set(
		ask.prompt.questions.flatMap((question, index) => {
			const key = questionKey(question, index);

			return (question.options ?? [])
				.filter((option) => offered.get(key)?.has(option.label) !== true)
				.map((option) => `${key}:${option.label}`);
		}),
	);
};

/** What a question's answer reads as, folded: the choices picked, then the person's words. */
export const answerLine = (answer: QuestionAnswer | null): string =>
	answer === null
		? ""
		: [answer.selected.join(", "), answer.text ?? ""].filter(hasWords).join(". ");

/** A question too long to be a headline, set smaller so it stays easy to read. */
const LONG_QUESTION =
	"text-[20px] leading-7 font-semibold text-kumo-strong [--prose-leading:28px] md:text-[22px] md:leading-[30px] md:[--prose-leading:30px]";

/** The question open among several, under its label. */
const OPEN_QUESTION =
	"text-[21px] leading-7 font-bold tracking-[-0.02em] text-kumo-strong [--prose-leading:28px] md:text-[24px] md:leading-8 md:[--prose-leading:32px]";

/** A question's header, small and spaced, over its question or its answer. */
const LABEL =
	"text-[14px] leading-5 font-semibold tracking-[0.06em] text-(--loopback-label,var(--text-color-kumo-subtle)) uppercase";

/** A rule between questions. */
export const RULE = "border-t border-(--loopback-rule,var(--color-kumo-hairline))";

/** A question's label: its header, or its number. */
export const labelOf = (question: Question, index: number): string =>
	question.header ?? `Question ${index + 1}`;

/** A choice's picture, under its description. */
function ChoicePicture({ uploadId }: { readonly uploadId: string }) {
	const result = useUpload(uploadId);

	if (AsyncResult.isFailure(result)) {
		return <Text variant="error">This picture could not be loaded.</Text>;
	}

	if (!AsyncResult.isSuccess(result)) {
		return <Loader />;
	}

	return (
		<img
			src={result.value}
			alt=""
			// Inside its choice's row, a click whose hand moves a little picks the choice: never a drag
			// of the picture away.
			draggable={false}
			className="mt-2 max-h-48 max-w-full self-start rounded-md border border-(--loopback-edge,var(--color-kumo-line))"
		/>
	);
}

/** A choice's box, ticked or empty, where the question takes several. */
function Tick({ on }: { readonly on: boolean }) {
	return (
		<span aria-hidden className="flex size-7 shrink-0 items-center justify-center">
			{on ? (
				<span className="flex size-[22px] items-center justify-center rounded-md bg-kumo-brand text-kumo-inverse">
					<svg width="14" height="14" viewBox="0 0 24 24">
						<path
							d="M5 12.5l4.5 4.5L19 7.5"
							fill="none"
							stroke="currentColor"
							strokeWidth="3"
							strokeLinecap="round"
							strokeLinejoin="round"
						/>
					</svg>
				</span>
			) : (
				<span className="size-[22px] rounded-md border-[1.5px] border-(--loopback-check-edge,var(--color-kumo-line))" />
			)}
		</span>
	);
}

/**
 * One choice: on a wide screen its number, which its key picks, or a box to tick where the question
 * takes several; its label, tagged Recommended and New where they apply; what it means; and its
 * picture. The tags and the meaning describe it, so it is named by its number and label alone.
 */
function ChoiceRow({
	number,
	option,
	multi,
	on,
	recommended,
	fresh,
	disabled,
	loading,
	answers,
	onPick,
}: {
	readonly number: number;
	readonly option: Choice;
	readonly multi: boolean;
	readonly on: boolean;
	readonly recommended: boolean;
	readonly fresh: boolean;
	readonly disabled: boolean;
	readonly loading: boolean;
	/** Whether picking it sends the answer at once: a press on it that something new takes away is told (`Presses`). */
	readonly answers: boolean;
	readonly onPick: () => void;
}) {
	const id = useId();
	const wide = useWide();
	const numbered = wide && !multi;

	const described = [
		recommended ? `${id}-recommended` : null,
		fresh ? `${id}-new` : null,
		option.description === undefined ? null : `${id}-description`,
	].filter((part) => part !== null);

	return (
		// A question that takes several ticks its choices; one that takes one picks it, and says which.
		<button
			type="button"
			role={multi ? "checkbox" : undefined}
			aria-checked={multi ? on : undefined}
			aria-pressed={multi ? undefined : on}
			aria-labelledby={numbered ? `${id}-number ${id}-label` : `${id}-label`}
			aria-describedby={described.length === 0 ? undefined : described.join(" ")}
			{...(answers && { [ANSWERS]: "" })}
			{...busyButton({ busy: loading, disabled, onClick: onPick })}
			className={`flex w-full items-start gap-4 rounded-lg border px-4 py-3.5 text-left transition-colors enabled:cursor-pointer disabled:opacity-60 aria-busy:cursor-default aria-busy:opacity-60 md:px-5 md:py-4 ${
				on
					? "border-(--loopback-choice-on-edge,var(--color-kumo-brand)) bg-(--loopback-choice-on,var(--color-kumo-tint))"
					: "border-(--loopback-edge,var(--color-kumo-line)) bg-(--loopback-choice,var(--color-kumo-elevated)) enabled:hover:bg-(--loopback-row-hover)"
			}`}
		>
			{multi ? (
				<Tick on={on} />
			) : numbered ? (
				<span
					id={`${id}-number`}
					className="flex size-7 shrink-0 items-center justify-center rounded-md border border-(--loopback-number-edge,var(--color-kumo-line)) text-[15px] leading-5 font-semibold text-kumo-default tabular-nums"
				>
					{loading ? <Loader size="sm" /> : number}
				</span>
			) : null}
			<span className="flex min-w-0 flex-1 flex-col gap-0.5 pt-px">
				<span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
					<span
						id={`${id}-label`}
						className="text-[17px] leading-[26px] font-semibold text-kumo-default"
					>
						<Marked text={option.label} />
					</span>
					{recommended ? (
						<span
							id={`${id}-recommended`}
							className="flex h-6 items-center rounded-full border border-(--loopback-tag-edge,var(--color-kumo-line)) px-[9px] text-[14px] leading-5 font-medium text-(--loopback-ghost)"
						>
							Recommended
						</span>
					) : null}
					{fresh ? (
						<span
							id={`${id}-new`}
							className="flex h-6 items-center rounded-full bg-(--loopback-tag,var(--color-kumo-tint)) px-[9px] text-[14px] leading-5 font-semibold text-kumo-default"
						>
							New
						</span>
					) : null}
				</span>
				{option.description === undefined ? null : (
					<span id={`${id}-description`} className="text-[17px] leading-[26px] text-kumo-subtle">
						<Marked text={option.description} />
					</span>
				)}
				{option.image === undefined ? null : <ChoicePicture uploadId={option.image} />}
			</span>
			{loading && !numbered ? <Loader size="sm" /> : null}
		</button>
	);
}

/**
 * A question's own box for words, under its choices: an answer of the person's own, or a comment on
 * it. One that takes several choices asks for an answer of their own beside them.
 */
function OwnWords({
	value,
	onChange,
	disabled,
	multi,
}: {
	readonly value: string;
	readonly onChange: (value: string) => void;
	readonly disabled: boolean;
	readonly multi: boolean;
}) {
	return (
		<textarea
			// Fitted on every render, growing as it is written in, up to eight lines.
			ref={(element) => {
				if (element !== null) {
					fit(element, 8 * 26 + 28);
				}
			}}
			rows={1}
			aria-label="Your own words"
			placeholder={
				multi ? "Add your own answer, or a comment" : "Answer in your own words, or add a comment"
			}
			value={value}
			onChange={(event) => onChange(event.target.value)}
			disabled={disabled}
			className="block w-full min-w-0 resize-none rounded-lg border border-(--loopback-box-edge,var(--color-kumo-hairline)) bg-(--loopback-box,var(--color-kumo-base)) px-4 py-[13px] text-[17px] leading-[26px] text-kumo-default outline-none transition-colors placeholder:text-(--loopback-placeholder,var(--text-color-kumo-placeholder)) focus:border-kumo-line disabled:opacity-60 md:px-5"
		/>
	);
}

/**
 * A question's choices, then its own box for words, where it has one: one question the person
 * answers has none, as the dock's box is where its words go, and someone who can only ask back has
 * none.
 */
function Answers({
	question,
	questionKey: key,
	draft,
	fresh,
	busy,
	sending,
	sends,
	onPick,
	onWords,
	className,
}: {
	readonly question: Question;
	readonly questionKey: string;
	readonly draft: AnswerDraft;
	readonly fresh: ReadonlySet<string>;
	readonly busy: boolean;
	readonly sending: string | null;
	/** Whether picking a choice sends it at once: not where it takes several, or where more is asked. */
	readonly sends: boolean;
	readonly onPick: (label: string) => void;
	/**
	 * Its own box's words, as they change: `undefined` where its words are written in the dock's box,
	 * and where the person may not answer it, only ask back.
	 */
	readonly onWords: ((text: string) => void) | undefined;
	readonly className: string;
}) {
	if ((question.options ?? []).length === 0 && onWords === undefined) {
		return null;
	}

	return (
		<div className={`flex flex-col gap-2 ${className}`}>
			{(question.options ?? []).map((option, index) => (
				<ChoiceRow
					key={option.label}
					number={index + 1}
					option={option}
					multi={question.multiSelect === true}
					on={draft.selected.includes(option.label)}
					recommended={question.recommended === option.label}
					fresh={fresh.has(`${key}:${option.label}`)}
					disabled={busy}
					loading={sending === option.label}
					answers={sends}
					onPick={() => onPick(option.label)}
				/>
			))}
			{onWords === undefined ? null : (
				<OwnWords
					value={draft.text}
					onChange={onWords}
					disabled={busy}
					multi={question.multiSelect === true}
				/>
			)}
		</div>
	);
}

/** The round mark beside a question: its number, bright while it is open, quiet while it waits. */
function Step({ number, open }: { readonly number: number; readonly open: boolean }) {
	return (
		<span
			aria-hidden
			className={`flex size-7 shrink-0 items-center justify-center rounded-full border-[1.5px] text-[14px] leading-5 font-semibold ${
				open
					? "border-current text-kumo-default"
					: "border-(--loopback-step-edge,var(--color-kumo-line)) text-(--loopback-label,var(--text-color-kumo-subtle))"
			}`}
		>
			{number}
		</span>
	);
}

/**
 * A question folded to its answer, with the way back into it while the ask is open; once it is
 * closed, as DXI-0 lists the answers it closed with, with none.
 */
export function Folded({
	label,
	answer,
	changeId,
	onChange,
}: {
	readonly label: string;
	readonly answer: string;
	/** Its Change link's id, for focus to land on once every question is folded. */
	readonly changeId?: string;
	/** Opens it again: none once the ask is closed. */
	readonly onChange?: () => void;
}) {
	return (
		<li className={`flex items-center gap-3 py-[18px] md:gap-4 ${RULE}`}>
			<span
				aria-hidden
				className="flex size-7 shrink-0 items-center justify-center rounded-full bg-(--loopback-done)/15 text-(--loopback-done)"
			>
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
			</span>
			<div className="flex min-w-0 flex-1 flex-col gap-0.5">
				<span className={LABEL}>
					<Marked text={label} lit={false} />
				</span>
				<span className="text-[17px] leading-[26px] text-kumo-default">
					<Marked text={answer} lit={false} />
				</span>
			</div>
			{onChange === undefined ? null : (
				<button
					id={changeId}
					type="button"
					onClick={onChange}
					className={`h-9 shrink-0 rounded-lg px-2 text-[15px] leading-[22px] md:px-3 ${buttonTone.ghost}`}
				>
					Change
				</button>
			)}
		</li>
	);
}

/**
 * A question not yet open, by its header and its question. Answering opens it: a click, or when the
 * questions before it fold.
 */
export function Waiting({
	number,
	question,
	onOpen,
}: {
	readonly number: number;
	readonly question: Question;
	readonly onOpen?: () => void;
}) {
	const text = `${plainText(question.question)}${question.multiSelect === true ? " Pick any." : ""}`;

	const inside = (
		<>
			<Step number={number} open={false} />
			<span className="flex min-w-0 flex-1 flex-col gap-0.5">
				{question.header === undefined ? null : (
					<span className={LABEL}>
						<Marked text={question.header} lit={false} />
					</span>
				)}
				<span className="text-[17px] leading-[26px] text-kumo-subtle">
					<Marked text={text} />
				</span>
			</span>
		</>
	);

	return (
		<li className={`py-[18px] last:pb-0 ${RULE}`}>
			{onOpen === undefined ? (
				<div className="flex items-center gap-3 md:gap-4">{inside}</div>
			) : (
				<button
					type="button"
					aria-label={question.header === undefined ? text : `${question.header}: ${text}`}
					onClick={onOpen}
					className="flex w-full items-center gap-3 text-left md:gap-4"
				>
					{inside}
				</button>
			)}
		</li>
	);
}

/** The question open among several: its number, header and question, its choices and its box. */
function Open({
	number,
	question,
	headingId,
	itemRef,
	children,
}: {
	readonly number: number;
	readonly question: Question;
	/** Its heading's id, for focus to land on as the question opens. */
	readonly headingId: string;
	readonly itemRef: Ref<HTMLLIElement>;
	readonly children: ReactNode;
}) {
	return (
		<li ref={itemRef} className={`flex items-start gap-3 pt-5 pb-6 md:gap-4 ${RULE}`}>
			<Step number={number} open />
			<div className="flex min-w-0 flex-1 flex-col">
				{question.header === undefined ? null : (
					<span className={`pt-1 ${LABEL}`}>
						<Marked text={question.header} lit={false} />
					</span>
				)}
				{/* A question is markdown, and its paragraphs can't sit inside a heading element. */}
				<div
					id={headingId}
					role="heading"
					aria-level={2}
					tabIndex={-1}
					className="pt-1.5 outline-none"
				>
					<Prose text={question.question} className={OPEN_QUESTION} />
				</div>
				{question.multiSelect === true ? (
					<p className="pt-1 text-[15px] leading-[22px] text-(--loopback-label,var(--text-color-kumo-subtle))">
						Pick any
					</p>
				) : null}
				{children}
			</div>
		</li>
	);
}

/**
 * The top of a question ask's card: who asked, the question when there is one, what changed, the
 * context. A closed ask's has Archive at the right of who asked, and its agent's reason, where it
 * closed it, under the question (`under`). Its context is drawn through the layer of comments
 * (`notes`): where the person may comment, it takes one, and the comments on it sit under it, or in
 * their column; the Side | Inline switch is at the right of who asked once there is one.
 */
export function QuestionHead({
	ask,
	notes,
	actions,
	under,
}: {
	readonly ask: QuestionAsk;
	readonly notes: Commenting;
	readonly actions?: ReactNode;
	readonly under?: ReactNode;
}) {
	const { questions, context } = ask.prompt;
	const right = actions ?? notes.layoutSwitch;
	const [only] = questions;
	const title = questions.length === 1 && only !== undefined ? only.question : null;
	// Once closed, several questions are headed by their headers, listed, as DXI-0 titles them.
	const listed = title === null && ask.status === "closed";

	return (
		<header className="flex flex-col">
			<CardHeader ask={ask} {...(right === undefined ? {} : { actions: right })} />
			{listed ? (
				<h1 className={CLOSED_HEADLINE}>
					<Marked text={headline(ask)} />
				</h1>
			) : title === null ? (
				// Several questions have no headline of their own on the card: each is headed in turn.
				<h1 className="sr-only">{headline(ask)}</h1>
			) : (
				// A question is markdown, and its paragraphs can't sit inside an h1; the role gives it the
				// heading's place in the page's outline all the same.
				<div role="heading" aria-level={1}>
					<Prose
						text={title}
						className={
							title.length > 140
								? LONG_QUESTION
								: ask.status === "closed"
									? CLOSED_HEADLINE
									: HEADLINE
						}
					/>
				</div>
			)}
			{under}
			{context === undefined && lastChange(ask) === undefined ? null : (
				<div
					className={`flex flex-col gap-5 ${
						title === null && !listed ? "md:pt-[18px]" : "pt-3 md:pt-[18px]"
					}`}
				>
					<ChangedLine ask={ask} />
					{context === undefined
						? null
						: notes.part({ block: "context" }, FIELD_NAMES.context, (hooks) => (
								<Prose text={context} className={BODY} copyQuotes diagrams {...hooks} />
							))}
				</div>
			)}
		</header>
	);
}

/**
 * A question ask, answered in one card. One question is the card's headline, its choices under it,
 * and picking a single choice sends it. Several are numbered, one open at a time: each folds to its
 * answer once answered, on a pick where it takes one choice and otherwise on leaving it with a pick
 * or words, or on its Done, under its box once it has either, and Change opens it again. Each of several questions has its own box for words under
 * its choices, and the dock's box takes a comment on the answers, or a question back. One question
 * the person answers has no box of its own: the dock's box is where its words go, the answer in the
 * person's own words, or added to the choice they pick, and it asks a question back too; a draft kept
 * for it shows there. The questions' own boxes never stand in the dock's way: an empty one holds back
 * neither Send nor Ask back, typing in one leaves focus there and ⌘↵ making the dock's main move, and
 * no question's box ever takes the dock's words, written while the ask had one question included.
 * Ask back sends everything written, the dock's words and then each question's own under its name,
 * and lets those words go, so none is sent later as an answer; what is picked stays.
 * What the person picks and writes is kept in this browser until it is sent, and a new version of the
 * ask keeps it, less any pick of a choice the agent took away.
 */
export function QuestionView({
	ask,
	onReplied,
}: {
	readonly ask: QuestionAsk;
	readonly onReplied: () => void;
}) {
	if (ask.status === "awaiting_human") {
		return <Answering ask={ask} onReplied={onReplied} />;
	}

	return <Agents ask={ask} onReplied={onReplied} />;
}

/**
 * A question the agent is answering: what was asked, with Dismiss for the one whose agent has gone,
 * and the comments the person sent with their question back, under what each is on.
 */
function Agents({ ask, onReplied }: { readonly ask: QuestionAsk; readonly onReplied: () => void }) {
	const { questions } = ask.prompt;
	const dock = useWaitingDock(ask, onReplied);
	const notes = useCommenting(ask, { commenting: false, layout: THREAD_LAYOUT, closed: false });

	return (
		<CommentingLayer notes={notes}>
			<Frame dock={dock} {...notes.frame}>
				<QuestionHead ask={ask} notes={notes} />
				<CommentsSaid notes={notes} />
				{notes.earlier}
				{questions.length > 1 ? (
					<ol aria-label="Questions" className="flex flex-col pt-5 md:pt-7">
						{questions.map((question, index) => (
							<Waiting key={questionKey(question, index)} number={index + 1} question={question} />
						))}
					</ol>
				) : null}
				<Thread ask={ask} {...notes.thread} />
			</Frame>
		</CommentingLayer>
	);
}

function Answering({
	ask,
	onReplied,
}: {
	readonly ask: QuestionAsk;
	readonly onReplied: () => void;
}) {
	const { questions } = ask.prompt;
	const several = questions.length > 1;
	const keys = questions.map((question, index) => questionKey(question, index));
	const [kept, setDrafts] = useDraft(useDraftKey(ask, "answers"), keptAnswers, NO_ANSWERS);
	const [comment, setComment] = useDraft(useDraftKey(ask, "comment"), keptText, "");
	// Someone it is shared with answers only where its audience lets them decide, and never
	// dismisses it: their choices are then shown, not picked.
	const { askBack: mayAskBack, decide, dismiss: dismissable } = useMoves(ask);

	// They comment on the context only where they decide it. A permission prompt, which takes no
	// comment, never comes here: it has a view of its own, drawn without the layer.
	const notes = useCommenting(ask, {
		commenting: decide,
		layout: THREAD_LAYOUT,
		closed: false,
	});

	const sharee = useSharee(ask);
	// Nor while the ask is paused: what they picked and wrote before stays, shown, for when it carries on.
	const paused = use(WalledContext) !== null;
	const picks = decide && !paused;
	// One question the person answers has one box for words, the dock's: the key of the question its
	// words are, the answer in the person's own words, or added to a choice picked. What is written in
	// the dock's box is kept as its words whatever the ask holds, so a question added meanwhile never
	// takes them for its own box's answer: they stay in the dock's box. Words kept under the question's
	// own box from before, as several questions keep them, show in the dock's box ahead of its words,
	// so nothing written is lost and no second box competes for them.
	const boxKey = !several && decide ? keys[0] : undefined;
	const ownBefore = boxKey === undefined ? "" : (kept[boxKey]?.text ?? "");
	// What the dock's box holds: the one question's words, or a comment on the answers.
	const boxText = boxKey === undefined ? comment : joined(ownBefore, comment);

	const drafts =
		boxKey === undefined
			? kept
			: withAnswer(kept, boxKey, { ...(kept[boxKey] ?? NO_ANSWER), text: boxText });

	/** Keeps the drafts, one question's words left where they are kept: in the dock's box. */
	const keep = (next: AnswerDrafts) =>
		setDrafts(
			boxKey === undefined
				? next
				: withAnswer(next, boxKey, { ...(next[boxKey] ?? NO_ANSWER), text: ownBefore }),
		);

	/** Writes the dock's box: words kept under the question from before are in it now, so let go of. */
	const writeBox = (text: string) => {
		setComment(text);

		if (boxKey !== undefined && ownBefore !== "") {
			setDrafts(withAnswer(kept, boxKey, { ...(kept[boxKey] ?? NO_ANSWER), text: "" }));
		}
	};

	const fresh = newChoices(ask);
	const answers = answersOf(questions, drafts);
	const answered = new Set(answers.map((answer) => answer.question));
	// Whether the answers fit the questions, as Loopback holds a reply to them (`answersProblem`).
	const ready = answersProblem(questions, answers) === null;
	// The comment that goes with the answers: none where the dock's box is the question's own words.
	const words = boxKey === undefined ? comment.trim() : "";
	const commentBox = useRef<HTMLTextAreaElement | null>(null);

	// The words in several questions' own boxes, under their keys, each headed by its question's name.
	const own = questions.flatMap((question, index) => {
		const key = keys[index];
		const text = key === undefined ? "" : (kept[key]?.text.trim() ?? "");

		return boxKey !== undefined || !decide || key === undefined || text === ""
			? []
			: [{ key, said: `${question.header ?? `Question ${index + 1}`}: ${text}` }];
	});

	// What Ask back sends is everything written: the dock's box, then each question's own words, so
	// nothing is left behind as an answer, with what is drafted on the context.
	// Answers are checked against the questions as Loopback holds them, and every reply's comments
	// against what the ask shows.
	const reply = useDraftedReply<Answered>(
		{ ask, draft: notes.draft, onReplied },
		{
			box: commentBox,
			words: [boxText.trim(), ...own.map(({ said }) => said)].reduce(joined),
			problem: (made) =>
				(made.outcome === "answered" ? answersProblem(questions, made.answers) : null) ??
				verdictProblem(ask, ask.thread, made),
		},
	);

	const { sending, busy, error } = reply;
	const wide = useWide();
	const id = useId();

	/** The answers sent, with the dock's comment on them and what is drafted on the context. */
	const answeredWith = (answering: ReadonlyArray<QuestionAnswer>): Answered => {
		const { notes: made, replies } = draftedOf(notes.draft.draft);

		const body: Types.Mutable<Answered> = {
			outcome: "answered",
			version: ask.version,
			answers: answering,
		};

		if (words !== "") {
			body.comment = words;
		}

		if (made !== undefined) {
			body.notes = made;
		}

		if (replies !== undefined) {
			body.replies = replies;
		}

		return body;
	};

	const clear = () => {
		setDrafts(NO_ANSWERS);
		setComment("");
	};

	/** Sends answers that fit the questions; of any that don't, says why, as Loopback would refuse them. */
	const sendAnswers = async (key: string, answering: ReadonlyArray<QuestionAnswer>) => {
		if (await reply.send(() => answeredWith(answering), key)) {
			clear();
		}
	};

	const sendAll = () => sendAnswers("send", answers);

	const askBack = async () => {
		if (await reply.askBack()) {
			// The boxes are emptied of what went; what is picked stays.
			const went = boxKey !== undefined && ownBefore !== "" ? [boxKey] : own.map(({ key }) => key);

			if (went.length > 0) {
				setDrafts(
					went.reduce(
						(next, key) => withAnswer(next, key, { ...(next[key] ?? NO_ANSWER), text: "" }),
						kept,
					),
				);
				// One left with no answer is to be answered again, not folded as its first letter is typed.
				const bare = new Set(went.filter((key) => (kept[key]?.selected.length ?? 0) === 0));
				setFolded((was) => new Set([...was].filter((key) => !bare.has(key))));
			}

			setComment("");
		}
	};

	const dismiss = async () => {
		if (await reply.dismiss()) {
			clear();
		}
	};

	// Which of several questions are folded to their answers, and the one the person opened with
	// Change or a click; otherwise the first not folded is open. Kept for the page while the ask is
	// at this turn, so going to another ask and back finds the same question open.
	const [opened, keepOpened] = usePageDraft(ask, "open", keptOpened, null);

	const [folded, setFolded] = useState<ReadonlySet<string>>(
		() => new Set(opened?.folded ?? keys.filter((key) => answered.has(key))),
	);

	const [chosen, setChosen] = useState<string | null>(opened?.chosen ?? null);
	const openedNow = JSON.stringify({ folded: [...folded], chosen });

	useEffect(() => {
		if (several && openedNow !== JSON.stringify(opened)) {
			keepOpened(keptOpened(parseJson(openedNow)));
		}
	}, [several, openedNow, opened, keepOpened]);
	const isFolded = (key: string) => folded.has(key) && answered.has(key);

	const open = !several
		? (keys[0] ?? null)
		: chosen !== null && keys.includes(chosen) && !isFolded(chosen)
			? chosen
			: (keys.find((key) => !isFolded(key)) ?? null);

	// Where focus goes as questions fold and open. When a question folding or opening takes away the
	// element in the list that had focus, focus follows to the question then open, or, once every
	// question is folded, to the Change of the one that just folded. Focus on anything still there,
	// such as an earlier Change the person tabbed back to, or the dock's box, stays where they put it.
	const list = useRef<HTMLOListElement | null>(null);
	const follow = useRef<{ readonly key: string; readonly from: Element } | null>(null);

	const keepFocus = (key: string) => {
		const active = document.activeElement;

		if (active !== null && list.current?.contains(active) === true) {
			follow.current = { key, from: active };
		}
	};

	// No dependency list: it runs after every render, for the one that moved focus.
	useEffect(() => {
		if (follow.current === null) {
			return;
		}

		const { key, from } = follow.current;
		follow.current = null;

		if (from.isConnected) {
			return;
		}

		document
			.getElementById(
				open === null ? `${id}-change-${keys.indexOf(key)}` : `${id}-heading-${keys.indexOf(open)}`,
			)
			?.focus();
	}, undefined);

	const fold = (key: string) => {
		keepFocus(key);
		setFolded((was) => new Set(was).add(key));
		setChosen((was) => (was === key ? null : was));
	};

	/** Leaving the open question folds it to its answer, when it has one. */
	const leave = () => {
		if (several && open !== null && answered.has(open)) {
			fold(open);
		}
	};

	const reopen = (key: string) => {
		leave();
		keepFocus(key);
		setFolded((was) => new Set([...was].filter((each) => each !== key)));
		setChosen(key);
	};

	const goTo = (key: string) => {
		leave();
		keepFocus(key);
		setChosen(key);
	};

	const pick = (index: number, label: string) => {
		const question = questions[index];
		const key = keys[index];

		if (question === undefined || key === undefined) {
			return;
		}

		const draft = drafts[key] ?? NO_ANSWER;

		if (question.multiSelect === true) {
			const selected = draft.selected.includes(label)
				? draft.selected.filter((each) => each !== label)
				: [...draft.selected, label];

			keep(withAnswer(drafts, key, { ...draft, selected }));

			return;
		}

		const next = withAnswer(drafts, key, { ...draft, selected: [label] });
		keep(next);

		if (several) {
			fold(key);
		} else {
			void sendAnswers(label, answersOf(questions, next));
		}
	};

	const write = (key: string, text: string) =>
		keep(withAnswer(drafts, key, { ...(drafts[key] ?? NO_ANSWER), text }));

	// Leaving the open question: a click anywhere outside it, or focus moving outside it. A click on
	// something this card has just replaced, as a Change link or a picked choice is, was inside it.
	const openItem = useRef<HTMLLIElement | null>(null);
	// No dependency list: it runs after every render, to listen with its leave.
	useEffect(() => {
		if (!several) {
			return;
		}

		const outside = (event: Event) => {
			const item = openItem.current;
			const { target } = event;

			// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
			if (item === null || !(target instanceof Node) || !target.isConnected) {
				return;
			}

			if (!item.contains(target)) {
				leave();
			}
		};

		document.addEventListener("click", outside);
		document.addEventListener("focusin", outside);

		return () => {
			document.removeEventListener("click", outside);
			document.removeEventListener("focusin", outside);
		};
	}, undefined);

	// 1 to 6 pick a choice of the open question by the number it shows: on a wide screen, where the
	// question takes one choice, while no box for words has focus, and never while focus is where an
	// agent's change left it rather than where the person put it.
	const taken = use(FocusTaken);
	useInboxKeys((event) => {
		if (
			taken.current ||
			busy ||
			!picks ||
			event.metaKey ||
			event.ctrlKey ||
			event.altKey ||
			!/^[1-6]$/.test(event.key)
		) {
			return;
		}

		if (
			// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
			event.target instanceof Element &&
			event.target.closest("input, textarea, [contenteditable]")
		) {
			return;
		}

		const index = open === null ? -1 : keys.indexOf(open);
		const question = questions[index];

		if (!wide || question === undefined || question.multiSelect === true) {
			return;
		}

		const option = question.options?.[Number(event.key) - 1];

		if (option === undefined) {
			return;
		}

		event.preventDefault();

		// A key held down is one press: as it repeats it picks nothing, here or in the question that opened.
		if (!event.repeat) {
			pick(index, option.label);
		}
	});
	useSendKey(
		decide
			? ready
				? () => void sendAll()
				: null
			: sharee?.canAsk === true
				? () => void askBack()
				: null,
		busy,
	);

	const [only] = questions;

	const hint = !decide
		? sharee?.canAsk === true
			? answersThis(sharee.owner)
			: null
		: several
			? `${answers.length} of ${questions.length} answered`
			: only !== undefined && only.multiSelect !== true && (only.options?.length ?? 0) > 0
				? "Picking a choice sends it, with any comment you've written"
				: null;

	// What goes with the answers, counted after the hint ("0 of 3 answered · 1 comment"); on a phone,
	// where the comments are only in their sheet, the count opens it, after the hint as on a wide
	// screen ("0 of 3 answered · 1 comment ›").
	const counted = dockAside({ ...notes.dock, count: reply.count });

	const aside = !decide ? (
		hint
	) : counted.comments !== undefined ? (
		hint === null ? null : (
			<span>
				{hint} ·{" "}
				<CommentsButton inline count={notes.dock.comments} onClick={notes.dock.onComments} />
			</span>
		)
	) : isString(counted.aside) ? (
		hint === null ? (
			counted.aside
		) : (
			`${String(hint)} · ${counted.aside}`
		)
	) : (
		hint
	);

	const answersFor = (index: number, className: string) => {
		const question = questions[index];
		const key = keys[index];

		return question === undefined || key === undefined ? null : (
			<Answers
				question={question}
				questionKey={key}
				draft={drafts[key] ?? NO_ANSWER}
				fresh={fresh}
				busy={busy || !picks}
				sending={sending}
				sends={!several && question.multiSelect !== true}
				onPick={(label) => pick(index, label)}
				onWords={decide && boxKey === undefined ? (text) => write(key, text) : undefined}
				className={className}
			/>
		);
	};

	return (
		<CommentingLayer notes={notes}>
			<Frame
				{...notes.frame}
				dock={
					sharee !== null && !sharee.canAsk ? (
						<SeeOnlyLine owner={sharee.owner} />
					) : (
						<Dock
							phone={!wide}
							error={error}
							aside={aside}
							{...(counted.comments === undefined ? {} : { comments: counted.comments })}
							field={
								<DockField
									ref={commentBox}
									label={boxKey === undefined ? "Comment" : "Your answer"}
									placeholder={
										sharee !== null
											? askTheAgent(sharee.owner)
											: boxKey === undefined
												? "Add a comment, or ask a question back"
												: only?.multiSelect === true
													? "Add your own answer, or ask a question back"
													: "Answer in your own words, or ask a question back"
									}
									value={boxText}
									onChange={writeBox}
									disabled={busy}
								/>
							}
						>
							{decide ? (
								<DockButton
									tone="primary"
									icon={<PaperPlaneRight size={16} />}
									keys
									loading={sending === "send"}
									disabled={busy || !ready}
									onClick={() => void sendAll()}
								>
									Send
								</DockButton>
							) : null}
							<AskBackButton
								main={sharee?.canAsk === true}
								loading={sending === "ask"}
								disabled={busy || !mayAskBack}
								onClick={() => void askBack()}
							/>
							{dismissable ? (
								<DismissButton
									loading={sending === "dismiss"}
									disabled={busy}
									onClick={() => void dismiss()}
								/>
							) : null}
						</Dock>
					)
				}
			>
				<QuestionHead ask={ask} notes={notes} />
				<CommentsSaid notes={notes} />
				{notes.earlier}
				<Thread ask={ask} {...notes.thread} />
				<div data-answer="">
					{several ? (
						<ol ref={list} aria-label="Questions" className="flex flex-col pt-5 md:pt-7">
							{questions.map((question, index) => {
								const key = keys[index] ?? String(index + 1);

								if (isFolded(key)) {
									return (
										<Folded
											key={key}
											label={labelOf(question, index)}
											answer={answerLine(answerOf(question, key, drafts[key]))}
											changeId={`${id}-change-${index}`}
											onChange={() => reopen(key)}
										/>
									);
								}

								if (key !== open) {
									return (
										<Waiting
											key={key}
											number={index + 1}
											question={question}
											onOpen={() => goTo(key)}
										/>
									);
								}

								return (
									<Open
										key={key}
										number={index + 1}
										question={question}
										headingId={`${id}-heading-${index}`}
										itemRef={openItem}
									>
										{answersFor(index, "pt-4 md:pt-5")}
										{decide && answered.has(key) ? (
											<div className="flex justify-end pt-3">
												<button
													type="button"
													onClick={() => fold(key)}
													className={`flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-[15px] leading-[22px] ${buttonTone.secondary}`}
												>
													<svg aria-hidden width="16" height="16" viewBox="0 0 24 24">
														<path
															d="M5 12.5l4.5 4.5L19 7.5"
															fill="none"
															stroke="currentColor"
															strokeWidth="2.5"
															strokeLinecap="round"
															strokeLinejoin="round"
														/>
													</svg>
													Done
												</button>
											</div>
										) : null}
									</Open>
								);
							})}
						</ol>
					) : (
						answersFor(0, "pt-6 md:pt-8")
					)}
				</div>
			</Frame>
		</CommentingLayer>
	);
}
