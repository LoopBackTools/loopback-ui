import { hasWords } from "@loopbacktools/client";
import type { Ask } from "@loopbacktools/client";
import { use, useEffectEvent, useLayoutEffect, useRef } from "react";
import { askKey } from "./asks.ts";
import type { KnownAsk } from "./asks.ts";
import { unsentEdits } from "./diagram/working.ts";
import { draftKey, unsentWords } from "./drafts.ts";
import { PageMemoryContext } from "./memory.ts";
import { useMe } from "./people.tsx";
import { isMine } from "./replying.ts";

/** An ask that waited on the person, on screen, as it last did. */
interface Waited {
	readonly ask: KnownAsk;
	/** Where it stood among those that need them. */
	readonly at: number;
}

/**
 * How an ask that waited on the person was answered since, in a line: on another device of theirs, by
 * someone else, or in the terminal its agent asked in too. `undefined` where nobody answered it, as
 * where its agent closed it.
 */
const answeredSince = (was: KnownAsk, ask: KnownAsk, me: string): string | undefined => {
	for (const entry of ask.thread.slice(was.thread.length)) {
		if (entry.author === "human") {
			return isMine(entry, me) === false
				? "Answered by someone else."
				: "Answered on another device.";
		}

		if (entry.closed !== undefined && entry.origin === "terminal") {
			return "Answered in the terminal.";
		}
	}

	return undefined;
};

/**
 * Whether an ask waits on the person reading: their move, and theirs to make. One they snoozed does too,
 * as they opened it all the same. An update doesn't: they may be reading it as it's marked read elsewhere.
 */
const waitsOnThem = (ask: KnownAsk): boolean =>
	ask.kind !== "update" && ask.status === "awaiting_human" && ask.permissions.decide;

/**
 * Moves the person on from the ask on screen as it's answered somewhere else, as a reply of theirs from
 * this page does: `goOn` is told which, where it stood among those that need them (`yours`), and how it
 * was answered.
 *
 * It stays where they have written something in it that wasn't sent. The page then says that it was
 * answered, and shows what they wrote, to be copied. It stays as well where a reply sent from here is on
 * its way, which moves them on as it lands, or came back with no answer, and so may be the one that
 * counts: the dock says which it is (`useSend`).
 *
 * Only an ask that waited on them while it was open goes. One they open once it's answered is theirs to
 * read. `openKey` is the ask that is open, whether or not it's drawn, as under the host's cover.
 */
export const useAnsweredElsewhere = (
	ask: Ask | undefined,
	openKey: string | null,
	yours: ReadonlyArray<Ask>,
	goOn: (answered: Ask, at: number, how: string) => void,
): void => {
	const me = useMe();
	const memory = use(PageMemoryContext);
	const waited = useRef<Waited | null>(null);

	// Before anything lets go of what was written in a closed ask (`sweepDrafts`), which is done in effects.
	const follow = useEffectEvent(() => {
		if (waited.current !== null && askKey(waited.current.ask) !== openKey) {
			waited.current = null;
		}

		if (ask === undefined || ask.kind === "unknown" || askKey(ask) !== openKey) {
			return;
		}

		const was = waited.current;

		if (waitsOnThem(ask)) {
			const at = yours.findIndex((each) => askKey(each) === openKey);
			waited.current = { ask, at: at === -1 ? (was?.at ?? 0) : at };

			return;
		}

		waited.current = null;

		if (was === null || me === undefined || memory === null) {
			return;
		}

		const how = answeredSince(was.ask, ask, me);
		const key = draftKey(me, ask, "reply");
		const { sending = null, unanswered, failure, from = 0 } = memory.replies.get(key) ?? {};
		// The dock says already which reply of theirs counts.
		const isSaid = failure?.done === true && from >= was.ask.thread.length;

		if (how === undefined || sending !== null || unanswered !== undefined || isSaid) {
			return;
		}

		const unsent = [...unsentWords(memory, me, ask), ...unsentEdits(me, was.ask)];

		if (unsent.length === 0) {
			memory.presses.wentOn();
			goOn(ask, was.at, how);

			return;
		}

		memory.replies.set(key, {
			sending: null,
			from: was.ask.thread.length,
			failure: { title: how, rest: "What you wrote here wasn't sent.", quiet: true, done: true },
			unsent: unsent.filter(hasWords).join("\n\n"),
		});
	});

	useLayoutEffect(() => follow());
};
