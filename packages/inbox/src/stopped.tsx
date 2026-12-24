import { useAtomSet } from "@effect/atom-react";
import { Banner } from "@cloudflare/kumo";
import { WarningCircle } from "@phosphor-icons/react";
import { AsyncResult } from "effect/reactivity";
import { useRef } from "react";
import { useClient, useInbox } from "./context.tsx";
import { useOnReturn } from "./hooks.ts";
import { NoticeMark } from "./mark.tsx";
import { reloadPage } from "./page.ts";
import { useAskWhoamiAgain, useWhoamiResult } from "./people.tsx";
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

/** The least time between two tries the page makes by itself, in milliseconds. */
const FOLLOW_AT_MOST_EVERY = 10_000;

/**
 * Follows an inbox that has stopped again as the person comes back to the page (`useOnReturn`),
 * whatever refused it: they may have been invited back meanwhile, or signed in again in another tab.
 * What the page says of it stays as it is until the inbox is live, so a screen reader never reads the
 * same notice out for each look. The inbox runs it once.
 */
export const useFollowAgainOnReturn = (): void => {
	const stopped = useInbox().status === "stopped";
	const followAgain = useFollowAgain();
	const tried = useRef(Number.NEGATIVE_INFINITY);

	useOnReturn(() => {
		const now = Date.now();

		if (stopped && now - tried.current >= FOLLOW_AT_MOST_EVERY) {
			tried.current = now;
			followAgain({ quietly: true });
		}
	});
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
				"It no longer hears of new asks and replies, as Loopback no longer accepts your sign-in. Reload to sign in again.",
			action: "Reload",
			onPress: reloadPage,
		};
	}

	return {
		description:
			`It no longer hears of new asks and replies. ${inbox.refusal?.message ?? ""}`.trim(),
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
		<Banner
			size="sm"
			variant="error"
			icon={<WarningCircle />}
			title={TITLE}
			description={stopped.description}
			action={<Banner.Action onClick={stopped.onPress}>{stopped.action}</Banner.Action>}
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
