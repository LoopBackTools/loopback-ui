/// <reference types="node" />
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
	Actor,
	Change,
	Edited,
	Peer,
	ReviewAsk,
	ServerFrame,
	SourceAt,
	Target,
} from "@loopbacktools/client";
import { ApiError, diagramPositions, make } from "@loopbacktools/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InboxProvider } from "../src/context.tsx";
import type { PictureOf } from "../src/context.tsx";
import { AskDetail } from "../src/detail.tsx";
import { layoutOf } from "../src/diagram/positions.ts";
import { Avatars, toneColor } from "../src/diagram/presence.tsx";
import { DiagramRoom } from "../src/diagram/room.ts";
import { useWorkings, workingDocument } from "../src/diagram/working.ts";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { threadRoom } from "../src/room/room.ts";
import { fakeRooms } from "./fake-room.ts";
import type { FakeRoom } from "./fake-room.ts";
import { Host, stamped } from "./host.tsx";

/**
 * Presence on a diagram's stage (spec §11.6, §7.9): the diagram's working document as a part of the
 * thread's room, the pointers and selections it sends at the room's rate, and who else is in the
 * room, where they point and what they change, in their own tone. The room is the fake the room's
 * own tests drive (`fake-room.ts`), joined through the inbox's thread room as diagram mode opens.
 */

const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

const at = new Date(Date.now() - 5 * 60_000).toISOString();

/** Long enough for Mermaid to load and read the diagram, and ELK to lay it out. */
const PARSED = { timeout: 15_000 };

const SLOW = 30_000;

/** Ada in the room, as the room lists her. */
const ADA_PEER: Peer = {
	id: "ada",
	name: "Ada Lovelace",
	kind: "person",
	tone: 0,
	canEdit: true,
	clients: ["c1"],
};

/** Sam in the room, in slot 2, from one tab. */
const SAM: Peer = {
	id: "sam",
	name: "Sam Rivera",
	kind: "person",
	tone: 2,
	canEdit: true,
	clients: ["c-sam"],
};

/** The host's pictures: Sam has one, no one else does. */
const samsPicture: PictureOf = (person) =>
	person === "sam" ? "https://pictures.test/sam.webp" : undefined;

/** The agent waiting on the thread: no tone of its own, no cursor. */
const AGENT: Peer = {
	id: "agent-1",
	name: "Claude Code",
	kind: "agent",
	tone: 0,
	canEdit: false,
	clients: [],
};

/** Three boxes, each where the source puts it. */
const PLACED = [
	"---",
	"positions:",
	"  stripe: [0, 0]",
	"  webhooks: [300, 0]",
	"  retries: [300, 150]",
	"---",
	"flowchart TD",
	'  stripe["Stripe<br>Outside"] -->|POST| webhooks["webhooks<br>Worker"]',
	'  webhooks -->|on failure| retries["RETRIES<br>Queue"]',
].join("\n");

/** A box in a group in a group, and one in none. */
const GROUPED = [
	"---",
	"positions:",
	"  a: [100, 100]",
	"  b: [500, 100]",
	"---",
	"flowchart LR",
	"  subgraph outer",
	"    subgraph inner",
	"      a",
	"    end",
	"  end",
	"  a --> b",
].join("\n");

/** A class in a namespace of its own, which it can't be dragged out of: Mermaid refuses an empty one. */
const NAMESPACED = [
	"---",
	"positions:",
	"  Ledger: [0, 0]",
	"  Queue: [400, 0]",
	"---",
	"classDiagram",
	"  namespace Billing {",
	"    class Ledger",
	"  }",
	"  class Queue",
].join("\n");

const SEQUENCE = [
	"sequenceDiagram",
	"  participant Stripe",
	"  participant webhooks",
	"  participant RETRIES",
	"  Stripe->>webhooks: POST /webhook",
	"  webhooks->>RETRIES: send event",
	"  webhooks-->>Stripe: 200",
].join("\n");

const GANTT = [
	"gantt",
	"  dateFormat YYYY-MM-DD",
	"  section Build",
	"  Contract :s1, 2026-12-01, 2d",
	"  Server :s2, after s1, 3d",
].join("\n");

const PIE = ["pie title Retries", '  "Applied" : 70', '  "Lost" : 30'].join("\n");

/** A review of one diagram, Ada's own, waiting on her, under an id no other test uses. */
const review = (id: string, source: string, version = 1): ReviewAsk => ({
	id,
	kind: "review",
	plan: false,
	version,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	client: "claude-code 2.0.31",
	owner: ADA.id,
	...stamped(ADA.id),
	raisedBy: ADA,
	thread: [],
	createdAt: at,
	updatedAt: at,
	prompt: {
		title: "Webhook retries: proposed architecture",
		summary: "Failed webhooks go to a queue and retry with backoff.",
		content: [{ type: "diagram", syntax: "mermaid", source }],
	},
});

/** The working document diagram mode shows, as the dock and the reply read it. */
let working: WorkingDocument | undefined;

function Peek({ ask }: { readonly ask: ReviewAsk }) {
	const held = useWorkings(ask).get(1);

	useEffect(() => {
		working = held;
	}, [held]);

	return null;
}

/** A value a test has found, or the test's failure saying it hasn't. */
const found = <T,>(value: T | null | undefined, what = "It"): T => {
	if (value === null || value === undefined) {
		throw new Error(`${what} isn't there.`);
	}

	return value;
};

const doc = (): WorkingDocument => {
	if (working === undefined) {
		throw new Error("No working document yet.");
	}

	return working;
};

/** The room's refusal of the person for good: their ticket refused 404. */
const NOT_FOUND = new ApiError({ status: 404, code: "not_found", message: "No such thread." });

type Rooms = ReturnType<typeof fakeRooms>;

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
	working = undefined;
});

afterEach(() => {
	vi.useRealTimers();
	cleanup();
	Reflect.deleteProperty(Range.prototype, "getClientRects");
	localStorage.clear();
	vi.unstubAllGlobals();
});

const show = (ask: ReviewAsk, rooms: Rooms) =>
	render(
		<Host reader={{ space: "acme", actor: ADA, credential: "person" }} room={rooms.room}>
			<AskDetail ask={ask} />
			<Peek ask={ask} />
		</Host>,
	);

/** The one connection diagram mode opened. */
const only = (rooms: Rooms): FakeRoom => {
	expect(rooms.opened).toHaveLength(1);
	const [open] = rooms.opened;

	if (open === undefined) {
		throw new Error("No room was opened.");
	}

	return open;
};

/** Diagram mode on a canvas source, once it is drawn and its working document is made. */
const openCanvas = async (id: string, source: string, rooms: Rooms) => {
	show(review(id, source), rooms);
	const canvas = await screen.findByRole("application", { name: "A diagram" }, PARSED);
	await waitFor(() => expect(working).toBeDefined(), PARSED);

	return canvas;
};

/** Diagram mode on any source, once its working document is made and has registered. */
const openAny = async (id: string, source: string, rooms: Rooms) => {
	show(review(id, source), rooms);
	await waitFor(() => expect(working).toBeDefined(), PARSED);
	await waitFor(() => expect(rooms.opened).toHaveLength(1), PARSED);
};

/** The room admits Ada's tab as `client`, with `peers` in the room, at `hz`. */
const admit = (room: FakeRoom, peers: ReadonlyArray<Peer>, hz = 20, client = "c1") =>
	act(() => room.admit(client, "ada", peers, hz));

const hear = (room: FakeRoom, frame: ServerFrame) => act(() => room.hear(frame));

/** Where block 1 of the version stands, at `rev`. */
const atRev = (rev: number, version = 1): SourceAt => ({ block: 1, version, rev });

/** One replacement of `was` by `now` in `source`, at its first place. */
const replacing = (source: string, was: string, now: string): Change => {
	const from = source.indexOf(was);

	if (from === -1) {
		throw new Error(`No ${was} in the source.`);
	}

	return { from, to: from + was.length, insert: now };
};

/** Sam's edit, as the room relays it, ordered at `rev`: of block 1 unless `where` says. */
const samEdited = (
	rev: number,
	changes: ReadonlyArray<Change>,
	says: string,
	where: SourceAt = atRev(rev),
): ServerFrame => ({
	v: 1,
	t: "edited",
	at: where,
	changes,
	says,
	by: "sam",
	client: "c-sam",
});

/** The edit frames Ada's tab sent. */
const editsSent = (room: FakeRoom) => room.sent.filter((frame) => frame.t === "edit");

const pointersSent = (room: FakeRoom) => room.sent.filter((frame) => frame.t === "pointer");

const selectsSent = (room: FakeRoom) => room.sent.filter((frame) => frame.t === "select");

/** Ada's own edit, made on the drawing: one step of her history, sent as one frame. */
const adaEdits = (was: string, now: string, says = "renamed box webhooks") =>
	act(() => {
		doc().edit({ changes: [replacing(doc().source(), was, now)], says });
	});

/** The room orders the edit Ada's tab last sent, as its own. */
const echo = (room: FakeRoom, rev: number) => {
	const last = editsSent(room).at(-1);

	if (last?.t !== "edit") {
		throw new Error("Nothing was sent to echo.");
	}

	return hear(room, {
		v: 1,
		t: "edited",
		at: atRev(rev, last.at.version),
		changes: last.changes,
		says: last.says,
		by: "ada",
		client: "c1",
	});
};

/** Where a peer's pointer is, as a pointer frame says it. */
type Pointing =
	| { readonly gone: true }
	| {
			readonly x?: number;
			readonly y?: number;
			readonly over?: { readonly target: Target; readonly x: number; readonly y: number };
			readonly dragging?: boolean;
	  };

