import {
	type Actor,
	hasWords,
	type NoteNode,
	type NoteTurn,
	type ReviewAsk,
	type Spot,
} from "@loopbacktools/client";
import { createContext, type KeyboardEvent, type ReactNode, use, useState } from "react";
import { fit } from "../dock.tsx";
import { age, useNow } from "../hooks.ts";
import { AgentAvatar, Avatar, asker, isMe, personTone, useMe, useMyself } from "../people.tsx";
import { anchorWords } from "./anchor.ts";
import type { DraftNote, useReviewDraft } from "./draft.ts";

/** Where a review's comments sit: beside the card, in a column of their own, or under what each is on. */
export type ReviewLayout = "inline" | "side";

const LAYOUT_KEY = "loopback.review.layout";

/** Where a review's comments sit, as the person last left it in this browser: inline by default. */
export const useReviewLayout = (): readonly [ReviewLayout, (next: ReviewLayout) => void] => {
	const [layout, setLayout] = useState<ReviewLayout>(() => {
		try {
			return localStorage.getItem(LAYOUT_KEY) === "side" ? "side" : "inline";
		} catch {
			return "inline";
		}
	});
	const choose = (next: ReviewLayout) => {
		setLayout(next);
		try {
			localStorage.setItem(LAYOUT_KEY, next);
		} catch {
			// Remembered for this tab only.
		}
	};
	return [layout, choose] as const;
};

/** A choice of the layout switch: its icon and its word, filled while it is the one shown. */
function LayoutChoice({
	on,
	onClick,
	icon,
	children,
}: {
	readonly on: boolean;
	readonly onClick: () => void;
	readonly icon: ReactNode;
	readonly children: string;
}) {
	return (
		<button
			type="button"
			aria-pressed={on}
			onClick={onClick}
			className={`flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-[14px] leading-5 ${
				on
					? "bg-(--loopback-switch-on,var(--color-kumo-tint)) font-semibold text-kumo-strong"
					: "font-medium text-kumo-subtle hover:text-kumo-default"
			}`}
		>
			<svg aria-hidden width="14" height="14" viewBox="0 0 24 24" className="shrink-0">
				{icon}
			</svg>
			{children}
		</button>
	);
}

/** The card header's Side | Inline switch, as BGS-0 draws it. */
export function LayoutSwitch({
	layout,
	onChange,
}: {
	readonly layout: ReviewLayout;
	readonly onChange: (next: ReviewLayout) => void;
}) {
	return (
		<fieldset className="flex gap-0.5 rounded-[9px] bg-(--loopback-switch,var(--color-kumo-recessed)) p-[3px]">
			<legend className="sr-only">Comments</legend>
			<LayoutChoice
				on={layout === "side"}
				onClick={() => onChange("side")}
				icon={
					<>
						<rect
							x="3"
							y="4"
							width="18"
							height="16"
							rx="3"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
						/>
						<path d="M15 4v16" fill="none" stroke="currentColor" strokeWidth="2" />
					</>
				}
			>
				Side
			</LayoutChoice>
			<LayoutChoice
				on={layout === "inline"}
				onClick={() => onChange("inline")}
				icon={
					<>
						<path
							d="M4 5h16M4 19h16"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeLinecap="round"
						/>
						<rect
							x="7"
							y="9"
							width="13"
							height="6"
							rx="2"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
						/>
					</>
				}
			>
				Inline
			</LayoutChoice>
		</fieldset>
	);
}

/**
 * The draft comment being written in its composer, and its words before, to go back to on Cancel:
 * `null` for a new comment, which Cancel takes away.
 */
export interface Composing {
	readonly key: string;
	readonly was: string | null;
}

/** Which comment's composer is open, for its card to draw the composer in its place. */
export const ComposingContext = createContext<{
	readonly composing: Composing | null;
	readonly setComposing: (next: Composing | null) => void;
}>({ composing: null, setComposing: () => {} });

/** A comment's border and ground, as BGS-0 draws one. */
const CARD =
	"flex flex-col gap-2 rounded-xl border border-(--loopback-comment-edge,var(--color-kumo-hairline)) bg-(--loopback-comment,var(--color-kumo-elevated)) px-[18px] py-3.5";
/** What someone wrote on a comment. */
const WORDS =
	"text-[16px] leading-6 whitespace-pre-wrap text-(--loopback-comment-text,var(--text-color-kumo-default))";
