import {
	type Actor,
	type ApiError,
	initialInbox,
	type LoopbackApi,
	type ReplyBody,
} from "@loopbacktools/client";
import { Effect } from "effect";
import { Atom, type AsyncResult } from "effect/reactivity";

/**
 * Everything here is kept per client, so a host that switches the inbox to another space, by
 * handing over another client, starts afresh, and what the last one held is released.
 */

/** The inbox a client opens, followed live while anything renders it. */
export const inboxAtom = Atom.family((client: LoopbackApi) =>
	Atom.make(() => client.inbox, { initialValue: initialInbox }),
);

/** Whether Loopback has been updated under the page a client is in. */
export const updateAtom = Atom.family((client: LoopbackApi) =>
	Atom.make(() => client.update, { initialValue: "none" as const }),
);

/** Who a client is signed in as, by their id and name: the person whose replies read as "you". */
export const meAtom = Atom.family((client: LoopbackApi) =>
	Atom.make(
		client.whoami.pipe(
			Effect.map((whoami): Actor | undefined => whoami.actor),
			Effect.catch(() => Effect.succeed(undefined)),
		),
	),
);

/** Sends a reply to an ask. */
export const replyAtom = Atom.family((client: LoopbackApi) =>
	Atom.fn(
		(input: {
			readonly askId: string;
			readonly reply: ReplyBody;
		}): Effect.Effect<unknown, ApiError> => client.reply(input.askId, input.reply),
	),
);

/** Each client's uploads, held for as long as the client is. */
const uploads = new WeakMap<
	LoopbackApi,
	(uploadId: string) => Atom.Atom<AsyncResult.AsyncResult<string, ApiError>>
>();

/**
 * An uploaded file as an object URL, released when nothing shows it any more: an image, a choice's
 * picture or a video alike. A client's uploads are held for as long as the client is, not weakly as
 * `Atom.family` holds what it makes: a family of families would lose its inner one to the next
 * collection, and the next render would load every image again, drawing a new one in its place.
 */
export const fileAtom = (
	client: LoopbackApi,
): ((uploadId: string) => Atom.Atom<AsyncResult.AsyncResult<string, ApiError>>) => {
	const held = uploads.get(client);
	if (held !== undefined) return held;
	const family = Atom.family((uploadId: string) =>
		Atom.make(
			Effect.acquireRelease(
				Effect.map(client.file(uploadId), (blob) => URL.createObjectURL(blob)),
				(url) => Effect.sync(() => URL.revokeObjectURL(url)),
			),
		),
	);
	uploads.set(client, family);
	return family;
};
