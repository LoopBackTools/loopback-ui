import { make } from "@loopbacktools/client";
import type {
	AskRef,
	ClientFrame,
	Peer,
	RoomState,
	ServerFrame,
	SourceAt,
} from "@loopbacktools/client";
import { act, cleanup, render } from "@testing-library/react";
import { StrictMode, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { askKey } from "../src/asks.ts";
import { InboxProvider } from "../src/context.tsx";
import { ThreadRoom, useRoom } from "../src/room/provider.tsx";
import { threadRoom } from "../src/room/room.ts";
import type { FRAMES, PartKey, RoomPart } from "../src/room/room.ts";
import { fakeRooms } from "./fake-room.ts";

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

const THREAD: AskRef = { id: "r1", owner: "person-1" };

const OTHER: AskRef = { id: "r2", owner: "person-1" };

const at = (version: number, block: number, rev = 0): SourceAt => ({ version, block, rev });

const key = (version: number, block: number): PartKey => ({ version, block });

const edited = (where: SourceAt): ServerFrame => ({
	v: 1,
	t: "edited",
	at: where,
	changes: [{ from: 0, to: 0, insert: "%% " }],
	says: "moved a box",
	by: "sam",
	client: "c-sam",
});

const editOf = (where: SourceAt): ClientFrame => ({
	v: 1,
	t: "edit",
	at: where,
	changes: [],
	says: "moved a box",
});

const EDIT = editOf(at(2, 0));

/** The room's answer to a frame it couldn't read, which names no `at`, as it couldn't read one. */
const UNREAD: ServerFrame = { v: 1, t: "refused", reason: "invalid" };

/** Who sent a relayed frame, and from which socket. */
const SENT = { by: "sam", client: "c-sam" };

const SAM: Peer = {
	id: "sam",
	name: "Sam Rivera",
	kind: "person",
	tone: 2,
	canEdit: true,
	clients: ["c-sam"],
};

/** Once this tick is over: when a room let go closes, and a late part's hello goes. */
const afterTick = () =>
	new Promise<void>((done) => {
		setTimeout(done, 0);
	});

/**
 * A part as a test registers one, a document's where `at` is given and an app's where it isn't: what
 * it is told, in order, the frames it hears, and each `send` it is attached to.
 */
const partOf = (where: PartKey, document?: () => SourceAt) => {
	const told: Array<string> = [];
	const heard: Array<ServerFrame> = [];
	const sends: Array<(frame: ClientFrame) => void> = [];

	const part: RoomPart = {
		key: where,
		admitted: (client, you) => {
			told.push(`admitted ${client} ${you}`);
		},
		attach: (send) => {
			told.push("attach");
			sends.push(send);

			return () => {
				told.push("detach");
			};
		},
		receive: (frame) => {
			heard.push(frame);
		},
	};

	return { part: document === undefined ? part : { ...part, at: document }, told, heard, sends };
};

/** The one connection a test's client has opened. */
const only = (rooms: ReturnType<typeof fakeRooms>) => {
	expect(rooms.opened).toHaveLength(1);
	const [open] = rooms.opened;

	if (open === undefined) {
		throw new Error("No room was opened.");
	}

	return open;
};

describe("a thread's room", () => {
	it("opens one connection for two parts of a thread, on that thread, and none while no part registers", () => {
		const rooms = fakeRooms();
		const room = threadRoom(rooms, THREAD);
		// Hearing, watching and sending, as presence does, open nothing.
		room.on("peers", () => {});
		room.onState(() => {});
		room.send(EDIT);
		expect(rooms.opened).toEqual([]);

		room.register(partOf(key(2, 0), () => at(2, 0)).part);
		room.register(partOf(key(2, 1)).part);
		expect(only(rooms).thread).toEqual(THREAD);
	});

	it("detaches a part that leaves, which hears no more, and keeps the connection while another is registered", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const rooms = fakeRooms();
		const room = threadRoom(rooms, THREAD);
		const doc = partOf(key(2, 0), () => at(2, 0));
		const docLeaves = room.register(doc.part);
		room.register(partOf(key(2, 1)).part);
		const open = only(rooms);
		open.admit("c1");

		docLeaves();
		expect(doc.told.at(-1)).toBe("detach");
		open.hear(edited(at(2, 0, 1)));
		expect(doc.heard).toEqual([]);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(open.closed()).toBe(false);
	});

	it("keeps the connection when a part registers in the tick the last one left", async () => {
		const rooms = fakeRooms();
		const room = threadRoom(rooms, THREAD);
		const leaves = room.register(partOf(key(1, 0)).part);
		const open = only(rooms);

		leaves();
		room.register(partOf(key(2, 0)).part);
		await afterTick();
		expect(open.closed()).toBe(false);
		expect(rooms.opened).toHaveLength(1);
	});

	it("names each part's document in each hello as it stands then, never as it stood at open", () => {
		const rooms = fakeRooms();
		const room = threadRoom(rooms, THREAD);
		let rev = 0;
		room.register(partOf(key(2, 0), () => at(2, 0, rev)).part);
		// An app has no document, so no hello names it.
		room.register(partOf(key(2, 1)).part);
		const open = only(rooms);
		// Registered once the connection is open, before the room admits it.
		room.register(partOf(key(2, 2), () => at(2, 2, 5)).part);

		open.admit("c1");
		rev = 3;
		open.drop();
		open.admit("c2");
		expect(open.hellos).toEqual([
			[{ at: at(2, 0, 0) }, { at: at(2, 2, 5) }],
			[{ at: at(2, 0, 3) }, { at: at(2, 2, 5) }],
		]);
	});

	it("admits every part on each admission, then attaches it again, letting the last attach go first", () => {
		const rooms = fakeRooms();
		const room = threadRoom(rooms, THREAD);
		const doc = partOf(key(2, 0), () => at(2, 0));
		const app = partOf(key(2, 1));
		room.register(doc.part);
		room.register(app.part);
		const open = only(rooms);
		expect(doc.told).toEqual([]);

		open.admit("c1");
		open.drop();
		open.admit("c2");
		const twice = ["admitted c1 person-1", "attach", "detach", "admitted c2 person-1", "attach"];
		expect(doc.told).toEqual(twice);
		expect(app.told).toEqual(twice);

		// What a part is attached to sends on the connection.
		doc.sends.at(-1)?.(EDIT);
		expect(open.sent).toEqual([EDIT]);
	});

	it("hands each frame to the part whose key its `at` names, whatever its type, and to no other", () => {
		const rooms = fakeRooms();
		const room = threadRoom(rooms, THREAD);
		const doc = partOf(key(2, 0), () => at(2, 0));
		const app = partOf(key(2, 1));
		room.register(doc.part);
		room.register(app.part);
		const open = only(rooms);
		open.admit("c1");

		const toDoc = edited(at(2, 0, 1));
		const pointer: ServerFrame = { v: 1, t: "pointer", at: at(2, 0, 1), x: 4, y: 8, ...SENT };
		const toApp: ServerFrame = { v: 1, t: "source", at: at(2, 1, 1), source: "flowchart LR" };
		const otherVersion = edited(at(1, 0, 1));
		const otherBlock = edited(at(2, 7, 1));
		const noPart: ServerFrame = { v: 1, t: "refused", reason: "invalid" };
		const peers: ServerFrame = { v: 1, t: "peers", peers: [SAM] };

		for (const frame of [toDoc, pointer, toApp, otherVersion, otherBlock, noPart, peers]) {
			open.hear(frame);
		}

		expect(doc.heard).toEqual([toDoc, pointer]);
		expect(app.heard).toEqual([toApp]);
	});

	it("hands a refusal that names no `at` to the part that sent the last edit, and presence hears it too", () => {
		const rooms = fakeRooms();
		const room = threadRoom(rooms, THREAD);
		const first = partOf(key(2, 0), () => at(2, 0));
		const second = partOf(key(2, 1), () => at(2, 1));
		const app = partOf(key(2, 2));
		const refusals: Array<ServerFrame> = [];
		room.on("refused", (frame) => {
			refusals.push(frame);
		});
		room.register(first.part);
		room.register(second.part);
		room.register(app.part);
		const open = only(rooms);
		open.admit("c1");

		first.sends.at(-1)?.(editOf(at(2, 0)));
		second.sends.at(-1)?.(editOf(at(2, 1)));
		// Sent after it, and never what such a refusal answers: the last edit is still the second's.
		first.sends.at(-1)?.({ v: 1, t: "pointer", at: at(2, 0), x: 4, y: 8 });
		expect(open.sent).toHaveLength(3);

		open.hear(UNREAD);
		expect(second.heard).toEqual([UNREAD]);
		expect(first.heard).toEqual([]);
		expect(app.heard).toEqual([]);
		expect(refusals).toEqual([UNREAD]);
	});

	it("hands a refusal that names no `at` to no part where none sent the last edit on the connection open", () => {
		const rooms = fakeRooms();
		const room = threadRoom(rooms, THREAD);
		const doc = partOf(key(2, 0), () => at(2, 0));
		const other = partOf(key(2, 1), () => at(2, 1));
		const refusals: Array<ServerFrame> = [];
		room.on("refused", (frame) => {
			refusals.push(frame);
		});
		room.register(doc.part);
		const otherLeaves = room.register(other.part);
		const open = only(rooms);
		open.admit("c1");

		// No edit yet.
		open.hear(UNREAD);
		// The last edit went through the room's own `send`, which no part sent.
		doc.sends.at(-1)?.(editOf(at(2, 0)));
		room.send(editOf(at(2, 0)));
		open.hear(UNREAD);
		// The part that sent the last edit has left.
		other.sends.at(-1)?.(editOf(at(2, 1)));
		otherLeaves();
		open.hear(UNREAD);
		// The last edit went on the socket before, which never answers on this one.
		doc.sends.at(-1)?.(editOf(at(2, 0)));
		open.drop();
		open.admit("c2");
		open.hear(UNREAD);

		expect(doc.heard).toEqual([]);
		expect(other.heard).toEqual([]);
		expect(refusals).toEqual([UNREAD, UNREAD, UNREAD, UNREAD]);
	});

	it("admits and attaches a part that registers once the room has admitted the connection, then says hello once for all", async () => {
		const rooms = fakeRooms();
		const room = threadRoom(rooms, THREAD);
		room.register(partOf(key(2, 0), () => at(2, 0, 1)).part);
		const open = only(rooms);
		open.admit("c1");

		const doc = partOf(key(3, 0), () => at(3, 0));
		const app = partOf(key(3, 1));
		room.register(doc.part);
		room.register(app.part);
		expect(doc.told).toEqual(["admitted c1 person-1", "attach"]);
		expect(app.told).toEqual(["admitted c1 person-1", "attach"]);
		expect(open.sent).toEqual([]);

		await afterTick();
		expect(open.sent).toEqual([
			{ v: 1, t: "hello", docs: [{ at: at(2, 0, 1) }, { at: at(3, 0) }] },
		]);
		expect(open.hellos).toHaveLength(1);
	});

	it("gives each part and presence the connection, and keeps what they hear across the connections it opens", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const rooms = fakeRooms();
		const room = threadRoom(rooms, THREAD);
		const peersHeard: Array<ServerFrame> = [];
		const states: Array<RoomState> = [];
		room.on("peers", (frame) => {
			peersHeard.push(frame);
		});
		room.onState((state) => {
			states.push(state);
		});
		expect(room.state()).toEqual({ status: "ended", reason: "closed" });
		expect(room.peers()).toEqual([]);
		expect(room.client()).toBeUndefined();
		expect(room.hz()).toBeUndefined();

		const doc = partOf(key(2, 0), () => at(2, 0));
		const leaves = room.register(doc.part);
		const first = only(rooms);
		first.admit("c1", "person-1", [SAM], 20);
		expect(room.client()).toBe("c1");
		expect(room.you()).toBe("person-1");
		expect(room.peers()).toEqual([SAM]);
		expect(room.state()).toEqual({ status: "open" });
		expect(room.hz()).toBe(20);

		const left: ServerFrame = { v: 1, t: "peers", peers: [] };
		first.hear(left);
		expect(room.peers()).toEqual([]);
		room.send(EDIT);
		expect(first.sent).toEqual([EDIT]);

		leaves();
		await vi.advanceTimersByTimeAsync(3000);
		room.register(doc.part);
		const second = rooms.opened[1];
		second?.admit("c2");
		// An admission that names no rate leaves none.
		expect(room.hz()).toBeUndefined();
		second?.hear(left);
		expect(peersHeard).toEqual([left, left]);
		expect(states).toEqual([
			{ status: "connecting" },
			{ status: "open" },
			{ status: "ended", reason: "closed" },
			{ status: "connecting" },
			{ status: "open" },
		]);
	});

	it("hears every type of frame this client knows", () => {
		expectTypeOf<Exclude<ServerFrame["t"], (typeof FRAMES)[number]>>().toBeNever();
	});
});

