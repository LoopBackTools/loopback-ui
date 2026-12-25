import type { Block, PermissionMode, ReviewAsk } from "@loopbacktools/client";
import { Check } from "@phosphor-icons/react";
import { useMemo, useRef, useState } from "react";
import { usePageDraft } from "../drafts.ts";
import type { Json } from "../json.ts";
import type { ReactNode } from "react";
import {
	AskBackButton,
	DismissButton,
	Dock,
	DockButton,
	DockField,
	Keyless,
	SeeOnlyLine,
	SplitButton,
	answersThis,
	askTheAgent,
	useHeld,
	useSendKey,
} from "../dock.tsx";
import { hiddenLines } from "../hidden.ts";
import { useWide } from "../hooks.ts";
import { useMoves, useSharee } from "../people.tsx";
import { useEdits } from "../diagram/working.ts";
import { dockAside } from "../review/commenting.tsx";
import type { Fences } from "../review/commenting.tsx";
import { PLAN_LAYOUT, Switch, SwitchChoice } from "../review/notes.tsx";
import { HAS_THEM, LEFT_OUT } from "../sight.ts";
import { Characters, Warning } from "../unseen.tsx";
import { Commented, takeKeys, useVerdicts } from "./review.tsx";
import type { ClosedParts, VerdictDockProps } from "./review.tsx";

/**
 * The modes Claude Code may work in once its plan is approved, as D27-0 offers them under "After you
 * approve", each with what it means. Bypassing permissions is never one of them: an approval in the
 * inbox can't hand the agent more than the person's own terminal would.
 */
