import { Tooltip } from "@cloudflare/kumo";
import type { ReactNode } from "react";

/** A notice's colours, as its banner has them: the update's blue, or a failure's red. */
const TONES = {
	info: "bg-kumo-info-tint text-kumo-info hover:bg-kumo-info/20",
	danger: "bg-kumo-danger-tint text-kumo-danger hover:bg-kumo-danger/20",
} as const;

/**
 * A notice the list can't show, as a tile in its banner's colours, which does what the banner offers
 * when pressed: on the list's rail, as the rail draws an ask, its words on hover beside it; in a
 * phone's bar, as the bar's own buttons are drawn, its words its name, as theirs are, as a phone has
 * no hover. Named for what it does and the notice it is: "Reload: Loopback has been updated".
 */
export function NoticeMark({
	place,
	tone,
	icon,
	title,
	description,
	action,
	onPress,
}: {
	readonly place: "rail" | "bar";
	readonly tone: keyof typeof TONES;
	readonly icon: ReactNode;
	/** The banner's title. */
	readonly title: string;
	/** What the banner says under its title. */
	readonly description: string;
	/** The banner's action, which pressing the tile does. */
	readonly action: string;
	readonly onPress: () => void;
}) {
	const label = `${action}: ${title}`;

	if (place === "bar") {
		return (
			<button
				type="button"
				aria-label={label}
				onClick={onPress}
				className={`flex h-11 min-w-11 shrink-0 items-center justify-center rounded-[10px] transition-colors ${TONES[tone]}`}
			>
				{icon}
			</button>
		);
	}

	return (
		<Tooltip
			side="right"
			delay={150}
			content={
				<span className="flex max-w-72 flex-col gap-0.5 py-0.5">
					<span className="text-[14px] leading-5 font-semibold">{title}</span>
					<span className="text-[14px] leading-5 [color:color-mix(in_srgb,currentColor_75%,transparent)]">
						{description}
					</span>
				</span>
			}
			render={
				<button
					type="button"
					aria-label={label}
					onClick={onPress}
					className={`flex size-12 shrink-0 items-center justify-center rounded-xl transition-colors ${TONES[tone]}`}
				/>
			}
		>
			{icon}
		</Tooltip>
	);
}
