import { Banner } from "@cloudflare/kumo";
import type { ReactNode, Ref } from "react";

/**
 * On a phone the move is under the words, as wide as the notice: beside a button, a zoomed phone leaves
 * them hardly any room.
 */
const UNDER =
	"max-md:grid max-md:grid-cols-[auto_minmax(0,1fr)] max-md:items-start max-md:[&>div]:contents max-md:[&>div>:last-child]:col-span-2 max-md:[&>div>:last-child]:py-1";

/** As large as a finger needs it, wherever one presses it, also on a phone on its side. */
const MOVE =
	"max-md:min-h-11 max-md:w-full max-md:justify-center max-md:text-[15px] pointer-coarse:min-h-11 pointer-coarse:px-4";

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
				<Banner.Action
					className={MOVE}
					onClick={onMove}
					{...(moveRef === undefined ? {} : { ref: moveRef })}
				>
					{move}
				</Banner.Action>
			}
		/>
	);
}
