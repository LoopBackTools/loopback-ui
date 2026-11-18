import { Checkbox } from "@cloudflare/kumo";
import { CodeHighlighted, useShikiHighlighter } from "@cloudflare/kumo/code";
import type { Block } from "@loopbacktools/client";
import {
	createContext,
	Fragment,
	type ReactNode,
	use,
	useEffect,
	useMemo,
	useState,
	useSyncExternalStore,
} from "react";
import {
	type DiffFile,
	type DiffLine,
	hiddenBetween,
	languageOf,
	parseDiff,
	splitPath,
	splitRows,
} from "./diff.ts";

/** How diffs are laid out: one column, or old and new side by side. */
export type DiffLayout = "unified" | "split";

const LAYOUT_KEY = "loopback.diff";
const listeners = new Set<() => void>();

const readLayout = (): DiffLayout => {
	try {
		return localStorage.getItem(LAYOUT_KEY) === "split" ? "split" : "unified";
	} catch {
		return "unified";
	}
};

const setLayout = (layout: DiffLayout) => {
	try {
		localStorage.setItem(LAYOUT_KEY, layout);
	} catch {
		// Remembered for this page only.
	}
	for (const listener of listeners) listener();
};

/** The layout every diff on the page shares, as the person last chose it in this browser. */
export const useDiffLayout = (): readonly [DiffLayout, (layout: DiffLayout) => void] => [
	useSyncExternalStore(
		(changed) => {
			listeners.add(changed);
			return () => listeners.delete(changed);
		},
		readLayout,
		() => "unified" as const,
	),
	setLayout,
];

/** Where each file of a review's diffs is, so the files bar can take the person to it. */
const AnchorContext = createContext<string | null>(null);

/** The id of the `file`th file in the `block`th block of a review. */
const anchorOf = (prefix: string, block: number, file: number) => `${prefix}-${block}-${file}`;

/** Lines of code highlighted a line at a time: each line's markup, by its place. */
export type Highlighted = readonly string[] | null;

/**
 * Lines of code highlighted as their language, or `null` until Shiki can, or if it can't. Shiki
 * highlights them together, so a line inside a comment or a string that runs over several lines is
 * coloured as part of it. `lines` must keep its identity while it holds the same lines.
 */
export const useHighlighted = (lines: readonly string[], lang: string | undefined): Highlighted => {
	const { highlight, isReady } = useShikiHighlighter();
	return useMemo(() => {
		if (!isReady || lang === undefined || lines.length === 0) return null;
		const html = highlight(lines.join("\n"), lang);
		if (html === null) return null;
		const parsed = new DOMParser().parseFromString(html, "text/html");
		const found = [...parsed.querySelectorAll("code > .line")].map((line) => line.innerHTML);
		return found.length === lines.length ? found : null;
	}, [highlight, isReady, lang, lines]);
};

/** Each line of a file with its place on the old side and the new, for finding its highlighting. */
interface Placed {
	readonly line: DiffLine;
	readonly old: number | undefined;
	readonly new: number | undefined;
}

/** A file's lines, each with where it falls in the old text and the new, and both texts. */
const place = (file: DiffFile) => {
	const oldLines: string[] = [];
	const newLines: string[] = [];
	const hunks = file.hunks.map((hunk) => ({
		hunk,
		lines: hunk.lines.map((line): Placed => {
			const old = line.kind === "added" ? undefined : oldLines.push(line.text) - 1;
			const next = line.kind === "removed" ? undefined : newLines.push(line.text) - 1;
			return { line, old, new: next };
		}),
	}));
	return { hunks, oldLines, newLines };
};

/** A line's code: highlighted where Shiki could, else as plain text. */
export function LineCode({
	html,
	text,
}: {
	readonly html: string | undefined;
	readonly text: string;
}) {
	return html === undefined ? (
		<>{text === "" ? " " : text}</>
	) : (
		// Shiki's markup, from the agent's text: Shiki escapes it, so nothing in it runs.
		<span dangerouslySetInnerHTML={{ __html: html === "" ? " " : html }} />
	);
}

const SIGN = { context: "", added: "+", removed: "−" } as const;

