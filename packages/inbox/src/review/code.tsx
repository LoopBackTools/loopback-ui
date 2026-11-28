import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Characters } from "../unseen.tsx";
import { useColouredLines, useColouredWhole } from "./paint.ts";

/**
 * A line's row, as AYI-0 draws a diff's: 28 high, its number in a 52-wide column, a 20-wide column
 * after it (a diff's sign, or what a comment puts beside the line), then the code. The 3-wide edge on
 * the left is white on a line a comment is on.
 */
const ROW = "flex h-7 shrink-0 items-center border-l-[3px] text-[14px] leading-5";

/** The same row where its line wraps: as tall as its line, its number and side by its first line. */
const WRAPPED_ROW = "flex min-h-7 shrink-0 items-start border-l-[3px] py-1 text-[14px] leading-5";
const NUMBER = "w-[52px] shrink-0 pr-[14px] text-right tabular-nums select-none";
const SIDE = "flex w-5 shrink-0 items-center";

/** A number's colour, a line's code's, and both on a line a comment is on. */
const NUMBER_TEXT = "text-(--loopback-line-number,var(--text-color-kumo-subtle))";
const CODE_TEXT = "text-(--loopback-line-text,var(--text-color-kumo-default))";
const MARKED_TEXT = "text-(--loopback-line-marked-text,var(--text-color-kumo-default))";

/**
 * Lines of code, numbered from where they start in their file, in AYI-0's greys, and in colour where
 * `language` names one a grammar knows, as the palette board colours code (`useColouredLines`). A
 * line's number takes the person's pick when `onLine` is given: a click picks the line, and with
 * Shift held runs on from the last one picked; each line then says which it is (`data-line`), so
 * words selected on it can be commented on. `marked` says which lines a comment is on, each drawn
 * in white, uncoloured. Lines too long for the box scroll it sideways, or with `wrap` wrap inside it,
 * as a permission prompt's Write shows its file: whole, and never wider than the card. Each
 * character that draws nothing shows as its code point (`Characters`). Drawn again only when what it
 * is given changes: thousands of lines aren't drawn again for each key the person types beside them.
 */
export const CodeLines = memo(function CodeLines({
	code,
	language,
	startLine = 1,
	gutter,
	onLine,
	marked,
	wrap = false,
}: {
	readonly code: string;
	/** The language the code is in, as the agent named it or its file's extension does. */
	readonly language?: string | undefined;
	/** The file's line the first of these is, as the agent gave it. */
	readonly startLine?: number;
	/** What goes beside a line's number, by the line's number. */
	readonly gutter?: (line: number) => ReactNode;
	readonly onLine?: (line: number, extend: boolean) => void;
	readonly marked?: (line: number) => boolean;
	/** Whether a line too long for the box wraps inside it, rather than scrolling the box sideways. */
	readonly wrap?: boolean;
}) {
	const lines = useMemo(() => code.replace(/\n$/, "").split("\n"), [code]);
	const box = useRef<HTMLDivElement>(null);

	const plain = useMemo(
		() => (marked === undefined ? undefined : (at: number) => marked(startLine + at)),
		[marked, startLine],
	);

	useColouredLines(box, lines, language, plain);

	return (
		<div
			ref={box}
			className={`rounded-xl border border-(--loopback-lines-edge,var(--color-kumo-hairline)) bg-(--loopback-lines,var(--color-kumo-recessed)) py-2 ${
				wrap ? "" : "overflow-x-auto"
			}`}
		>
			<div className={wrap ? "flex flex-col" : "inline-flex min-w-full flex-col align-top"}>
				{lines.map((text, at) => {
					const line = startLine + at;
					const on = marked?.(line) === true;

					return (
						<div
							// A block's lines never move: their place is their identity.
							key={at}
							{...(onLine === undefined ? {} : { "data-line": line })}
							className={`${wrap ? WRAPPED_ROW : ROW} ${
								on
									? "border-(--loopback-line-marked-edge,var(--text-color-kumo-default)) bg-(--loopback-line-marked,var(--color-kumo-tint))"
									: "border-transparent"
							}`}
						>
							{onLine === undefined ? (
								<span
									data-testid="line-number"
									className={`${NUMBER} ${on ? MARKED_TEXT : NUMBER_TEXT}`}
								>
									{line}
								</span>
							) : (
								<button
									type="button"
									data-testid="line-number"
									aria-label={`Line ${line}`}
									aria-pressed={on}
									onClick={(event) => onLine(line, event.shiftKey)}
									className={`${NUMBER} cursor-pointer hover:text-kumo-default ${
										on ? MARKED_TEXT : NUMBER_TEXT
									}`}
								>
									{line}
								</button>
							)}
							<span className={SIDE}>{gutter?.(line)}</span>
							<code
								className={`loopback-code pr-4 ${
									wrap
										? "min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]"
										: "whitespace-pre"
								} ${on ? MARKED_TEXT : CODE_TEXT}`}
							>
								{text === "" ? " " : <Characters words={text} />}
							</code>
						</div>
					);
				})}
			</div>
		</div>
	);
});

