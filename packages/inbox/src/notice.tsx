import { Banner } from "@cloudflare/kumo";
import type { ReactNode, Ref } from "react";
import { buttonTone } from "./tone.ts";

/**
 * On a phone the move is under the words, as wide as the notice: beside a button, a zoomed phone leaves
 * them hardly any room.
 */
const UNDER =
	"max-md:grid max-md:grid-cols-[auto_minmax(0,1fr)] max-md:items-start max-md:[&>div]:contents max-md:[&>div>:last-child]:col-span-2 max-md:[&>div>:last-child]:py-1 short:max-md:[&>div>:last-child]:py-0";

/**
 * Drawn as the dock's other moves are, not in the notice's colour: pressing it loses nothing. As large
 * as a finger needs it, wherever one presses it, also on a phone on its side. Under the words at a zoomed
 * desk (`short`) it is lower, as a mouse needs no more: at 400% it has to stand in view with them.
 */
const MOVE = `flex min-h-6 items-center justify-center rounded-md px-2 text-[14px] leading-5 transition-colors max-md:min-h-11 max-md:w-full max-md:rounded-[10px] max-md:text-[15px] pointer-coarse:min-h-11 pointer-coarse:px-4 short:max-md:min-h-8 ${buttonTone.secondary}`;

/** What the inbox says over the list or over what is open, and the one move that may help. */
export function NoticeBanner({
	tone,
	icon,
	title,
	description,
	move,
	onMove,
	moveRef,
}: {
	readonly tone: "info" | "danger";
	readonly icon: ReactNode;
	readonly title: string;
	readonly description: ReactNode;
	readonly move: string;
	readonly onMove: () => void;
	readonly moveRef?: Ref<HTMLButtonElement>;
}) {
	return (
		<Banner
			size="sm"
			variant={tone === "info" ? "default" : "error"}
			icon={icon}
			title={title}
			description={description}
			className={UNDER}
			action={
				<button
					type="button"
					className={MOVE}
					onClick={onMove}
					{...(moveRef === undefined ? {} : { ref: moveRef })}
				>
					{move}
				</button>
			}
		/>
	);
}
