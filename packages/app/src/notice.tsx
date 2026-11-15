import type { ReactNode } from "react";
import { IconTile } from "./tiles.tsx";

/**
 * Something a deployment asks of the person while they work, as a slim card above what is open:
 * saving a passkey, say. Its buttons, at their small size, go at the end; where the card is narrow
 * they go under what it says.
 */
export function Notice({
	icon,
	title,
	description,
	children,
}: {
	readonly icon?: ReactNode;
	readonly title: string;
	readonly description?: ReactNode;
	readonly children?: ReactNode;
}) {
	return (
		<section
			aria-label={title}
			className="surface-card flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl! py-3.5 pr-3.5 pl-5"
		>
			{icon === undefined ? null : <IconTile>{icon}</IconTile>}
			<div className="flex min-w-60 flex-1 flex-col gap-px">
				<p className="text-[16px] leading-[23px] font-semibold text-kumo-default">{title}</p>
				{description === undefined ? null : (
					<p className="text-[15px] leading-[22px] text-kumo-subtle">{description}</p>
				)}
			</div>
			{children === undefined ? null : (
				<div className="ml-auto flex items-center gap-4">{children}</div>
			)}
		</section>
	);
}
