import type { Block, PermissionMode, ReviewAsk } from "@loopbacktools/client";
import { Check } from "@phosphor-icons/react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { DismissButton, Dock, DockButton, DockField, SplitButton, useSendKey } from "../dock.tsx";
import { hiddenLines, markdownTree } from "../hidden.ts";
import { useWide } from "../hooks.ts";
import { Switch, SwitchChoice } from "../review/notes.tsx";
import {
	AskBackButton,
	Commented,
	dockAside,
	useVerdicts,
	type VerdictDockProps,
} from "./review.tsx";

/**
 * The modes Claude Code may work in once its plan is approved, as D27-0 offers them under "After you
 * approve", each with what it means. Bypassing permissions is never one of them: an approval in the
 * inbox can't hand the agent more than the person's own terminal would.
 */
export const PLAN_MODES: readonly {
	readonly mode: PermissionMode;
	readonly label: "Ask before edits" | "Accept edits" | "Auto";
	readonly detail: string;
}[] = [
	{ mode: "default", label: "Ask before edits", detail: "Asks you before it changes any file." },
	{
		mode: "acceptEdits",
		label: "Accept edits",
		detail: "File changes go ahead. Commands still ask.",
	},
	{ mode: "auto", label: "Auto", detail: "Works out for itself what needs asking." },
];

const MODE_KEY = "loopback.planMode";

/** Whether a value is one of the modes a plan may be approved in. */
const isPlanMode = (value: unknown): value is PermissionMode =>
	PLAN_MODES.some((each) => each.mode === value);

/**
 * The mode the person approves plans in, as they last chose it in this browser: Accept edits until
 * they choose, as D7B-0 shows it. An approval always names one.
 */
export const usePlanMode = (): readonly [PermissionMode, (mode: PermissionMode) => void] => {
	const [mode, setMode] = useState<PermissionMode>(() => {
		try {
			const kept = localStorage.getItem(MODE_KEY);
			return isPlanMode(kept) ? kept : "acceptEdits";
		} catch {
			return "acceptEdits";
		}
	});
	const choose = (next: PermissionMode) => {
		setMode(next);
		try {
			localStorage.setItem(MODE_KEY, next);
		} catch {
			// Remembered for this tab only.
		}
	};
	return [mode, choose] as const;
};

/** What ends a title the server cut short. */
const ELLIPSIS = "\u2026";