/** A comment's quiet text: an age, its state, what it is on. */
const QUIET = "text-[14px] leading-5 text-(--loopback-label,var(--text-color-kumo-subtle))";
/** What a comment is on, in words, as A48-0 and B2F-0 set it. */
const ON = "text-[14px] leading-5 text-kumo-subtle";
/** A move on a comment, in words: Reply, Resolve, Edit, Delete. */
const MOVE =
	"flex h-7 items-center gap-1.5 rounded-md text-[14px] leading-5 font-medium text-kumo-subtle hover:text-kumo-default";

/** A comment's number on an image, in its author's colours: the pin's, beside what it is on. */
function PinNumber({ number, mine }: { readonly number: number; readonly mine: boolean }) {
	return (
		<span
			className={`flex size-6 shrink-0 items-center justify-center rounded-full text-[14px] leading-5 font-bold ${personTone(mine)}`}
		>
			{number}
		</span>
	);
}

/**
 * What a comment is on, above it where its place doesn't already say: a quote, lines, a region, a
 * moment, a node, set off by a rule on its left as A48-0 sets a quote; or, on an image, its pin's
 * number and the part it is on, as B2F-0 does.
 */
function AnchorLine({
	ask,
	on,
	number,
	mine,
}: {
	readonly ask: ReviewAsk;
	readonly on: DraftNote["on"];
	readonly number: number | undefined;
	readonly mine: boolean;
}) {
	const block = ask.prompt.content[on.block - 1];
	const words = anchorWords(block, on);
	if (number !== undefined) {
		return (
			<div className="flex items-center gap-2">
				<PinNumber number={number} mine={mine} />
				<span className={ON}>
					{words ?? (block?.type === "image" ? block.caption : undefined) ?? "On the image"}
				</span>
			</div>
		);
	}
	return words === undefined ? null : (
		<p className={`border-l-2 border-(--loopback-quote-edge,var(--color-kumo-line)) pl-2.5 ${ON}`}>
			{words}
		</p>
	);
}

/**
 * Who wrote a turn on a comment, and when, then the comment's state where it has one, kept together
 * as the line wraps, and what follows them on the line.
 */
function Byline({
	avatar,
	name,
	when,
	state,
	children,
}: {
	readonly avatar: ReactNode;
	readonly name: string;
	readonly when: string;
	readonly state?: string;
	readonly children?: ReactNode;
}) {
	return (
		<div className="flex min-h-7 flex-wrap items-center gap-x-2.5 gap-y-1">
			{avatar}
			<span className="text-[15px] leading-[22px] font-semibold text-kumo-strong">{name}</span>
			<span className={`flex items-center gap-2 whitespace-nowrap ${QUIET}`}>
				<span>{when}</span>
				{state === undefined ? null : (
					<>
						<span aria-hidden>·</span>
						<span>{state}</span>
					</>
				)}
			</span>
			{children}
		</div>
	);
}

/** A person as a comment names them: by their name where the deployment gave one, as BGS-0 does. */
const nameOf = (actor: Actor | undefined): string => actor?.name ?? "You";

/** One turn after a comment's first: a reply from the agent or the person, or that it was resolved. */
function Turn({
	ask,
	turn,
	now,
}: {
	readonly ask: ReviewAsk;
	readonly turn: NoteTurn;
	readonly now: number;
}) {
	const me = useMe();
	const agent = asker(ask, me);
	if (turn.author === "agent") {
		return turn.done ? (
			<p className={QUIET}>
				Resolved by {agent} · {age(turn.at, now)}
			</p>
		) : (
			<div className="flex flex-col gap-1.5 pt-1">
				<Byline avatar={<AgentAvatar />} name={agent} when={age(turn.at, now)} />
				<p className={WORDS}>{turn.reply}</p>
			</div>
		);
	}
	return (
		<>
			{hasWords(turn.text) ? (
				<div className="flex flex-col gap-1.5 pt-1">
					<Byline
						avatar={<Avatar actor={turn.by} me={me} />}
						name={nameOf(turn.by)}
						when={age(turn.at, now)}
					/>
					<p className={WORDS}>{turn.text}</p>
				</div>
			) : null}
			{turn.resolved ? (
				<p className={QUIET}>
					Resolved by {nameOf(turn.by)} · {age(turn.at, now)}
				</p>
			) : null}
		</>
	);
}

/** A comment's state, in words: whose move it is, or that it is done. */
const stateOf = (ask: ReviewAsk, note: NoteNode, me: string | undefined): string => {
	switch (note.state) {
		case "with_agent":
			return `With ${asker(ask, me)}`;
		case "with_person":
			return "With you";
		case "done":
			return "Done";
	}
};

/**
 * A box for what the person writes on a comment: the comment itself, at BGS-0's size, or a reply, at
 * B6C-0's. It grows with what is written, to eight lines.
 */
