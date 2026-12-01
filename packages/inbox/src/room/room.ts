import type {
	AskRef,
	ClientFrame,
	LoopbackApi,
	Peer,
	RoomConnection,
	RoomState,
	ServerFrame,
	SourceAt,
} from "@loopbacktools/client";

/**
 * A thread's room: one connection a thread, which each part of it the room speaks of registers on,
 * a diagram's working document or an app, and which the thread's presence reads. It knows nothing of
 * any part. It opens as the first part registers, so a thread no part registers on opens none, and
 * closes `GRACE_MS` after the last leaves: a part that registers by then, as a new turn's view takes
 * the last one's place or a part is drawn again a moment later, keeps it open. Let go with its
 * thread, it closes at once. Each hello names every part that has a document, where its `at` says as
 * the hello goes out; each admission admits every part and attaches it again; each frame that names
 * an `at` goes to the part whose key is that `at`'s version and block, whatever its type; and a
 * refusal that names none goes to the part that sent the last edit (`answersUnnamed`).
 */

/** Which part of a thread a frame is for: a block of a version, as a frame's `at` names it. */
export interface PartKey {
	readonly version: number;
	readonly block: number;
}

/** A part of a thread the room speaks of, as it registers on the thread's room. */
export interface RoomPart {
	/**
	 * Which part of the thread it is, for one a frame can name: none for a part with nothing of its own
	 * in the room, as the thread's presence is, which no frame is handed to.
	 */
	readonly key?: PartKey;
	/** Where the part's document stands, for a part with one: read as each hello goes out. */
	at?(): SourceAt;
	/** The room admitted this tab: `client` is the connection's id, a new one each time; `you` the person. */
	admitted?(client: string, you: string): void;
	/**
	 * Sends through `send` from now: called after each `admitted`, once the function the last call
	 * answered has been called.
	 */
	attach?(send: (frame: ClientFrame) => void): () => void;
	/**
	 * A frame whose `at` names this part's key, and a refusal that names no `at` where this part sent
	 * the last edit on the connection, through the `send` it is attached to.
	 */
	receive(frame: ServerFrame): void;
}

/** What each part of a thread, and its presence, has of the thread's room. */
export interface Room {
	/**
	 * Registers `part` until the function it answers is called, opening the connection if none is
	 * open. On a connection the room has admitted, the part is admitted and attached at once, and a
	 * hello names it, so the room catches it up. The connection closes `GRACE_MS` after the last part
	 * leaves, unless another registers by then.
	 */
	register(part: RoomPart): () => void;
	/**
	 * Sends a frame while the room has admitted the connection, and drops it otherwise. An edit sent so
	 * is no part's: a refusal that names no `at` after it goes to no part.
	 */
	send(frame: ClientFrame): void;
	/**
	 * Calls `fn` with each frame of type `t` the room sends, whether or not a part is handed it too,
	 * until the function it answers is called.
	 */
	on<T extends ServerFrame["t"]>(
		t: T,
		fn: (frame: Extract<ServerFrame, { t: T }>) => void,
	): () => void;
	/**
	 * Calls `fn` with each state the room moves to, until the function it answers is called: the
	 * connection's, and `connecting` again as a connection opens after the last closed.
	 */
	onState(fn: (state: RoomState) => void): () => void;
	/** Who is in the room, as the connection last heard; no one while none is open. */
	peers(): ReadonlyArray<Peer>;
	/** The connection's id while the room has admitted it. */
	client(): string | undefined;
	/** Whom the room admitted the connection as, once it has. */
	you(): string | undefined;
	/**
	 * How many frames of each rated kind the room takes from the socket each second, as the last
	 * admission said: none before one, or from one that didn't say.
	 */
	hz(): number | undefined;
	/** Where the connection stands: `ended` `closed` while none is open. */
	state(): RoomState;
}

/** A thread's room as the view that holds it has it: what its parts have, and when it lets it go. */
export interface HeldRoom extends Room {
	/** Holds the room again, as the view holding it is drawn again before its letting go is carried out. */
	hold(): void;
	/**
	 * Lets the room go, as its thread is no longer drawn: its connection closes once this tick is
	 * over, with no grace, unless it is held again by then.
	 */
	letGo(): void;
}

