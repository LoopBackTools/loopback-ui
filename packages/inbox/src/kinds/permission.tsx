import { questionKey } from "@loopbacktools/client";
import type { PermissionRequest, QuestionAsk, ReplyBody } from "@loopbacktools/client";
import { useId, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { ALLOW, DENY, headline } from "../asks.ts";
import { DiffBlock } from "../diff-view.tsx";
import {
	AskBackButton,
	DismissButton,
	Dock,
	DockButton,
	DockField,
	DockRow,
	useSendKey,
} from "../dock.tsx";
import { draftKey, keptText, useDraft } from "../drafts.ts";
import { CardHeader, CLOSED_TITLE, Frame, TITLE } from "../frame.tsx";
import { Marked } from "../hits.tsx";
import { useWide } from "../hooks.ts";
import { useMoves } from "../people.tsx";
import { CodeLines } from "../review/code.tsx";
import { replaceDiff } from "../review/lines.ts";
import type { JsonObject } from "../json.ts";
import { useSend } from "../send.ts";
import { Thread } from "../thread.tsx";
import type { Mutable } from "../mutable.ts";

/** A permission prompt: a question carrying the tool call it is about (`isPermission`). */
export type PermissionAsk = QuestionAsk & { readonly permission: PermissionRequest };

/** One field of a tool call's input: a string as it is; anything else as compact JSON. */
export interface InputRow {
	readonly key: string;
	readonly value: string;
}

/** What a tool call shows: its parts drawn on their own, then every other field as a row. */
export interface ShownInput {
	/** A Bash call's command. */
	readonly command?: string;
	/** What a Bash call is for, in Claude Code's words. */
	readonly why?: string;
	/** The file an Edit or a Write acts on. */
	readonly file?: string;
	/** What an Edit replaces, and what with. */
	readonly before?: string;
	readonly after?: string;
	/** What a Write writes. */
	readonly content?: string;
	/** The page a WebFetch fetches. */
	readonly url?: string;
	/** Every other field, in the input's order. */
	readonly rows: ReadonlyArray<InputRow>;
	/** Input that isn't a JSON object, as the hook passed it. */
	readonly whole?: string;
}

/** A tool's input, parsed from the JSON the hook passes it as, when it is a JSON object. */
const fieldsOf = (input: string): JsonObject | undefined => {
	try {
		const parsed: unknown = JSON.parse(input);

		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- it reads the hook's JSON a field at a time, as the server does: a schema would refuse what this shows
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
			? (parsed as JsonObject)
			: undefined;
	} catch {
		return undefined;
	}
};

/**
 * What a tool call shows: the parts drawn on their own, then every other field as a row. Input that
 * isn't a JSON object comes back as `whole`.
 *
 * It takes the fields the server's `permissionPrompt` takes, each only where it is a string: Bash's
 * `command`, and its `description` where it has one; Edit's `file_path`, then its `old_string` and
 * `new_string`; Write's `file_path`, then its `content`; WebFetch's `url`. Every other field is a
 * row, in the input's order, so nothing the person's Allow covers goes unseen.
 */
export const shownInput = (request: PermissionRequest): ShownInput => {
	const fields = fieldsOf(request.input);

	if (fields === undefined) {
		return { rows: [], whole: request.input };
	}

	const { tool } = request;
	const taken = new Set<string>();

	/** A string field of the input, taken out of the rows where it is one. */
	const take = (name: string): string | undefined => {
		const value = fields[name];

		// oxlint-disable-next-line anti-slop/no-runtime-typeof -- it reads the hook's JSON a field at a time, as the server does: a schema would refuse what this shows
		if (typeof value !== "string") {
			return undefined;
		}

		taken.add(name);

		return value;
	};

	const command = tool === "Bash" ? take("command") : undefined;
	const why = command === undefined ? undefined : take("description");
	const file = tool === "Edit" || tool === "Write" ? take("file_path") : undefined;
	const content = tool === "Write" && file !== undefined ? take("content") : undefined;
	const before = tool === "Edit" && file !== undefined ? take("old_string") : undefined;
	const after = tool === "Edit" && file !== undefined ? take("new_string") : undefined;
	const url = tool === "WebFetch" ? take("url") : undefined;
	const parts: Mutable<Omit<ShownInput, "rows">> = {};

	if (command !== undefined) {
		parts.command = command;
	}

	if (why !== undefined) {
		parts.why = why;
	}

	if (file !== undefined) {
		parts.file = file;
	}

	if (before !== undefined) {
		parts.before = before;
	}

	if (after !== undefined) {
		parts.after = after;
	}

	if (content !== undefined) {
		parts.content = content;
	}

	if (url !== undefined) {
		parts.url = url;
	}

	return {
		...parts,
		rows: Object.entries(fields)
			.filter(([key]) => !taken.has(key))
			.map(([key, value]) => ({
				key,
				// oxlint-disable-next-line anti-slop/no-runtime-typeof -- it reads the hook's JSON a field at a time, as the server does: a schema would refuse what this shows
				value: typeof value === "string" ? value : JSON.stringify(value),
			})),
	};
};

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

/** A part's name over it, as DG8-0 labels Command, "Why, in Claude Code's words" and Other input. */
const LABEL = "text-[15px] leading-[22px] font-semibold text-kumo-subtle";

/**
 * What a call runs or fetches, or input shown whole, in a box on the figure's ground, as DG8-0 boxes
 * the command: 17/26 on a wide screen, with the command's prompt beside it, and 16/24 on a phone,
 * with none (DV1-0). Its lines are kept, and a line too long for the box wraps.
 */
function Boxed({
	prompt = false,
	children,
}: {
	readonly prompt?: boolean;
	readonly children: string;
}) {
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
			<code className="loopback-code min-w-0 flex-1 text-[16px] leading-6 font-medium whitespace-pre-wrap text-kumo-strong md:text-[17px] md:leading-[26px]">
				{children}
			</code>
		</div>
	);
}

