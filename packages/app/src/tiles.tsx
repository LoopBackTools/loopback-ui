import { UserCircle } from "@phosphor-icons/react";
import type { ReactNode } from "react";

/** Initials for an avatar: "Zane Brooks" is ZB. */
export const initials = (name: string): string =>
	name
		.split(/\s+/)
		.filter((word) => word !== "")
		.slice(0, 2)
		.map((word) => word.charAt(0).toUpperCase())
		.join("");

const AVATAR_SIZE = { sm: "size-8", md: "size-9" } as const;

/**
 * A person, as a circle of their initials: filled for the person reading, plain for anyone else. A
 * figure stands in where the deployment has no name for them.
 */
export function Avatar({
	name,
	you = true,
	size = "sm",
}: {
	readonly name: string | undefined;
	/** Whether this is the person reading, who is drawn filled. */
	readonly you?: boolean;
	readonly size?: keyof typeof AVATAR_SIZE;
}) {
	return name === undefined ? (
		<UserCircle size={size === "sm" ? 30 : 36} className="shrink-0" />
	) : (
		<span
			aria-hidden
			className={`flex ${AVATAR_SIZE[size]} shrink-0 items-center justify-center rounded-full text-[14px] font-semibold ${
				you ? "bg-kumo-brand text-kumo-inverse" : "bg-(--loopback-row-on) text-kumo-default"
			}`}
		>
			{initials(name)}
		</span>
	);
}

const TILE_SIZE = {
	sm: "size-[30px] rounded-lg text-[15px]",
	lg: "size-[52px] rounded-[14px] text-[24px] leading-7",
} as const;

/**
 * A workspace's tile: the first letter of its name, filled for the one open, or on its own as the
 * mark of a page about it. Small in the switcher, large heading an invitation.
 */
export function WorkspaceTile({
	name,
	current = true,
	size = "sm",
}: {
	readonly name: string;
	readonly current?: boolean;
	readonly size?: keyof typeof TILE_SIZE;
}) {
	return (
		<span
			aria-hidden
			className={`flex ${TILE_SIZE[size]} shrink-0 items-center justify-center font-bold ${
				current ? "bg-kumo-brand text-kumo-inverse" : "bg-(--loopback-row-on) text-kumo-default"
			}`}
		>
			{name.trim().charAt(0).toUpperCase() || "?"}
		</span>
	);
}

/** An icon on a soft square, leading a row or a banner: an agent's terminal, a passkey's key. */
export function IconTile({ children }: { readonly children: ReactNode }) {
	return (
		<span
			aria-hidden
			className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-(--loopback-row-on) text-kumo-default"
		>
			{children}
		</span>
	);
}
