import { ApiError } from "@loopbacktools/client";
import type { CODES, ReplyBody } from "@loopbacktools/client";
import { Cause, Effect, Exit } from "effect";
import type { Types } from "effect";
import { createContext, use, useState } from "react";
import type { KnownAsk } from "./asks.ts";
import { useClient, WalledContext } from "./context.tsx";
import type { Failure } from "./dock.tsx";
import { useMoves } from "./people.tsx";
import { reasonOf } from "./refusal.ts";
import { saysYes, SightContext } from "./sight.ts";
import type { PartKind } from "./sight.ts";

/** What Loopback refuses a reply with when the agent changed the ask before it landed. */
const CHANGED = "ask.changed" satisfies (typeof CODES)[number];

/**
 * Why a reply didn't go through, in the person's terms. The agent changed the ask before it landed, or
 * Loopback refused it as it is: the agent has nothing yet. Or nothing answered, or a fault did, and then
 * the page can't know: a reply may be recorded and its answer lost on the way back. It can be sent
 * again either way, as Loopback refuses the second of two.
 */
const failureOf = (cause: unknown): Failure => {
	if (cause instanceof ApiError && cause.status === 409 && cause.code === CHANGED) {
		return {
			title: "It changed before your answer landed",
			description: "Look at what changed, then send again.",
		};
	}

	return cause instanceof ApiError && cause.status >= 400 && cause.status < 500
		? { title: "Your reply was not accepted", description: reasonOf(cause) }
		: {
				title: "Your answer may not have arrived",
				description: `${reasonOf(cause)} Send it again.`,
			};
};

/**
 * What a yes that came before all of the ask had been on screen says, as the page goes to what hadn't:
 * why the page moved, and that the agent has nothing yet. Nothing went wrong, so it is said quietly.
 */
const NOT_SEEN = {
	title: "Not sent yet.",
	rest: "Here's what you hadn't seen.",
	quiet: true,
};

/** The same, where what hadn't been seen is still to come. */
const STILL_LOADING = { title: "Not sent yet. This part is still loading.", quiet: true };

const UNSHOWN: Record<PartKind, string> = {
	Table: "A table",
	Picture: "A picture",
	Diagram: "A diagram",
	Text: "Some text",
};

/**
 * What a yes says that can't be given, as part of the ask can't be brought on screen: what it is, and
 * what the person can still do: to ask for it another way, only where they may ask back.
 */
const notShown = (kind: PartKind, askBack: boolean): Failure => ({
	title: `Not sent. ${UNSHOWN[kind]} in this request can't be shown here.`,
	description: askBack
		? "You can still say no, or ask the agent to send it another way."
		: "You can still say no.",
	quiet: true,
});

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
	/**
	 * Whether a reply may go: one that says yes only once all of the ask has been on screen, and until
	 * then the page goes to what hadn't, and the dock says so. `send` asks it of every reply; a dock that
	 * has something to wait for first asks it as the move is pressed.
	 */
	readonly may: (reply: ReplyBody) => boolean;
}

/**
 * Sending a reply to an ask: which move is on its way (by the key it was sent under), what went
 * wrong, and `send`, which resolves to whether it went. `onSent` follows a reply that went.
 *
 * Every dock says what went wrong one way, in its message slot (`error`): `refuse` says why a move
 * won't go (an Allow that would drop the box's words, a request for changes that says nothing), for as long as
 * `about`, what the dock holds, is as it was then; a reply that fails says why it failed. Each move
 * sent clears what was said, and a failure replaces it, so an old refusal never hides a failure.
 *
 * Each reply is a call of its own, which nothing but its own end settles: a reply sent meanwhile on
 * another ask, from another dock or by a Dismiss, neither calls it off nor answers for it, so a draft
 * is cleared only once its own reply has gone.
 *
 * A reply that says yes (`saysYes`) goes only once all of the ask has been on screen (`Sight`). It is
 * asked here, of every reply there is, so no dock and no way of pressing goes around it.
 *
 * While the workspace is walled (`Walled`) nothing is sent, and `send` resolves to `false` at once:
 * no agent could collect the reply. What the person drafted stays as it is.
 */
export const useSend = (ask: KnownAsk, onSent: () => void, about?: string): Sending => {
	const client = useClient();
	const walled = use(WalledContext) !== null;
	const [sending, setSending] = useState<string | null>(null);
	const held = use(FailureContext);
	const [own, setOwn] = useState<Shown | null>(null);
	const [shown, setShown] = held ?? [own, setOwn];
	const sight = use(SightContext);
	const { askBack } = useMoves(ask);

	const say = (failure: Failure) => setShown({ failure: { ...failure, at: performance.now() } });

	const may = (reply: ReplyBody): boolean => {
		if (!saysYes(ask, reply)) {
			return true;
		}

		const asked = sight.ask((kind) => say(notShown(kind, askBack)));

		if (asked === "shown") {
			say(NOT_SEEN);
		} else if (asked === "loading") {
			say(STILL_LOADING);
		}

		return asked === "yes";
	};

	const send = async (key: string, reply: ReplyBody): Promise<boolean> => {
		if (walled || !may(reply)) {
			return false;
		}

		sight.forget();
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

		sight.forget();
		setShown(refused);
	};

	const error =
		shown === null || (shown.about !== undefined && shown.about !== about) ? null : shown.failure;

	return { sending, error, send, refuse, may };
};