/** A part of the call under its name, and anything beside the name, as DLN-0 sets a file's path. */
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
						{beside}
					</span>
				)}
			</h2>
			{children}
		</section>
	);
}

/**
 * The fields of the input drawn as key and value rows, as DG8-0 does, in a box, each under a faint
 * rule, the key in a 240-wide column; on a phone each a line of the key and its value (DV1-0).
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
							<dt className="inline text-kumo-subtle">{row.key}</dt>{" "}
							<dd className="inline whitespace-pre-wrap">{row.value}</dd>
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
							<dt className="w-60 shrink-0 pr-4 text-kumo-subtle">{row.key}</dt>
							<dd className="min-w-0 flex-1 whitespace-pre-wrap text-(--loopback-comment-text,#e4e4e7)">
								{row.value}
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
 * own, as for a tool this page doesn't know). Everything wraps; nothing is cut. `terminal` ends it
 * with the line that the terminal is asking too.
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
	const shown = useMemo(() => shownInput(permission), [permission]);
	const { command, why, file, before, after, content, url, rows, whole } = shown;
	const path = file === undefined ? undefined : pathShown(file, permission.cwd);
	const edit = file !== undefined && (before !== undefined || after !== undefined);

	const diff = useMemo(
		() => (edit ? replaceDiff(before ?? "", after ?? "", file) : ""),
		[edit, before, after, file],
	);

	const drawn = command !== undefined || file !== undefined || url !== undefined;

	return (
		<div className="flex flex-col gap-4 pt-[18px] [overflow-wrap:anywhere] md:gap-5 md:pt-6">
			{command === undefined ? null : (
				<Part label="Command">
					<Boxed prompt>{command}</Boxed>
				</Part>
			)}
			{why === undefined ? null : (
				<Part label="Why, in Claude Code's words" gap="gap-1.5">
					<p className="text-[16px] leading-[25px] whitespace-pre-wrap text-(--loopback-body,#d4d4d8) md:text-[17px] md:leading-7">
						{why}
					</p>
				</Part>
			)}
			{path === undefined ? null : edit ? (
				<Part label="Change" beside={path}>
					<DiffBlock block={{ type: "diff", diff }} edit />
				</Part>
			) : content === undefined ? null : (
				<Part label="Content" beside={path}>
					<CodeLines code={content} wrap />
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
 * and backticks are its own. A closed prompt's has Archive at the right of who asked, and its reason,
 * where it closed without the person's reply, under the title (`under`).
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

	return (
		<header className="flex flex-col">
			<CardHeader ask={ask} {...(actions === undefined ? {} : { actions })} />
			<h1
				className={`${ask.status === "closed" ? CLOSED_TITLE : TITLE} whitespace-pre-wrap [overflow-wrap:anywhere]`}
			>
				<Marked text={question} />
			</h1>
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
 * which can't carry them, says so rather than drop them. Ask back and Dismiss are as on every ask. Someone the prompt is shared with may never decide it, as a hook's ask
 * lets no one but its owner, so they have the box and Ask back alone. A closed prompt is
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

	return <Settled ask={ask} />;
}

/**
 * A prompt that is the agent's move, after the person asked back: the call, and what each said, with
 * no dock until the agent answers. The terminal still asks meanwhile.
 */
function Settled({ ask }: { readonly ask: PermissionAsk }) {
	const wide = useWide();
	const { decide } = useMoves(ask);

	return (
		<Frame>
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
	const [words, setWords] = useDraft(draftKey(ask, "comment"), keptText, "");
	// What Allow refuses is said for as long as the words it refused are in the box.
	const { sending, error, send, refuse } = useSend(ask, onReplied, words);
	const busy = sending !== null;
	const { decide, dismiss: dismissable } = useMoves(ask);
	const wide = useWide();
	const box = useRef<HTMLTextAreaElement | null>(null);
	const said = words.trim();
	const denying = said !== "";
	const [question] = ask.prompt.questions;
	const key = question === undefined ? "1" : questionKey(question, 0);

	const answer = (choice: string, comment: string): ReplyBody => {
		const body: Mutable<Extract<ReplyBody, { readonly outcome: "answered" }>> = {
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
	// drop, as an approval won't drop a reply's (`approvalProblem`): they go with Deny or Ask back.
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
	// Someone who can't answer it asks back with ⌘↵ once they've written something to ask.
	useSendKey(decide ? (denying ? deny : allow) : denying ? askBack : null, busy);

	const allowButton = (
		<DockButton
			key="allow"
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
				<Dock
					phone={!wide}
					error={error}
					field={
						<DockField
							ref={box}
							label="Reason"
							placeholder="Add a reason, or ask a question back"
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
							main={!decide && denying}
							loading={sending === "ask"}
							disabled={busy}
							onClick={askBack}
						/>
						{dismissable ? (
							<DismissButton loading={sending === "dismiss"} disabled={busy} onClick={dismiss} />
						) : null}
					</DockRow>
				</Dock>
			}
		>
			<PermissionHead ask={ask} />
			<ToolCall ask={ask} terminal={wide && decide} />
			<Thread ask={ask} />
		</Frame>
	);
}