/** A peer's pointer or selection, as the room relays it from `client`. */
const pointer = (body: Pointing, client = "c-sam", by = "sam"): ServerFrame => ({
	v: 1,
	t: "pointer",
	at: atRev(0),
	by,
	client,
	...body,
});

const selection = (
	body: { readonly targets: ReadonlyArray<Target>; readonly caret?: number },
	client = "c-sam",
): ServerFrame => ({ v: 1, t: "select", at: atRev(0), by: "sam", client, ...body });

/** Everything the polite live regions say. */
const announced = () =>
	[...document.querySelectorAll('[aria-live="polite"]')].map((each) => each.textContent).join("|");

/** Once `ms` have passed, in the room's own time: past its pacing. */
const past = (ms: number) =>
	new Promise<void>((done) => {
		setTimeout(done, ms);
	});

/** The line under the stage that tells the person of their own edits, once it says anything. */
const noticeLine = () =>
	waitFor(() => {
		const line = document.querySelector<HTMLElement>("[data-notice]");
		expect(line).not.toBeNull();

		return found(line, "The notice line");
	}, PARSED);

/** The avatars of who is in the room, if shown. */
const avatars = () => screen.queryByRole("list", { name: "Who is here" });

/** A box by the start of its name. */
const box = (canvas: HTMLElement, name: string) =>
	within(canvas).findByRole("group", { name: new RegExp(`^${name}(,|$)`) }, PARSED);

/** The canvas's view, as React Flow draws it: where canvas pixels are on the screen. */
const viewport = (canvas: HTMLElement) => {
	const transform = canvas.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform;
	const found = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([\d.]+)\)/.exec(transform ?? "");

	return { x: Number(found?.[1] ?? 0), y: Number(found?.[2] ?? 0), zoom: Number(found?.[3] ?? 1) };
};

/** Where an element is translated to, in its own layer. */
const translated = (element: Element) => {
	const found = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(element.getAttribute("style") ?? "");

	return { x: Number(found?.[1]), y: Number(found?.[2]) };
};

/** What React Flow draws of a part of the canvas, by its id there. */
const nodeAt = (id: string): HTMLElement =>
	found(document.querySelector<HTMLElement>(`.react-flow__node[data-id="${id}"]`), id);

/** A place 40 to the right of another and 30 under it. */
const moved = (at: { readonly x: number; readonly y: number } | undefined) => ({
	x: (at?.x ?? 0) + 40,
	y: (at?.y ?? 0) + 30,
});

/** A cursor drawn on the canvas, where it is on the screen: canvas pixels through the view. */
const onScreen = (canvas: HTMLElement, element: Element) => {
	const view = viewport(canvas);
	const at = translated(element);

	return { x: at.x * view.zoom + view.x, y: at.y * view.zoom + view.y };
};

const cursors = () => [...document.querySelectorAll<HTMLElement>("[data-peer-cursor]")];

/** A key pressed with nothing focused, as a tool key is. */
const press = (key: string, init: Omit<KeyboardEventInit, "key"> = {}) =>
	fireEvent.keyDown(document.body, { key, ...init });

/**
 * A mouse event as a browser makes one, its window with it, which React Flow's drag reads. Testing
 * Library's events can't carry jsdom's window.
 */
const mouse = (type: string, init: MouseEventInit) => {
	const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
	Object.defineProperty(event, "view", { value: window });

	return event;
};

const spot = (x: number, y: number) => ({ clientX: 100 + x, clientY: 100 + y });

/** Fingers on the screen, as a browser tells of them: `on` all that are there, `changed` those it is about. */
const fingers = (
	type: "touchstart" | "touchmove" | "touchend",
	on: ReadonlyArray<ReturnType<typeof spot>>,
	changed: ReadonlyArray<number>,
	lifted: ReadonlyArray<ReturnType<typeof spot>> = [],
) => {
	const all = [...on, ...lifted].map((at, identifier) => ({ identifier, ...at }));
	const event = new Event(type, { bubbles: true, cancelable: true });

	Object.defineProperties(event, {
		view: { value: window },
		touches: { value: all.slice(0, on.length) },
		changedTouches: { value: changed.map((index) => all[index]) },
	});

	return event;
};

/** How large a part is drawn, by what React Flow gives it. */
const drawnSize = (element: HTMLElement) => ({
	width: Number.parseFloat(element.style.width),
	height: Number.parseFloat(element.style.height),
});

/**
 * Every box drawn where the source has it, at the size it has there: what holds once no finger and no
 * button is down, or a person could say yes to another drawing than the one they see.
 */
const asWritten = () =>
	waitFor(() => {
		const source = doc().source();
		const { sizes } = layoutOf(source);
		const places = diagramPositions(source);

		expect(places.size).toBeGreaterThan(0);

		for (const [id, at] of places) {
			const node = nodeAt(`box:${id}`);
			const size = sizes.get(id);

			expect({ id, ...translated(node) }).toEqual({ id, ...at });

			if (size !== undefined) {
				expect({ id, ...drawnSize(node) }).toEqual({ id, ...size });
			}
		}
	}, PARSED);

/** The corner of a selected box it is resized by, once the box is selected. */
const cornerOf = async (id: string, corner: "top.left" | "bottom.right") => {
	fireEvent.click(nodeAt(id));

	return waitFor(() =>
		found(nodeAt(id).querySelector<HTMLElement>(`.loopback-resize-handle.${corner}`), corner),
	);
};

/** A mouse drag of `element` by `by`, past React Flow's threshold. */
const dragBy = (element: Element, by: { readonly x: number; readonly y: number }) => {
	fireEvent(element, mouse("mousedown", spot(0, 0)));
	fireEvent(element, mouse("mousemove", spot(9, 9)));
	fireEvent(element, mouse("mousemove", spot(9 + by.x, 9 + by.y)));
	fireEvent(element, mouse("mouseup", spot(9 + by.x, 9 + by.y)));
};

/** An element's box, as a browser would lay it out: jsdom lays nothing out. */
const laidOut = (element: Element, rect: { x: number; y: number; width: number; height: number }) =>
	vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
		...rect,
		left: rect.x,
		top: rect.y,
		right: rect.x + rect.width,
		bottom: rect.y + rect.height,
		toJSON: () => rect,
	});

/** A box under a finger, dragged some way: where it stood before, and the finger. */
const dragged = async (id: string) => {
	const rooms = fakeRooms();
	const canvas = await openCanvas(id, PLACED, rooms);
	laidOut(canvas, { x: 0, y: 0, width: 1200, height: 800 });
	const room = only(rooms);
	admit(room, [ADA_PEER, SAM]);
	const box = nodeAt("box:retries");
	const start = translated(box);

	fireEvent(box, fingers("touchstart", [spot(500, 300)], [0]));
	fireEvent(box, fingers("touchmove", [spot(520, 300)], [0]));
	fireEvent(box, fingers("touchmove", [spot(560, 330)], [0]));
	expect(translated(box)).not.toEqual(start);

	const lift = () => fireEvent(box, fingers("touchend", [], [0], [spot(560, 330)]));

	return { room, start, lift };
};

describe("the diagram's working document as a part of the thread's room", () => {
	it(
		"opens the thread's room, and names the document in each hello where it stands then",
		async () => {
			const rooms = fakeRooms();
			const ask = review("p-hello", PLACED);
			show(ask, rooms);
			await waitFor(() => expect(working).toBeDefined(), PARSED);
			const room = only(rooms);
			expect(room.thread).toEqual({ id: ask.id, owner: ask.owner });

			admit(room, [ADA_PEER]);
			expect(room.hellos).toEqual([[{ at: atRev(0) }]]);

			hear(room, samEdited(1, [replacing(PLACED, "Outside", "External")], "renamed box Stripe"));
			expect(doc().rev()).toBe(1);
			act(() => room.drop());
			admit(room, [ADA_PEER], 20, "c2");
			expect(room.hellos.at(-1)).toEqual([{ at: atRev(1) }]);
		},
		SLOW,
	);

	it(
		"admits the document on each admission, then attaches it to send again",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-attach", PLACED, rooms);
			const room = only(rooms);

			// Made before the room admits the tab: held, then sent on the admission.
			adaEdits("Worker", "Edge worker");
			expect(editsSent(room)).toEqual([]);
			admit(room, [ADA_PEER]);
			expect(editsSent(room)).toHaveLength(1);

			// The room never answered it on that connection: the next one sends it again.
			act(() => room.drop());
			admit(room, [ADA_PEER], 20, "c2");
			expect(editsSent(room)).toHaveLength(2);
			expect(editsSent(room)[1]).toEqual(editsSent(room)[0]);
		},
		SLOW,
	);

	it(
		"takes the frames whose `at` names its block, and none that name another",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-route", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);

			hear(
				room,
				samEdited(1, [replacing(PLACED, "Outside", "External")], "renamed box Stripe", {
					block: 2,
					version: 1,
					rev: 1,
				}),
			);
			expect(doc().source()).toBe(PLACED);

			hear(room, samEdited(1, [replacing(PLACED, "Outside", "External")], "renamed box Stripe"));
			expect(doc().source()).toContain("Stripe<br>External");

			const replaced = PLACED.replace("Queue", "Queue · 2s");
			hear(room, { v: 1, t: "source", at: atRev(4), source: replaced });
			expect(doc().source()).toBe(replaced);
			expect(doc().rev()).toBe(4);
		},
		SLOW,
	);

	it(
		"hands a refusal that names no document to the one whose edit is in flight",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-refused", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER]);
			adaEdits("Worker", "Edge worker");
			expect(editsSent(room)).toHaveLength(1);

			hear(room, { v: 1, t: "refused", reason: "too-large" });
			expect(doc().source()).toBe(PLACED);
			expect(await noticeLine()).toHaveTextContent(
				"That edit makes the diagram larger than a reply can hold.",
			);
		},
		SLOW,
	);

	it(
		"registers the next round's document on the same connection, which says hello for it",
		async () => {
			const rooms = fakeRooms();
			const first = review("p-round", PLACED);
			const view = show(first, rooms);
			await waitFor(() => expect(working).toBeDefined(), PARSED);
			const room = only(rooms);
			admit(room, [ADA_PEER]);

			const next = review("p-round", PLACED.replace("Queue", "Queue · 2s"), 2);
			view.rerender(
				<Host reader={{ space: "acme", actor: ADA, credential: "person" }} room={rooms.room}>
					<AskDetail ask={next} />
					<Peek ask={next} />
				</Host>,
			);

			await waitFor(() => expect(working?.version).toBe(2), PARSED);
			await waitFor(
				() => expect(room.sent).toContainEqual({ v: 1, t: "hello", docs: [{ at: atRev(0, 2) }] }),
				PARSED,
			);
			expect(rooms.opened).toHaveLength(1);
			expect(room.closed()).toBe(false);
		},
		SLOW,
	);
});

