import type { Ask } from "@loopbacktools/client";

/**
 * What the playground's Boards workspace opens with: an ask for each approved board, with the id
 * `b-<board id, lower case, without "-0">` (8KZ-0 is `b-8kz`), built from when the playground opened
 * so that ages read as the board's. `boards-index.ts` says where each is shown.
 */
export const boardFixtures = (): { readonly open: Ask[]; readonly recent: Ask[] } => ({
	open: [],
	recent: [],
});
