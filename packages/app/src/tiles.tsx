import { initials, PictureEdge } from "@loopbacktools/inbox";
import { UserCircle } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useState } from "react";

/**
 * How large a person's picture is, its corners, and their initials in it: small picking people, a
 * little larger in a row, and large heading their account, where they change their picture. Square
 * at every size, as a workspace's tile is. On their own account button, at the foot of the list and
 * on the rail, it is the workspace's tile beside it, the whole 48 square (`TILE_SIZE.foot`).
 */
const AVATAR_SIZE = {
	sm: "size-8 rounded-lg text-[14px]",
	md: "size-9 rounded-lg text-[14px]",
	lg: "size-14 rounded-[14px] text-[20px]",
	foot: "size-12 rounded-lg text-[18px] leading-6",
} as const;

/** The figure that stands in for someone with no name, as wide as the picture it takes the place of. */
const FIGURE_SIZE = { sm: 30, md: 36, lg: 56, foot: 48 } as const;

/**
 * A tile's face: the picture at `src` filling it, with `fallback` (the letter or initials) on its
 * `tone` showing while the picture loads and for good if it fails. The picture is decorative: the
 * name is beside it.
 *
 * The tone is the fallback's own, never the tile's: a fill behind the picture shows through the
 * soft pixels of its rounded corners as a faint ring, so once the picture is in, nothing is drawn
 * behind or around it. The line inside its edge is over it (`PictureEdge`).
 */
function Face({
	src,
	fallback,
	tone,
}: {
	readonly src: string | undefined;
	readonly fallback: ReactNode;
	/** The fill and the colour of the fallback. */
	readonly tone: string;
}) {
	// Which address has loaded or failed, so a new address starts over rather than inheriting.
	const [seen, setSeen] = useState<{ readonly src: string; readonly state: "loaded" | "failed" }>();
	const state = seen !== undefined && seen.src === src ? seen.state : undefined;

	const face = (
		<span className={`absolute inset-0 flex items-center justify-center rounded-[inherit] ${tone}`}>
			{fallback}
		</span>
	);

	if (src === undefined || state === "failed") {
		return face;
	}

	return (
		<>
			{state === "loaded" ? null : face}
			<img
				alt=""
				src={src}
				onLoad={() => setSeen({ src, state: "loaded" })}
				onError={() => setSeen({ src, state: "failed" })}
				className={`absolute inset-0 size-full rounded-[inherit] object-cover ${
					state === "loaded" ? "" : "opacity-0"
				}`}
			/>
		</>
	);
}

/**
 * A person, as their picture or their initials, square: filled for the person reading, plain for
 * anyone else. A figure stands in where the deployment has no name
 * for them.
 */
export function Avatar({
	name,
	you = true,
	size = "sm",
	picture,
}: {
	readonly name: string | undefined;
	/** Whether this is the person reading, who is drawn filled. */
	readonly you?: boolean;
	readonly size?: keyof typeof AVATAR_SIZE;
	/** The address of their picture, where they have one. */
	readonly picture?: string | undefined;
}) {
	const figure = <UserCircle size={FIGURE_SIZE[size]} className="shrink-0" />;

	return name === undefined && picture === undefined ? (
		figure
	) : (
		<span aria-hidden className={`relative flex ${AVATAR_SIZE[size]} shrink-0 font-semibold`}>
			<Face
				src={picture}
				fallback={name === undefined ? figure : initials(name)}
				tone={you ? "bg-kumo-brand text-kumo-inverse" : "bg-(--loopback-row-on) text-kumo-default"}
			/>
			<PictureEdge />
		</span>
	);
}

/**
 * How large a workspace's tile is, its corners and its letter: small in the switcher's menu, the
 * whole 48 square of its button at the foot of the list, with the person's picture's corners, large
 * heading an invitation, and larger still heading the workspace's settings, where its picture is
 * changed.
 */
const TILE_SIZE = {
	sm: "size-[30px] rounded-lg text-[15px]",
	foot: "size-12 rounded-lg text-[20px] leading-6",
	lg: "size-[52px] rounded-[14px] text-[24px] leading-7",
	xl: "size-[72px] rounded-[18px] text-[32px] leading-[38px]",
} as const;

/**
 * A workspace's tile: the first letter of its name, filled for the one open, or on its own as the
 * mark of a page about it. A `picture` fills the tile, the letter showing while it loads and if it
 * can't.
 */
export function WorkspaceTile({
	name,
	current = true,
	size = "sm",
	picture,
}: {
	readonly name: string;
	readonly current?: boolean;
	readonly size?: keyof typeof TILE_SIZE;
	/** The address of its picture, where it has one: drawn in place of the letter. */
	readonly picture?: string | undefined;
}) {
	return (
		<span aria-hidden className={`relative flex ${TILE_SIZE[size]} shrink-0 font-bold`}>
			<Face
				src={picture}
				fallback={name.trim().charAt(0).toUpperCase() || "?"}
				tone={
					current ? "bg-kumo-brand text-kumo-inverse" : "bg-(--loopback-row-on) text-kumo-default"
				}
			/>
			<PictureEdge />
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
