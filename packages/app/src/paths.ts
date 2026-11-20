import type { AskRef } from "@loopbacktools/client";

/**
 * Where a workspace's inbox, or one ask in it, is in the app: an ask by its id, and its owner, the
 * person whose store holds it, as ids are unique only within a store (`?owner=`). An ask from
 * before audiences has no owner, and is named by its id alone.
 */
export const workspacePath = (workspace: string, ask?: AskRef): string => {
	const space = `/w/${encodeURIComponent(workspace)}`;
	if (ask === undefined) return space;
	const owner = ask.owner === undefined ? "" : `?${new URLSearchParams({ owner: ask.owner })}`;
	return `${space}/asks/${encodeURIComponent(ask.id)}${owner}`;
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

/** The ask an old link names, from before links had paths or owners: `/#/<id>`. */
export const askInOldLink = (hash: string): AskRef | undefined => {
	const id = /^#\/(.+)$/.exec(hash)?.[1];
	return id === undefined ? undefined : { id: decodeURIComponent(id) };
};