/** A row's tint, as AYI-0 tints them: green for an added line, red for a removed one. */
const ROW = {
	context: "",
	added: "bg-(--loopback-diff-added)",
	removed: "bg-(--loopback-diff-removed)",
} as const;

/**
 * The line numbers' ground, opaque so the numbers can stay put while the code scrolls under them:
 * the row's tint laid over the diff's own colour.
 */
const GUTTER = {
	context: "[background:var(--loopback-diff)]",
	added:
		"[background:linear-gradient(var(--loopback-diff-added),var(--loopback-diff-added)),var(--loopback-diff)]",
	removed:
		"[background:linear-gradient(var(--loopback-diff-removed),var(--loopback-diff-removed)),var(--loopback-diff)]",
} as const;

const SIGN_TONE = {
	context: "",
	added: "text-(--loopback-diff-added-sign)",
	removed: "text-(--loopback-diff-removed-sign)",
} as const;

/** A line's code: an added line's a shade brighter than the rest, as AYI-0 sets them. */
const CODE_TONE = {
	context: "text-(--loopback-diff-text)",
	added: "text-(--loopback-diff-added-text,var(--loopback-diff-text))",
	removed: "text-(--loopback-diff-text)",
} as const;

/**
 * A line, as AYI-0 draws one: 28 high, with a 3-wide edge on its left for marking it, its number in
 * a 52-wide column, its sign in a 20-wide one, then its code, in the page's sans font as all code
 * is, with tabs four spaces wide.
 */
const ROW_BOX =
	"flex h-7 items-center border-l-[3px] border-transparent text-[14px] leading-5 [tab-size:4]";
const NUMBER =
	"w-[52px] shrink-0 self-stretch flex items-center justify-end pr-[14px] tabular-nums select-none text-(--loopback-diff-number)";
const SIGN_BOX = "w-5 shrink-0";

/**
 * Where a line's code goes. Kumo's Shiki styles give highlighted code its dark-mode colours, and do
 * it to every span inside this class, so it marks the code alone and never the numbers beside it.
 */
const CODE = "kumo-shiki";

/** "5 lines hidden": the unchanged lines between one hunk and the next, which the diff leaves out. */
function Hidden({ lines }: { readonly lines: number }) {
	return (
		<div className="flex h-7 items-center pl-[55px] text-[14px] leading-5 text-(--loopback-diff-number)">
			{lines === 1 ? "1 line hidden" : `${lines} lines hidden`}
		</div>
	);
}

/** The rows between a file's hunks: how many lines lie hidden there, where any do. */
const gapBefore = (file: DiffFile, at: number) => {
	const before = file.hunks[at - 1];
	const hunk = file.hunks[at];
	if (before === undefined || hunk === undefined) return null;
	const hidden = hiddenBetween(before, hunk);
	return hidden === 0 ? null : <Hidden lines={hidden} />;
};

/**
 * One column: every line in turn, numbered as the side it is on numbers it (a removed line by the old
 * file, every other by the new), the numbers held still as code scrolls.
 */
function Unified({
	file,
	placed,
	before,
	after,
}: {
	readonly file: DiffFile;
	readonly placed: ReturnType<typeof place>;
	readonly before: Highlighted;
	readonly after: Highlighted;
}) {
	return (
		<div className="overflow-x-auto">
			<div className="inline-block min-w-full align-top">
				{placed.hunks.map(({ lines }, at) => (
					// Hunks never move within a file: their place is their identity.
					// oxlint-disable-next-line react/no-array-index-key
					<Fragment key={at}>
						{gapBefore(file, at)}
						{lines.map(({ line, old, new: next }, index) => (
							<div
								// Lines never move within a hunk: their place is their identity.
								// oxlint-disable-next-line react/no-array-index-key
								key={index}
								className={`${ROW_BOX} ${ROW[line.kind]}`}
							>
								<span className={`sticky left-0 flex shrink-0 self-stretch ${GUTTER[line.kind]}`}>
									<span className={NUMBER}>
										{(line.kind === "removed" ? line.old : line.new) ?? ""}
									</span>
									<span
										aria-hidden
										className={`${SIGN_BOX} flex items-center ${SIGN_TONE[line.kind]}`}
									>
										{SIGN[line.kind]}
									</span>
								</span>
								<code className={`pr-4 whitespace-pre ${CODE} ${CODE_TONE[line.kind]}`}>
									<LineCode
										html={
											line.kind === "added"
												? after?.[next ?? -1]
												: (before?.[old ?? -1] ?? after?.[next ?? -1])
										}
										text={line.text}
									/>
								</code>
							</div>
						))}
					</Fragment>
				))}
			</div>
		</div>
	);
}