/** A room whose one part the room has admitted, and how that part leaves. */
const leftBy = () => {
	const rooms = fakeRooms();
	const room = threadRoom(rooms, THREAD);
	const leaves = room.register(partOf(key(1, 0), () => at(1, 0)).part);
	const open = only(rooms);
	open.admit("c1");

	return { rooms, room, leaves, open };
};

describe("a thread's room once its last part has left", () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	});

	it("keeps the open socket for a part that registers within 3 s, which joins it as on any", async () => {
		const { rooms, room, leaves, open } = leftBy();
		leaves();
		await vi.advanceTimersByTimeAsync(2999);

		const late = partOf(key(2, 0), () => at(2, 0));
		room.register(late.part);
		await vi.advanceTimersByTimeAsync(60_000);
		expect(only(rooms).closed()).toBe(false);
		expect(late.told).toEqual(["admitted c1 person-1", "attach"]);
		expect(open.sent).toEqual([{ v: 1, t: "hello", docs: [{ at: at(2, 0) }] }]);
	});

	it("closes the socket 3 s after the last part leaves, and a part after that opens another", async () => {
		const { rooms, room, leaves, open } = leftBy();
		leaves();
		await vi.advanceTimersByTimeAsync(2999);
		expect(open.closed()).toBe(false);

		await vi.advanceTimersByTimeAsync(1);
		expect(open.closed()).toBe(true);
		expect(room.state()).toEqual({ status: "ended", reason: "closed" });

		room.register(partOf(key(2, 0)).part);
		expect(rooms.opened).toHaveLength(2);
	});

	it("closes at once as it is let go, with no grace for the next part", async () => {
		const { room, leaves, open } = leftBy();
		leaves();
		room.letGo();
		await vi.advanceTimersByTimeAsync(0);
		expect(open.closed()).toBe(true);
	});
});