describe("what the tab sends of where the person points and what they select", () => {
	it(
		"sends at most `hz` pointer frames a second, the latest last, and never holds an edit back",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-pace", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM], 20);
			const pane = canvas.querySelector(".react-flow__pane") ?? canvas;

			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

			// 200 moves in one second, 5 ms apart.
			for (let move = 0; move < 200; move += 1) {
				if (move > 0) {
					vi.advanceTimersByTime(5);
				}

				fireEvent.pointerMove(pane, { clientX: 100 + move, clientY: 200, pointerId: 1 });
			}

			expect(pointersSent(room).length).toBeGreaterThan(10);
			expect(pointersSent(room).length).toBeLessThanOrEqual(20);

			// The latest is sent once its turn comes, in canvas pixels.
			vi.advanceTimersByTime(50);
			const view = viewport(canvas);
			const last = pointersSent(room).at(-1);
			expect(last).toMatchObject({
				at: atRev(0),
				x: (100 + 199 - view.x) / view.zoom,
				y: (200 - view.y) / view.zoom,
			});
			expect(last).not.toHaveProperty("saying");

			// Edits are never paced: each goes as the room answers the last, at once.
			for (const [rev, word] of ["One", "Two", "Three", "Four", "Five"].entries()) {
				adaEdits(rev === 0 ? "Worker" : (["One", "Two", "Three", "Four"][rev - 1] ?? ""), word);
				expect(editsSent(room)).toHaveLength(rev + 1);
				echo(room, rev + 1);
			}
		},
		SLOW,
	);

	it(
		"paces at the rate each admission names",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-rate", PLACED, rooms);
			const room = only(rooms);
			const pane = canvas.querySelector(".react-flow__pane") ?? canvas;
			admit(room, [ADA_PEER, SAM], 20);
			act(() => room.drop());
			admit(room, [ADA_PEER, SAM], 10, "c2");

			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

			for (let move = 0; move < 200; move += 1) {
				if (move > 0) {
					vi.advanceTimersByTime(5);
				}

				fireEvent.pointerMove(pane, { clientX: 100 + move, clientY: 200, pointerId: 1 });
			}

			expect(pointersSent(room).length).toBeGreaterThan(5);
			expect(pointersSent(room).length).toBeLessThanOrEqual(10);
		},
		SLOW,
	);

	it("paces selections too, the latest only, at most 200 targets each", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		const rooms = fakeRooms();
		const room = threadRoom(rooms, { id: "p-select", owner: "ada" });

		const document = workingDocument({
			version: 1,
			block: 1,
			source: PLACED,
			parses: async () => true,
			family: "canvas",
		});

		const diagram = new DiagramRoom(document);
		const leave = diagram.join(room);
		const [open] = rooms.opened;
		open?.admit("c1", "ada", [ADA_PEER, SAM], 10);

		const many = Array.from({ length: 250 }, (_, index) => ({
			kind: "box" as const,
			id: `box_${index}`,
		}));

		// 100 changes in one second, 10 ms apart.
		for (let change = 0; change < 100; change += 1) {
			if (change > 0) {
				vi.advanceTimersByTime(10);
			}

			diagram.select(change === 99 ? many : [{ kind: "box", id: `box_${change}` }]);
		}

		const sent = open?.sent.filter((frame) => frame.t === "select") ?? [];
		expect(sent.length).toBeLessThanOrEqual(10);
		vi.advanceTimersByTime(100);
		const last = open?.sent.filter((frame) => frame.t === "select").at(-1);
		expect(last).toMatchObject({ t: "select", at: atRev(0) });
		expect(last?.t === "select" ? last.targets : []).toEqual(many.slice(0, 200));

		// Edits go at once, as the room answers each.
		for (let edit = 0; edit < 5; edit += 1) {
			document.edit({
				changes: [{ from: 0, to: 0, insert: "%% note\n" }],
				says: "added a note",
			});
			const frames = open?.sent.filter((frame) => frame.t === "edit") ?? [];
			expect(frames).toHaveLength(edit + 1);
			const frame = frames.at(-1);
			open?.hear({
				v: 1,
				t: "edited",
				at: atRev(edit + 1),
				changes: frame?.t === "edit" ? frame.changes : [],
				says: "added a note",
				by: "ada",
				client: "c1",
			});
		}

		leave();
	});

	it(
		"reads a peer's words for an edit out on one line, cut short, without what draws nothing",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-says", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			const end = PLACED.length;
			const note = "\n%% a";

			const edit = (rev: number, says: string) =>
				hear(room, samEdited(rev, [{ from: end, to: end, insert: note }], says));

			edit(1, "added\n\u202E box\u200B Page");
			await waitFor(() => expect(announced()).toContain("Sam Rivera added box Page"));
			expect(announced()).not.toMatch(/U\+20|\n/);

			edit(2, "x".repeat(400));
			await waitFor(() => expect(announced()).toContain(`Sam Rivera ${"x".repeat(140)}`));
			expect(announced()).not.toContain("x".repeat(141));

			edit(3, "\u200B");
			await waitFor(() => expect(announced()).toContain("Sam Rivera edited the diagram"));
		},
		SLOW,
	);

	it(
		"sends a selection on every change, its targets from the statement map, and the caret while the source has focus",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-select-canvas", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);

			fireEvent.click(await box(canvas, "RETRIES"));
			await waitFor(() =>
				expect(selectsSent(room).at(-1)).toMatchObject({
					t: "select",
					targets: [{ kind: "box", id: "retries" }],
				}),
			);
			expect(selectsSent(room).at(-1)).not.toHaveProperty("caret");

			// jsdom measures no text, which the source panel does from its first frame on, to draw
			// its caret: provided before the panel opens, so no frame measures without it.
			Object.defineProperty(Range.prototype, "getClientRects", {
				configurable: true,
				value: () => [],
			});

			press("s");
			const source = await screen.findByRole("textbox", { name: "Mermaid source" }, PARSED);

			fireEvent.focus(source);
			source.focus();
			await waitFor(() => expect(selectsSent(room).at(-1)).toHaveProperty("caret"), PARSED);
		},
		SLOW,
	);

	it(
		"sends the canvas's pointer in canvas pixels, dragging while a box is dragged, and gone as it leaves the stage",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-drag", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			const stripe = await box(canvas, "Stripe, Outside");

			fireEvent(stripe, mouse("mousedown", spot(0, 0)));
			fireEvent(stripe, mouse("mousemove", spot(9, 9)));
			fireEvent.pointerMove(stripe, { ...spot(20, 20), pointerId: 1 });
			await waitFor(() => expect(pointersSent(room).at(-1)).toMatchObject({ dragging: true }));
			fireEvent(stripe, mouse("mouseup", spot(20, 20)));

			// Past the pacing, the pointer as it is now: no longer dragging.
			await past(60);
			fireEvent.pointerMove(stripe, { ...spot(30, 30), pointerId: 1 });
			await waitFor(() => {
				const last = pointersSent(room).at(-1);
				expect(last).toHaveProperty("x");
				expect(last).not.toHaveProperty("dragging");
			});

			await past(60);
			const stage = document.querySelector("[data-presence-stage]");
			expect(stage).not.toBeNull();
			fireEvent.pointerLeave(stage ?? canvas);
			await waitFor(() => expect(pointersSent(room).at(-1)).toMatchObject({ gone: true }));
		},
		SLOW,
	);

	it(
		"sends where the pointer is over a sequence's row, as a fraction of its box",
		async () => {
			const rooms = fakeRooms();
			await openAny("p-over", SEQUENCE, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			const row = await screen.findByRole("group", { name: /send event/ }, PARSED);
			laidOut(row, { x: 100, y: 200, width: 400, height: 48 });

			fireEvent.pointerMove(row, { clientX: 200, clientY: 212, pointerId: 1 });
			await waitFor(() =>
				expect(pointersSent(room).at(-1)).toMatchObject({
					over: { target: { kind: "row", nth: 1 }, x: 0.25, y: 0.25 },
				}),
			);
		},
		SLOW,
	);
});

