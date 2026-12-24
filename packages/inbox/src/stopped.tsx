import { useAtomRefresh } from "@effect/atom-react";
import { Banner } from "@cloudflare/kumo";
import { WarningCircle } from "@phosphor-icons/react";
import { AsyncResult } from "effect/reactivity";
import { useClient, useInbox } from "./context.tsx";
import { NoticeMark } from "./mark.tsx";
import { reloadPage } from "./page.ts";
import { useAskWhoamiAgain, useWhoamiResult } from "./people.tsx";
import { inboxAtom } from "./state.ts";

const TITLE = "This page has stopped updating";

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
	const followAgain = useAtomRefresh(inboxAtom(useClient()));
	const whoamiFailed = AsyncResult.isFailure(useWhoamiResult());
	const askWhoamiAgain = useAskWhoamiAgain();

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
		onPress: () => {
			followAgain();

			if (whoamiFailed) {
				askWhoamiAgain();
			}
		},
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
