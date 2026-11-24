import { ApiError } from "@loopbacktools/client";
import type { CODES, ReplyBody } from "@loopbacktools/client";
import { Cause, Effect, Exit } from "effect";
import type { Types } from "effect";
import { createContext, use, useState } from "react";
import type { KnownAsk } from "./asks.ts";
import { useClient, WalledContext } from "./context.tsx";
import type { Failure } from "./dock.tsx";

/** What Loopback refuses a reply with when the agent changed the ask before it landed. */
const CHANGED = "ask.changed" satisfies (typeof CODES)[number];

/**
 * Why a reply didn't go through, in the person's terms. The agent changed the ask before it landed;
 * Loopback refused it as it is; or it never reached Loopback, or met a fault there, and can simply be
 * sent again. Whichever it was, the agent has nothing yet.
 */
const failureOf = (cause: unknown): Failure => {
	if (cause instanceof ApiError && cause.status === 409 && cause.code === CHANGED) {
		return {
			title: "It changed before your answer landed",
			description: "Look at what changed, then send again.",
		};
	}

	const reason = cause instanceof Error ? cause.message : "no reason given";

	return cause instanceof ApiError && cause.status >= 400 && cause.status < 500
		? { title: "Your reply was not accepted", description: reason }
		: {
				title: "Your reply was not sent",
				description: `Loopback could not take it just now (${reason}), so the agent still has nothing. Send it again.`,
			};
};

/**
 * What the dock says went wrong: why the last reply didn't go, or why the last move the person made
 * can't (a refusal), with what the refusal was about, as `useSend`'s `about` names it.
 */
export interface Shown {
	readonly failure: Failure;
	/** What the dock held when the move was refused: the refusal holds while it still does. */
	readonly about?: string;
}

/**
 * What the dock of the ask on screen says went wrong, held above the view that sent it. That view is
 * drawn afresh for each of the agent's turns, and the turn that made a reply fail (a new version, as
 * a 409 says) is what draws it afresh: the person must still read why, there.
 */
export const FailureContext = createContext<
	readonly [Shown | null, (shown: Shown | null) => void] | null
>(null);

/** A reply on its way to an ask, and what went wrong (`useSend`). */
export interface Sending {
	readonly sending: string | null;
	readonly error: Failure | null;
	readonly send: (key: string, reply: ReplyBody) => Promise<boolean>;
	readonly refuse: (title: string) => void;
}

/**
 * Sending a reply to an ask: which move is on its way (by the key it was sent under), what went
 * wrong, and `send`, which resolves to whether it went. `onSent` follows a reply that went.
 *
 * Every dock says what went wrong one way, in its message slot (`error`): `refuse` says why a move
 * won't go (an Allow, an approval or a Got it that would drop the box's words), for as long as
 * `about`, what the dock holds, is as it was then; a reply that fails says why it failed. Each move
 * sent clears what was said, and a failure replaces it, so an old refusal never hides a failure.
 *
 * Each reply is a call of its own, which nothing but its own end settles: a reply sent meanwhile on
 * another ask, from another dock or by a Dismiss, neither calls it off nor answers for it, so a draft
 * is cleared only once its own reply has gone.
 *
 * While the workspace is walled (`Walled`) nothing is sent, and `send` resolves to `false` at once:
 * no agent could collect the reply. What the person drafted stays as it is, so a choice whose pick
 * would send it is a pick, kept, until the wall lifts.
 */
export const useSend = (ask: KnownAsk, onSent: () => void, about?: string): Sending => {
	const client = useClient();
	const walled = use(WalledContext) !== null;
	const [sending, setSending] = useState<string | null>(null);
	const held = use(FailureContext);
	const [own, setOwn] = useState<Shown | null>(null);
	const [shown, setShown] = held ?? [own, setOwn];

	const send = async (key: string, reply: ReplyBody): Promise<boolean> => {
		if (walled) {
			return false;
		}

		setSending(key);
		setShown(null);
		const exit = await Effect.runPromiseExit(client.reply(ask, reply));
		setSending(null);

		if (Exit.isSuccess(exit)) {
			onSent();

			return true;
		}

		setShown({ failure: failureOf(Cause.squash(exit.cause)) });

		return false;
	};

	const refuse = (title: string) => {
		const refused: Types.Mutable<Shown> = { failure: { title } };

		if (about !== undefined) {
			refused.about = about;
		}

		setShown(refused);
	};

	const error =
		shown === null || (shown.about !== undefined && shown.about !== about) ? null : shown.failure;

	return { sending, error, send, refuse };
};
