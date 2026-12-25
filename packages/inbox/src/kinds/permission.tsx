import { ALLOW, DENY, questionKey, toolCallParts } from "@loopbacktools/client";
import type {
	PermissionRequest,
	QuestionAsk,
	ReplyBody,
	ToolCallParts,
} from "@loopbacktools/client";
import type { Types } from "effect";
import { useId, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { headline } from "../asks.ts";
import { DiffBlock } from "../diff-view.tsx";
import {
	AskBackButton,
	DismissButton,
	Dock,
	DockButton,
	DockField,
	DockRow,
	SeeOnlyLine,
	answersThis,
	askTheAgent,
	useHeld,
	useSendKey,
} from "../dock.tsx";
import { keptText, useDraft, useDraftKey } from "../drafts.ts";
import { isString } from "../guards.ts";
import { CardHeader, CLOSED_TITLE, Frame, TITLE } from "../frame.tsx";
import { Marked } from "../hits.tsx";
import { useWide } from "../hooks.ts";
import { AgentWords, useMoves, useSharee } from "../people.tsx";
import { CodeLines } from "../review/code.tsx";
import { replaceDiff } from "../review/lines.ts";
import { useColouredWhole } from "../review/paint.ts";
import { languageOfPath } from "../review/syntax.ts";
import { OURS } from "../sight.ts";
import { useSend } from "../send.ts";
import { Thread } from "../thread.tsx";
import { useWaitingDock } from "../waiting-dock.tsx";
import { Characters, holdsUnseen, Warning } from "../unseen.tsx";

/** A permission prompt: a question carrying the tool call it is about (`isPermission`). */
export type PermissionAsk = QuestionAsk & { readonly permission: PermissionRequest };

/** One field of a tool call's input, as a row shows it: a string as it is; anything else as compact JSON. */
interface InputRow {
	readonly key: string;
	readonly value: string;
}

/**
 * The fields of a tool call the contract leaves to the rest (`toolCallParts`), as rows, in the
 * input's order, so nothing the person's Allow covers goes unseen.
 */
const rowsOf = (rest: ToolCallParts["rest"]): ReadonlyArray<InputRow> =>
	Object.entries(rest).map(([key, value]) => ({
		key,
		value: isString(value) ? value : JSON.stringify(value),
	}));

/**
 * A file's path as the card names it: from the folder the session works in, that folder's name
 * first, as DLN-0 names billing-api/src/webhooks/retry.ts; whole where it is outside that folder.
 */
export const pathShown = (file: string, cwd: string): string => {
	const base = cwd.replace(/[\\/]+$/, "");

	if (base === "" || !file.startsWith(`${base}/`)) {
		return file;
	}

	const folder = base.split(/[\\/]+/).findLast((part) => part !== "") ?? base;

	return `${folder}/${file.slice(base.length + 1)}`;
};

/** A title longer than this many characters runs past two lines at a headline's size, so it is set smaller. */
const LONG_TITLE = 80;

/** A long title: at a size a command reads at. */
const LONG =
	"text-[19px] leading-[27px] font-semibold tracking-[-0.01em] text-kumo-strong md:text-[22px] md:leading-[31px]";

/** A part's name over it, as DG8-0 labels Command, "Why, in Claude Code's words" and Other input. */
const LABEL = "text-[15px] leading-[22px] font-semibold text-kumo-subtle";

/**
 * What a call runs or fetches, or input shown whole, in a box on the figure's ground, as DG8-0 boxes
 * the command: 17/26 on a wide screen, with the command's prompt beside it, and 16/24 on a phone,
 * with none (DV1-0). Its lines are kept, a line too long for the box wraps, and each character that
 * draws nothing shows as its code point (`Characters`). A command is in a shell's colours.
 */
function Boxed({
	prompt = false,
	language,
	children,
}: {
	readonly prompt?: boolean;
	/** The language it is in: a shell's, for a command. */
	readonly language?: string;
	readonly children: string;
}) {
	const words = useRef<HTMLElement>(null);
	useColouredWhole(words, children, language);

	return (
		<div className="flex items-start gap-2.5 rounded-[10px] border border-(--loopback-field-edge,#ffffff1a) bg-(--loopback-figure,#0f1013) px-3.5 py-3 md:gap-3 md:px-4 md:py-3.5">
			{prompt ? (
				<span
					aria-hidden
					className="flex h-[26px] shrink-0 items-center text-kumo-subtle max-md:hidden"
				>
					<svg width="16" height="16" viewBox="0 0 24 24">
						<path
							d="m5 8 4 4-4 4M12 17h7"
							fill="none"
							stroke="currentColor"
							strokeWidth="2.2"
							strokeLinecap="round"
							strokeLinejoin="round"
						/>
					</svg>
				</span>
			) : null}
			<code
				ref={words}
				className="loopback-code min-w-0 flex-1 text-[16px] leading-6 font-medium whitespace-pre-wrap text-kumo-strong md:text-[17px] md:leading-[26px]"
			>
				<Characters words={children} />
			</code>
		</div>
	);
}

/**
 * A part of the call under its name, and anything beside the name, as DLN-0 sets a file's path, each
 * of its characters that draws nothing as its code point.
 */
function Part({
	label,
	beside,
	gap = "gap-2",
	children,
}: {
	readonly label: string;
	readonly beside?: string;
	/** Between the name and the part: 8, or 6 under "Why, in Claude Code's words". */
	readonly gap?: string;
	readonly children: ReactNode;
}) {
	const id = useId();

	return (
		<section aria-labelledby={id} className={`flex flex-col ${gap}`}>
			<h2 className="flex flex-wrap items-center gap-x-2.5">
				<span id={id} className={LABEL}>
					{label}
				</span>
				{beside === undefined ? null : (
					<span className="text-[15px] leading-[22px] text-(--loopback-label,#8b8b93)">
						<Characters words={beside} />
					</span>
				)}
			</h2>
			{children}
		</section>
	);
}

/**
 * The fields of the input drawn as key and value rows, as DG8-0 does, in a box, each under a faint
 * rule, the key in a 240-wide column; on a phone each a line of the key and its value (DV1-0). Each
 * character of either that draws nothing shows as its code point.
 */
function Rows({
	label,
	rows,
	phone,
}: {
	readonly label: string;
	readonly rows: ReadonlyArray<InputRow>;
	readonly phone: boolean;
}) {
	return (
		<Part label={label}>
			{phone ? (
				<dl className="flex flex-col gap-1 rounded-[10px] border border-(--loopback-rule,#ffffff14) px-3.5 py-2.5 text-[15px] leading-[22px] text-(--loopback-comment-text,#e4e4e7)">
					{rows.map((row) => (
						// An object's keys are its own: no two fields share one.
						<div key={row.key}>
							<dt className="inline text-kumo-subtle">
								<Characters words={row.key} />
							</dt>{" "}
							<dd className="inline whitespace-pre-wrap">
								<Characters words={row.value} />
							</dd>
						</div>
					))}
				</dl>
			) : (
				<dl className="flex flex-col overflow-clip rounded-[10px] border border-(--loopback-rule,#ffffff14) text-[15px] leading-[22px]">
					{rows.map((row) => (
						<div
							key={row.key}
							className="flex border-b border-(--loopback-row-rule,#ffffff0f) px-4 py-2.5 last:border-b-0"
						>
							<dt className="w-60 shrink-0 pr-4 text-kumo-subtle">
								<Characters words={row.key} />
							</dt>
							<dd className="min-w-0 flex-1 whitespace-pre-wrap text-(--loopback-comment-text,#e4e4e7)">
								<Characters words={row.value} />
							</dd>
						</div>
					))}
				</dl>
			)}
		</Part>
	);
}

/** That Claude Code is asking in the terminal too, beside a terminal, as DG8-0 ends the card. */
function TerminalToo() {
	return (
		<p className="flex items-start gap-2.5 pt-1 text-[15px] leading-[22px] text-(--loopback-label,#8b8b93)">
			<span aria-hidden className="flex h-[22px] shrink-0 items-center">
				<svg width="16" height="16" viewBox="0 0 24 24">
					<rect
						x="3"
						y="4"
						width="18"
						height="16"
						rx="3"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.8"
					/>
					<path
						d="m7 10 3 2-3 2M12 15h5"
						fill="none"
						stroke="currentColor"
						strokeWidth="1.8"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
			</span>
			Claude Code is asking in your terminal too. Whichever you answer first counts.
		</p>
	);
}

/**
 * The tool call a permission prompt is about, whole, as the open prompt draws it and a closed one
 * keeps it: a command and why, in Claude Code's words (DG8-0); an edit as its diff, under the file it
 * changes (DLN-0); a Write's file, every line of it; a fetch's URL; input that isn't a JSON object, as
 * it came; then every other field as a row ("Other input", or "Input" where nothing is drawn on its
 * own, as for a tool this page doesn't know). Everything wraps; nothing is cut. Each character that
 * draws nothing shows as its code point, and where any part holds one, plan Raw's warning is above
 * the call. `terminal` ends it with the line that the terminal is asking too.
 */
export function ToolCall({
	ask,
	terminal = false,
}: {
	readonly ask: PermissionAsk;
	readonly terminal?: boolean;
}) {
	const phone = !useWide();
	const { permission } = ask;
	const parts = useMemo(() => toolCallParts(permission), [permission]);
	const { command, description: why, file, before, after, content, url, whole } = parts;
	const rows = useMemo(() => rowsOf(parts.rest), [parts]);
	const path = file === undefined ? undefined : pathShown(file, permission.cwd);
	const edit = file !== undefined && (before !== undefined || after !== undefined);

	const diff = useMemo(
		() => (edit ? replaceDiff(before ?? "", after ?? "", file) : ""),
		[edit, before, after, file],
	);

	const drawn = command !== undefined || file !== undefined || url !== undefined;

	// Whether any part drawn holds a character that draws nothing: read once for the call, not for
	// each key the person types beside it, as a Write's file can be thousands of lines.
	const unseen = useMemo(
		() =>
			holdsUnseen([
				command,
				why,
				path,
				before,
				after,
				content,
				url,
				whole,
				...rows.flatMap((row) => [row.key, row.value]),
			]),
		[command, why, path, before, after, content, url, whole, rows],
	);

	return (
		<div className="flex flex-col gap-4 pt-[18px] [overflow-wrap:anywhere] md:gap-5 md:pt-6">
			{unseen ? (
				<Warning>
					{"This request has characters that don't show. Each is marked below by its code point."}
				</Warning>
			) : null}
			{command === undefined ? null : (
				<Part label="Command">
					<Boxed prompt language="bash">
						{command}
					</Boxed>
				</Part>
			)}
			{why === undefined ? null : (
				<Part label="Why, in Claude Code's words" gap="gap-1.5">
					<p className="text-[16px] leading-[25px] whitespace-pre-wrap text-(--loopback-body,#d4d4d8) md:text-[17px] md:leading-7">
						<Characters words={why} />
					</p>
				</Part>
			)}
			{path === undefined ? null : edit ? (
				<Part label="Change" beside={path}>
					<DiffBlock block={{ type: "diff", diff }} edit />
				</Part>
			) : content === undefined ? null : (
				<Part label="Content" beside={path}>
					<CodeLines code={content} language={languageOfPath(file)} />
				</Part>
			)}
			{path === undefined || edit || content !== undefined ? null : (
				<Part label="File">
					<Boxed>{path}</Boxed>
				</Part>
			)}
			{url === undefined ? null : (
				<Part label="URL">
					<Boxed>{url}</Boxed>
				</Part>
			)}
			{whole === undefined ? null : (
				<Part label="Input">
					<Boxed>{whole}</Boxed>
				</Part>
			)}
			{rows.length === 0 ? null : (
				<Rows label={drawn ? "Other input" : "Input"} rows={rows} phone={phone} />
			)}
			{terminal ? <TerminalToo /> : null}
		</div>
	);
}

/**
 * The top of a permission prompt's card: who asked, "asked for permission", and whose move it is,
 * then the question as the server worded it, plain, never read as markdown, as a command's stars
 * and backticks are its own, each character that draws nothing as its code point, and under it what
 * the agent says the call is for, marked as theirs (`AgentWords`). A closed prompt's
 * has Archive at the right of who asked, and its reason, where it closed without the person's reply,
 * under the title (`under`).
 */
export function PermissionHead({
	ask,
	actions,
	under,
}: {
	readonly ask: PermissionAsk;
	readonly actions?: ReactNode;
	readonly under?: ReactNode;
}) {
	const question = ask.prompt.questions[0]?.question ?? headline(ask);
	const { command } = useMemo(() => toolCallParts(ask.permission), [ask.permission]);
	const long = question.length > LONG_TITLE;
	// Only a title that is the command and nothing more is cut to three lines, as the command stands
	// whole in Command below; so a yes needn't wait for the title too. Any other is drawn whole.
	const cut = long && command !== undefined && question === `Run "${command}"?`;

	return (
		<header className="flex flex-col">
			<CardHeader ask={ask} {...(actions === undefined ? {} : { actions })} />
			<h1
				{...(cut ? { [OURS]: "" } : {})}
				className={`${cut ? "line-clamp-3" : ""} ${long ? LONG : ask.status === "closed" ? CLOSED_TITLE : TITLE} whitespace-pre-wrap [overflow-wrap:anywhere]`}
			>
				<Marked text={question} />
			</h1>
			<AgentWords
				ask={ask}
				className="mt-2 text-[16px] leading-[25px] text-kumo-subtle [overflow-wrap:anywhere] md:text-[17px] md:leading-7"
			/>
			{under}
		</header>
	);
}

/** Allow's tick, as DG8-0 draws it. */
function AllowIcon() {
	return (
		<svg width="16" height="16" viewBox="0 0 24 24">
			<path
				d="m5 12.5 4.5 4.5L19 7.5"
				fill="none"
				stroke="currentColor"
				strokeWidth="2.25"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/** Deny's barred circle, as DG8-0 draws it. */
export function DenyIcon() {
	return (
		<svg width="16" height="16" viewBox="0 0 24 24">
			<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="2" />
			<path d="M6 18 18 6" fill="none" stroke="currentColor" strokeWidth="2" />
		</svg>
	);
}

/**
 * Claude Code's permission prompt, answered from the inbox, as the permission prompt boards draw it:
 * the whole tool call (`ToolCall`), then, while it is the person's move, the dock. Allow is the main
 * move, with ⌘↵; once the box has words, Deny is, and carries them as the deny's message, and Allow,
 * which can't carry them, says so rather than drop them. Ask back and Dismiss are as on every ask.
 * Someone the prompt is shared with may only see it, as a hook's ask is only its owner's to answer:
 * no move is theirs, and their dock is one line saying who can answer (`SeeOnlyLine`). A closed prompt is
 * `ClosedView`'s.
 */
export function PermissionView({
	ask,
	onReplied,
}: {
	readonly ask: PermissionAsk;
	readonly onReplied: () => void;
}) {
	if (ask.status === "awaiting_human") {
		return <Answering ask={ask} onReplied={onReplied} />;
	}

	return <Settled ask={ask} onReplied={onReplied} />;
}

/**
 * A prompt that is the agent's move, after the person asked back: the call, and what each said, with
 * no dock until the agent answers. The terminal still asks meanwhile.
 */
function Settled({
	ask,
	onReplied,
}: {
	readonly ask: PermissionAsk;
	readonly onReplied: () => void;
}) {
	const wide = useWide();
	const { decide } = useMoves(ask);
	const dock = useWaitingDock(ask, onReplied);

	return (
		<Frame dock={dock}>
			<PermissionHead ask={ask} />
			<ToolCall ask={ask} terminal={wide && decide} />
			<Thread ask={ask} />
		</Frame>
	);
}

function Answering({
	ask,
	onReplied,
}: {
	readonly ask: PermissionAsk;
	readonly onReplied: () => void;
}) {
	const [words, setWords] = useDraft(useDraftKey(ask, "comment"), keptText, "");
	// What Allow refuses is said for as long as the words it refused are in the box.
	const { sending, error, send, refuse } = useSend(ask, onReplied, words);
	const busy = sending !== null;
	const { askBack: mayAskBack, decide, dismiss: dismissable } = useMoves(ask);
	const sharee = useSharee(ask);
	const wide = useWide();
	const box = useRef<HTMLTextAreaElement | null>(null);
	const said = words.trim();
	const denying = said !== "";
	const [question] = ask.prompt.questions;
	const key = question === undefined ? "1" : questionKey(question, 0);

	const answer = (choice: string, comment: string): ReplyBody => {
		const body: Types.Mutable<Extract<ReplyBody, { readonly outcome: "answered" }>> = {
			outcome: "answered",
			version: ask.version,
			answers: [{ question: key, selected: [choice] }],
		};

		if (comment !== "") {
			body.comment = comment;
		}

		return body;
	};

	const reply = async (move: string, body: ReplyBody) => {
		if (await send(move, body)) {
			setWords("");
		}
	};

	// An allow carries no message to Claude Code, so it won't go while the box has words it would
	// drop: they go with Deny or Ask back.
	const allow = () => {
		if (said !== "") {
			refuse("Your words go with Deny or Ask back.");

			return;
		}

		void reply("allow", answer(ALLOW, ""));
	};

	const deny = () => void reply("deny", answer(DENY, said));

	const askBack = () => {
		if (said === "") {
			box.current?.focus();

			return;
		}

		void reply("ask", { outcome: "follow_up", question: said });
	};

	const dismiss = () => void reply("dismiss", { outcome: "dismissed" });
	// Someone who can't answer it asks back with ⌘↵, which takes them to the box until they've written.
	useSendKey(decide ? (denying ? deny : allow) : sharee?.canAsk === true ? askBack : null, busy);

	const held = useHeld();

	const allowButton = (
		<DockButton
			key="allow"
			held={held?.id}
			yes="Allow"
			tone={denying ? "secondary" : "primary"}
			icon={<AllowIcon />}
			keys={!denying}
			loading={sending === "allow"}
			disabled={busy}
			onClick={allow}
		>
			Allow
		</DockButton>
	);

	const denyButton = (
		<DockButton
			key="deny"
			tone={denying ? "primary" : "secondary"}
			icon={<DenyIcon />}
			keys={denying}
			loading={sending === "deny"}
			disabled={busy}
			onClick={deny}
		>
			Deny
		</DockButton>
	);

	return (
		<Frame
			dock={
				sharee !== null && !sharee.canAsk ? (
					<SeeOnlyLine owner={sharee.owner} />
				) : (
					<Dock
						phone={!wide}
						error={error}
						held={decide ? held : null}
						mayWait={decide}
						{...(sharee === null ? {} : { aside: answersThis(sharee.owner) })}
						field={
							<DockField
								ref={box}
								label="Reason"
								placeholder={
									sharee === null
										? "Add a reason, or ask a question back"
										: askTheAgent(sharee.owner)
								}
								value={words}
								onChange={setWords}
								disabled={busy}
							/>
						}
					>
						{decide ? (
							<DockRow>{denying ? [denyButton, allowButton] : [allowButton, denyButton]}</DockRow>
						) : null}
						<DockRow>
							<AskBackButton
								main={!decide && (denying || sharee?.canAsk === true)}
								loading={sending === "ask"}
								disabled={busy || !mayAskBack}
								onClick={askBack}
							/>
							{dismissable ? (
								<DismissButton loading={sending === "dismiss"} disabled={busy} onClick={dismiss} />
							) : null}
						</DockRow>
					</Dock>
				)
			}
		>
			<PermissionHead ask={ask} />
			<ToolCall ask={ask} terminal={wide && decide} />
			<Thread ask={ask} />
		</Frame>
	);
}
