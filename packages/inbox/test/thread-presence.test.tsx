import type { Audience, Peer, UpdateAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { useThreadPresence } from "../src/room/presence.ts";
import type { Here } from "../src/room/presence.ts";
import { ThreadRoom } from "../src/room/provider.tsx";
import { fakeRooms } from "./fake-room.ts";
import type { FakeRoom } from "./fake-room.ts";
import { Host, READER, stamped } from "./host.tsx";

/**
 * Presence on every thread someone else can see (design §1): the thread's presence is a part of its
 * room with no document, which opens the room on a thread nothing else registers on, and the header
 * draws who is here. A thread only its owner sees opens no room.
 */

const ME: Peer = {
	id: "person-1",
	name: "Ada Lovelace",
	kind: "person",
	tone: 0,
	canEdit: true,
	clients: ["c1"],
};

const SAM: Peer = {
	id: "sam",
	name: "Sam Rivera",
	kind: "person",
	tone: 2,
	canEdit: true,
	clients: ["c-sam"],
};

/** The agent waiting on the thread. */
const AGENT: Peer = {
	id: "agent-1",
	name: "Claude Code",
	kind: "agent",
	tone: 0,
	canEdit: false,
	clients: [],
};

const EVERYONE: Audience = { workspace: true, groups: [], canDecide: false };

const at = new Date(Date.now() - 2 * 60_000).toISOString();

/** A plain update of `owner`'s, shared as `audience` says, as `reader` reads it. */
const update = (
	id: string,
	audience?: Audience,
	owner = "person-1",
	reader = owner,
): UpdateAsk => ({
	id,
	kind: "update",
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	owner,
	...stamped(owner, audience, reader),
	client: "claude-code 2.0.31",
	thread: [],
	createdAt: at,
	updatedAt: at,
	prompt: { title: "Webhook retries are live in production", body: "All green." },
});

type Rooms = ReturnType<typeof fakeRooms>;

const only = (rooms: Rooms): FakeRoom => {
	expect(rooms.opened).toHaveLength(1);
	const [open] = rooms.opened;

	if (open === undefined) {
		throw new Error("No room was opened.");
	}

	return open;
};

/** Once this tick is over: when a room let go closes. */
const afterTick = () =>
	act(
		() =>
			new Promise<void>((done) => {
				setTimeout(done, 0);
			}),
	);

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("the thread's presence", () => {
	let seen: Here | undefined;

	function Probe() {
		seen = useThreadPresence(true);

		return null;
	}

	it("opens the room with no document, hears who comes and goes, and closes it as it goes", async () => {
		const rooms = fakeRooms();

		const { unmount } = render(
			<Host reader={READER} room={rooms.room}>
				<ThreadRoom thread={{ id: "u1", owner: "person-1" }}>
					<Probe />
				</ThreadRoom>
			</Host>,
		);

		const room = only(rooms);
		expect(seen).toEqual({ peers: [], you: undefined });

		act(() => room.admit("c1", "person-1", [ME, SAM, AGENT]));
		expect(room.hellos).toEqual([[]]);
		expect(seen).toEqual({ peers: [ME, SAM, AGENT], you: "person-1" });

		act(() => room.hear({ v: 1, t: "peers", peers: [ME, AGENT] }));
		expect(seen).toEqual({ peers: [ME, AGENT], you: "person-1" });

		act(() => room.drop());
		expect(seen).toEqual({ peers: [], you: undefined });

		unmount();
		await afterTick();
		expect(room.closed()).toBe(true);
	});
});

describe("presence on a thread", () => {
	it("opens a room on a shared update, and shows who is here", async () => {
		const rooms = fakeRooms();

		render(
			<Host reader={READER} room={rooms.room}>
				<AskDetail ask={update("u-shared", EVERYONE)} />
			</Host>,
		);

		const room = only(rooms);
		act(() => room.admit("c1", "person-1", [ME, SAM, AGENT]));

		const here = await screen.findByRole("list", { name: "Who is here" });
		expect(within(here).getByRole("img", { name: "Sam Rivera" })).toBeDefined();
		expect(within(here).getByRole("img", { name: "Claude Code" })).toBeDefined();
	});

	it("opens a room on a thread shared with the person reading", async () => {
		const rooms = fakeRooms();

		render(
			<Host reader={{ ...READER, actor: { id: "sam" } }} room={rooms.room}>
				<AskDetail ask={update("u-theirs", EVERYONE, "person-1", "sam")} />
			</Host>,
		);

		await afterTick();
		expect(rooms.opened).toHaveLength(1);
	});

	it("opens no room on a thread only its owner sees", async () => {
		const rooms = fakeRooms();

		render(
			<Host reader={READER} room={rooms.room}>
				<AskDetail ask={update("u-mine")} />
			</Host>,
		);

		await screen.findByText("Webhook retries are live in production");
		await afterTick();
		expect(rooms.opened).toHaveLength(0);
	});
});