describe("who is in the room", () => {
	it(
		"shows the avatars only while another person is in the room: the person, then each other in their tone, then the agent",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-avatars", PLACED, rooms);
			const room = only(rooms);

			admit(room, [ADA_PEER, AGENT]);
			expect(avatars()).toBeNull();

			hear(room, { v: 1, t: "peers", peers: [ADA_PEER, SAM, AGENT] });

			const list = await waitFor(() => {
				const shown = avatars();
				expect(shown).not.toBeNull();

				return found(shown, "The avatars");
			});

			const people = within(list).getAllByRole("img");
			expect(people.map((each) => each.getAttribute("aria-label"))).toEqual([
				"Ada Lovelace",
				"Sam Rivera",
				"Claude Code",
			]);
			expect(people.map((each) => each.getAttribute("title"))).toEqual([
				"Ada Lovelace",
				"Sam Rivera",
				"Claude Code",
			]);
			expect(people[0]).toHaveTextContent("AL");
			expect(people[1]).toHaveTextContent("SR");
			expect(people[1]?.getAttribute("style")).toContain("--loopback-tone-2");
			expect(people[0]?.getAttribute("style") ?? "").not.toContain("--loopback-tone");

			// At the stage's top right, 12 left of the rail and 12 from the top.
			const placed = list.closest("[data-avatars]");
			expect(placed).toHaveClass("top-3", "right-[84px]");
			expect(list.closest("[data-phone-bar]")).toBeNull();

			hear(room, { v: 1, t: "peers", peers: [ADA_PEER, AGENT] });
			await waitFor(() => expect(avatars()).toBeNull());
		},
		SLOW,
	);

	it(
		"puts the avatars in the phone's bar",
		async () => {
			vi.stubGlobal("matchMedia", (query: string) => ({
				matches: false,
				media: query,
				addEventListener: () => {},
				removeEventListener: () => {},
			}));

			const rooms = fakeRooms();
			await openAny("p-phone", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM, AGENT]);
			const list = await screen.findByRole("list", { name: "Who is here" }, PARSED);
			expect(list.closest("[data-phone-bar]")).not.toBeNull();
		},
		SLOW,
	);
	it("draws a person by their picture where the host has one, and by their initials where it fails to load", () => {
		render(
			<InboxProvider
				client={make({ baseUrl: "http://loopback.test", token: "token" })}
				pictureOf={samsPicture}
			>
				<Avatars seen={{ peers: [ADA_PEER, SAM, AGENT], you: "ada" }} />
			</InboxProvider>,
		);

		const [ada, sam] = within(found(avatars(), "The avatars")).getAllByRole("img");
		const faceOfAda = found(ada, "Ada's face");
		const faceOfSam = found(sam, "Sam's face");

		// Ada has no picture: her initials, as before.
		expect(faceOfAda.querySelector("img")).toBeNull();
		expect(faceOfAda).toHaveTextContent("AL");

		// Sam's picture, in a ring of his tone, named in full on hover.
		const picture = found(faceOfSam.querySelector("img"), "Sam's picture");
		expect(picture).toHaveAttribute("src", "https://pictures.test/sam.webp");
		expect(faceOfSam).not.toHaveTextContent("SR");
		expect(faceOfSam).toHaveAttribute("title", "Sam Rivera");
		expect(faceOfSam.getAttribute("style")).toContain("--loopback-tone-2");

		// A picture that fails to load gives way to the initials.
		fireEvent.error(picture);
		expect(faceOfSam.querySelector("img")).toBeNull();
		expect(faceOfSam).toHaveTextContent("SR");
	});
});

