import { Checkbox } from "@cloudflare/kumo";
import { CodeHighlighted, useShikiHighlighter } from "@cloudflare/kumo/code";
import type { Block } from "@loopbacktools/client";
import { CaretDown, CaretRight } from "@phosphor-icons/react";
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
	type Hunk,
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

/** One side of a file's changes, highlighted a line at a time: each line's markup, by its place. */
type Highlighted = readonly string[] | null;

/** Lines of code highlighted as the file's language, or `null` until Shiki can, or if it can't. */
const useHighlighted = (lines: readonly string[], lang: string | undefined): Highlighted => {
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
function Code({ html, text }: { readonly html: string | undefined; readonly text: string }) {
	return html === undefined ? (
		<>{text === "" ? " " : text}</>
	) : (
		// Shiki's markup, from the agent's text: Shiki escapes it, so nothing in it runs.
		<span dangerouslySetInnerHTML={{ __html: html === "" ? " " : html }} />
	);
}

const SIGN = { context: " ", added: "+", removed: "−" } as const;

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
		"[background:linear-gradient(var(--loopback-diff-added-gutter),var(--loopback-diff-added-gutter)),var(--loopback-diff)]",
	removed:
		"[background:linear-gradient(var(--loopback-diff-removed-gutter),var(--loopback-diff-removed-gutter)),var(--loopback-diff)]",
} as const;

const SIGN_TONE = {
	context: "text-(--loopback-diff-number)",
	added: "text-(--loopback-diff-added-sign)",
	removed: "text-(--loopback-diff-removed-sign)",
} as const;

const NUMBER =
	"w-11 shrink-0 pr-2 text-right tabular-nums select-none text-(--loopback-diff-number)";
/** A diff's lines, set in the page's sans font as all code is, with tabs four spaces wide. */
const LINE_TEXT = "text-[14px] leading-6 [tab-size:4]";

/**
 * Where a line's code goes. Kumo's Shiki styles give highlighted code its dark-mode colours, and do
 * it to every span inside this class, so it marks the code alone and never the numbers beside it.
 */
const CODE = "kumo-shiki text-(--loopback-diff-text)";

function HunkRow({ hunk, split }: { readonly hunk: Hunk; readonly split: boolean }) {
	return (
		<div className={`flex min-h-7 items-center bg-(--loopback-diff-hunk) ${LINE_TEXT}`}>
			{split ? null : <span aria-hidden className="sticky left-0 w-[88px] shrink-0 self-stretch" />}
			<span className="px-3 py-0.5 whitespace-pre-wrap text-(--loopback-diff-hunk-text)">
				{hunk.range}
				{hunk.section === undefined ? null : ` ${hunk.section}`}
			</span>
		</div>
	);
}