/** A part of a thread's view: registered on the thread's room while it is drawn. */
function Part({ part }: { readonly part: RoomPart }) {
	const room = useRoom();
	useEffect(() => room?.register(part), [room, part]);

	return null;
}

/** A thread as `AskDetail` draws it: its room keyed by the thread, its view by the turn. */
function Thread({
	thread,
	turn,
	part,
}: {
	readonly thread: AskRef;
	readonly turn: string;
	readonly part: RoomPart;
}) {
	return (
		<ThreadRoom key={askKey(thread)} thread={thread}>
			<Part key={turn} part={part} />
		</ThreadRoom>
	);
}

/** A client of the inbox's that joins each room through `rooms`. */
const clientWith = (rooms: ReturnType<typeof fakeRooms>) => ({
	...make({ baseUrl: "http://loopback.test", token: "token" }),
	room: rooms.room,
});

describe("a thread's room as the inbox draws a thread", () => {
	it("keeps one connection as a new turn's view takes the last one's place, and lets it go with the thread", async () => {
		const rooms = fakeRooms();
		const client = clientWith(rooms);
		const first = partOf(key(1, 0));
		const next = partOf(key(2, 0));
		const elsewhere = partOf(key(1, 0));

		const view = render(
			<InboxProvider client={client}>
				<Thread thread={THREAD} turn="1" part={first.part} />
			</InboxProvider>,
		);

		const open = only(rooms);
		act(() => open.admit("c1"));

		view.rerender(
			<InboxProvider client={client}>
				<Thread thread={THREAD} turn="2" part={next.part} />
			</InboxProvider>,
		);

		await act(afterTick);
		expect(rooms.opened).toHaveLength(1);
		expect(open.closed()).toBe(false);
		expect(first.told).toEqual(["admitted c1 person-1", "attach", "detach"]);
		expect(next.told).toEqual(["admitted c1 person-1", "attach"]);

		view.rerender(
			<InboxProvider client={client}>
				<Thread thread={OTHER} turn="1" part={elsewhere.part} />
			</InboxProvider>,
		);

		await act(afterTick);
		expect(open.closed()).toBe(true);
		expect(rooms.opened.map(({ thread }) => thread)).toEqual([THREAD, OTHER]);
		expect(rooms.opened[1]?.closed()).toBe(false);

		view.unmount();
		await afterTick();
		expect(rooms.opened[1]?.closed()).toBe(true);
	});

	it("opens one connection while StrictMode draws each effect twice", async () => {
		const rooms = fakeRooms();

		render(
			<StrictMode>
				<InboxProvider client={clientWith(rooms)}>
					<Thread thread={THREAD} turn="1" part={partOf(key(1, 0)).part} />
				</InboxProvider>
			</StrictMode>,
		);

		await act(afterTick);
		expect(only(rooms).closed()).toBe(false);
	});

	it("opens none for a thread no part registers on", async () => {
		const rooms = fakeRooms();

		render(
			<InboxProvider client={clientWith(rooms)}>
				<ThreadRoom thread={THREAD}>{null}</ThreadRoom>
			</InboxProvider>,
		);

		await act(afterTick);
		expect(rooms.opened).toEqual([]);
	});
});