describe("where the others point and what they select", () => {
	it(
		"draws a peer's cursor at the same canvas pixels under any pan and zoom, named in full, until it is gone",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-cursor", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);

			hear(room, pointer({ x: 120, y: 40 }));
			const [cursor] = cursors();
			expect(cursor).toBeDefined();
			expect(within(found(cursor, "Sam's cursor")).getByText("Sam Rivera")).toBeVisible();
			expect(cursor?.getAttribute("style")).toContain("transition");
			const pill = within(found(cursor, "Sam's cursor")).getByText("Sam Rivera");
			expect(pill.getAttribute("style")).toContain("--loopback-tone-2");
			expect(pill).toHaveClass("text-[14px]", "font-semibold", "text-[#0A0A0A]", "rounded-md");

			const before = viewport(canvas);
			expect(onScreen(canvas, found(cursor, "Sam's cursor"))).toEqual({
				x: 120 * before.zoom + before.x,
				y: 40 * before.zoom + before.y,
			});

			// Zoomed in, the cursor is still on the same canvas pixels.
			press("=", { metaKey: true });
			await waitFor(() => expect(viewport(canvas).zoom).not.toBe(before.zoom));
			const after = viewport(canvas);
			const [moved] = cursors();
			expect(onScreen(canvas, found(moved, "Sam's cursor"))).toEqual({
				x: 120 * after.zoom + after.x,
				y: 40 * after.zoom + after.y,
			});

			hear(room, pointer({ gone: true }));
			expect(cursors()).toEqual([]);

			// Back again, then gone with Sam.
			hear(room, pointer({ x: 10, y: 10 }));
			expect(cursors()).toHaveLength(1);
			hear(room, { v: 1, t: "peers", peers: [ADA_PEER] });
			expect(cursors()).toEqual([]);
		},
		SLOW,
	);

	it(
		"draws two tabs of one person as two cursors in one tone",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-tabs", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, { ...SAM, clients: ["c-sam", "c-sam-2"] }]);

			hear(room, pointer({ x: 10, y: 10 }));
			hear(room, pointer({ x: 300, y: 200 }, "c-sam-2"));
			const drawn = cursors();
			expect(drawn).toHaveLength(2);

			for (const each of drawn) {
				expect(within(each).getByText("Sam Rivera").getAttribute("style")).toContain(
					"--loopback-tone-2",
				);
			}

			// Ada's own other tab is not another person.
			hear(room, pointer({ x: 50, y: 50 }, "c-ada-2", "ada"));
			expect(cursors()).toHaveLength(2);
		},
		SLOW,
	);

	it(
		"rings a peer's selection in their tone, and moves the boxes themselves with their drag",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-drag", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);

			const box = () =>
				found(
					document.querySelector<HTMLElement>('.react-flow__node[data-id="box:webhooks"]'),
					"The webhooks box",
				);

			expect(translated(box())).toEqual({ x: 300, y: 0 });

			hear(room, selection({ targets: [{ kind: "box", id: "webhooks" }] }));
			const ring = document.querySelector<HTMLElement>('[data-peer-ring="box:webhooks"]');
			expect(ring).not.toBeNull();
			expect(translated(found(ring, "Sam's ring"))).toEqual({ x: 300, y: 0 });
			expect(ring?.getAttribute("style")).toContain("--loopback-tone-2");
			expect(ring?.getAttribute("style")).toContain("1.5px");

			// It is Sam's: on this page the box isn't selected, with no handles and no toolbar.
			expect(box()).not.toHaveClass("selected");
			expect(document.querySelector(".loopback-resize-handle")).toBeNull();
			expect(document.querySelector(".react-flow__node-toolbar")).toBeNull();

			// Sam drags: the box itself follows his pointer's travel, and no ghost is drawn.
			hear(room, pointer({ x: 400, y: 30 }));
			hear(room, pointer({ x: 440, y: 60, dragging: true }));
			hear(room, pointer({ x: 460, y: 90, dragging: true }));
			expect(translated(box())).toEqual({ x: 360, y: 60 });
			expect(document.querySelector("[data-peer-ghost]")).toBeNull();

			// He lets go: the box stays where he left it, not back where the source has it...
			hear(room, pointer({ x: 460, y: 90 }));
			expect(translated(box())).toEqual({ x: 360, y: 60 });

			// ...until his edit lands and the source places it there.
			hear(
				room,
				samEdited(
					1,
					[replacing(PLACED, "webhooks: [300, 0]", "webhooks: [360, 60]")],
					"moved box webhooks",
				),
			);
			await waitFor(() => expect(box().style.transition).toBe(""), PARSED);
			expect(translated(box())).toEqual({ x: 360, y: 60 });
		},
		SLOW,
	);

	it(
		"moves a group a peer drags as they drag it, with what it holds and its ring, once each",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-drag-group", GROUPED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);

			const drawn = () =>
				["group:outer", "group:inner", "box:a", "box:b"].map((id) => translated(nodeAt(id)));

			const [outer, inner, a, b] = drawn();

			// The frame, a frame in it and a box in that: each is theirs, and moves as far as the pointer.
			hear(
				room,
				selection({
					targets: [
						{ kind: "group", id: "outer" },
						{ kind: "group", id: "inner" },
						{ kind: "box", id: "a" },
					],
				}),
			);
			hear(room, pointer({ x: 100, y: 100 }));
			hear(room, pointer({ x: 140, y: 130, dragging: true }));

			await waitFor(() => expect(drawn()).toEqual([moved(outer), moved(inner), moved(a), b]));

			// They glide together, and the ring goes along.
			for (const id of ["group:outer", "group:inner", "box:a"]) {
				expect(nodeAt(id).style.transition, id).toContain("transform");
				const ring = document.querySelector<HTMLElement>(`[data-peer-ring="${id}"]`);
				expect(translated(found(ring, `The ring of ${id}`)), id).toEqual(translated(nodeAt(id)));
			}

			expect(nodeAt("box:b").style.transition).toBe("");

			// Let go, it stays there until the edit that puts it there.
			hear(room, pointer({ x: 140, y: 130 }));
			expect(drawn()).toEqual([moved(outer), moved(inner), moved(a), b]);

			hear(
				room,
				samEdited(1, [replacing(GROUPED, "a: [100, 100]", "a: [140, 130]")], "moved box a"),
			);
			await waitFor(() => expect(nodeAt("box:a").style.transition).toBe(""), PARSED);
			expect(drawn()).toEqual([moved(outer), moved(inner), moved(a), b]);
		},
		SLOW,
	);

	it(
		"keeps a box the person drags under their pointer while a peer drags the group it is in",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-drag-both", GROUPED, rooms);
			// With no size, its edge would be under the pointer, where React Flow pans along.
			laidOut(canvas, { x: 0, y: 0, width: 1200, height: 800 });
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			const start = translated(nodeAt("box:a"));
			const outer = translated(nodeAt("group:outer"));

			fireEvent(nodeAt("box:a"), mouse("mousedown", spot(200, 200)));
			fireEvent(nodeAt("box:a"), mouse("mousemove", spot(220, 210)));
			fireEvent(nodeAt("box:a"), mouse("mousemove", spot(250, 220)));
			// The first move past a few pixels begins the drag, and it is dragged from there.
			const under = { x: start.x + 30, y: start.y + 10 };
			expect(translated(nodeAt("box:a"))).toEqual(under);

			hear(room, selection({ targets: [{ kind: "group", id: "outer" }] }));
			hear(room, pointer({ x: 100, y: 100 }));
			hear(room, pointer({ x: 140, y: 130, dragging: true }));
			await waitFor(() => expect(translated(nodeAt("group:outer"))).toEqual(moved(outer)));
			expect(translated(nodeAt("box:a"))).toEqual(under);

			// It follows the pointer from there, and is let go where the pointer is.
			fireEvent(nodeAt("box:a"), mouse("mousemove", spot(260, 220)));
			expect(translated(nodeAt("box:a"))).toEqual({ x: under.x + 10, y: under.y });
			fireEvent(nodeAt("box:a"), mouse("mouseup", spot(260, 220)));

			const [edit] = await waitFor(() => {
				const sent = editsSent(room);
				expect(sent).toHaveLength(1);

				return sent;
			}, PARSED);

			expect(JSON.stringify(edit)).toContain(`${Math.round(under.x + 10)}, ${Math.round(under.y)}`);
		},
		SLOW,
	);

	it(
		"keeps a box the person drags under their pointer when a peer's edit is drawn, and lets it go there",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-drag-edited", GROUPED, rooms);
			laidOut(canvas, { x: 0, y: 0, width: 1200, height: 800 });
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			const start = translated(nodeAt("box:a"));
			const outer = translated(nodeAt("group:outer"));

			fireEvent(nodeAt("box:a"), mouse("mousedown", spot(200, 200)));
			fireEvent(nodeAt("box:a"), mouse("mousemove", spot(220, 210)));
			fireEvent(nodeAt("box:a"), mouse("mousemove", spot(250, 220)));
			const under = { x: start.x + 30, y: start.y + 10 };
			expect(translated(nodeAt("box:a"))).toEqual(under);

			// Sam drags the group it is in and lets go: his edit places the group, and the box in it.
			hear(room, selection({ targets: [{ kind: "group", id: "outer" }] }));
			hear(room, pointer({ x: 100, y: 100 }));
			hear(room, pointer({ x: 140, y: 130, dragging: true }));
			hear(room, pointer({ x: 140, y: 130 }));
			hear(
				room,
				samEdited(1, [replacing(GROUPED, "a: [100, 100]", "a: [140, 130]")], "moved group outer"),
			);
			await waitFor(() => expect(nodeAt("group:outer").style.transition).toBe(""), PARSED);
			expect(translated(nodeAt("group:outer"))).toEqual(moved(outer));
			expect(translated(nodeAt("box:a"))).toEqual(under);

			// Let go with no move after the edit, it goes where the pointer is.
			fireEvent(nodeAt("box:a"), mouse("mouseup", spot(250, 220)));
			expect(translated(nodeAt("box:a"))).toEqual(under);

			const [edit] = await waitFor(() => {
				const sent = editsSent(room);
				expect(sent).toHaveLength(1);

				return sent;
			}, PARSED);

			expect(JSON.stringify(edit)).toContain(`${Math.round(under.x)}, ${Math.round(under.y)}`);
			await asWritten();
		},
		SLOW,
	);

	it(
		"places a box a peer moves while the person drags another, and moves theirs alone",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-drag-after", PLACED, rooms);
			laidOut(canvas, { x: 0, y: 0, width: 1200, height: 800 });
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			const start = translated(nodeAt("box:retries"));

			fireEvent(nodeAt("box:retries"), mouse("mousedown", spot(200, 200)));
			fireEvent(nodeAt("box:retries"), mouse("mousemove", spot(220, 210)));
			fireEvent(nodeAt("box:retries"), mouse("mousemove", spot(250, 220)));

			hear(
				room,
				samEdited(
					1,
					[replacing(PLACED, "webhooks: [300, 0]", "webhooks: [360, 60]")],
					"moved box webhooks",
				),
			);
			await waitFor(
				() => expect(translated(nodeAt("box:webhooks"))).toEqual({ x: 360, y: 60 }),
				PARSED,
			);
			expect(translated(nodeAt("box:retries"))).toEqual({ x: start.x + 30, y: start.y + 10 });
			fireEvent(nodeAt("box:retries"), mouse("mouseup", spot(250, 220)));

			const [edit] = await waitFor(() => {
				const sent = editsSent(room);
				expect(sent).toHaveLength(1);

				return sent;
			}, PARSED);

			// Hers moves her own box alone, and leaves his where he put it.
			expect(JSON.stringify(edit)).not.toContain("webhooks: [300, 0]");
			expect(translated(nodeAt("box:webhooks"))).toEqual({ x: 360, y: 60 });
			await asWritten();
		},
		SLOW,
	);

	it(
		"ends a drag, and says so, when a peer removes the box under the pointer",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-drag-removed", GROUPED, rooms);
			laidOut(canvas, { x: 0, y: 0, width: 1200, height: 800 });
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			const box = nodeAt("box:b");
			const other = translated(nodeAt("box:a"));

			fireEvent(box, mouse("mousedown", spot(600, 200)));
			fireEvent(box, mouse("mousemove", spot(620, 210)));
			fireEvent(box, mouse("mousemove", spot(650, 220)));

			hear(
				room,
				samEdited(
					1,
					[replacing(GROUPED, "  b: [500, 100]\n", ""), replacing(GROUPED, "\n  a --> b", "")],
					"removed box b",
				),
			);
			await waitFor(
				() => expect(announced()).toContain("The box you were moving was removed."),
				PARSED,
			);
			expect(document.querySelector('.react-flow__node[data-id="box:b"]')).toBeNull();

			// Going on with the pointer, or letting go, moves nothing.
			fireEvent(document.body, mouse("mousemove", spot(700, 300)));
			fireEvent(document.body, mouse("mouseup", spot(700, 300)));
			await past(300);
			expect(editsSent(room)).toHaveLength(0);
			expect(translated(nodeAt("box:a"))).toEqual(other);
			await asWritten();
		},
		SLOW,
	);

	it(
		"keeps a box the person resizes under their hand when a peer's edit is drawn, and keeps its size",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-size-edited", GROUPED, rooms);
			laidOut(canvas, { x: 0, y: 0, width: 1200, height: 800 });
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			const start = translated(nodeAt("box:a"));
			const was = drawnSize(nodeAt("box:a"));
			const outer = translated(nodeAt("group:outer"));
			const corner = await cornerOf("box:a", "top.left");

			fireEvent(corner, mouse("mousedown", spot(200, 200)));
			fireEvent(window, mouse("mousemove", spot(180, 190)));
			const held = { x: start.x - 20, y: start.y - 10 };
			const size = { width: was.width + 20, height: was.height + 10 };
			expect(translated(nodeAt("box:a"))).toEqual(held);
			expect(drawnSize(nodeAt("box:a"))).toEqual(size);

			// Sam's edit moves the group it is in, and the box with it.
			hear(
				room,
				samEdited(1, [replacing(GROUPED, "a: [100, 100]", "a: [140, 130]")], "moved group outer"),
			);
			await waitFor(() => expect(translated(nodeAt("group:outer"))).toEqual(moved(outer)), PARSED);
			expect(translated(nodeAt("box:a"))).toEqual(held);
			expect(drawnSize(nodeAt("box:a"))).toEqual(size);

			// Going on, it goes on from the hand, and let go it stays there.
			fireEvent(window, mouse("mousemove", spot(170, 180)));
			const last = { x: start.x - 30, y: start.y - 20 };
			expect(translated(nodeAt("box:a"))).toEqual(last);
			fireEvent(window, mouse("mouseup", spot(170, 180)));
			expect(translated(nodeAt("box:a"))).toEqual(last);

			await waitFor(() => expect(editsSent(room)).toHaveLength(1), PARSED);
			expect(doc().source()).toContain(
				`a: [${last.x}, ${last.y}, ${was.width + 30}, ${was.height + 20}]`,
			);
			await asWritten();
		},
		SLOW,
	);

	it(
		"ends a resizing, and says so, when a peer removes the box, and makes no edit of a press on a handle alone",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-size-removed", GROUPED, rooms);
			laidOut(canvas, { x: 0, y: 0, width: 1200, height: 800 });
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			const corner = await cornerOf("box:b", "bottom.right");

			fireEvent(corner, mouse("mousedown", spot(600, 200)));
			fireEvent(window, mouse("mouseup", spot(600, 200)));
			await past(300);
			expect(editsSent(room)).toHaveLength(0);

			fireEvent(corner, mouse("mousedown", spot(600, 200)));
			fireEvent(window, mouse("mousemove", spot(620, 210)));

			hear(
				room,
				samEdited(
					1,
					[replacing(GROUPED, "  b: [500, 100]\n", ""), replacing(GROUPED, "\n  a --> b", "")],
					"removed box b",
				),
			);
			await waitFor(
				() => expect(announced()).toContain("The box you were resizing was removed."),
				PARSED,
			);

			fireEvent(window, mouse("mousemove", spot(700, 300)));
			fireEvent(window, mouse("mouseup", spot(700, 300)));
			await past(300);
			expect(editsSent(room)).toHaveLength(0);
			await asWritten();
		},
		SLOW,
	);

	describe("with fingers", () => {
		beforeEach(() => {
			Object.defineProperty(navigator, "maxTouchPoints", { value: 5, configurable: true });
		});

		afterEach(() => {
			Reflect.deleteProperty(navigator, "maxTouchPoints");
		});

		it(
			"resizes a box for as long as the finger moves, and keeps the size",
			async () => {
				const rooms = fakeRooms();
				const canvas = await openCanvas("p-size-finger", PLACED, rooms);
				laidOut(canvas, { x: 0, y: 0, width: 1200, height: 800 });
				const room = only(rooms);
				admit(room, [ADA_PEER]);
				const was = drawnSize(nodeAt("box:retries"));
				const corner = await cornerOf("box:retries", "bottom.right");

				fireEvent(corner, fingers("touchstart", [spot(500, 300)], [0]));

				for (const by of [10, 20, 30]) {
					fireEvent(corner, fingers("touchmove", [spot(500 + by, 300 + by)], [0]));

					expect(drawnSize(nodeAt("box:retries"))).toEqual({
						width: was.width + by,
						height: was.height + by,
					});
				}

				fireEvent(corner, fingers("touchend", [], [0], [spot(530, 330)]));
				await waitFor(() => expect(editsSent(room)).toHaveLength(1), PARSED);
				expect(doc().source()).toContain(
					`retries: [300, 150, ${was.width + 30}, ${was.height + 30}]`,
				);
				await asWritten();
			},
			SLOW,
		);

		it(
			"drops a box where it is when a second finger comes down, and pans at the edge no longer",
			async () => {
				const rooms = fakeRooms();
				const canvas = await openCanvas("p-drag-fingers", PLACED, rooms);
				laidOut(canvas, { x: 0, y: 0, width: 1200, height: 800 });
				const room = only(rooms);
				admit(room, [ADA_PEER]);
				const box = nodeAt("box:retries");
				const view = viewport(canvas);

				fireEvent(box, fingers("touchstart", [spot(500, 300)], [0]));
				fireEvent(box, fingers("touchmove", [spot(520, 300)], [0]));
				// The canvas ends at 1,200, which is 1,100 from where `spot` counts.
				fireEvent(box, fingers("touchmove", [spot(1095, 300)], [0]));
				await waitFor(() => expect(viewport(canvas).x).toBeLessThan(view.x - 20));

				fireEvent(box, fingers("touchstart", [spot(1095, 300), spot(600, 500)], [1]));
				fireEvent(box, fingers("touchmove", [spot(1095, 302), spot(600, 505)], [0, 1]));
				fireEvent(box, fingers("touchend", [], [0, 1], [spot(1095, 302), spot(600, 505)]));
				await waitFor(() => expect(editsSent(room)).toHaveLength(1), PARSED);

				const at = translated(nodeAt("box:retries"));
				const { x } = viewport(canvas);
				await past(400);
				expect(viewport(canvas).x).toBe(x);
				expect(at.x).toBeGreaterThan(800);
				// The source has whole numbers, and the box is drawn at them once it is drawn from there.
				expect(doc().source()).toContain(`retries: [${Math.round(at.x)}, ${Math.round(at.y)}]`);
				expect(editsSent(room)).toHaveLength(1);
				await asWritten();
			},
			SLOW,
		);

		it(
			"leaves a move undone that is taken back while a finger drags another box",
			async () => {
				const rooms = fakeRooms();
				const canvas = await openCanvas("p-drag-undo", PLACED, rooms);
				laidOut(canvas, { x: 0, y: 0, width: 1200, height: 800 });
				const room = only(rooms);
				admit(room, [ADA_PEER, SAM]);
				const stripe = nodeAt("box:stripe");
				const start = translated(stripe);
				act(() => stripe.focus());
				fireEvent.keyDown(stripe, { key: "ArrowRight" });
				await waitFor(() => expect(doc().source()).not.toBe(PLACED), PARSED);

				// Before the drawing has the move.
				const box = nodeAt("box:retries");
				fireEvent(box, fingers("touchstart", [spot(500, 300)], [0]));
				fireEvent(box, fingers("touchmove", [spot(520, 300)], [0]));
				fireEvent(box, fingers("touchmove", [spot(560, 330)], [0]));
				press("z", { metaKey: true });
				expect(doc().source()).toBe(PLACED);
				await waitFor(() => expect(translated(stripe)).toEqual(start));
				fireEvent(box, fingers("touchend", [], [0], [spot(560, 330)]));

				await waitFor(() => expect(doc().source()).not.toBe(PLACED), PARSED);
				await asWritten();
				expect(translated(stripe)).toEqual(start);
				expect(doc().source()).toContain("stripe: [0, 0]");
			},
			SLOW,
		);

		it(
			"drops a box as a second finger comes down on that box, where neither moves again",
			async () => {
				const { room, start } = await dragged("p-drag-same");
				const box = nodeAt("box:retries");
				fireEvent(box, fingers("touchstart", [spot(560, 330), spot(600, 340)], [1]));
				fireEvent(box, fingers("touchend", [], [0, 1], [spot(560, 330), spot(600, 340)]));

				await waitFor(() => expect(editsSent(room)).toHaveLength(1), PARSED);
				await asWritten();
				expect(translated(box)).not.toEqual(start);
				expect(editsSent(room)).toHaveLength(1);
			},
			SLOW,
		);

		it(
			"puts a box back, and says why, when the source can't be read while a finger drags it",
			async () => {
				const { room, start, lift } = await dragged("p-drag-unread");
				const broken = PLACED.replace("flowchart TD", "flowchart TD\n  a[");

				hear(
					room,
					samEdited(1, [replacing(PLACED, "flowchart TD", "flowchart TD\n  a[")], "typed"),
				);
				await waitFor(
					() =>
						expect(announced()).toContain(
							"The box you were moving went back. Fix the source to edit the drawing.",
						),
					PARSED,
				);
				expect(translated(nodeAt("box:retries"))).toEqual(start);
				lift();

				hear(room, samEdited(2, [replacing(broken, "\n  a[", "")], "typed"));
				await waitFor(
					() => expect(document.querySelector(".opacity-50 .react-flow__node")).toBeNull(),
					PARSED,
				);
				await asWritten();
				expect(editsSent(room)).toHaveLength(0);
			},
			SLOW,
		);

		it.each([
			[
				"the ask is answered elsewhere",
				(room: FakeRoom) => room.finish(),
				/This thread is closed\./,
			],
			[
				"they may no longer decide",
				(room: FakeRoom) => room.refuse(NOT_FOUND),
				/Only .+ and those they let decide can change it\./,
			],
		])(
			"puts a box back, and says why as the tools do, when %s while a finger drags it",
			async (what, ends, why) => {
				const { room, start, lift } = await dragged(`p-drag-${what.replaceAll(" ", "-")}`);

				act(() => ends(room));
				await waitFor(
					() => expect(announced()).toContain("The box you were moving went back."),
					PARSED,
				);
				expect(announced()).toMatch(why);
				expect(translated(nodeAt("box:retries"))).toEqual(start);
				lift();
				await asWritten();
				expect(editsSent(room)).toHaveLength(0);
			},
			SLOW,
		);

		it(
			"places a box where it is when another tool is chosen while a finger drags it",
			async () => {
				const { room, start, lift } = await dragged("p-drag-tool");

				press("h");
				await waitFor(() => expect(editsSent(room)).toHaveLength(1), PARSED);
				lift();
				await asWritten();
				expect(translated(nodeAt("box:retries"))).not.toEqual(start);
				// One edit, which the others hear of like any drag, and one step to take back.
				expect(editsSent(room)).toHaveLength(1);
				expect(JSON.stringify(editsSent(room)[0])).toContain("retries: [");
				echo(room, 1);

				// Taken back before it is drawn from there, it is drawn back all the same.
				press("z", { metaKey: true });
				await waitFor(() => expect(doc().source()).toBe(PLACED), PARSED);
				await asWritten();
				expect(translated(nodeAt("box:retries"))).toEqual(start);
			},
			SLOW,
		);
	});

	it(
		"draws a peer's caret in the source panel, in their tone",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-caret", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			press("s");
			await screen.findByRole("textbox", { name: "Mermaid source" }, PARSED);

			hear(room, selection({ targets: [], caret: PLACED.indexOf("flowchart") }));

			const caret = await waitFor(() => {
				const drawn = document.querySelector<HTMLElement>(".cm-content [data-peer-caret]");
				expect(drawn).not.toBeNull();

				return found(drawn, "Sam's caret");
			});

			expect(caret.getAttribute("title")).toBe("Sam Rivera");
			expect(caret.getAttribute("style")).toContain("--loopback-tone-2");
		},
		SLOW,
	);

	it(
		"draws a peer's cursor over a sequence's row at the fraction of its box",
		async () => {
			const rooms = fakeRooms();
			await openAny("p-over-drawn", SEQUENCE, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			const row = await screen.findByRole("group", { name: /send event/ }, PARSED);
			laidOut(row, { x: 100, y: 200, width: 400, height: 48 });

			hear(room, pointer({ over: { target: { kind: "row", nth: 1 }, x: 0.5, y: 0.5 } }));
			const [cursor] = cursors();
			expect(cursor).toBeDefined();
			expect(translated(found(cursor, "Sam's cursor"))).toEqual({ x: 300, y: 224 });
			expect(within(found(cursor, "Sam's cursor")).getByText("Sam Rivera")).toBeVisible();

			hear(room, selection({ targets: [{ kind: "row", nth: 1 }] }));
			const ring = document.querySelector<HTMLElement>('[data-peer-ring="row:1"]');
			expect(ring?.getAttribute("style")).toContain("--loopback-tone-2");
		},
		SLOW,
	);
});

