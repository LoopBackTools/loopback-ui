import type { Block } from "@loopbacktools/client";
import { Fragment, useMemo, useState } from "react";
import { type DiffFile, hiddenBetween, parseDiff, splitPath } from "./diff.ts";
import { PlainCode } from "./review/code.tsx";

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

/**
 * A line's code, plain in AYI-0's greys, with no syntax colours: an added line's a shade brighter
 * than the rest.
 */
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

/** "5 lines hidden": the unchanged lines between one hunk and the next, which the diff leaves out. */
function Hidden({ lines }: { readonly lines: number }) {
	return (
		<div className="flex h-7 items-center pl-[55px] text-[14px] leading-5 text-(--loopback-diff-number)">
			{lines === 1 ? "1 line hidden" : `${lines} lines hidden`}
		</div>
	);
}

/** The row between two of a file's hunks: how many lines lie hidden there, where any do. */
const gapBefore = (file: DiffFile, at: number) => {
	const before = file.hunks[at - 1];
	const hunk = file.hunks[at];
	if (before === undefined || hunk === undefined) return null;
	const hidden = hiddenBetween(before, hunk);
	return hidden === 0 ? null : <Hidden lines={hidden} />;
};

/**
 * A file's lines in one column, as AYI-0 draws them: each numbered as the side it is on numbers it
 * (a removed line by the old file, every other by the new), the numbers held still as code scrolls.
 */
function Lines({ file }: { readonly file: DiffFile }) {
	return (
		<div className="overflow-x-auto">
			<div className="inline-block min-w-full align-top">
				{file.hunks.map((hunk, at) => (
					// Hunks never move within a file: their place is their identity.
					// oxlint-disable-next-line react/no-array-index-key
					<Fragment key={at}>
						{gapBefore(file, at)}
						{hunk.lines.map((line, index) => (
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
										className={`flex w-5 shrink-0 items-center ${SIGN_TONE[line.kind]}`}
									>
										{SIGN[line.kind]}
									</span>
								</span>
								<code className={`loopback-code pr-4 whitespace-pre ${CODE_TONE[line.kind]}`}>
									{line.text === "" ? " " : line.text}
								</code>
							</div>
						))}
					</Fragment>
				))}
			</div>
		</div>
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
 * One file's changes: its path and how much changed, then its lines in a box. It folds by its path.
 * A file after the first sits under a rule, as AYI-0's files do.
 */
function FileDiff({ file, first }: { readonly file: DiffFile; readonly first: boolean }) {
	const [open, setOpen] = useState(true);
	const { folder, name } = splitPath(file.path);
	return (
		<section
			aria-label={file.path}
			className={`${first ? "" : "border-t border-(--loopback-lines-edge,var(--color-kumo-hairline))"} ${
				open ? "pb-5 last:pb-0" : ""
			}`}
		>
			<button
				type="button"
				aria-expanded={open}
				aria-label={open ? `Fold ${file.path}` : `Unfold ${file.path}`}
				onClick={() => setOpen((was) => !was)}
				title={file.path}
				className={`flex w-full min-w-0 items-center gap-2.5 text-left text-kumo-subtle hover:text-kumo-default ${
					first ? "h-8" : "h-10"
				}`}
			>
				<Caret open={open} />
				<span className="min-w-0 truncate text-[16px] leading-6">
					{file.from === undefined ? null : <span>{file.from} → </span>}
					<span>{folder}</span>
					<span className="font-semibold text-kumo-default">{name}</span>
				</span>
				<span className="shrink-0 text-[14px] leading-5 text-(--loopback-label,var(--text-color-kumo-subtle))">
					{changedOf(file)}
				</span>
			</button>
			{!open ? null : (
				<div className="mt-3 overflow-hidden rounded-xl border border-(--loopback-lines-edge,var(--color-kumo-hairline)) bg-(--loopback-diff) py-2">
					{file.binary ? (
						<p className="px-4 py-1 text-[15px] text-kumo-subtle">A binary file, not shown.</p>
					) : (
						<Lines file={file} />
					)}
				</div>
			)}
		</section>
	);
}

/**
 * A diff block, as AYI-0 draws one: each file it changes under its path, its lines in one column. A
 * diff that can't be read as one is shown as it came.
 */
export function DiffBlock({ block }: { readonly block: Extract<Block, { type: "diff" }> }) {
	const files = useMemo(() => parseDiff(block.diff, block.filename), [block.diff, block.filename]);
	if (files.length === 0) {
		return (
			<div className="flex flex-col gap-2">
				{block.filename === undefined ? null : (
					<p className="text-[15px] leading-[22px] text-kumo-subtle">{block.filename}</p>
				)}
				<PlainCode code={block.diff} />
			</div>
		);
	}
	return (
		<div className="flex flex-col">
			{files.map((file, at) => (
				// A block's files never move: their place is their identity.
				// oxlint-disable-next-line react/no-array-index-key
				<FileDiff key={at} file={file} first={at === 0} />
			))}
		</div>
	);
}
