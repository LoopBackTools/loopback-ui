import type { ReactNode } from "react";
import { Mark } from "./wordmark.tsx";

/** The loop's mark, at the size a card page is headed by. */
const LOOP = <Mark width={48} />;

/**
 * A page that is one thing to do, alone on the canvas: signing in, joining a workspace, a link that
 * leads nowhere. A card in the middle, headed by a mark (the loop's, unless the page has its own),
 * what the page is, a line on it, and below them what to do. Words in `<strong>` in that line stand
 * out: an email address, a workspace's name.
 */
export function CardPage({
	mark = LOOP,
	title,
	description,
	children,
}: {
	readonly mark?: ReactNode;
	readonly title: string;
	readonly description?: ReactNode;
	readonly children?: ReactNode;
}) {
	return (
		<main className="canvas-dots flex min-h-full items-center justify-center px-4 py-10">
			<div className="surface-card flex w-full max-w-[440px] flex-col gap-7 p-7 md:p-10">
				<div className="flex flex-col gap-2.5">
					{mark}
					<h1 className="pt-3.5 text-[28px] leading-[34px] font-bold tracking-[-0.02em] text-kumo-strong">
						{title}
					</h1>
					{description === undefined ? null : (
						<p className="text-[16px] leading-6 text-kumo-subtle [&_strong]:font-semibold [&_strong]:text-kumo-default">
							{description}
						</p>
					)}
				</div>
				{children}
			</div>
		</main>
	);
}
