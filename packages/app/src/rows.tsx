import { Predicate } from "effect";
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
 * what can be done goes under, at the end, unless the row is `oneLine`. An address too long for its
 * line breaks inside, as the box around the rows would cut it off.
 */
export function Row({
	lead,
	title,
	note,
	detail,
	roomy = false,
	oneLine = false,
	children,
}: {
	readonly lead?: ReactNode;
	readonly title: ReactNode;
	/** Beside the name, quieter: "(you)". */
	readonly note?: string;
	readonly detail?: ReactNode;
	/** More room above and below, as a list of things to open has: 14px, not 12px. */
	readonly roomy?: boolean;
	/**
	 * Keeps what can be done on the row's line however narrow it is, as one Remove or a way in is
	 * beside each name in a group's people and the Groups list: the name is cut short with an ellipsis
	 * instead, and named whole in its `title` where it is words.
	 */
	readonly oneLine?: boolean;
	readonly children?: ReactNode;
}) {
	return (
		<li
			className={`relative flex items-center gap-x-3.5 gap-y-2 border-b border-kumo-hairline px-4 last:border-b-0 ${oneLine ? "flex-nowrap" : "flex-wrap"} ${roomy ? "py-3.5" : "py-3"}`}
		>
			{lead}
			<span className="flex min-w-0 flex-1 basis-40 flex-col gap-px wrap-anywhere">
				<span
					{...(oneLine && Predicate.isString(title) ? { title } : {})}
					className={`text-[16px] leading-[23px] font-semibold text-kumo-default ${oneLine ? "truncate" : ""}`}
				>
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
				<span className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2">
					{children}
				</span>
			)}
		</li>
	);
}
