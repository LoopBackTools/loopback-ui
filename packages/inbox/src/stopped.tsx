import { useAtomSet } from "@effect/atom-react";
import { WarningCircle } from "@phosphor-icons/react";
import { AsyncResult } from "effect/reactivity";
import { useClient, useInbox } from "./context.tsx";
import { useTryOnReturn } from "./hooks.ts";
import { NoticeMark } from "./mark.tsx";
import { NoticeBanner } from "./notice.tsx";
import { reloadPage } from "./page.ts";
import { useAskWhoamiAgain, useWhoamiResult } from "./people.tsx";
import { reasonOf } from "./refusal.ts";
import { followedAtom } from "./state.ts";

const TITLE = "This page has stopped updating";

/** Follows an inbox that has stopped again, and asks again who is reading where that failed too. */
const useFollowAgain = (): ((how: { readonly quietly: boolean }) => void) => {
	const follow = useAtomSet(followedAtom(useClient()));
	const whoamiFailed = AsyncResult.isFailure(useWhoamiResult());
	const askWhoamiAgain = useAskWhoamiAgain();

	return (how) => {
		follow(how);

		if (whoamiFailed) {
			askWhoamiAgain();
		}
	};
};

/**
 * Follows an inbox that has stopped again as the person comes back to the page (`useTryOnReturn`),
 * whatever refused it: they may have been invited back meanwhile, or signed in again in another tab.
 * What the page says of it stays as it is until the inbox is live, so a screen reader never reads the
 * same notice out for each look. The inbox runs it once.
 */
export const useFollowAgainOnReturn = (): void => {
	const stopped = useInbox().status === "stopped";
	const followAgain = useFollowAgain();
	useTryOnReturn(stopped, () => followAgain({ quietly: true }));
};

/**
 * What the inbox says once a refusal has ended what it hears: why, under its title, and the one thing
 * that may help. A sign-in that is over is asked for by the host as the page loads, so it is a reload
 * then; anything else is followed again, with who is reading asked again where that failed too.
 * `null` while the inbox hasn't stopped.
 */
const useStopped = (): {
	readonly description: string;
	readonly action: string;
	readonly onPress: () => void;
} | null => {
	const inbox = useInbox();
	const followAgain = useFollowAgain();

	if (inbox.status !== "stopped") {
		return null;
	}

	if (inbox.refusal?.status === 401) {
		return {
			description:
				"It no longer hears of new asks and replies, as Loopback no longer accepts your sign-in. Copy anything you've typed, then reload to sign in again.",
			action: "Reload",
			onPress: reloadPage,
		};
	}

	return {
		description:
			inbox.refusal === undefined
				? "It no longer hears of new asks and replies."
				: `It no longer hears of new asks and replies. ${reasonOf(inbox.refusal)}`,
		action: "Try again",
		onPress: () => followAgain({ quietly: false }),
	};
};

/** Says so once the inbox has stopped hearing what's new, with why and what may help. */
export function StoppedBanner() {
	const stopped = useStopped();

	if (stopped === null) {
		return null;
	}

	return (
		<NoticeBanner
			tone="danger"
			icon={<WarningCircle />}
			title={TITLE}
			description={stopped.description}
			move={stopped.action}
			onMove={stopped.onPress}
		/>
	);
}

/**
 * That the inbox has stopped, where the list can't show it, as a tile (`NoticeMark`): on the list's
 * rail, or in a phone's bar over what is open. Pressing it does what the banner offers.
 */
export function StoppedMark({ place }: { readonly place: "rail" | "bar" }) {
	const stopped = useStopped();

	if (stopped === null) {
		return null;
	}

	return (
		<NoticeMark
			place={place}
			tone="danger"
			icon={<WarningCircle size={22} />}
			title={TITLE}
			description={stopped.description}
			action={stopped.action}
			onPress={stopped.onPress}
		/>
	);
}
