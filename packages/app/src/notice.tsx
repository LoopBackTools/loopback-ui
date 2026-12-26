import { useFocusPast } from "@loopbacktools/inbox";
import { useRef } from "react";
import type { ReactNode } from "react";
import { IconTile } from "./tiles.tsx";

/**
 * Something a deployment asks of the person while they work, as a slim card above what is open:
 * saving a passkey, say. Its buttons, at their small size, go at the end; where the card itself is
 * narrow, as on a phone, they take a row of their own under what it says and share its width. Once it is
 * answered and gone, the focus goes on to the heading of what stands under it.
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
	const card = useRef<HTMLElement>(null);
	useFocusPast(card);

	return (
		<section
			ref={card}
			aria-label={title}
			className="surface-card @container flex flex-wrap items-center gap-x-4 gap-y-3 rounded-2xl! py-3.5 pr-3.5 pl-5"
		>
			{icon === undefined ? null : <IconTile>{icon}</IconTile>}
			<div className="flex min-w-[min(15rem,100%)] flex-1 flex-col gap-px">
				<p className="text-[16px] leading-[23px] font-semibold text-kumo-default">{title}</p>
				{description === undefined ? null : (
					<p className="text-[15px] leading-[22px] text-kumo-subtle">{description}</p>
				)}
			</div>
			{children === undefined ? null : (
				<div className="flex w-full flex-wrap items-center gap-2.5 *:flex-1 @[34rem]:ml-auto @[34rem]:w-auto @[34rem]:gap-4 @[34rem]:*:flex-none">
					{children}
				</div>
			)}
		</section>
	);
}