describe("what the others change, in their tone", () => {
	it(
		"marks a peer's added box in their tone, named in full, and says what they did",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-added", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);

			hear(
				room,
				samEdited(
					1,
					[
						{
							from: PLACED.length,
							to: PLACED.length,
							insert: '\n  retries --> alert["Alert on-call"]',
						},
					],
					"added box Alert on-call",
				),
			);

			const added = await box(canvas, "Alert on-call");
			expect(added).toHaveAccessibleName(/, Sam Rivera added$/);
			const badge = within(added).getByText("Sam Rivera added");
			expect(badge.getAttribute("style")).toContain("--loopback-tone-2");
			await waitFor(() => expect(announced()).toContain("Sam Rivera added box Alert on-call"));

			// Its arrow in their tone too.
			const arrow = canvas.querySelector<SVGPathElement>(
				String.raw`[data-id="arrow:[\"retries\",\"alert\",0]"] path.react-flow__edge-path`,
			);

			expect(arrow?.getAttribute("style")).toContain("--loopback-tone-2");
		},
		SLOW,
	);

	it(
		"applies an edit the room replays on hello without saying it, and says the next live one",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-past", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			const alert = '\n  retries --> alert["Alert on-call"]';

			const replayed: Edited = {
				v: 1,
				t: "edited",
				at: atRev(1),
				changes: [{ from: PLACED.length, to: PLACED.length, insert: alert }],
				says: "undid an edit",
				by: "sam",
				client: "c-sam",
				past: true,
			};

			hear(room, replayed);
			await box(canvas, "Alert on-call");
			// The region holds only its latest words: read it before the live edit replaces them.
			await past(100);
			expect(announced()).not.toContain("undid an edit");

			const end = PLACED.length + alert.length;
			hear(
				room,
				samEdited(
					2,
					[{ from: end, to: end, insert: '\n  alert --> page["Page"]' }],
					"added box Page",
				),
			);
			await waitFor(() => expect(announced()).toContain("Sam Rivera added box Page"));
		},
		SLOW,
	);

	it(
		"marks a change no one present made in grey, saying it was changed before the person opened it",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-unknown", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER]);

			hear(room, {
				v: 1,
				t: "source",
				at: atRev(3),
				source: `${PLACED}\n  retries --> alert["Alert on-call"]`,
			});

			const added = await box(canvas, "Alert on-call");
			expect(added).toHaveAccessibleName(/, changed before you opened it$/);
			expect(within(added).queryByText(/added$/)).toBeNull();
			expect(added.querySelector('[title="Changed before you opened it"]')).not.toBeNull();
		},
		SLOW,
	);

	it(
		"edges a peer's moved row in their tone, and says the move in their whole name",
		async () => {
			const rooms = fakeRooms();
			await openAny("p-row", SEQUENCE, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			const line = "\n  webhooks-->>Stripe: 200";
			const first = SEQUENCE.indexOf("  Stripe->>webhooks");

			hear(
				room,
				samEdited(
					1,
					[
						{ from: first, to: first, insert: "  webhooks-->>Stripe: 200\n" },
						{ from: SEQUENCE.indexOf(line), to: SEQUENCE.length, insert: "" },
					],
					"moved row 3 to row 1",
				),
			);

			await waitFor(() => expect(announced()).toContain("Sam Rivera moved row 3 to row 1"));

			const row = await screen.findByRole(
				"group",
				{ name: /^webhooks to Stripe, 200, row 1/ },
				PARSED,
			);

			await waitFor(() => expect(row).toHaveAttribute("data-mark", "peer"));
			const edge = row.querySelector<HTMLElement>("[data-edge]");
			expect(edge?.getAttribute("style")).toContain("--loopback-tone-2");
		},
		SLOW,
	);

	it(
		"edges a peer's resized bar in their tone",
		async () => {
			const rooms = fakeRooms();
			await openAny("p-bar", GANTT, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			await screen.findByRole("group", { name: /^Contract, / }, PARSED);

			hear(room, samEdited(1, [replacing(GANTT, "2d", "4d")], "resized bar Contract"));

			const bar = await waitFor(() => {
				const drawn = document.querySelector<HTMLElement>('[data-task="s1"] [data-bar]');
				expect(drawn).toHaveAttribute("data-edited", "peer");

				return found(drawn, "Contract's bar");
			}, PARSED);

			expect(bar.getAttribute("style")).toContain("--loopback-tone-2");
		},
		SLOW,
	);

	it(
		"edges a peer's changed cell in their tone",
		async () => {
			const rooms = fakeRooms();
			await openAny("p-cell", PIE, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			await screen.findByRole("table", { name: "Numbers" }, PARSED);

			hear(room, samEdited(1, [replacing(PIE, "70", "80")], "changed Applied to 80"));
			const cell = await screen.findByLabelText("Value, Applied", {}, PARSED);
			await waitFor(() => expect(cell).toHaveAttribute("data-edit", "peer"), PARSED);
			expect(cell).toHaveClass("border-(--loopback-tone-2,#2dd4bf)");
		},
		SLOW,
	);

	it(
		"edges a peer's source lines in their tone",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-lines", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			press("s");
			await screen.findByRole("textbox", { name: "Mermaid source" }, PARSED);

			hear(
				room,
				samEdited(1, [replacing(PLACED, "on failure", "on error")], "relabelled an arrow"),
			);
			await waitFor(() => {
				const edge = document.querySelector('.cm-authors [data-line="9"]');
				expect(edge).toHaveClass("bg-(--loopback-tone-2,#2dd4bf)");
			});
		},
		SLOW,
	);
});