/** One side of a split row: a line's number, its sign and its code, or nothing where it has none. */
function Half({
	line,
	html,
	side,
}: {
	readonly line: DiffLine | undefined;
	readonly html: string | undefined;
	readonly side: "old" | "new";
}) {
	if (line === undefined) return <div />;
	return (
		<div
			className={`flex min-h-7 min-w-0 items-start border-l-[3px] border-transparent py-1 ${ROW[line.kind]}`}
		>
			<span className={`${NUMBER} self-start`}>{(side === "old" ? line.old : line.new) ?? ""}</span>
			<span aria-hidden className={`${SIGN_BOX} ${SIGN_TONE[line.kind]}`}>
				{SIGN[line.kind]}
			</span>
			<code
				className={`min-w-0 flex-1 pr-3 whitespace-pre-wrap [overflow-wrap:anywhere] ${CODE} ${CODE_TONE[line.kind]}`}
			>
				<LineCode html={html} text={line.text} />
			</code>
		</div>
	);
}

/** Old and new side by side, each run of removals beside what replaced it; long lines wrap. */
function Split({
	file,
	placed,
	before,
	after,
}: {
	readonly file: DiffFile;
	readonly placed: ReturnType<typeof place>;
	readonly before: Highlighted;
	readonly after: Highlighted;
}) {
	// Where each line falls in the old and new texts, found by the line itself.
	const where = new Map<DiffLine, Placed>(
		placed.hunks.flatMap(({ lines }) => lines.map((each) => [each.line, each] as const)),
	);
	return (
		<div>
			{file.hunks.map((hunk, at) => (
				// Hunks never move within a file: their place is their identity.
				// oxlint-disable-next-line react/no-array-index-key
				<Fragment key={at}>
					{gapBefore(file, at)}
					{splitRows(hunk.lines).map((row, index) => (
						<div
							// Rows never move within a hunk: their place is their identity.
							// oxlint-disable-next-line react/no-array-index-key
							key={index}
							className="grid grid-cols-2 divide-x divide-(--loopback-lines-edge,var(--loopback-diff-edge)) text-[14px] leading-5 [tab-size:4]"
						>
							<Half
								line={row.left}
								side="old"
								html={row.left === undefined ? undefined : before?.[where.get(row.left)?.old ?? -1]}
							/>
							<Half
								line={row.right}
								side="new"
								html={
									row.right === undefined ? undefined : after?.[where.get(row.right)?.new ?? -1]
								}
							/>
						</div>
					))}
				</Fragment>
			))}
		</div>
	);
}

/** "+9 −5", in green and red: how much a file changed, as the files bar counts it. */
export function Counts({ file }: { readonly file: DiffFile }) {
	return (
		<span className="flex shrink-0 items-center gap-2 text-[14px] leading-5 tabular-nums">
			{file.added === 0 ? null : (
				<span className="text-(--loopback-diff-added-sign)">+{file.added}</span>
			)}
			{file.removed === 0 ? null : (
				<span className="text-(--loopback-diff-removed-sign)">−{file.removed}</span>
			)}
		</span>
	);
}

/** "9 added, 5 removed": how much a file changed, in words, as AYI-0 says it beside the file. */
const changedOf = (file: DiffFile): string =>
	[
		file.added === 0 ? null : `${file.added} added`,
		file.removed === 0 ? null : `${file.removed} removed`,
	]
		.filter((part) => part !== null)
		.join(", ");

const CHANGE = { added: "New", deleted: "Deleted", renamed: "Renamed", modified: null } as const;

