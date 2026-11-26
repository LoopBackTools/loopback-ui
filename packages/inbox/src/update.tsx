import { Banner } from "@cloudflare/kumo";
import type { Update } from "@loopbacktools/client";
import { ArrowClockwise } from "@phosphor-icons/react";
import { Effect } from "effect";
import { useEffect } from "react";
import { useClient, useUpdate } from "./context.tsx";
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
 * How long the page waits once it is back before it asks, in milliseconds: the signs of its coming back
 * come together (in view, focused, online), and each one starts the wait afresh, so a burst asks once.
 */
const RECHECK_AFTER = 300;

/**
 * Asks Loopback again which code serves it (`recheck`) as the page comes back: into view, its window
 * focused again, or online again. A page out of view or offline may have missed the server's word of a
 * deploy, and may ask the server nothing else for a while. It asks once for each burst of those, a
 * moment after the last, and never while the page is out of view. The inbox runs it once.
 */
export const useRecheckOnReturn = (): void => {
	const client = useClient();
	useEffect(() => {
		let waiting: ReturnType<typeof setTimeout> | undefined;

		const recheck = () => void Effect.runPromiseExit(client.recheck);

		// Going out of view lets go of the wait too: the page asks once it is back.
		const back = () => {
			clearTimeout(waiting);
			waiting =
				document.visibilityState === "hidden" ? undefined : setTimeout(recheck, RECHECK_AFTER);
		};

		document.addEventListener("visibilitychange", back);
		window.addEventListener("focus", back);
		window.addEventListener("online", back);

		return () => {
			clearTimeout(waiting);
			document.removeEventListener("visibilitychange", back);
			window.removeEventListener("focus", back);
			window.removeEventListener("online", back);
		};
	}, [client]);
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
