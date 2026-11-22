import { anchorProblem } from "@loopbacktools/client";
import type { Block, NoteNode } from "@loopbacktools/client";

/**
 * Where an earlier round's note sits in the version shown: the first block whose text holds its
 * quote, as the reader sees it (the words found as the contract finds a quote); undefined when none
 * does. Only words can be found again in a new version: lines, a spot, a moment or a whole part may
 * be there still, with other things in them, so a note on one of those is left unplaced.
 */
export const placeOf = (note: NoteNode, content: ReadonlyArray<Block>): number | undefined => {
	const { quote } = note.on;

	if (quote === undefined) {
		return undefined;
	}

	const at = content.findIndex(
		(block, index) => anchorProblem(block, { block: index + 1, quote }) === null,
	);

	return at === -1 ? undefined : at + 1;
};
