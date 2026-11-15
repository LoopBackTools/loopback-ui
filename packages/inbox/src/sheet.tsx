import { Button } from "@cloudflare/kumo";
import { ArrowLeft } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useNavigation, useSidebar } from "./context.tsx";
import { useWide } from "./hooks.ts";

/**
 * How wide what is open beside the list is drawn: a reading width beside the full list, and the
 * canvas, less its gap, beside the rail.
 */
export const useSheetWidth = (): string =>
	useSidebar().collapsed ? "max-w-none" : "max-w-[960px]";

/**
 * Something of the host's in the column beside the list, as wide as the card under it: a banner
 * above the ask, say. Where it draws nothing, as a banner already answered does, it takes no room.
 */
export function Lane({ children }: { readonly children: ReactNode }) {
	const width = useSheetWidth();
	return (
		<div className="flex shrink-0 justify-center px-3 pt-3 has-[>div:empty]:hidden md:px-4">
			<div className={`w-full ${width}`}>{children}</div>
		</div>
	);
}

/** The top of something open on a phone: the way back to the list. */
export function PhoneBar() {
	const { onSelect } = useNavigation();
	return (
		<div className="sticky top-0 z-10 -mx-5 flex h-11 items-center bg-kumo-canvas px-1.5">
			<Button
				variant="ghost"
				size="lg"
				icon={<ArrowLeft size={20} />}
				onClick={() => onSelect(null)}
				className="text-[17px]"
			>
				Inbox
			</Button>
		</div>
	);
}

/**
 * A card on the canvas beside the list, drawn as an ask is: for a page of the host's own inside the
 * inbox, through `Inbox`'s `main`. On a phone it takes the screen, with the way back to the list.
 */
export function Sheet({ children }: { readonly children: ReactNode }) {
	const wide = useWide();
	const width = useSheetWidth();
	if (!wide) {
		return (
			<article className="flex flex-1 flex-col px-5 pb-10">
				<PhoneBar />
				<div className="flex flex-col pt-2">{children}</div>
			</article>
		);
	}
	return (
		<div className="flex flex-1 flex-col items-center px-4 pt-3 pb-3">
			<article className={`surface-card flex w-full ${width} flex-col px-10 pt-9 pb-10`}>
				{children}
			</article>
		</div>
	);
}
