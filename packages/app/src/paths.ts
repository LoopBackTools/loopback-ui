import type { AskRef } from "@loopbacktools/client";

/**
 * Where a workspace's inbox, or one ask in it, is in the app: an ask by its id, and its owner, the
 * person whose store holds it, as ids are unique only within a store (`?owner=`).
 */
export const workspacePath = (workspace: string, ask?: AskRef): string => {
	const space = `/w/${encodeURIComponent(workspace)}`;

	if (ask === undefined) {
		return space;
	}

	return `${space}/asks/${encodeURIComponent(ask.id)}?${new URLSearchParams({ owner: ask.owner })}`;
};

/** Where the page on connecting an agent to a workspace is. */
export const connectPath = (workspace: string): string => `${workspacePath(workspace)}/connect`;

/**
 * Where to send someone once they have signed in: a path in this app, never another site, so a link
 * to the sign-in page can't be made to send people elsewhere.
 */
export const safeNext = (next: string | null): string =>
	next !== null && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")
		? next
		: "/";