/** Where a room with no connection open stands: as one closed by its caller. */
const NONE_OPEN: RoomState = { status: "ended", reason: "closed" };

/**
 * How long, in milliseconds, a room's connection stays open once its last part has left, for a part
 * drawn a moment later to register on it: one rule for every part.
 */
const GRACE_MS = 3000;

/**
 * Whether a refusal that names no `at` is the answer to `frame`: an edit, the one frame a part sends
 * that waits on `refused`. The room leaves the `at` out only for a frame it couldn't read (`invalid`),
 * as an edit past `MAX_FRAME_BYTES` is, its changes having no bound of their own. A pointer or a
 * selection is relayed or dropped, never answered; a hello is the room's own; and an app's frame
 * waits on `app-refused`, which names its `at`.
 */
const answersUnnamed = (frame: ClientFrame): boolean => frame.t === "edit";

/**
 * The type of each frame a room sends, as the newest contract has them, every one of which the room
 * hears, to hand on by its `at`. A client from an older contract knows fewer, and never sends the
 * others, as it passes over a frame it can't read; one that knows a frame not named here fails the
 * check in the room's test.
 */
export const FRAMES = [
	"admitted",
	"peers",
	"pointer",
	"select",
	"edited",
	"source",
	"refused",
	"app-changed",
	"app-state",
	"app-presence",
	"app-result",
	"app-refused",
] as const;

/**
 * Hears each frame of type `t` on `connection`, a type a client from an older contract may not know,
 * and so never sends.
 */
const hearType = (connection: RoomConnection, t: string, fn: (frame: ServerFrame) => void) =>
	// SAFETY: a frame of a type this client doesn't know never comes, as the client passes over a
	// frame it can't read, so hearing that type hears nothing.
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the client gives no list of the frame types it knows to check against, and one from an older contract knows fewer
	connection.on(t as ServerFrame["t"], fn);

/** The connection open, and what the room hears on it of its own, to stop hearing as it closes. */
interface Open {
	readonly connection: RoomConnection;
	readonly send: (frame: ClientFrame) => void;
	readonly heard: ReadonlyArray<() => void>;
}

