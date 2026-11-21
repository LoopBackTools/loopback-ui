import type { InboxEvent } from "@loopbacktools/client";

/**
 * A feed's socket, as the real client opens one through the global `WebSocket`: a test sends it
 * frames as Loopback would. Stub the global with it (`vi.stubGlobal("WebSocket", FeedSocket)`) and
 * answer `/events/tickets` with the feed as the ticket, so each socket says which feed it follows.
 */
/** What a feed's socket hands its listeners: a message's data, or nothing, for a close. */
type Listener = (event: { readonly data?: string }) => void;

export class FeedSocket {
	static readonly OPEN = 1;
	static opened: Array<FeedSocket> = [];
	readyState = FeedSocket.OPEN;
	private readonly listeners = new Map<string, Set<Listener>>();
	/** The feed it follows, by the ticket it offered. */
	readonly feed: string;

	constructor(_url: string, protocols: ReadonlyArray<string>) {
		this.feed =
			protocols.find((each) => each.startsWith("loopback.ticket."))?.slice(16) ?? "unknown";
		FeedSocket.opened.push(this);
	}

	addEventListener(type: string, listener: Listener) {
		this.listeners.set(type, new Set([...(this.listeners.get(type) ?? []), listener]));
	}

	removeEventListener(type: string, listener: Listener) {
		this.listeners.get(type)?.delete(listener);
	}

	send() {}

	close() {
		this.readyState = 3;

		for (const listener of this.listeners.get("close") ?? []) {
			listener({});
		}
	}

	frame(value: InboxEvent) {
		for (const listener of this.listeners.get("message") ?? []) {
			listener({ data: JSON.stringify(value) });
		}
	}

	static of(feed: string): FeedSocket {
		const socket = FeedSocket.opened.findLast((each) => each.feed === feed);

		if (socket === undefined) {
			throw new Error(`No socket follows the ${feed} feed.`);
		}

		return socket;
	}
}

/** A ticket for a feed's socket, named by the feed, as `/events/tickets` answers it in a test. */
export const ticketFor = (url: string): Response => {
	const feed = new URL(url).searchParams.get("feed") ?? "own";

	return Response.json({ ticket: feed, expiresAt: new Date(Date.now() + 300_000).toISOString() });
};
