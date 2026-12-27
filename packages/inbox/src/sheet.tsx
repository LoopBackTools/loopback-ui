import { Button } from "@cloudflare/kumo";
import { Dialog } from "@cloudflare/kumo/primitives/dialog";
import { ArrowLeft } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useNavigation } from "./context.tsx";
import { useWide } from "./hooks.ts";
import { WhoamiMark } from "./people.tsx";
import { StoppedMark } from "./stopped.tsx";
import { UpdateMark } from "./update.tsx";

/**
 * How wide what is open beside the list is drawn: the card's 960, beside the full list and beside its
 * rail alike, so an ask reads the same wherever the list is.
 */
export const useSheetWidth = (): string => "max-w-[960px]";

/**
 * Something of the host's in the column beside the list, as wide as the card under it: a banner
 * above the ask, say. Where it draws nothing, as a banner already answered does, it takes no room.
 */
export function Lane({ children }: { readonly children: ReactNode }) {
	const width = useSheetWidth();

	return (
		<div className="flex shrink-0 justify-center px-3 pt-3 has-[>div:empty]:hidden md:px-0">
			<div className={`w-full ${width}`}>{children}</div>
		</div>
	);
}

/**
 * The top of something open on a phone: the way back to the list, and at the right what the ask
 * offers there (`end`), as EPD-0 puts its snooze and FDW-0 its Share beside it, 4 apart. Ahead of
 * those, what the list would say and can't while it is out of sight, each as a tile: that Loopback has
 * been updated, that the inbox has stopped, and that Loopback couldn't say who the person is.
 */
export function PhoneBar({ end }: { readonly end?: ReactNode }) {
	const { onSelect } = useNavigation();

	return (
		<div
			data-phone-bar=""
			className="sticky top-0 z-10 -mx-5 flex min-h-11 items-center bg-kumo-canvas px-1.5 max-[16rem]:flex-wrap"
		>
			<Button
				variant="ghost"
				size="lg"
				icon={<ArrowLeft size={20} />}
				onClick={() => onSelect(null)}
				className="text-[17px]"
			>
				<span className="max-[16rem]:sr-only">Inbox</span>
			</Button>
			<div className="ml-auto flex min-w-0 gap-1 pr-0.5 max-[16rem]:gap-0 max-[16rem]:pr-0">
				<UpdateMark place="bar" />
				<StoppedMark place="bar" />
				<WhoamiMark place="bar" />
				{end}
			</div>
		</div>
	);
}

/**
 * A sheet that rises from the foot of a phone's screen over what is open, as BCL-0 draws one: a
 * handle, the title with `actions` beside it, and what it holds, scrolling under them. It is a Kumo
 * dialog: the page behind it is dimmed and out of reach until it closes, by Escape or a tap on the
 * page behind. A `fit` sheet is as tall as what it holds, as a menu become a sheet is; otherwise it
 * stands as tall as BCL-0's. A `menu` sheet is a menu become a sheet as EPD-0 draws one: as tall as
 * what it holds, on its own lighter surface, rounder, its title the first line of what it holds,
 * with no rule under it.
 */
export function BottomSheet({
	open,
	onClose,
	title,
	actions,
	fit = false,
	menu = false,
	children,
}: {
	readonly open: boolean;
	readonly onClose: () => void;
	readonly title: string;
	/** Beside the title, at the right: the tabs of what the sheet holds, say. */
	readonly actions?: ReactNode;
	/** Whether it is only as tall as what it holds. */
	readonly fit?: boolean;
	/** Whether it is drawn as EPD-0's menu, as tall as what it holds. */
	readonly menu?: boolean;
	readonly children: ReactNode;
}) {
	const shut = (next: boolean) => {
		if (!next) {
			onClose();
		}
	};

	if (menu) {
		return (
			<Dialog.Root open={open} onOpenChange={shut}>
				<Dialog.Portal>
					<Dialog.Backdrop className="fixed inset-0 z-40 bg-(--loopback-scrim,rgb(0_0_0/0.6))" />
					<Dialog.Popup className="fixed inset-x-0 bottom-0 z-50 flex max-h-[calc(100dvh-48px)] flex-col rounded-t-3xl border-t border-(--loopback-menu-sheet-edge,#ffffff1f) bg-(--loopback-menu-sheet,#222328) px-3 pt-2 pb-[max(env(safe-area-inset-bottom),34px)] outline-none">
						<div aria-hidden className="flex shrink-0 justify-center pt-1 pb-2.5">
							<span className="h-[5px] w-10 rounded-[3px] bg-(--loopback-menu-sheet-handle,#ffffff40)" />
						</div>
						<Dialog.Title className="shrink-0 px-3 pt-1 pb-2.5 text-[17px] leading-6 font-bold text-kumo-strong">
							{title}
						</Dialog.Title>
						<div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
					</Dialog.Popup>
				</Dialog.Portal>
			</Dialog.Root>
		);
	}

	return (
		<Dialog.Root open={open} onOpenChange={shut}>
			<Dialog.Portal>
				<Dialog.Backdrop className="fixed inset-0 z-40 bg-(--loopback-scrim,rgb(0_0_0/0.6))" />
				<Dialog.Popup
					className={`surface-sheet fixed inset-x-0 bottom-0 z-50 flex max-h-[calc(100dvh-48px)] flex-col outline-none ${fit ? "" : "h-[660px]"}`}
				>
					<div aria-hidden className="flex shrink-0 justify-center pt-2.5">
						<span className="h-[5px] w-10 rounded-[3px] bg-(--loopback-handle,var(--color-kumo-line))" />
					</div>
					<div className="flex h-14 shrink-0 items-center gap-3 border-b border-(--loopback-rule,var(--color-kumo-hairline)) px-5">
						<Dialog.Title className="text-[17px] leading-6 font-semibold text-kumo-strong">
							{title}
						</Dialog.Title>
						<span className="flex-1" />
						{actions}
					</div>
					<div className="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
						{children}
					</div>
				</Dialog.Popup>
			</Dialog.Portal>
		</Dialog.Root>
	);
}

/**
 * A card on the canvas beside the list, drawn as an ask is: for a page of the host's own inside the
 * inbox, through `Inbox`'s `main`. On a phone it takes the screen, with the way back to the list.
 */
export function Sheet({ children }: { readonly children: ReactNode }) {
	const wide = useWide();
	const width = useSheetWidth();

	// The same elements in either layout, drawn otherwise, so what is written on the page and what is
	// open in it outlive a phone turned on its side and a page zoomed.
	return (
		<div
			className={
				wide ? "flex flex-1 flex-col items-center pt-3 pb-3" : "flex flex-1 flex-col px-5 pb-10"
			}
		>
			{wide ? null : <PhoneBar />}
			<article
				className={
					wide
						? `surface-card flex w-full ${width} flex-col px-10 pt-9 pb-10`
						: "flex flex-col pt-2"
				}
			>
				{children}
			</article>
		</div>
	);
}