/** The room of the thread `thread` names, joined through `client` as its first part registers. */
export const threadRoom = (client: Pick<LoopbackApi, "room">, thread: AskRef): HeldRoom => {
	/** Each part registered, in the order it registered, with how to detach it from its last attach. */
	const parts = new Map<RoomPart, (() => void) | undefined>();
	/** What the room's own `on` hears, each with how to stop hearing it on the connection open. */
	const hearing = new Map<(connection: RoomConnection) => () => void, (() => void) | undefined>();
	const watching = new Set<(state: RoomState) => void>();
	let open: Open | undefined;
	let held = true;
	let helloDue = false;
	let rate: number | undefined;
	/**
	 * The part that sent the last edit on the connection's socket now, while it is registered: whom a
	 * refusal that names no `at` is for. An edit through the room's own `send` is no part's.
	 */
	let editor: RoomPart | undefined;
	/** What closes the connection `GRACE_MS` after the last part left, until a part registers. */
	let grace: ReturnType<typeof setTimeout> | undefined;

	const tell = (state: RoomState) => {
		for (const watch of watching) {
			watch(state);
		}
	};

	/** Each part's `at`, as they stand now: what a hello names. */
	const revs = () =>
		[...parts.keys()].flatMap((part) => (part.at === undefined ? [] : [{ at: part.at() }]));

	/**
	 * Admits `part` on the connection open, and attaches it to send on it again, as the sender of each
	 * edit it sends.
	 */
	const join = (part: RoomPart, send: (frame: ClientFrame) => void, id: string, you: string) => {
		parts.get(part)?.();
		part.admitted?.(id, you);

		parts.set(
			part,
			part.attach?.((frame) => {
				if (answersUnnamed(frame)) {
					editor = part;
				}

				send(frame);
			}),
		);
	};

	/**
	 * Hands a frame that names an `at` to each part whose key it names, and a refusal that names none
	 * to the part that sent the last edit; any other goes to no part.
	 */
	const route = (frame: ServerFrame) => {
		const at = "at" in frame ? frame.at : undefined;

		if (at === undefined) {
			if (frame.t === "refused") {
				editor?.receive(frame);
			}

			return;
		}

		for (const part of parts.keys()) {
			if (part.key?.version === at.version && part.key.block === at.block) {
				part.receive(frame);
			}
		}
	};

	/** Opens a connection, which the room's own `on` and `onState` hear from now. */
	const start = (): Open => {
		const connection = client.room(thread, { revs });
		const send = (frame: ClientFrame) => connection.send(frame);

		const heard = [
			connection.on("admitted", (frame) => {
				helloDue = false;
				rate = frame.hz;
				// A new socket answers nothing sent on the last.
				editor = undefined;

				for (const part of parts.keys()) {
					join(part, send, frame.client, frame.you);
				}
			}),
			...FRAMES.map((t) => hearType(connection, t, route)),
			connection.onState(tell),
		];

		const opened = { connection, send, heard };
		open = opened;

		for (const hear of hearing.keys()) {
			hearing.set(hear, hear(connection));
		}

		tell(connection.state());

		return opened;
	};

	/** Closes the connection open, and detaches every part still registered from it. */
	const shut = () => {
		clearTimeout(grace);
		grace = undefined;

		if (open === undefined) {
			return;
		}

		const { connection, heard } = open;
		open = undefined;
		helloDue = false;
		rate = undefined;
		editor = undefined;
		// Closed first, so the room's watchers hear it end.
		connection.close();

		for (const stop of heard) {
			stop();
		}

		for (const [hear, stop] of hearing) {
			stop?.();
			hearing.set(hear, undefined);
		}

		for (const [part, detach] of parts) {
			detach?.();
			parts.set(part, undefined);
		}
	};

	/**
	 * Closes the connection `GRACE_MS` from now, unless a part has registered by then: the last part
	 * has left, and a view drawn afresh, or a moment later, registers its parts.
	 */
	const settleLater = () => {
		clearTimeout(grace);

		grace = setTimeout(() => {
			grace = undefined;

			if (parts.size === 0) {
				shut();
			}
		}, GRACE_MS);
	};

	/**
	 * Closes the connection once this tick is over unless the room is held again by then: it was let
	 * go, and a view drawn twice, as StrictMode draws one, holds it again in the same tick.
	 */
	const shutSoon = () => {
		queueMicrotask(() => {
			if (!held) {
				shut();
			}
		});
	};

	/** Says hello once this tick is over, naming every part, unless an admission says it first. */
	const helloSoon = () => {
		if (helloDue) {
			return;
		}

		helloDue = true;

		queueMicrotask(() => {
			if (helloDue) {
				helloDue = false;
				open?.connection.send({ v: 1, t: "hello", docs: revs() });
			}
		});
	};

	return {
		register: (part) => {
			if (parts.has(part)) {
				return () => {};
			}

			parts.set(part, undefined);
			clearTimeout(grace);
			grace = undefined;
			const { connection, send } = open ?? start();
			const id = connection.client();
			const you = connection.you();

			if (id !== undefined && you !== undefined) {
				join(part, send, id, you);
				helloSoon();
			}

			return () => {
				if (!parts.has(part)) {
					return;
				}

				parts.get(part)?.();
				parts.delete(part);

				if (editor === part) {
					editor = undefined;
				}

				if (parts.size === 0) {
					settleLater();
				}
			};
		},
		send: (frame) => {
			if (answersUnnamed(frame)) {
				editor = undefined;
			}

			open?.connection.send(frame);
		},
		on: (t, fn) => {
			const hear = (connection: RoomConnection) => connection.on(t, fn);
			hearing.set(hear, open === undefined ? undefined : hear(open.connection));

			return () => {
				hearing.get(hear)?.();
				hearing.delete(hear);
			};
		},
		onState: (fn) => {
			watching.add(fn);

			return () => {
				watching.delete(fn);
			};
		},
		peers: () => open?.connection.peers() ?? [],
		client: () => open?.connection.client(),
		you: () => open?.connection.you(),
		hz: () => rate,
		state: () => open?.connection.state() ?? NONE_OPEN,
		hold: () => {
			held = true;
		},
		letGo: () => {
			held = false;
			shutSoon();
		},
	};
};
