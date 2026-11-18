import { useAtomSet } from "@effect/atom-react";
import { ApiError, type ReplyBody } from "@loopbacktools/client";
import { Cause, Exit } from "effect";
import { useState } from "react";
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
 * Sending a reply to an ask: which move is on its way (by the key it was sent under), what failed
 * if it didn't go, and `send`, which resolves to whether it went. `onSent` follows a reply that went.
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
	const [error, setError] = useState<Failure | null>(null);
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
