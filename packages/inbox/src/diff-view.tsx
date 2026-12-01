import { diffFiles } from "@loopbacktools/client";
import type { Block, DiffFile, DiffLine } from "@loopbacktools/client";
import { Match } from "effect";
import { Fragment, memo, useMemo, useRef, useState } from "react";
import { splitPath } from "./path.ts";
import { PlainCode } from "./review/code.tsx";
import { useColouredDiff } from "./review/paint.ts";
import { languageOfPath } from "./review/syntax.ts";
import { Characters, markedText } from "./unseen.tsx";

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
 * A line's code, in AYI-0's greys, an added line's a shade brighter than the rest; the colours of its
 * language, where its file's name says one, are laid over them (`useColouredDiff`).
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
const ROW_BOX = "flex h-7 items-center border-l-[3px] text-[14px] leading-5 [tab-size:4]";

const NUMBER =
	"w-[52px] shrink-0 self-stretch flex items-center justify-end pr-[14px] tabular-nums select-none";

const NUMBER_TONE = "text-(--loopback-diff-number)";

/** "5 lines hidden": the unchanged lines between one hunk and the next, which the diff leaves out. */
function Hidden({ lines }: { readonly lines: number }) {
	return (
		<div className="flex h-7 items-center pl-[55px] text-[14px] leading-5 text-(--loopback-diff-number)">
			{lines === 1 ? "1 line hidden" : `${lines} lines hidden`}
		</div>
	);
}

/** The row before one of a file's hunks: how many lines lie hidden there, where any do. */
const gapBefore = (hidden: number) => (hidden === 0 ? null : <Hidden lines={hidden} />);

/** Picking a diff's lines for a comment, by the number each side gives a line. */
export interface LinePicks {
	/**
	 * A line's number was clicked: with Shift held, `extend` runs on from the last one picked. `file` is
	 * which of the block's files the line is in, counting from 0, as a run of lines stays in one.
	 */
	readonly onLine?: (line: number, side: "old" | "new", extend: boolean, file: number) => void;
	/** Whether a comment is on a line, by its number on a side, in the block's file `file`. */
	readonly marked?: (line: number, side: "old" | "new", file: number) => boolean;
}

/** A line's code, number and edge on a line a comment is on: white, as AYI-0 marks lines 23 and 24. */
const MARKED_ROW =
	"border-(--loopback-line-marked-edge,var(--text-color-kumo-default)) bg-(--loopback-line-marked,var(--color-kumo-tint))";

const MARKED_GUTTER =
	"[background:linear-gradient(var(--loopback-line-marked),var(--loopback-line-marked)),var(--loopback-diff)]";

const MARKED_TEXT = "text-(--loopback-line-marked-text,var(--text-color-kumo-default))";

/**
 * Whether a comment is on a line of the block's file `file`, by the number its side gives it: a
 * removed line its old number, every other its new.
 */
const isMarked = (line: DiffLine, file: number, marked: LinePicks["marked"]): boolean => {
	const number = line.kind === "removed" ? line.old : line.new;

	return (
		number !== undefined && marked?.(number, line.kind === "removed" ? "old" : "new", file) === true
	);
};

/** How a line is named to a screen reader, by what happened to it: "Removed line 40", "Line 42". */
const LINE_NAME = { context: "Line", added: "Added line", removed: "Removed line" } as const;

/**
 * A file's lines in one column, as AYI-0 draws them: each numbered as the side it is on numbers it
 * (a removed line by the old file, every other by the new), the numbers held still as code scrolls,
 * each character that draws nothing as its code point, the code in its language's colours where the
 * file's name says one. Where `onLine` is given, a line's number is a button that picks it for a
 * comment, by that number and side; a line `marked`, as a line a comment is on, is tinted and edged in
 * white, its code in colour, a comment in it in the noted grey.
 */