describe("what the person is told of their own edits", () => {
	it(
		"says whose change to a line came first, and that the person's there was undone",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-dropped", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			adaEdits("Worker", "Edge worker");

			hear(room, samEdited(1, [replacing(PLACED, "Outside", "External")], "renamed box Stripe"));
			const words = "Sam Rivera changed line 8 first. Your edit there was undone.";
			expect(await noticeLine()).toHaveTextContent(words);
			expect(announced()).toContain(words);
		},
		SLOW,
	);

	it(
		"says the person's own Undo and Redo, and a second Undo as well as the first",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-stepped", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			adaEdits("on failure", "on error", "relabelled an arrow");
			adaEdits("Worker", "Edge worker");

			fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
			await waitFor(() => expect(announced()).toContain("You undid an edit"));

			fireEvent.click(await screen.findByRole("button", { name: "Redo" }));
			await waitFor(() => expect(announced()).toContain("You redid an edit"));

			fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
			await waitFor(() => expect(announced()).toContain("You undid an edit"));
			const first = announced();

			// The same words again must change the region, or a screen reader says nothing.
			fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
			await waitFor(() => expect(announced()).not.toBe(first));
			expect(announced()).toContain("You undid an edit");
		},
		SLOW,
	);

	it(
		"says an Undo clashed with whose change",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-clashed", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			adaEdits("on failure", "on error", "relabelled an arrow");
			echo(room, 1);
			const now = doc().source();
			hear(room, samEdited(2, [replacing(now, "RETRIES", "Retries")], "renamed box RETRIES"));

			fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
			expect(await noticeLine()).toHaveTextContent("Undo clashed with Sam Rivera's change");
		},
		SLOW,
	);

	it(
		"says the person's last change may not have reached the others when the room's source passes it",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-lost", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			adaEdits("Worker", "Edge worker");

			hear(room, {
				v: 1,
				t: "source",
				at: atRev(5),
				source: PLACED.replace("Queue", "Queue · 2s"),
			});
			expect(await noticeLine()).toHaveTextContent(
				"Your last change may not have reached the others. Check the diagram.",
			);
		},
		SLOW,
	);

	it(
		"shows why a box dragged went back, in the patch's words, on the same line",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-drop", NAMESPACED, rooms);
			const before = doc().source();
			const ledger = await box(canvas, "Ledger");

			dragBy(ledger, { x: 0, y: 400 });
			expect(await noticeLine()).toHaveTextContent(/would leave its group empty/);
			expect(doc().source()).toBe(before);
		},
		SLOW,
	);
});

describe("the room's states", () => {
	it(
		"hides every peer's cursor, selection and avatar while it reconnects, and the person keeps editing",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-connecting", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			hear(room, pointer({ x: 10, y: 10 }));
			hear(room, selection({ targets: [{ kind: "box", id: "retries" }] }));
			await waitFor(() => expect(avatars()).not.toBeNull());

			act(() => room.drop());
			expect(avatars()).toBeNull();
			expect(cursors()).toEqual([]);
			expect(document.querySelector("[data-peer-ring]")).toBeNull();

			// Editing stays on.
			expect(screen.getByRole("button", { name: "Add a box" })).not.toHaveAttribute(
				"aria-disabled",
				"true",
			);
			adaEdits("Worker", "Edge worker");
			expect(doc().source()).toContain("Edge worker");
			expect(
				await within(canvas).findByRole("group", { name: /^webhooks, Edge worker/ }, PARSED),
			).toBeVisible();

			admit(room, [ADA_PEER, SAM], 20, "c2");
			await waitFor(() => expect(avatars()).not.toBeNull());
		},
		SLOW,
	);

	it(
		"turns the stage read only once the room has finished, and says a change left unsent may not have reached the others",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-finished", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);
			adaEdits("Worker", "Edge worker");

			act(() => room.finish());
			const add = screen.getByRole("button", { name: "Add a box" });
			await waitFor(() => expect(add).toHaveAttribute("aria-disabled", "true"));
			expect(add).toHaveAccessibleDescription("This thread is closed");
			expect(await noticeLine()).toHaveTextContent(
				"Your last change may not have reached the others. Check the diagram.",
			);
		},
		SLOW,
	);

	it(
		"turns the stage read only once the room refuses the person for good, with no words of its own",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-refused-for-good", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);

			act(() => only(rooms).refuse(NOT_FOUND));
			const add = screen.getByRole("button", { name: "Add a box" });
			await waitFor(() => expect(add).toHaveAttribute("aria-disabled", "true"));
			expect(avatars()).toBeNull();
			expect(screen.queryByText(/may not have reached/)).toBeNull();
		},
		SLOW,
	);

	it(
		"closes the connection as the person leaves diagram mode",
		async () => {
			const rooms = fakeRooms();
			const view = show(review("p-leave", PLACED), rooms);
			await waitFor(() => expect(working).toBeDefined(), PARSED);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);

			view.unmount();
			await waitFor(() => expect(room.closed()).toBe(true));
		},
		SLOW,
	);
});

