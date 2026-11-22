import type { ReactNode } from "react";

/**
 * A character that draws nothing and that nothing needs: default-ignorable, but for the joiner and
 * the selectors that shape an emoji. Bidi's controls are among them, which reorder the words around
 * them without drawing themselves, so that a command reads as other than it runs (Trojan Source). A
 * plan's line holding one flags, and wherever a person approves what an agent wrote each draws as its
 * code point (`Characters`).
 */
export const UNSEEN = /(?!\u200D|\uFE0E|\uFE0F)\p{Default_Ignorable_Code_Point}/u;

/** A code point as the page names it: "U+E0041". */
export const codePoint = (character: string): string =>
	`U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;

/** Whether any of some text holds a character that draws nothing (`UNSEEN`). */
export const holdsUnseen = (texts: ReadonlyArray<string | undefined>): boolean =>
	texts.some((text) => text !== undefined && UNSEEN.test(text));

/**
 * Text an agent wrote as it is, each character that draws nothing (`UNSEEN`: a bidi control, a tag
 * character, a zero-width space) shown as its code point in the hidden line's style, so nothing a
 * person approves hides one or is reordered by one. The text itself is unchanged: what copies it
 * copies it as it came.
 */
export function Characters({ words }: { readonly words: string }) {
	if (!UNSEEN.test(words)) {
		return words;
	}

	const parts: Array<ReactNode> = [];
	let run = "";
	let at = 0;

	for (const character of words) {
		if (UNSEEN.test(character)) {
			if (run !== "") {
				parts.push(run);
			}

			run = "";
			parts.push(
				<span
					key={at}
					className="mx-px rounded-[4px] border border-(--loopback-caution-line-edge,#f2b65a59) bg-(--loopback-caution-line,#f2b65a1f) px-1 text-[14px] leading-5 text-(--loopback-caution-text,#f7d8a0)"
				>
					{codePoint(character)}
				</span>,
			);
		} else {
			run += character;
		}

		at += character.length;
	}

	if (run !== "") {
		parts.push(run);
	}

	return <>{parts}</>;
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

/**
 * D7B-0's warning, above what holds something that doesn't show: a plan's hidden lines, or a tool
 * call's characters that draw nothing. Neither the waiting orange, nor a diff's green or red.
 */
export function Warning({ children }: { readonly children: string }) {
	return (
		<p className="flex items-center gap-3 rounded-[10px] border border-(--loopback-caution-edge,#f2b65a40) bg-(--loopback-caution,#f2b65a14) px-4 py-3 text-[15px] leading-[22px] text-(--loopback-caution-text,#f7d8a0)">
			<WarningMark />
			<span>{children}</span>
		</p>
	);
}
