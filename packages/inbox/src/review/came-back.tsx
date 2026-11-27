import { foldNotes } from "@loopbacktools/client";
import type { Entry, NoteNode } from "@loopbacktools/client";
import type { ReactNode } from "react";
import { FoldedNote, numbered, pinsOf } from "./comments.tsx";
import type { Placed } from "./comments.tsx";
import type { useReviewDraft } from "./draft.ts";
import { NoteCard } from "./notes.tsx";
import type { NotedAsk } from "./place.ts";

/** A comment as it stood when the turn at `at` was taken: its turns until then. */
const asOf = (note: NoteNode, at: number): NoteNode => ({
	...note,
	turns: note.turns.filter((turn) => Date.parse(turn.at) <= at),
});

/**
 * What an agent's turn on an ask brought back on its comments, to say in that turn of the thread,
 * with B6C-0's parts and in its order: each comment it replied on as a short thread, the comment and
 * the reply under it, then each it resolved folded to one line ("Resolved by Claude Code: Cap the
 * wait at 30 seconds"), each as the review reads them; then how many are still open, in the words
 * B6C-0's dock counts them with ("2 open comments"). Each is as it stood at that turn, and without
 * its moves, which are on its own card. `null` where the turn moved none and none was open after it.
 */
export const cameBack = ({
	ask,
	entry,
	comments,
	draft,
}: {
	readonly ask: NotedAsk;
	readonly entry: Extract<Entry, { readonly author: "agent" }>;
	/** The review's comments, as `commentsOf` places them. */
	readonly comments: ReadonlyArray<Placed>;
	readonly draft: ReturnType<typeof useReviewDraft>;
}): ReactNode => {
	const at = Date.parse(entry.at);
	const moves = new Map((entry.notes ?? []).map((move) => [move.id, move]));
	const open = foldNotes(ask.thread.slice(0, ask.thread.indexOf(entry) + 1)).open.length;
	const pins = pinsOf(comments);

	const moved = comments.flatMap((each) =>
		"key" in each.note || !moves.has(each.id) ? [] : [asOf(each.note, at)],
	);

	const replied = (note: NoteNode) => moves.get(note.id)?.reply !== undefined;
	const listed = [...moved.filter(replied), ...moved.filter((note) => !replied(note))];

	if (moved.length === 0 && open === 0) {
		return null;
	}

	return (
		<>
			{moved.length === 0 ? null : (
				<ul aria-label="Comments" className="flex flex-col gap-3 pt-1">
					{listed.map((note) => (
						<li key={note.id}>
							{replied(note) ? (
								<NoteCard
									ask={ask}
									note={note}
									draft={draft}
									column
									still
									{...numbered(pins, note.id)}
								/>
							) : (
								<FoldedNote ask={ask} note={note} draft={draft} still />
							)}
						</li>
					))}
				</ul>
			)}
			{open === 0 ? null : (
				<p className="pt-1 text-[14px] leading-5 text-(--loopback-label,var(--text-color-kumo-subtle))">
					{open === 1 ? "1 open comment" : `${open} open comments`}
				</p>
			)}
		</>
	);
};
