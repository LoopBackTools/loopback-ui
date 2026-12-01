import type {
	ApiError,
	AskRef,
	ClientFrame,
	Peer,
	RoomConnection,
	RoomOptions,
	RoomState,
	ServerFrame,
	SourceAt,
} from "@loopbacktools/client";

/**
 * A thread's room as a test drives it: a `RoomConnection` as the client's is, with the test's hands
 * on the room's side of it.
 */
export interface FakeRoom extends RoomConnection {
	/** The thread it was opened on. */
	readonly thread: AskRef;
	/** What each hello named, read from `revs` as each admission goes out, as the client reads it. */
	readonly hellos: Array<ReadonlyArray<{ readonly at: SourceAt }>>;
	/** Each frame sent while the room had admitted the connection. */
	readonly sent: Array<ClientFrame>;
	/** Whether its caller has closed it. */
	readonly closed: () => boolean;
	/**
	 * The room admits the connection as `client`, and the person as `you`, with `peers` in it, at `hz`
	 * where it says one: as the client does, the hello goes out first, then its watchers hear it open,
	 * then everyone hears the admission.
	 */
	admit(client: string, you?: string, peers?: ReadonlyArray<Peer>, hz?: number): void;
	/** The socket closes, and the connection waits to be admitted again. */
	drop(): void;
	/** The room closes the connection as its thread closed: it has ended for good. */
	finish(): void;
	/**
	 * The room refuses the connection's ticket with `error`, as no wait would change (a 404, 409 or
	 * 403): it has ended for good, refused.
	 */
	refuse(error: ApiError): void;
	/** The room sends `frame`. */
	hear(frame: ServerFrame): void;
}

const isFrameOf = <T extends ServerFrame["t"]>(
	frame: ServerFrame,
	t: T,
): frame is Extract<ServerFrame, { t: T }> => frame.t === t;

/** The rooms a test's client opens (`opened`), joined through `room`, with no ticket and no socket. */
export const fakeRooms = () => {
	const opened: Array<FakeRoom> = [];

	const room = (thread: AskRef, { revs }: RoomOptions): FakeRoom => {
		const hearing = new Set<(frame: ServerFrame) => void>();
		const watching = new Set<(state: RoomState) => void>();
		let state: RoomState = { status: "connecting" };
		let admitted: string | undefined;
		let person: string | undefined;
		let present: ReadonlyArray<Peer> = [];
		let closed = false;
		const hellos: Array<ReadonlyArray<{ readonly at: SourceAt }>> = [];
		const sent: Array<ClientFrame> = [];

		const become = (next: RoomState) => {
			if (state.status === "ended" || state.status === next.status) {
				return;
			}

			state = next;

			for (const watch of watching) {
				watch(next);
			}
		};

		const hear = (frame: ServerFrame) => {
			if (frame.t === "peers") {
				present = frame.peers;
			}

			for (const each of hearing) {
				each(frame);
			}
		};

		const fake: FakeRoom = {
			thread,
			hellos,
			sent,
			closed: () => closed,
			client: () => admitted,
			you: () => person,
			peers: () => present,
			state: () => state,
			on: (t, fn) => {
				const each = (frame: ServerFrame) => {
					if (isFrameOf(frame, t)) {
						fn(frame);
					}
				};

				hearing.add(each);

				return () => {
					hearing.delete(each);
				};
			},
			onState: (fn) => {
				watching.add(fn);

				return () => {
					watching.delete(fn);
				};
			},
			send: (frame) => {
				if (admitted !== undefined) {
					sent.push(frame);
				}
			},
			close: () => {
				closed = true;
				admitted = undefined;
				become({ status: "ended", reason: "closed" });
			},
			admit: (client, you = "person-1", peers = [], hz) => {
				admitted = client;
				person = you;
				present = peers;
				hellos.push(revs().map(({ at }) => ({ at })));
				become({ status: "open" });

				hear(
					hz === undefined
						? { v: 1, t: "admitted", client, you, peers }
						: { v: 1, t: "admitted", client, you, peers, hz },
				);
			},
			drop: () => {
				admitted = undefined;
				become({ status: "connecting" });
			},
			finish: () => {
				admitted = undefined;
				become({ status: "ended", reason: "finished" });
			},
			refuse: (error) => {
				admitted = undefined;
				become({ status: "ended", reason: "refused", error });
			},
			hear,
		};

		opened.push(fake);

		return fake;
	};

	return { opened, room };
};