/**
 * The browser as a page has it, outside a secure context too, as on a self-hosted inbox served over
 * plain http: there, it gives the page no clipboard, though the DOM's types give every page one.
 */
interface Browser {
	readonly clipboard?: Clipboard | undefined;
}

/** The browser's clipboard, where it gives the page one. */
const clipboard = (): Clipboard | undefined => {
	const browser: Browser = navigator;

	return browser.clipboard;
};

/**
 * A button that copies `text`, as BOQ-0's command has, saying so for a moment once it has. Where the
 * browser has no clipboard, or refuses to write to it, it copies nothing and says nothing.
 */
export function CopyButton({ text }: { readonly text: string }) {
	const [copied, setCopied] = useState(false);
	useEffect(() => {
		if (!copied) {
			return undefined;
		}

		const timer = setTimeout(() => setCopied(false), 2000);

		return () => clearTimeout(timer);
	}, [copied]);

	return (
		<button
			type="button"
			onClick={() => {
				clipboard()
					?.writeText(text)
					.then(
						() => setCopied(true),
						() => {},
					);
			}}
			className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-(--loopback-copy-edge,var(--color-kumo-line)) bg-(--loopback-button,var(--color-kumo-base)) px-2.5 text-[14px] leading-5 font-medium text-kumo-default hover:bg-(--loopback-row-on,var(--color-kumo-tint))"
		>
			<svg aria-hidden width="14" height="14" viewBox="0 0 24 24">
				<rect
					x="8"
					y="8"
					width="12"
					height="12"
					rx="2"
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
				/>
				<path
					d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"
					fill="none"
					stroke="currentColor"
					strokeWidth="2"
				/>
			</svg>
			{copied ? "Copied" : "Copy"}
		</button>
	);
}

/**
 * Code with no file and no lines to number, shown as it came: a snippet in markdown, or a diff that
 * can't be read as one. In the code box's greys, in colour where `language` names one a grammar
 * knows, each character that draws nothing as its code point, with a Copy button beside it that
 * copies the code as it came. Lines too long for the box scroll it sideways, or with `wrap` wrap
 * inside it, as a plan's must: words scrolled past the box's edge are words the person approving it
 * never sees.
 */
export function PlainCode({
	code,
	language,
	wrap = false,
}: {
	readonly code: string;
	/** The language the code is in, as its fence names it. */
	readonly language?: string | undefined;
	readonly wrap?: boolean;
}) {
	const text = code.replace(/\n$/, "");
	const words = useRef<HTMLElement>(null);
	useColouredWhole(words, text, language);

	return (
		<div className="flex items-start gap-3 rounded-xl border border-(--loopback-lines-edge,var(--color-kumo-hairline)) bg-(--loopback-lines,var(--color-kumo-recessed)) py-2 pr-2 pl-4">
			<pre
				className={`loopback-code min-w-0 flex-1 py-1.5 text-[14px] leading-5 [tab-size:4] ${
					wrap ? "whitespace-pre-wrap wrap-anywhere" : "overflow-x-auto"
				}`}
			>
				<code
					ref={words}
					className="loopback-code text-(--loopback-line-text,var(--text-color-kumo-default))"
				>
					<Characters words={text} />
				</code>
			</pre>
			<CopyButton text={text} />
		</div>
	);
}