function Lines({
	file,
	at: fileAt,
	onLine,
	marked,
}: { readonly file: DiffFile; readonly at: number } & LinePicks) {
	const box = useRef<HTMLDivElement>(null);
	const lines = useMemo(() => file.hunks.flatMap((hunk) => hunk.lines), [file]);
	const parts = useMemo(() => [{ language: languageOfPath(file.path), lines }], [file.path, lines]);

	const noted = useMemo(
		() =>
			marked === undefined
				? undefined
				: (at: number) => {
						const line = lines[at];

						return line !== undefined && isMarked(line, fileAt, marked);
					},
		[lines, fileAt, marked],
	);

	useColouredDiff(box, parts, noted);

	return (
		<div ref={box} className="overflow-x-auto">
			<div className="inline-block min-w-full align-top">
				{file.hunks.map((hunk, at) => (
					// Hunks never move within a file: their place is their identity.
					<Fragment key={at}>
						{gapBefore(hunk.hiddenBefore)}
						{hunk.lines.map((line, index) => {
							const side = line.kind === "removed" ? "old" : "new";
							const number = line.kind === "removed" ? line.old : line.new;
							const on = isMarked(line, fileAt, marked);

							return (
								<div
									// Lines never move within a hunk: their place is their identity.
									key={index}
									{...(onLine === undefined || number === undefined
										? {}
										: { "data-line": number, "data-side": side, "data-file": fileAt })}
									className={`${ROW_BOX} ${on ? MARKED_ROW : `border-transparent ${ROW[line.kind]}`}`}
								>
									<span
										className={`sticky left-0 flex shrink-0 self-stretch ${
											on ? MARKED_GUTTER : GUTTER[line.kind]
										}`}
									>
										{onLine === undefined || number === undefined ? (
											<span className={`${NUMBER} ${on ? MARKED_TEXT : NUMBER_TONE}`}>
												{number ?? ""}
											</span>
										) : (
											<button
												type="button"
												aria-label={`${LINE_NAME[line.kind]} ${number}`}
												aria-pressed={on}
												onClick={(event) => onLine(number, side, event.shiftKey, fileAt)}
												className={`${NUMBER} cursor-pointer hover:text-kumo-default ${
													on ? MARKED_TEXT : NUMBER_TONE
												}`}
											>
												{number}
											</button>
										)}
										<span
											aria-hidden
											className={`flex w-5 shrink-0 items-center ${SIGN_TONE[line.kind]}`}
										>
											{SIGN[line.kind]}
										</span>
									</span>
									<code
										className={`loopback-code pr-4 whitespace-pre ${
											on ? MARKED_TEXT : CODE_TONE[line.kind]
										}`}
									>
										{line.text === "" ? " " : <Characters words={line.text} />}
									</code>
								</div>
							);
						})}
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
function FileDiff({
	file,
	at,
	...picks
}: { readonly file: DiffFile; readonly at: number } & LinePicks) {
	const first = at === 0;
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
				title={markedText(file.path)}
				className={`flex w-full min-w-0 items-center gap-2.5 text-left text-kumo-subtle hover:text-kumo-default ${
					first ? "h-8" : "h-10"
				}`}
			>
				<Caret open={open} />
				<span className="min-w-0 truncate text-[16px] leading-6">
					{file.from === undefined ? null : (
						<span>
							<Characters words={file.from} /> →{" "}
						</span>
					)}
					<span>
						<Characters words={folder} />
					</span>
					<span className="font-semibold text-kumo-default">
						<Characters words={name} />
					</span>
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
						<Lines file={file} at={at} {...picks} />
					)}
				</div>
			)}
		</section>
	);
}

/** An edit's line, as DLN-0 tints it: green for an added line, red for a removed one. */
const EDIT_ROW = {
	context: "",
	added: "bg-(--loopback-diff-added,#3fb95014)",
	removed: "bg-(--loopback-diff-removed,#f8514914)",
} as const;

const EDIT_SIGN = {
	context: "",
	added: "text-(--loopback-diff-added-sign,#7ee29a)",
	removed: "text-(--loopback-diff-removed-sign,#f0857c)",
} as const;

const EDIT_TEXT = {
	context: "text-(--loopback-diff-text,#c4c4c8)",
	added: "text-(--loopback-diff-added-text,#e4e4e7)",
	removed: "text-(--loopback-diff-text,#c4c4c8)",
} as const;

/** The element an edit line's words are in: a deletion, an insertion, or neither. Built once. */
const wordsTag = Match.type<DiffLine["kind"]>().pipe(
	Match.when("removed", () => "del" as const),
	Match.when("added", () => "ins" as const),
	Match.orElse(() => "span" as const),
);