/** A caret, down while what it folds is open, right while it is folded, as AYI-0 draws it. */
function Caret({ open }: { readonly open: boolean }) {
	return (
		<svg aria-hidden width="16" height="16" viewBox="0 0 24 24" className="shrink-0">
			<path
				d={open ? "m6 9 6 6 6-6" : "m9 6 6 6-6 6"}
				fill="none"
				stroke="currentColor"
				strokeWidth="2.25"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/**
 * One file's changes: its path and how much changed, then its lines in a box. It folds by its path,
 * and marking it viewed folds it too, as a reviewer works down a long change. A file after the first
 * sits under a rule, as AYI-0's files do.
 */
function FileDiff({
	file,
	first,
	anchor,
}: {
	readonly file: DiffFile;
	/** The first of its block's files: its path sits higher, with no rule over it. */
	readonly first: boolean;
	readonly anchor: string | undefined;
}) {
	const [layout] = useDiffLayout();
	const [viewed, setViewed] = useState(false);
	const [open, setOpen] = useState(true);
	const shown = open && !viewed;
	const lang = languageOf(file.path);
	const placed = useMemo(() => place(file), [file]);
	const before = useHighlighted(placed.oldLines, lang);
	const after = useHighlighted(placed.newLines, lang);
	const { folder, name } = splitPath(file.path);
	const change = CHANGE[file.change];
	return (
		<section
			id={anchor}
			aria-label={file.path}
			className={`scroll-mt-4 ${
				first ? "" : "border-t border-(--loopback-lines-edge,var(--loopback-diff-edge))"
			} ${shown ? "pb-5 last:pb-0" : ""}`}
		>
			<header className={`flex items-center gap-2.5 ${first ? "h-8" : "h-10"}`}>
				<button
					type="button"
					aria-expanded={shown}
					aria-label={shown ? `Fold ${file.path}` : `Unfold ${file.path}`}
					onClick={() => {
						if (viewed) setViewed(false);
						else setOpen((was) => !was);
					}}
					title={file.path}
					className="flex min-w-0 flex-1 items-center gap-2.5 text-left text-kumo-subtle hover:text-kumo-default"
				>
					<Caret open={shown} />
					<span className="min-w-0 truncate text-[16px] leading-6">
						{file.from === undefined ? null : <span>{file.from} → </span>}
						<span>{folder}</span>
						<span className="font-semibold text-kumo-default">{name}</span>
					</span>
					<span className="shrink-0 text-[14px] leading-5 text-(--loopback-label,var(--text-color-kumo-subtle))">
						{changedOf(file)}
					</span>
				</button>
				{change === null ? null : (
					<span className="shrink-0 rounded-md bg-(--loopback-row-on) px-2 py-0.5 text-[14px] leading-5 font-medium text-kumo-subtle">
						{change}
					</span>
				)}
				<span className="shrink-0 pl-1 text-[14px] text-kumo-subtle">
					<Checkbox label="Viewed" checked={viewed} onCheckedChange={setViewed} />
				</span>
			</header>
			{!shown ? null : (
				<div className="mt-3 overflow-hidden rounded-xl border border-(--loopback-lines-edge,var(--loopback-diff-edge)) bg-(--loopback-diff) py-2">
					{file.binary ? (
						<p className="px-4 py-1 text-[15px] text-kumo-subtle">A binary file, not shown.</p>
					) : layout === "split" ? (
						<Split file={file} placed={placed} before={before} after={after} />
					) : (
						<Unified file={file} placed={placed} before={before} after={after} />
					)}
				</div>
			)}
		</section>
	);
}

/**
 * A diff block: each file it changes, under its path. A diff that can't be read as one is shown as
 * it came, highlighted as a diff.
 */
export function DiffBlock({
	block,
	index,
}: {
	readonly block: Extract<Block, { type: "diff" }>;
	/** Its place among the review's blocks, for the files bar's links to it. */
	readonly index: number;
}) {
	const prefix = use(AnchorContext);
	const files = useMemo(() => parseDiff(block.diff, block.filename), [block.diff, block.filename]);
	if (files.length === 0) {
		return (
			<div className="flex flex-col gap-1">
				{block.filename === undefined ? null : (
					<p className="text-[15px] leading-[22px] text-kumo-subtle">{block.filename}</p>
				)}
				<CodeHighlighted code={block.diff} lang="diff" showCopyButton className="loopback-code" />
			</div>
		);
	}
	return (
		<div className="flex flex-col">
			{files.map((file, at) => (
				<FileDiff
					// A block's files never move: their place is their identity.
					// oxlint-disable-next-line react/no-array-index-key
					key={at}
					file={file}
					first={at === 0}
					anchor={prefix === null ? undefined : anchorOf(prefix, index, at)}
				/>
			))}
		</div>
	);
}

/** One column or two, for every diff on the page. */
function LayoutSwitch() {
	const [layout, choose] = useDiffLayout();
	return (
		<fieldset className="flex shrink-0 rounded-[9px] bg-(--loopback-row-hover) p-[3px]">
			<legend className="sr-only">Diff layout</legend>
			{(["unified", "split"] as const).map((option) => (
				<button
					key={option}
					type="button"
					aria-pressed={layout === option}
					onClick={() => choose(option)}
					className={`flex h-[26px] items-center rounded-md px-2.5 text-[14px] leading-5 transition-colors ${
						layout === option
							? "bg-(--loopback-row-on) font-semibold text-kumo-default"
							: "font-medium text-kumo-subtle hover:text-kumo-default"
					}`}
				>
					{option === "unified" ? "Unified" : "Split"}
				</button>
			))}
		</fieldset>
	);
}

/**
 * A review's content with its diffs gathered: a bar naming every file changed, each a link to its
 * card, the one in view marked, and the switch between one column and two.
 */
export function ReviewDiffs({
	blocks,
	prefix,
	children,
}: {
	readonly blocks: readonly Block[];
	/** Unique on the page: the anchors of the review's files start with it. */
	readonly prefix: string;
	readonly children: ReactNode;
}) {
	const files = useMemo(
		() =>
			blocks.flatMap((block, index) =>
				block.type === "diff"
					? parseDiff(block.diff, block.filename).map((file, at) => ({
							file,
							anchor: anchorOf(prefix, index, at),
						}))
					: [],
			),
		[blocks, prefix],
	);
	const [current, setCurrent] = useState<string | undefined>(files[0]?.anchor);
	useEffect(() => {
		if (files.length < 2 || typeof IntersectionObserver === "undefined") return undefined;
		const observer = new IntersectionObserver(
			(entries) => {
				const seen = entries.find((entry) => entry.isIntersecting);
				if (seen !== undefined) setCurrent(seen.target.id);
			},
			{ rootMargin: "-15% 0px -70% 0px" },
		);
		for (const { anchor } of files) {
			const element = document.getElementById(anchor);
			if (element !== null) observer.observe(element);
		}
		return () => observer.disconnect();
	}, [files]);
	if (files.length === 0) return <>{children}</>;
	return (
		<AnchorContext value={prefix}>
			<nav aria-label="Files changed" className="flex items-center gap-2 pb-3">
				<div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
					{files.map(({ file, anchor }) => (
						<a
							key={anchor}
							href={`#${anchor}`}
							aria-current={current === anchor ? "location" : undefined}
							onClick={(event) => {
								event.preventDefault();
								setCurrent(anchor);
								document
									.getElementById(anchor)
									?.scrollIntoView?.({ behavior: "smooth", block: "start" });
							}}
							title={file.path}
							className={`flex h-8 min-w-0 items-center gap-2 rounded-lg px-3 transition-colors ${
								current === anchor
									? "bg-(--loopback-row-on) text-kumo-default"
									: "text-kumo-subtle hover:bg-(--loopback-row-hover) hover:text-kumo-default"
							}`}
						>
							<span className="truncate text-[14px] leading-5 font-medium">
								{splitPath(file.path).name}
							</span>
							<Counts file={file} />
						</a>
					))}
				</div>
				<LayoutSwitch />
			</nav>
			{children}
		</AnchorContext>
	);
}
