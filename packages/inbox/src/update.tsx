import { Banner } from "@cloudflare/kumo";
import type { Update } from "@loopbacktools/client";
import { ArrowClockwise } from "@phosphor-icons/react";
import { Effect } from "effect";
import { useEffect } from "react";
import { useClient, useUpdate } from "./context.tsx";
import { useOnReturn } from "./hooks.ts";
import { NoticeMark } from "./mark.tsx";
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
 * Asks Loopback again which code serves it (`recheck`) as the person comes back to the page
 * (`useOnReturn`). A page out of view or offline may have missed the server's word of a deploy, and may
 * ask the server nothing else for a while. The inbox runs it once.
 */
export const useRecheckOnReturn = (): void => {
	const client = useClient();

	useOnReturn(() => void Effect.runPromiseExit(client.recheck));
};

/**
 * Says when Loopback has been updated under the page. A later deploy of the same revision of the
 * contract is offered as a reload. A later revision is offered too, and reloads by itself once the
 * page is hidden (`useReloadWhenRequired`).
 */
export function UpdateBanner() {
	const update = useUpdate();

	if (update === "none") {
		return null;
	}

	return (
		<Banner
			size="sm"
			icon={<ArrowClockwise />}
			title={TITLE}
			description={descriptionOf(update)}
			action={<Banner.Action onClick={reloadPage}>Reload</Banner.Action>}
		/>
	);
}

/**
 * The update where the list can't show it, as a tile (`NoticeMark`): on the list's rail, or in a
 * phone's bar over what is open. Pressing it reloads.
 */
export function UpdateMark({ place }: { readonly place: "rail" | "bar" }) {
	const update = useUpdate();

	if (update === "none") {
		return null;
	}

	return (
		<NoticeMark
			place={place}
			tone="info"
			icon={<ArrowClockwise size={22} />}
			title={TITLE}
			description={descriptionOf(update)}
			action="Reload"
			onPress={reloadPage}
		/>
	);
}