/** Lines of an edit, and the language they are in, if any: a file's, by its name. */
export interface EditPart {
	readonly language: string | undefined;
	readonly lines: ReadonlyArray<DiffLine>;
}

/** An edit's diff, each file's lines a part in the language its name says. */
function FileEdits({ files }: { readonly files: ReadonlyArray<DiffFile> }) {
	const parts = useMemo(
		() =>
			files.map((file) => ({
				language: languageOfPath(file.path),
				lines: file.hunks.flatMap((hunk) => hunk.lines),
			})),
		[files],
	);

	return <EditLines parts={parts} />;
}

/**
 * An edit's lines, as DLN-0 draws a permission prompt's Edit: in one quiet box, with no file heading
 * and no numbers, as an edit's strings carry no place in their file. Each line is 30 high, its sign
 * in a 44-wide column, then its words at 15/22, wrapping where they run past the box, as nothing of a
 * tool call is cut, in the colours of its part's language where it has one, and each character
 * that draws nothing shows as its code point. A removed line is a deletion and an added one an
 * insertion, to a screen reader. A line no line break ends says so under it, as git does. A
 * diagram's edits, in the thread, are drawn the same, as one part with no language.
 */
export function EditLines({ parts }: { readonly parts: ReadonlyArray<EditPart> }) {
	const box = useRef<HTMLDivElement>(null);
	const lines = parts.flatMap((part) => part.lines);
	useColouredDiff(box, parts, undefined);

	return (
		<div
			ref={box}
			className="flex flex-col rounded-xl border border-(--loopback-lines-edge,#ffffff14) bg-(--loopback-lines,#ffffff05) py-2"
		>
			{lines.map((line, at) => {
				const Words = wordsTag(line.kind);

				return (
					// Lines never move within an edit: their place is their identity.
					<Fragment key={at}>
						<div className={`flex min-h-[30px] items-start ${EDIT_ROW[line.kind]}`}>
							<span
								aria-hidden
								className={`w-11 shrink-0 py-1 text-center text-[15px] leading-[22px] ${EDIT_SIGN[line.kind]}`}
							>
								{SIGN[line.kind]}
							</span>
							<Words
								className={`loopback-code min-w-0 flex-1 py-1 pr-4 text-[15px] leading-[22px] whitespace-pre-wrap no-underline [overflow-wrap:anywhere] [tab-size:4] ${EDIT_TEXT[line.kind]}`}
							>
								{line.text === "" ? " " : <Characters words={line.text} />}
							</Words>
						</div>
						{line.noNewline === true ? (
							// As git marks the line before: the edit adds or takes away the file's last line break.
							<p className="py-1 pl-11 text-[14px] leading-5 text-(--loopback-diff-number,#8b8b93)">
								No newline at end of file
							</p>
						) : null}
					</Fragment>
				);
			})}
		</div>
	);
}

/**
 * A diff block, as AYI-0 draws one: each file it changes under its path, its lines in one column. A
 * diff that can't be read as one is shown as it came. `onLine` and `marked` number lines as the
 * contract's `diffLines` does: a removed line by its old number, an added or unchanged one by its new.
 * An `edit` is drawn as DLN-0 draws one. Drawn again only when one of those changes: a diff of
 * thousands of lines isn't drawn again for each key the person types beside it.
 */
export const DiffBlock = memo(function DiffBlock({
	block,
	edit = false,
	...picks
}: {
	readonly block: Extract<Block, { type: "diff" }>;
	/** Whether it is an edit's diff, drawn as DLN-0 draws one (`EditLines`), with no picks. */
	readonly edit?: boolean;
} & LinePicks) {
	const files = useMemo(() => diffFiles(block.diff, block.filename), [block.diff, block.filename]);

	if (edit) {
		return <FileEdits files={files} />;
	}

	if (files.length === 0) {
		return (
			<div className="flex flex-col gap-2">
				{block.filename === undefined ? null : (
					<p className="text-[15px] leading-[22px] text-kumo-subtle">
						<Characters words={block.filename} />
					</p>
				)}
				<PlainCode code={block.diff} />
			</div>
		);
	}

	return (
		<div className="flex flex-col">
			{files.map((file, at) => (
				// A block's files never move: their place is their identity.
				<FileDiff key={at} file={file} at={at} {...picks} />
			))}
		</div>
	);
});
