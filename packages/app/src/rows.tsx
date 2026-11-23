import type { ReactNode } from "react";

/** A few things of the same kind, one to a row, in a box: a workspace's members, a person's agents. */
export function Rows({
	label,
	children,
}: {
	readonly label?: string;
	readonly children: ReactNode;
}) {
	return (
		<ul
			aria-label={label}
			className="flex flex-col overflow-clip rounded-xl border border-(--loopback-field-edge)"
		>
			{children}
		</ul>
	);
}

/**
 * One of them: what leads it (an avatar, a tile, an icon), its name with a quiet note beside it, a
 * line about it, and what can be done to it at the end. Where the row is too narrow for all of it,
 * what can be done goes under, at the end.
 */
export function Row({
	lead,
	title,
	note,
	detail,
	roomy = false,
	children,
}: {
	readonly lead?: ReactNode;
	readonly title: ReactNode;
	/** Beside the name, quieter: "(you)". */
	readonly note?: string;
	readonly detail?: ReactNode;
	/** More room above and below, as a list of things to open has: 14px, not 12px. */
	readonly roomy?: boolean;
	readonly children?: ReactNode;
}) {
	return (
		<li
			className={`relative flex flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-kumo-hairline px-4 last:border-b-0 ${roomy ? "py-3.5" : "py-3"}`}
		>
			{lead}
			<span className="flex min-w-0 flex-1 basis-40 flex-col gap-px">
				<span className="text-[16px] leading-[23px] font-semibold text-kumo-default">
					{title}
					{note === undefined ? null : (
						<span className="font-normal text-kumo-subtle"> {note}</span>
					)}
				</span>
				{detail === undefined ? null : (
					<span className="text-[14px] leading-5 text-kumo-subtle">{detail}</span>
				)}
			</span>
			{children === undefined ? null : (
				<span className="ml-auto flex shrink-0 items-center gap-2">{children}</span>
			)}
		</li>
	);
}
