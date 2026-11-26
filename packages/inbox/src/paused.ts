import { pausedUntil } from "@loopbacktools/client";
import { useInbox } from "./context.tsx";
import { useNow } from "./hooks.ts";
import { useMe } from "./people.tsx";

/**
 * Until when the person's own asks are paused, as at a plan's limit: as the feeds say it (`InboxState.paused`),
 * the moment they do, and until its time comes by the page's clock. `undefined` while they carry on, and
 * until Loopback says who is reading.
 */
export const usePaused = (): string | undefined => {
	const inbox = useInbox();
	const me = useMe();
	const now = useNow([], [...inbox.paused.values()]);

	return me === undefined ? undefined : pausedUntil(inbox, me, now);
};