/** The room's tones, by slot, as spec §7.9 gives them. */
const SPEC = [
	"#4DA3FF",
	"#F472B6",
	"#2DD4BF",
	"#A78BFA",
	"#A3E635",
	"#E879F9",
	"#FACC15",
	"#67E8F9",
];

/** A mode block's declarations, by name. */
const tokensOf = (block: string): ReadonlyMap<string, string> =>
	new Map(
		[...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [
			name ?? "",
			(value ?? "").trim().toUpperCase(),
		]),
	);

describe("the room's tones", () => {
	it("maps each slot to its own tone, the same in both modes, never the waiting orange, the person's white, danger's red or done's green", async () => {
		const css = await readFile(join(import.meta.dirname, "../../app/styles.css"), "utf8");
		const light = /:root,\s*:root\[data-mode="light"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
		const dark = /:root\[data-mode="dark"\]\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";

		for (const block of [light, dark]) {
			const tokens = tokensOf(block);

			const kept = [
				"--loopback-waiting",
				"--loopback-avatar-me",
				"--loopback-danger",
				"--loopback-done",
			];

			for (const [slot, hex] of SPEC.entries()) {
				expect(tokens.get(`--loopback-tone-${slot}`)).toBe(hex);
				expect(kept.map((name) => tokens.get(name))).not.toContain(hex);
			}
		}

		for (const [slot, hex] of SPEC.entries()) {
			expect(toneColor(slot)).toBe(`var(--loopback-tone-${slot}, ${hex})`);
			expect(toneColor(slot)).not.toMatch(/waiting|avatar-me|danger|done/);
		}

		// A slot past the palette wraps round it.
		expect(toneColor(8)).toBe(toneColor(0));
	});
});

/** Whether the rail's Undo or Redo is greyed. */
const greyed = async (name: "Undo" | "Redo") =>
	(await screen.findByRole("button", { name })).getAttribute("aria-disabled") === "true";

/** The webhooks box as React Flow draws it. */
const webhooksNode = () =>
	found(
		document.querySelector<HTMLElement>('.react-flow__node[data-id="box:webhooks"]'),
		"The webhooks box",
	);

describe("the person's Undo and Redo on the canvas", () => {
	/** A release with a group and no positions: the first move writes every box's. */
	const RELEASE = [
		"flowchart LR",
		"  push[Push] --> plan[Plan]",
		"  plan --> canary[Canary]",
		"  subgraph rollout[Rollout]",
		"    canary --> hold[Rollout holds 60 s]",
		"    move[Move each worker]",
		"  end",
		"  hold --> check[Check]",
		"  check --> live[Live]",
	].join("\n");

	it(
		"greys Undo once the person's only edit is undone, and Redo once it is redone",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-undo-greys", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);

			expect(await greyed("Undo")).toBe(true);
			expect(await greyed("Redo")).toBe(true);

			adaEdits("webhooks: [300, 0]", "webhooks: [320, 40]", "moved box webhooks");
			echo(room, 1);
			await waitFor(async () => expect(await greyed("Undo")).toBe(false));
			expect(await greyed("Redo")).toBe(true);

			fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
			await waitFor(() => expect(editsSent(room)).toHaveLength(2), PARSED);
			echo(room, 2);
			expect(doc().source()).toBe(PLACED);
			await waitFor(async () => expect(await greyed("Undo")).toBe(true));
			expect(await greyed("Redo")).toBe(false);

			fireEvent.click(await screen.findByRole("button", { name: "Redo" }));
			await waitFor(() => expect(editsSent(room)).toHaveLength(3), PARSED);
			echo(room, 3);
			expect(doc().source()).toContain("webhooks: [320, 40]");
			await waitFor(async () => expect(await greyed("Redo")).toBe(true));
			expect(await greyed("Undo")).toBe(false);
		},
		SLOW,
	);

	it(
		"makes a drag that takes a box out of its group one step, which one Undo takes back whole",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-undo-regroup", RELEASE, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM]);

			dragBy(await box(canvas, "Move each worker"), { x: -300, y: 40 });
			await waitFor(() => expect(editsSent(room)).toHaveLength(1), PARSED);
			echo(room, 1);
			expect(editsSent(room)[0]).toMatchObject({
				says: "moved box Move each worker out of Rollout",
			});
			expect(doc().source()).toContain("positions:");

			fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
			await waitFor(() => expect(editsSent(room)).toHaveLength(2), PARSED);
			echo(room, 2);
			expect(doc().source()).toBe(RELEASE);
			await waitFor(async () => expect(await greyed("Undo")).toBe(true));
		},
		SLOW,
	);
});

describe("another person's drag, frame by frame", () => {
	/** The room's paid rate: a pointer frame every 50 ms. */
	const HZ = 20;

	it("sends where a drag began before its first dragging frame, so the others' boxes start from the press", () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		const rooms = fakeRooms();
		const room = threadRoom(rooms, { id: "p-drag-start", owner: "ada" });

		const document = workingDocument({
			version: 1,
			block: 1,
			source: PLACED,
			parses: async () => true,
			family: "canvas",
		});

		const diagram = new DiagramRoom(document);
		const leave = diagram.join(room);
		const open = found(rooms.opened[0], "The room");
		open.admit("c1", "ada", [ADA_PEER, SAM], 10);

		// Ada's pointer comes to the box (the first frame goes at once), presses at 340, and 20 ms on
		// her drag has begun, at 350.
		diagram.point({ x: 300, y: 30 });
		vi.advanceTimersByTime(20);
		diagram.point({ x: 340, y: 30 });
		vi.advanceTimersByTime(20);
		diagram.point({ x: 350, y: 30, dragging: true });
		vi.advanceTimersByTime(200);

		// Where the drag began goes before the drag does: the travel the others draw is 10, not 50.
		const sent = open.sent.flatMap((frame) =>
			frame.t === "pointer" && "x" in frame ? [[frame.x, frame.dragging === true]] : [],
		);

		expect(sent).toEqual([
			[300, false],
			[340, false],
			[350, true],
		]);

		leave();
	});

	it(
		"sends where the person's pointer let go before the edit their drop made, not after it",
		async () => {
			const rooms = fakeRooms();
			const canvas = await openCanvas("p-last-frame", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM], 10);
			const pane = canvas.querySelector(".react-flow__pane") ?? canvas;

			vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

			// The first frame goes at once; the second waits its turn, 100 ms on at 10 a second.
			fireEvent.pointerMove(pane, { clientX: 300, clientY: 200, pointerId: 1 });
			vi.advanceTimersByTime(20);
			fireEvent.pointerMove(pane, { clientX: 360, clientY: 200, pointerId: 1 });
			expect(pointersSent(room)).toHaveLength(1);

			// The drop's edit goes at once, and the frame waiting goes just before it.
			adaEdits("webhooks: [300, 0]", "webhooks: [360, 0]", "moved box webhooks");

			const kinds = room.sent
				.map((frame) => frame.t)
				.filter((t) => t === "pointer" || t === "edit");

			expect(kinds).toEqual(["pointer", "pointer", "edit"]);
			const view = viewport(canvas);

			expect(pointersSent(room).at(-1)).toMatchObject({ x: (360 - view.x) / view.zoom });

			// Nothing waits to go after it.
			vi.advanceTimersByTime(200);
			expect(pointersSent(room)).toHaveLength(2);
		},
		SLOW,
	);

	it(
		"draws their box gliding with their pointer and through their drop and edit, never past where it lands or back",
		async () => {
			const rooms = fakeRooms();
			await openCanvas("p-glide", PLACED, rooms);
			const room = only(rooms);
			admit(room, [ADA_PEER, SAM], HZ);

			const drawn: Array<number> = [];
			const record = () => drawn.push(translated(webhooksNode()).x);

			hear(room, selection({ targets: [{ kind: "box", id: "webhooks" }] }));
			hear(room, pointer({ x: 400, y: 30 }));
			record();

			// Sam drags 60 pixels right, a frame every 50 ms.
			for (let frame = 1; frame <= 10; frame += 1) {
				await past(1000 / HZ);
				hear(room, pointer({ x: 400 + frame * 6, y: 30, dragging: true }));
				record();
			}

			// He lets go. His tab sends the move at once; his next pointer frame only comes when he moves
			// it again. The edit lands first.
			hear(
				room,
				samEdited(
					1,
					[replacing(PLACED, "webhooks: [300, 0]", "webhooks: [360, 0]")],
					"moved box webhooks",
				),
			);
			record();
			// Once the source is drawn again with the box where Sam put it, nothing more moves it; where
			// something does, the positions recorded say how far.
			await waitFor(() => expect(webhooksNode().style.transition).toBe(""), PARSED).catch(() => {});
			record();

			// He moves his pointer on, not dragging.
			await past(1000 / HZ);
			hear(room, pointer({ x: 470, y: 60 }));
			record();
			await past(200);
			record();

			expect(drawn).toEqual([
				300, 306, 312, 318, 324, 330, 336, 342, 348, 354, 360, 360, 360, 360, 360,
			]);
		},
		SLOW,
	);
});