function CommentBox({
	label,
	value,
	onChange,
	onKeyDown,
	focus,
	reply = false,
}: {
	readonly label: string;
	readonly value: string;
	readonly onChange: (value: string) => void;
	readonly onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
	/** Whether it takes focus as it opens: when the person opened it to write in. */
	readonly focus: boolean;
	readonly reply?: boolean;
}) {
	return (
		<textarea
			ref={(element) => {
				if (element !== null) fit(element, 8 * 24 + 22);
			}}
			// It opens because the person asked to write in it.
			// oxlint-disable-next-line jsx-a11y/no-autofocus
			autoFocus={focus}
			aria-label={label}
			placeholder={label}
			value={value}
			rows={1}
			onChange={(event) => onChange(event.target.value)}
			{...(onKeyDown === undefined ? {} : { onKeyDown })}
			className={`block w-full resize-none rounded-lg border border-(--loopback-field-edge) bg-(--loopback-field) px-3 text-kumo-strong outline-none placeholder:text-(--loopback-placeholder,var(--text-color-kumo-placeholder)) focus:border-kumo-line ${
				reply
					? "min-h-10 py-[8px] text-[15px] leading-[22px]"
					: "min-h-[46px] py-2.5 text-[16px] leading-6"
			}`}
		/>
	);
}

/**
 * A comment being written, as BGS-0 draws one: its box, then Comment, which keeps it in the draft,
 * and Cancel. ⌘↵ in the box is Comment, not the dock's move, and Escape is Cancel.
 */
function Composer({
	ask,
	note,
	draft,
	number,
	placed,
}: {
	readonly ask: ReviewAsk;
	readonly note: DraftNote;
	readonly draft: ReturnType<typeof useReviewDraft>;
	readonly number: number | undefined;
	readonly placed: boolean;
}) {
	const { composing, setComposing } = use(ComposingContext);
	const ready = hasWords(note.text);
	const save = () => {
		if (ready) setComposing(null);
	};
	const cancel = () => {
		if (composing?.was == null) draft.drop(note.key);
		else draft.write(note.key, composing.was);
		setComposing(null);
	};
	return (
		<div
			data-note={note.key}
			className="flex flex-col gap-3 rounded-xl border border-(--loopback-composer-edge,var(--color-kumo-line)) bg-(--loopback-composer,var(--color-kumo-elevated)) p-3"
		>
			{placed ? null : <AnchorLine ask={ask} on={note.on} number={number} mine />}
			<CommentBox
				label="Comment"
				value={note.text}
				onChange={(text) => draft.write(note.key, text)}
				focus
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
						// The comment's own move, not the dock's.
						event.preventDefault();
						event.stopPropagation();
						save();
					} else if (event.key === "Escape") {
						event.preventDefault();
						cancel();
					}
				}}
			/>
			<div className="flex items-center gap-2">
				<button
					type="button"
					disabled={!ready}
					onClick={save}
					className="flex h-[34px] items-center rounded-lg bg-kumo-brand px-3.5 text-[14px] leading-5 font-semibold text-kumo-inverse enabled:hover:bg-kumo-brand-hover disabled:cursor-not-allowed disabled:opacity-35"
				>
					Comment
				</button>
				<button
					type="button"
					onClick={cancel}
					className="flex h-[34px] items-center rounded-lg px-2.5 text-[14px] leading-5 font-medium text-(--loopback-ghost) hover:bg-(--loopback-row-hover)"
				>
					Cancel
				</button>
			</div>
		</div>
	);
}

/** A comment of the person's own, not yet sent: what it is on, their words, and Edit and Delete. */
function DraftCard({
	ask,
	note,
	draft,
	number,
	placed,
}: {
	readonly ask: ReviewAsk;
	readonly note: DraftNote;
	readonly draft: ReturnType<typeof useReviewDraft>;
	readonly number: number | undefined;
	readonly placed: boolean;
}) {
	const { composing, setComposing } = use(ComposingContext);
	const myself = useMyself();
	if (composing?.key === note.key) {
		return <Composer ask={ask} note={note} draft={draft} number={number} placed={placed} />;
	}
	return (
		<div data-note={note.key} className={CARD}>
			{placed ? null : <AnchorLine ask={ask} on={note.on} number={number} mine />}
			<Byline avatar={<Avatar actor={myself} me={myself?.id} />} name={nameOf(myself)} when="Draft">
				<span className="flex-1" />
				<button
					type="button"
					className={MOVE}
					onClick={() => setComposing({ key: note.key, was: note.text })}
				>
					Edit
				</button>
				<button type="button" className={MOVE} onClick={() => draft.drop(note.key)}>
					Delete
				</button>
			</Byline>
			<p className={WORDS}>{note.text}</p>
		</div>
	);
}

