import type { ReactNode } from "react";
import { Mark } from "./wordmark.tsx";

/** The loop's mark, at the size a card page is headed by. */
const LOOP = <Mark width={48} />;

/**
 * A page that is one thing to do, alone on the canvas: signing in, joining a workspace, a link that
 * leads nowhere. A card in the middle, headed by a mark (the loop's, unless the page has its own),
 * what the page is, a line on it, and below them what to do. Words in `<strong>` in that line stand
 * out: an email address, a workspace's name. A compact mark (a workspace's tile) sits in line with
 * the title with `markInline`; a wide one (the loop, an agent's link) stays above it. A way back
 * from the page, where it has one, sits under the card (`below`).
 */
export function CardPage({
	mark = LOOP,
	markInline = false,
	title,
	description,
	children,
	below,
}: {
	readonly mark?: ReactNode;
	/** Sets the mark in line with the title, rather than above it. */
	readonly markInline?: boolean;
	readonly title: string;
	readonly description?: ReactNode;
	readonly children?: ReactNode;
	/** Under the card: a way back from the page, as the sign-in page's add mode has. */
	readonly below?: ReactNode;
}) {
	const heading = (
		<h1
			className={`${markInline ? "min-w-0" : "pt-3.5"} text-[28px] leading-[34px] font-bold tracking-[-0.02em] text-kumo-strong max-[16rem]:text-[24px] max-[16rem]:leading-[30px]`}
		>
			{title}
		</h1>
	);

	const card = (
		<div className="surface-card flex w-full max-w-[440px] flex-col gap-7 p-7 max-[16rem]:p-4 md:p-10">
			<div className="flex flex-col gap-2.5 wrap-anywhere">
				{markInline ? (
					<div className="flex items-center gap-4">
						{mark}
						{heading}
					</div>
				) : (
					<>
						{mark}
						{heading}
					</>
				)}
				{description === undefined ? null : (
					<p className="text-[16px] leading-6 text-kumo-subtle [&_strong]:font-semibold [&_strong]:text-kumo-default">
						{description}
					</p>
				)}
			</div>
			{children}
		</div>
	);

	return (
		<main className="canvas-dots flex min-h-full items-center justify-center px-4 py-10">
			{below === undefined ? (
				card
			) : (
				<div className="flex w-full max-w-[440px] flex-col items-center gap-5">
					{card}
					{below}
				</div>
			)}
		</main>
	);
}