/** One column: every line in turn, numbered on both sides, the numbers held still as code scrolls. */
function Unified({
	placed,
	before,
	after,
}: {
	readonly placed: ReturnType<typeof place>;
	readonly before: Highlighted;
	readonly after: Highlighted;
}) {
	return (
		<div className="overflow-x-auto">
			<div className="inline-block min-w-full align-top">
				{placed.hunks.map(({ hunk, lines }, at) => (
					// Hunks never move within a file: their place is their identity.
					// oxlint-disable-next-line react/no-array-index-key
					<Fragment key={at}>
						{hunk.range === "" ? null : <HunkRow hunk={hunk} split={false} />}
						{lines.map(({ line, old, new: next }, index) => (
							<div
								// Lines never move within a hunk: their place is their identity.
								// oxlint-disable-next-line react/no-array-index-key
								key={index}
								className={`flex ${LINE_TEXT} ${ROW[line.kind]}`}
							>
								<span className={`sticky left-0 flex shrink-0 ${GUTTER[line.kind]}`}>
									<span className={NUMBER}>{line.old ?? ""}</span>
									<span className={NUMBER}>{line.new ?? ""}</span>
								</span>
								<span aria-hidden className={`w-6 shrink-0 text-center ${SIGN_TONE[line.kind]}`}>
									{SIGN[line.kind]}
								</span>
								<code className={`pr-4 whitespace-pre ${CODE}`}>
									<Code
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
	if (line === undefined) return <div className="bg-(--loopback-diff-head)" />;
	return (
		<div className={`flex min-w-0 ${ROW[line.kind]}`}>
			<span className={`${NUMBER} ${GUTTER[line.kind]}`}>
				{(side === "old" ? line.old : line.new) ?? ""}
			</span>
			<span aria-hidden className={`w-6 shrink-0 text-center ${SIGN_TONE[line.kind]}`}>
				{SIGN[line.kind]}
			</span>
			<code className={`min-w-0 flex-1 pr-3 whitespace-pre-wrap [overflow-wrap:anywhere] ${CODE}`}>
				<Code html={html} text={line.text} />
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
					{hunk.range === "" ? null : <HunkRow hunk={hunk} split />}
					{splitRows(hunk.lines).map((row, index) => (
						<div
							// Rows never move within a hunk: their place is their identity.
							// oxlint-disable-next-line react/no-array-index-key
							key={index}
							className={`grid grid-cols-2 divide-x divide-(--loopback-diff-edge) ${LINE_TEXT}`}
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

/** "+9 −5", in green and red: how much a file changed. */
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

const CHANGE = { added: "New", deleted: "Deleted", renamed: "Renamed", modified: null } as const;

/**
 * One file's changes, in a card: its path, how much changed, and its hunks. It folds by its header,
 * and marking it viewed folds it too, as a reviewer works down a long change.
 */
function FileDiff({
	file,
	anchor,
}: {
	readonly file: DiffFile;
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
			className="scroll-mt-4 overflow-hidden rounded-xl border border-(--loopback-diff-edge) bg-(--loopback-diff)"
		>
			<header
				className={`flex min-h-11 items-center gap-2.5 bg-(--loopback-diff-head) px-3.5 py-1.5 ${
					shown ? "border-b border-(--loopback-diff-edge)" : ""
				}`}
			>
				<button
					type="button"
					aria-expanded={shown}
					aria-label={shown ? `Fold ${file.path}` : `Unfold ${file.path}`}
					onClick={() => {
						if (viewed) setViewed(false);
						else setOpen((was) => !was);
					}}
					className="-ml-1 flex size-7 shrink-0 items-center justify-center rounded-md text-kumo-subtle hover:bg-(--loopback-row-hover) hover:text-kumo-default"
				>
					{shown ? <CaretDown size={14} weight="bold" /> : <CaretRight size={14} weight="bold" />}
				</button>
				<span className="min-w-0 flex-1 truncate text-[14px] leading-5" title={file.path}>
					{file.from === undefined ? null : (
						<span className="text-kumo-subtle">{file.from} → </span>
					)}
					<span className="text-kumo-subtle">{folder}</span>
					<span className="font-semibold text-kumo-default">{name}</span>
				</span>
				{change === null ? null : (
					<span className="shrink-0 rounded-md bg-(--loopback-row-on) px-2 py-0.5 text-[14px] leading-5 font-medium text-kumo-subtle">
						{change}
					</span>
				)}
				<Counts file={file} />
				<span className="shrink-0 pl-1 text-[14px] text-kumo-subtle">
					<Checkbox label="Viewed" checked={viewed} onCheckedChange={setViewed} />
				</span>
			</header>
			{!shown ? null : file.binary ? (
				<p className="px-4 py-3 text-[15px] text-kumo-subtle">A binary file, not shown.</p>
			) : layout === "split" ? (
				<Split file={file} placed={placed} before={before} after={after} />
			) : (
				<Unified placed={placed} before={before} after={after} />
			)}
		</section>
	);
}

/**
 * A diff block: each file it changes as a card. A diff that can't be read as one is shown as it
 * came, highlighted as a diff.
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
		<div className="flex flex-col gap-3">
			{files.map((file, at) => (
				<FileDiff
					// A block's files never move: their place is their identity.
					// oxlint-disable-next-line react/no-array-index-key
					key={at}
					file={file}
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
