import { useAtomSet } from "@effect/atom-react";
import { ApiError, type ReplyBody } from "@loopbacktools/client";
import { Cause, Exit } from "effect";
import { createContext, use, useState } from "react";
import type { KnownAsk } from "./asks.ts";
import { useClient } from "./context.tsx";
import type { Failure } from "./dock.tsx";
import { replyAtom } from "./state.ts";

/**
 * Why a reply didn't go through, in the person's terms. The agent changed the ask before it landed;
 * Loopback refused it as it is; or it never reached Loopback, or met a fault there, and can simply be
 * sent again. Whichever it was, the agent has nothing yet.
 */
const failureOf = (failure: unknown): Failure => {
	if (failure instanceof ApiError && failure.status === 409 && failure.code === "ask.changed") {
		return {
			title: "It changed before your answer landed",
			description: "Look at what changed, then send again.",
		};
	}
	const reason = failure instanceof Error ? failure.message : "no reason given";
	return failure instanceof ApiError && failure.status >= 400 && failure.status < 500
		? { title: "Your reply was not accepted", description: reason }
		: {
				title: "Your reply was not sent",
				description: `Loopback could not take it just now (${reason}), so the agent still has nothing. Send it again.`,
			};
};

/**
 * Why the last reply to the ask on screen didn't go, held above the view that sent it. That view is
 * drawn afresh for each of the agent's turns, and the turn that made a reply fail (a new version, as
 * a 409 says) is what draws it afresh: the person must still read why, there.
 */
export const FailureContext = createContext<
	readonly [Failure | null, (failure: Failure | null) => void] | null
>(null);

/**
 * Sending a reply to an ask: which move is on its way (by the key it was sent under), what failed
 * if it didn't go (kept by `FailureContext` where an ask's view is drawn in one), and `send`, which
 * resolves to whether it went. `onSent` follows a reply that went.
 */
export const useSend = (
	ask: KnownAsk,
	onSent: () => void,
): {
	readonly sending: string | null;
	readonly error: Failure | null;
	readonly send: (key: string, reply: ReplyBody) => Promise<boolean>;
} => {
	const post = useAtomSet(replyAtom(useClient()), { mode: "promiseExit" });
	const [sending, setSending] = useState<string | null>(null);
	const held = use(FailureContext);
	const [own, setOwn] = useState<Failure | null>(null);
	const [error, setError] = held ?? [own, setOwn];
	const send = async (key: string, reply: ReplyBody): Promise<boolean> => {
		setSending(key);
		setError(null);
		const exit = await post({ askId: ask.id, reply });
		setSending(null);
		if (Exit.isSuccess(exit)) {
			onSent();
			return true;
		}
		setError(failureOf(Cause.squash(exit.cause)));
		return false;
	};
	return { sending, error, send };
};