export const PLAN_MODES: ReadonlyArray<{
	readonly mode: PermissionMode;
	readonly label: "Ask before edits" | "Accept edits" | "Auto";
	readonly detail: string;
}> = [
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

/** How a plan is shown: drawn, or as it is written, line by line. */
type View = "rendered" | "raw";

/** A view the person chose, as kept for the page; `null` until they choose one. */
const keptView = (kept: Json): View | null => (kept === "rendered" || kept === "raw" ? kept : null);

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

/**
 * A path that may break after any of its slashes, where it has to: "~/.claude/plans/" then the file,
 * each character of it that draws nothing as its code point.
 */
const breakable = (path: string): Array<ReactNode> => {
	const parts = path.split("/");
	const last = parts.pop() ?? "";
	let through = "";

	return [
		...parts.flatMap((part) => {
			through += `${part}/`;

			// Each break is after a different length of the path, which keys it.
			return [<Characters key={`${through}:part`} words={`${part}/`} />, <wbr key={through} />];
		}),
		<Characters key={`${through}:file`} words={last} />,
	];
};

/**
 * The plan's file under the title, with the Rendered | Raw switch at its right, as CVB-0 draws it.
 * A phone names the file as DDL-0 does, without its icon, and keeps the switch at its right too, the
 * same switch: DDL-0 draws none, but a phone has the same options as a wide screen, and without it a
 * plan opened in Raw could never be read rendered there. Where the name and the switch don't fit on
 * one line, the name breaks after a slash; on a wide screen, where the card is too narrow for them
 * side by side, the switch goes under the name.
 */
function PlanFile({
	name,
	view,
	hides,
	onView,
}: {
	readonly name: string | undefined;
	readonly view: View;
	/** Whether Rendered leaves lines out, which only Raw shows. */
	readonly hides: boolean;
	readonly onView: (view: View) => void;
}) {
	const views = (
		<Switch legend="Plan view">
			<SwitchChoice on={view === "rendered"} onClick={() => onView("rendered")}>
				Rendered
			</SwitchChoice>
			<SwitchChoice
				on={view === "raw"}
				onClick={() => onView("raw")}
				// A press for yes opens Raw for the lines Rendered left out (`Sight`).
				mark={hides && view === "rendered" ? HAS_THEM : undefined}
			>
				Raw
			</SwitchChoice>
		</Switch>
	);

	if (!useWide()) {
		return (
			<div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-2.5 text-kumo-subtle">
				<span className="min-w-0 grow basis-32 text-[15px] leading-[25px]">
					{name === undefined ? null : breakable(name)}
				</span>
				{views}
			</div>
		);
	}

	// In a card narrowed beside the list or the comments, the switch goes under the name rather than
	// past the card's edge.
	return (
		<div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 pt-4 text-kumo-subtle">
			{name === undefined ? null : (
				<span className="flex min-w-0 items-center gap-2.5">
					<FileIcon />
					<span className="min-w-0 text-[15px] leading-[22px]">{breakable(name)}</span>
				</span>
			)}
			<span className="flex-1" />
			{views}
		</div>
	);
}

/**
 * One line of the plan as written, in the page's sans font as everything is (D7B-0). A token too long
 * for the card breaks where it has to, so no line runs past the card.
 */
const LINE = "text-[15px] leading-6 whitespace-pre-wrap wrap-anywhere";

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

	if (lines.at(-1) === "") {
		lines.pop();
	}

	// Runs of lines: each shown line on its own, the lines that render to nothing together.
	const runs: Array<{
		readonly hidden: boolean;
		readonly lines: Array<{ number: number; words: string }>;
	}> = [];

	lines.forEach((words, index) => {
		const number = index + 1;
		const isHidden = hidden.has(number);
		const last = runs.at(-1);

		if (isHidden && last?.hidden === true) {
			last.lines.push({ number, words });
		} else {
			runs.push({ hidden: isHidden, lines: [{ number, words }] });
		}
	});
	const count = hidden.size;

	return (
		// D7B-0 sets the plan as written 20 below its file, where the rendered plan's rule is 28 below.
		<div className="-mt-2 flex flex-col gap-4">
			{count === 0 ? null : (
				<Warning>
					{count === 1
						? "This plan has a line that doesn't show when it's rendered. It's highlighted below."
						: `This plan has ${count} lines that don't show when it's rendered. They're highlighted below.`}
				</Warning>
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
								<div key={line.number} {...{ [LEFT_OUT]: "" }} className={`min-h-6 ${LINE}`}>
									<Characters words={line.words} />
								</div>
							))}
						</div>
					) : (
						run.lines.map((line) =>
							line.words.trim() === "" ? (
								<div key={line.number} aria-hidden className="h-1.5 shrink-0" />
							) : (
								<div key={line.number} className={LINE}>
									<Characters words={line.words} />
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
 * works in after it beside it, Keep planning, Ask back and Dismiss, always in that order. Approve is the
 * main move, with ⌘↵, until a new comment is drafted, when Keep planning is, as Request changes is
 * on a review; replies and resolves go with either, so they leave Approve the main move. Words in the
 * box go with the approval ⌘↵ makes, as its comment, as they go with a click on Approve; with a new
 * comment drafted they leave the keys pressing neither, which is said. Keep planning asks for changes:
 * the plan's next round.
 */
function PlanDock(props: VerdictDockProps) {
	const { draft, mode } = props;
	const box = useRef<HTMLTextAreaElement | null>(null);
	const verdicts = useVerdicts(props, { box });
	const { sending, busy, changing, drafted, keyed, keycaps, requestChanges } = verdicts;
	const [working, setWorking] = usePlanMode();
	const approve = () => verdicts.approve({ mode: working });
	// A plan's review is its owner's alone: plan mode's hook opened it, so one shared with someone is
	// theirs only to see, and their dock is one line saying who can answer (`SeeOnlyLine`).
	const { askBack: mayAskBack, decide, dismiss } = useMoves(props.ask);
	const sharee = useSharee(props.ask);
	// Someone who can't decide asks back with ⌘↵ once they've drafted something to ask, and someone it
	// is shared with who can ask back does from the first, as on every ask.
	const asking = mayAskBack && !decide && (drafted || sharee !== null);
	const keys = { approve, changes: requestChanges };
	useSendKey(
		decide ? (keyed === null ? takeKeys : keys[keyed]) : asking ? verdicts.askBack : null,
		busy,
	);

	const held = useHeld();

	const approveButton = (
		<SplitButton
			held={held?.id}
			yes="Approve"
			tone={changing ? "secondary" : "primary"}
			label="Approve"
			icon={<Check size={16} weight="bold" />}
			keys={keycaps("approve")}
			loading={sending === "approved"}
			disabled={busy}
			onClick={approve}
			title="After you approve"
			menu={PLAN_MODES.map(({ mode: value, label, detail }) => ({ value, label, detail }))}
			value={working}
			onChange={(next) => {
				if (isPlanMode(next)) {
					setWorking(next);
				}
			}}
		/>
	);

	const keepButton = (
		<DockButton
			tone={changing ? "primary" : "secondary"}
			keys={keycaps("changes")}
			loading={sending === "changes_requested"}
			disabled={busy}
			onClick={requestChanges}
		>
			Keep planning
		</DockButton>
	);

	if (sharee !== null && !sharee.canAsk) {
		return <SeeOnlyLine owner={sharee.owner} />;
	}

	return (
		<Dock
			phone={mode === "phone"}
			error={verdicts.error}
			held={decide ? held : null}
			mayWait={decide}
			{...dockAside({ ...props, count: verdicts.count })}
			{...(sharee === null ? {} : { aside: answersThis(sharee.owner) })}
			field={
				<>
					<DockField
						ref={box}
						label="Comment on the plan"
						placeholder={
							sharee === null ? "Add a comment, or ask a question back" : askTheAgent(sharee.owner)
						}
						value={draft.draft.comment}
						onChange={draft.comment}
						disabled={busy}
					/>
					<Keyless said={decide && keyed === null && mode !== "phone"} />
				</>
			}
		>
			{decide ? (
				<>
					{approveButton}
					{keepButton}
				</>
			) : null}
			<AskBackButton
				main={asking}
				loading={sending === "ask"}
				disabled={busy || !mayAskBack}
				onClick={verdicts.askBack}
			/>
			{dismiss ? (
				<DismissButton loading={sending === "dismiss"} disabled={busy} onClick={verdicts.dismiss} />
			) : null}
		</Dock>
	);
}

/**
 * A plan Claude Code finished in plan mode, for the person to approve or keep planning, as the plan
 * boards draw it (CVB-0, D27-0, D7B-0, DDL-0): its file, and the plan Rendered or Raw. A plan with
 * any line holding words its Rendered never draws as text (`hiddenLines`: a comment, a footnote never
 * drawn, a link's or an image's title, among others) opens in Raw with each such line picked out
 * under a warning, so nothing in it can pass approval unseen.
 *
 * Its comments are a review's (`Commented`): on words selected in Rendered, kept as a draft, and laid
 * out Inline as the boards open it, or Side as the person chooses with the header's switch.
 */
export function PlanView({
	ask,
	onReplied,
	closed,
	onEdit,
}: {
	readonly ask: ReviewAsk;
	readonly onReplied: () => void;
	/** What a closed plan's card adds (`ClosedView`). */
	readonly closed?: ClosedParts;
	/** Opens diagram mode on one of the plan's Mermaid fences, by its number (`editableDiagrams`). */
	readonly onEdit?: (fence: number) => void;
}) {
	const { content, title } = ask.prompt;

	const hidden = useMemo(
		() =>
			content.map((block) =>
				block.type === "markdown" ? new Set(hiddenLines(block.text, title)) : new Set<number>(),
			),
		[content, title],
	);

	const asPlan = useMemo(() => ({ title }), [title]);

	// Its Mermaid fences are diagrams the person edits as a review's, while it is theirs to answer, and
	// each one edited is drawn as they left it.
	const { diagrams: edited } = useEdits(ask);

	const fences = useMemo(
		(): Fences => ({
			onEdit: closed === undefined ? onEdit : undefined,
			sourceOf: (fence) => edited.find((diagram) => diagram.fence === fence)?.source,
		}),
		[closed, onEdit, edited],
	);

	// The view the person chose, kept for the page on this turn alone; until they choose, and on every
	// new version, Raw where a line hides.
	const [chosen, setView] = usePageDraft<View | null>(ask, "view", keptView, null);
	const hides = hidden.some((lines) => lines.size > 0);
	const view = chosen ?? (hides ? "raw" : "rendered");

	const file = content.find((block) => block.type === "markdown" && block.filename !== undefined);

	const written = (block: Block, number: number): ReactNode =>
		block.type === "markdown" ? (
			<Written text={block.text} hidden={hidden[number - 1] ?? new Set()} />
		) : undefined;

	return (
		<Commented
			ask={ask}
			onReplied={onReplied}
			layout={PLAN_LAYOUT}
			head={
				<PlanFile
					name={file?.type === "markdown" ? file.filename : undefined}
					view={view}
					hides={hides}
					onView={setView}
				/>
			}
			plan={asPlan}
			{...(view === "raw" ? { asWritten: written } : {})}
			dock={PlanDock}
			fences={fences}
			{...(closed === undefined ? {} : { closed })}
		/>
	);
}