/**
 * A comment sent on the review: what it is on, its author, when, whose move it is now, its words,
 * then each turn on it since. While the review is the person's to answer, they can Reply, and Resolve
 * once the agent has answered it; what they write goes with their verdict.
 */
function SentCard({
	ask,
	note,
	draft,
	number,
	placed,
}: {
	readonly ask: ReviewAsk;
	readonly note: NoteNode;
	readonly draft: ReturnType<typeof useReviewDraft>;
	readonly number: number | undefined;
	readonly placed: boolean;
}) {
	const me = useMe();
	const now = useNow();
	const [first, ...turns] = note.turns;
	const author = first?.author === "human" ? first.by : undefined;
	const live = ask.status === "awaiting_human";
	const reply = draft.draft.replies.find((each) => each.note === note.id);
	const [replying, setReplying] = useState(false);
	const writing = live && (replying || (reply !== undefined && reply.text !== ""));
	const resolved = reply?.resolved === true;
	return (
		<div data-note={note.id} className={CARD}>
			{placed ? null : (
				<AnchorLine ask={ask} on={note.on} number={number} mine={isMe(author, me)} />
			)}
			<Byline
				avatar={<Avatar actor={author} me={me} />}
				name={nameOf(author)}
				when={first === undefined ? "" : age(first.at, now)}
				state={stateOf(ask, note, me)}
			>
				<span className="flex-1" />
				{live ? (
					<span className="flex items-center gap-4">
						<button type="button" className={MOVE} onClick={() => setReplying(true)}>
							Reply
						</button>
						{note.state === "with_person" ? (
							<button
								type="button"
								aria-pressed={resolved}
								className={`${MOVE} ${resolved ? "text-kumo-strong" : ""}`}
								onClick={() => draft.resolve(note.id)}
							>
								{resolved ? (
									<svg aria-hidden width="14" height="14" viewBox="0 0 24 24">
										<path
											d="M5 12.5l4.5 4.5L19 7.5"
											fill="none"
											stroke="currentColor"
											strokeWidth="2.5"
											strokeLinecap="round"
											strokeLinejoin="round"
										/>
									</svg>
								) : null}
								Resolve
							</button>
						) : null}
					</span>
				) : null}
			</Byline>
			{first?.author === "human" && hasWords(first.text) ? (
				<p className={WORDS}>{first.text}</p>
			) : null}
			{turns.map((turn) => (
				<Turn key={`${turn.author}:${turn.at}`} ask={ask} turn={turn} now={now} />
			))}
			{writing ? (
				<div className="pt-1">
					<CommentBox
						label="Reply"
						value={reply?.text ?? ""}
						onChange={(text) => draft.reply(note.id, text)}
						focus={replying}
						reply
					/>
				</div>
			) : null}
		</div>
	);
}

/**
 * A comment on a review, as Inline draws it under what it is on: one sent, with its turns, Reply and
 * Resolve; or one of the person's own not yet sent, in its composer while they write it. `number` is
 * its pin's on an image. `placed` says its quote is underlined in the passage it is drawn under, so
 * the card needn't repeat what it is on.
 */
export function NoteCard({
	ask,
	note,
	draft,
	number,
	placed = false,
}: {
	readonly ask: ReviewAsk;
	readonly note: NoteNode | DraftNote;
	readonly draft: ReturnType<typeof useReviewDraft>;
	readonly number?: number;
	readonly placed?: boolean;
}) {
	return "key" in note ? (
		<DraftCard ask={ask} note={note} draft={draft} number={number} placed={placed} />
	) : (
		<SentCard ask={ask} note={note} draft={draft} number={number} placed={placed} />
	);
}

/** A comment's pin on an image, at its spot, numbered and in its author's colours, as B2F-0 pins them. */
export function Pin({
	number,
	mine,
	at,
}: {
	readonly number: number;
	readonly mine: boolean;
	readonly at: Spot;
}) {
	return (
		// Its number is the card's, which says what the comment is on.
		<span
			aria-hidden
			className={`pointer-events-none absolute flex size-[30px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 text-[14px] leading-5 font-bold shadow-[0_4px_10px_#00000040] ${personTone(
				mine,
			)} ${mine ? "border-(--loopback-pin-me-edge,#1c1d22)" : "border-(--loopback-pin-edge,#ffffff)"}`}
			style={{ left: `${at.x * 100}%`, top: `${at.y * 100}%` }}
		>
			{number}
		</span>
	);
}