/** An ATX heading's words, as the server reads a plan's title from its first heading. */
const HEADING = /^ {0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*\r?$/;

/**
 * A plan's markdown without the heading its title was taken from: the server titles a plan by its
 * first heading, which the card already shows as its title, so CVB-0 draws the plan from what comes
 * after it. Raw shows it as written.
 */
const withoutTitle = (markdown: string, title: string): string => {
	const heading = markdownTree(markdown).children.find((node) => node.type === "heading");
	const at = heading?.position?.start.line;
	if (at === undefined || heading?.position?.end.line !== at) return markdown;
	const lines = markdown.split("\n");
	const words = HEADING.exec(lines[at - 1] ?? "")?.[1]
		?.replace(/\s+/g, " ")
		.trim();
	// A title the server cut to its length ends in an ellipsis.
	const same =
		words !== undefined &&
		(title.endsWith(ELLIPSIS) ? words.startsWith(title.slice(0, -1)) : words === title);
	return same ? lines.toSpliced(at - 1, 1).join("\n") : markdown;
};

/** How a plan is shown: drawn, or as it is written, line by line. */
type View = "rendered" | "raw";

/** A file, as CVB-0 marks the plan's. */
function FileIcon() {
	return (
		<svg aria-hidden width="16" height="16" viewBox="0 0 24 24" className="shrink-0">
			<path
				d="M6 3h8l4 4v14H6V3Z"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.8"
				strokeLinejoin="round"
			/>
			<path
				d="M14 3v4h4"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.8"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/** A path that may break after any of its slashes, where it has to: "~/.claude/plans/" then the file. */
const breakable = (path: string): ReactNode[] => {
	const parts = path.split("/");
	const last = parts.pop() ?? "";
	let through = "";
	return [
		...parts.flatMap((part) => {
			through += `${part}/`;
			// Each break is after a different length of the path, which keys it.
			return [`${part}/`, <wbr key={through} />];
		}),
		last,
	];
};

/**
 * The plan's file under the title, with the Rendered | Raw switch at its right, as CVB-0 draws it.
 * A phone names the file as DDL-0 does, without its icon, and keeps the switch at its right too, the
 * same switch: DDL-0 draws none, but a phone has the same options as a wide screen, and without it a
 * plan opened in Raw could never be read rendered there. Where the name and the switch don't fit on
 * one line, the name breaks after a slash.
 */
function PlanFile({
	name,
	view,
	onView,
}: {
	readonly name: string | undefined;
	readonly view: View;
	readonly onView: (view: View) => void;
}) {
	const views = (
		<Switch legend="Plan view">
			<SwitchChoice on={view === "rendered"} onClick={() => onView("rendered")}>
				Rendered
			</SwitchChoice>
			<SwitchChoice on={view === "raw"} onClick={() => onView("raw")}>
				Raw
			</SwitchChoice>
		</Switch>
	);
	if (!useWide()) {
		return (
			<div className="flex items-center gap-3 pt-2.5 text-kumo-subtle">
				<span className="min-w-0 flex-1 text-[15px] leading-[25px]">
					{name === undefined ? null : breakable(name)}
				</span>
				{views}
			</div>
		);
	}
	return (
		<div className="flex items-center gap-2.5 pt-4 text-kumo-subtle">
			{name === undefined ? null : (
				<>
					<FileIcon />
					<span className="text-[15px] leading-[22px]">{name}</span>
				</>
			)}
			<span className="flex-1" />
			{views}
		</div>
	);
}

/** The warning's mark, as D7B-0 draws it. */
function WarningMark() {
	return (
		<svg
			aria-hidden
			width="18"
			height="18"
			viewBox="0 0 24 24"
			className="shrink-0 text-(--loopback-caution-mark,#f2b65a)"
		>
			<path
				d="M12 3.5 21.5 20h-19L12 3.5Z"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinejoin="round"
			/>
			<path
				d="M12 10v4.5M12 17.2v.3"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
			/>
		</svg>
	);
}

/** One line of the plan as written, in the page's sans font as everything is (D7B-0). */
const LINE = "text-[15px] leading-6 whitespace-pre-wrap";

/**
 * A plan's markdown as it is written, line by line, as D7B-0 draws it: a blank line a short gap, and
 * every line that renders to nothing picked out in amber (`data-hidden`), lines of one comment
 * together. With any, D7B-0's warning is above it. Neither is the waiting orange, nor a diff's green
 * or red.
 */
function Written({
	text,
	hidden,
}: {
	readonly text: string;
	readonly hidden: ReadonlySet<number>;
}) {
	// Lines end as markdown ends them, so they number as `hiddenLines` numbers them.
	const lines = text.split(/\r\n|\r|\n/);
	if (lines.at(-1) === "") lines.pop();
	// Runs of lines: each shown line on its own, the lines that render to nothing together.
	const runs: { readonly hidden: boolean; readonly lines: { number: number; words: string }[] }[] =
		[];
	lines.forEach((words, index) => {
		const number = index + 1;
		const isHidden = hidden.has(number);
		const last = runs.at(-1);
		if (isHidden && last?.hidden === true) last.lines.push({ number, words });
		else runs.push({ hidden: isHidden, lines: [{ number, words }] });
	});
	const count = hidden.size;
	return (
		// D7B-0 sets the plan as written 20 below its file, where the rendered plan's rule is 28 below.
		<div className="-mt-2 flex flex-col gap-4">
			{count === 0 ? null : (
				<p className="flex items-center gap-3 rounded-[10px] border border-(--loopback-caution-edge,#f2b65a40) bg-(--loopback-caution,#f2b65a14) px-4 py-3 text-[15px] leading-[22px] text-(--loopback-caution-text,#f7d8a0)">
					<WarningMark />
					<span>
						{count === 1
							? "This plan has a line that doesn't show when it's rendered. It's highlighted below."
							: `This plan has ${count} lines that don't show when it's rendered. They're highlighted below.`}
					</span>
				</p>
			)}
			<div className="flex flex-col gap-1.5 rounded-xl border border-(--loopback-figure-edge,#ffffff14) bg-(--loopback-figure,#0f1013) px-5 py-[18px] text-(--loopback-line-text,#c4c4c8)">
				{runs.map((run) =>
					run.hidden ? (
						<div
							key={run.lines[0]?.number}
							className="flex flex-col rounded-lg border border-(--loopback-caution-line-edge,#f2b65a59) bg-(--loopback-caution-line,#f2b65a1f) px-3 py-2 text-(--loopback-caution-text,#f7d8a0)"
						>
							{run.lines.map((line) => (
								// A blank line inside a comment keeps a line's height.
								<div key={line.number} data-hidden="" className={`min-h-6 ${LINE}`}>
									{line.words}
								</div>
							))}
						</div>
					) : (
						run.lines.map((line) =>
							line.words.trim() === "" ? (
								<div key={line.number} aria-hidden className="h-1.5 shrink-0" />
							) : (
								<div key={line.number} className={LINE}>
									{line.words}
								</div>
							),
						)
					),
				)}
			</div>
		</div>
	);
}

/**
 * The reply docked over a plan, as D7B-0 draws it: the box, then Approve with the mode Claude Code
 * works in after it beside it, Keep planning, Ask back and Dismiss. Approve is the main move, with
 * ⌘↵, until a comment, a reply or words in the box are drafted, when Keep planning is, as A48-0 does
 * for Request changes. Keep planning asks for changes: the plan's next round.
 */
function PlanDock(props: VerdictDockProps) {
	const { draft, mode } = props;
	const box = useRef<HTMLTextAreaElement | null>(null);
	const verdicts = useVerdicts(props, box);
	const { sending, busy, changing, requestChanges } = verdicts;
	const [working, setWorking] = usePlanMode();
	const approve = () => verdicts.approve({ mode: working });
	useSendKey(changing ? requestChanges : approve, busy);
	const approveButton = (
		<SplitButton
			key="approve"
			tone={changing ? "secondary" : "primary"}
			label="Approve"
			icon={<Check size={16} weight="bold" />}
			keys={!changing}
			loading={sending === "approved"}
			disabled={busy}
			onClick={approve}
			title="After you approve"
			menu={PLAN_MODES.map(({ mode: value, label, detail }) => ({ value, label, detail }))}
			value={working}
			onChange={(next) => {
				if (isPlanMode(next)) setWorking(next);
			}}
		/>
	);
	const keepButton = (
		<DockButton
			key="keep"
			tone={changing ? "primary" : "secondary"}
			keys={changing}
			loading={sending === "changes_requested"}
			disabled={busy}
			onClick={requestChanges}
		>
			Keep planning
		</DockButton>
	);
	return (
		<Dock
			phone={mode === "phone"}
			error={verdicts.error}
			aside={dockAside({ ...props, count: verdicts.count })}
			field={
				<DockField
					ref={box}
					label="Comment on the plan"
					placeholder="Add a comment, or ask a question back"
					value={draft.draft.comment}
					onChange={draft.comment}
					disabled={busy}
				/>
			}
		>
			{changing ? [keepButton, approveButton] : [approveButton, keepButton]}
			<AskBackButton loading={sending === "ask"} disabled={busy} onClick={verdicts.askBack} />
			<DismissButton loading={sending === "dismiss"} disabled={busy} onClick={verdicts.dismiss} />
		</Dock>
	);
}

/**
 * A plan Claude Code finished in plan mode, for the person to approve or keep planning, as the plan
 * boards draw it (CVB-0, D27-0, D7B-0, DDL-0): its file, and the plan Rendered or Raw. A plan with any
 * line that renders to nothing (a comment, a link reference definition) opens in Raw with each such
 * line picked out under a warning, so nothing in it can pass approval unseen.
 *
 * Its comments are a review's (`Commented`): on words selected in Rendered, kept as a draft, and laid
 * out Inline as the boards open it, or Side as the person chooses with the header's switch.
 */
export function PlanView({
	ask,
	onReplied,
}: {
	readonly ask: ReviewAsk;
	readonly onReplied: () => void;
}) {
	const { content, title } = ask.prompt;
	const hidden = useMemo(
		() =>
			content.map((block) =>
				block.type === "markdown" ? new Set(hiddenLines(block.text)) : new Set<number>(),
			),
		[content],
	);
	const rendered = useMemo(
		() =>
			content.map((block): Block =>
				block.type === "markdown" ? { ...block, text: withoutTitle(block.text, title) } : block,
			),
		[content, title],
	);
	const [view, setView] = useState<View>(() =>
		hidden.some((lines) => lines.size > 0) ? "raw" : "rendered",
	);
	const file = content.find((block) => block.type === "markdown" && block.filename !== undefined);
	const written = (block: Block, number: number): ReactNode =>
		block.type === "markdown" ? (
			<Written text={block.text} hidden={hidden[number - 1] ?? new Set()} />
		) : undefined;
	return (
		<Commented
			ask={ask}
			onReplied={onReplied}
			layoutFallback="inline"
			head={
				<PlanFile
					name={file?.type === "markdown" ? file.filename : undefined}
					view={view}
					onView={setView}
				/>
			}
			{...(view === "raw"
				? { asWritten: written }
				: { drawnAs: (block: Block, number: number) => rendered[number - 1] ?? block })}
			dock={PlanDock}
		/>
	);
}
