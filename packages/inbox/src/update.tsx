import { Banner, Tooltip } from "@cloudflare/kumo";
import type { Update } from "@loopbacktools/client";
import { ArrowClockwise } from "@phosphor-icons/react";
import { useEffect } from "react";
import { useUpdate } from "./context.tsx";
import { RailDivider } from "./list.tsx";
import { reloadPage } from "./page.ts";

const TITLE = "Loopback has been updated";

/** What the banner and the rail's mark say of an update, under its title. */
const descriptionOf = (update: Exclude<Update, "none">): string =>
	update === "required"
		? "This page reloads onto the new version when you next leave it. Anything you haven't sent is kept."
		: "Reload to use the new version.";

/**
 * Reloads the page onto a later revision of the contract, one this page can't fully read, at the
 * first moment that disturbs no one: as soon as the page is hidden, or at once if it already is. What
 * the person has written and not sent is kept in this browser, so the reload loses none of it. The
 * inbox runs it once, wherever it draws the update.
 */
export const useReloadWhenRequired = (): void => {
	const update = useUpdate();
	useEffect(() => {
		if (update !== "required") {
			return undefined;
		}

		const whenHidden = () => {
			if (document.visibilityState === "hidden") {
				reloadPage();
			}
		};

		whenHidden();
		document.addEventListener("visibilitychange", whenHidden);

		return () => document.removeEventListener("visibilitychange", whenHidden);
	}, [update]);
};

/**
 * Says when Loopback has been updated under the page. A later deploy of the same revision of the
 * contract is offered as a reload. A later revision is offered too, and reloads by itself once the
 * page is hidden (`useReloadWhenRequired`).
 */
export function UpdateBanner({ className }: { readonly className?: string }) {
	const update = useUpdate();

	if (update === "none") {
		return null;
	}

	return (
		<Banner
			size="sm"
			{...(className === undefined ? {} : { className })}
			icon={<ArrowClockwise />}
			title={TITLE}
			description={descriptionOf(update)}
			action={<Banner.Action onClick={reloadPage}>Reload</Banner.Action>}
		/>
	);
}

/**
 * The update on the list's rail, as the rail draws an ask: a tile in the banner's colours, its words
 * on hover, which reloads, set apart from the asks under it.
 */
export function UpdateMark() {
	const update = useUpdate();

	if (update === "none") {
		return null;
	}

	return (
		<>
			<Tooltip
				side="right"
				delay={150}
				content={
					<span className="flex max-w-72 flex-col gap-0.5 py-0.5">
						<span className="text-[14px] leading-5 font-semibold">{TITLE}</span>
						<span className="text-[14px] leading-5 [color:color-mix(in_srgb,currentColor_75%,transparent)]">
							{descriptionOf(update)}
						</span>
					</span>
				}
				render={
					<button
						type="button"
						aria-label={`Reload: ${TITLE}`}
						onClick={reloadPage}
						className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-kumo-info-tint text-kumo-info transition-colors hover:bg-kumo-info/20"
					/>
				}
			>
				<ArrowClockwise size={22} />
			</Tooltip>
			<RailDivider />
		</>
	);
}
