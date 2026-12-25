import { undoDepth } from "@codemirror/commands";
import { Transaction } from "@codemirror/state";
import {
	diagramEdits,
	diagramPositions,
	MAX_ASK_BYTES,
	MAX_EDIT_INSERT_BYTES,
} from "@loopbacktools/client";
import type { Change, Edited, EditIn, Refused, ReviewAsk, SourceOut } from "@loopbacktools/client";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parsed } from "../src/diagram/mermaid.ts";
import { movePositions } from "../src/diagram/positions.ts";
import { editCount, editedDiagrams, useWorkings, workingDocument } from "../src/diagram/working.ts";
import type { Notice, WorkingDocument } from "../src/diagram/working.ts";
import type { Family } from "../src/diagram/types.ts";
import { READER, readBy, stamped } from "./host.tsx";
import { common } from "./kinds.ts";

/** Board 1's source, as the agent sent it (Global Constraints, Fixtures). */
const BOARD = [
	"flowchart LR",
	'  stripe["Stripe<br>Outside"]',
	'  webhooks["webhooks<br>Worker"]',
	'  ledger[("LEDGER<br>D1 database")]',
	'  retries["RETRIES<br>Queue · 2s → 64s"]',
	'  retrier["retrier<br>Worker"]',
	'  dead_letters["DEAD_LETTERS<br>R2 bucket"]',
	"  stripe -->|POST| webhooks",
	"  webhooks -->|apply| ledger",
	"  webhooks -->|on failure| retries",
	"  retries --> retrier",
	"  retrier -.->|retry apply| ledger",
	"  retrier -->|after 6 attempts| dead_letters",
	"",
].join("\n");

/** Board 1 with where each box sits, as the first move writes it. */
const PLACED = [
	"---",
	"config:",
	"  positions:",
	"    stripe: [0, 170]",
	"    webhooks: [250, 170]",
	"---",
	...BOARD.split("\n").slice(0, -1),
	"",
].join("\n");

const GANTT = [
	"gantt",
	"  dateFormat YYYY-MM-DD",
	"  section Build",
	"  Design :design, 2026-12-01, 3d",
	"  Build :build, after design, 5d",
	"",
].join("\n");

const ARCH = [
	"architecture-beta",
	"  service api(server)[API]",
	"  service db(database)[DB]",
	"  api:R --> L:db",
	"",
].join("\n");

/** Whether Mermaid takes a source, as the inbox asks it. */
const parses = async (source: string): Promise<boolean> =>
	(await parsed(source, () => undefined)).ok;

const document = (source = BOARD, family: Family = "canvas", block = 1): WorkingDocument =>
	workingDocument({ version: 1, block, source, parses, family });

/** Where a line starts, counted from 1. */
const lineStart = (source: string, line: number): number => {
	let at = 0;

	for (let number = 1; number < line; number += 1) {
		at = source.indexOf("\n", at) + 1;
	}

	return at;
};

/** A line's text, replaced. */
const replaceLine = (source: string, line: number, text: string): Change => {
	const from = lineStart(source, line);
	const end = source.indexOf("\n", from);

	return { from, to: end === -1 ? source.length : end, insert: text };
};

/** A line put after another, as a writer adds a statement. */
const addAfter = (source: string, line: number, text: string): Change => {
	const end = source.indexOf("\n", lineStart(source, line));

	return { from: end, to: end, insert: `\n${text}` };
};

/** One replacement of `was` by `now` in `source`, at its first place. */
const replacing = (source: string, was: string, now: string): Change => {
	const from = source.indexOf(was);

	if (from === -1) {
		throw new Error(`No ${was} in the source.`);
	}

	return { from, to: from + was.length, insert: now };
};

/** Stripe's box statement in a source. */
const stripeLine = (source: string) => source.split("\n").find((line) => line.includes('stripe["'));

/** A drawing edit of one change. */
const edit = (doc: WorkingDocument, change: Change, says = "changed it") =>
	doc.edit({ changes: [change], says });

/** The text of a line, counted from 1. */
const lineOf = (source: string, line: number): string => source.split("\n")[line - 1] ?? "";

/** Every notice a document gives, as it gives them. */
const heard = (doc: WorkingDocument): Array<Notice> => {
	const notices: Array<Notice> = [];

	doc.notices((notice) => {
		notices.push(notice);
	});

	return notices;
};

/** Stripe moved on the canvas: its positions line, made again on whatever source it lands on. */
const moveStripe = (doc: WorkingDocument, x: number, y: number) => {
	const moved = new Map([["stripe", { x, y }]]);
	const remake = (source: string) => movePositions(source, moved, diagramPositions(source));

	return doc.edit({ changes: remake(doc.source()), says: "moved Stripe", remake });
};

/** The gantt's Design task moved to start on `date`, made again on whatever source it lands on. */
const moveDesign = (doc: WorkingDocument, date: string) => {
	const remake = (source: string) => {
		const line = source.split("\n").findIndex((text) => text.includes(":design,")) + 1;

		return line === 0 ? null : [replaceLine(source, line, `  Design :design, ${date}, 3d`)];
	};

	return doc.edit({ changes: remake(doc.source()) ?? [], says: "moved Design", remake });
};

/** Each run a document says changed, as its text, and who changed it. */
const changed = (doc: WorkingDocument) =>
	doc.authors().map(({ from, to, author }) => [doc.source().slice(from, to), author]);

/** A review of the diagrams, the person's to answer, at a version. */
const review = (
	id: string,
	version: number,
	content: ReviewAsk["prompt"]["content"],
): ReviewAsk => ({
	...common,
	id,
	kind: "review",
	version,
	status: "awaiting_human",
	waiting: true,
	plan: false,
	...stamped("person-1"),
	prompt: { title: "Webhook retries", content },
});

/** Typing in the source panel: a transaction made on the document's state, as an editor view makes one. */
const type = (doc: WorkingDocument, at: number, text: string, time = Date.now()) => {
	doc.dispatch(
		doc.state().update({
			changes: { from: at, insert: text },
			userEvent: "input.type",
			annotations: Transaction.time.of(time),
		}),
	);
};

const bytes = (text: string): number => new TextEncoder().encode(text).length;

type Out = Edited | SourceOut | Refused;

/** A tab's socket in the room. */
interface Socket {
	readonly client: string;
	readonly person: string;
	readonly canEdit: boolean;
	readonly doc: WorkingDocument;
	/** What the room sent it that it hasn't read yet. */
	readonly inbox: Array<Out>;
	open: boolean;
	detach: () => void;
}

/**
 * A room as the presence lane's orders a document's edits (its `#edit` and `#catchUp`, vendored at
 * 09dfbcb), for one document, version 1 and block 1: it applies an edit made on its current rev and
 * refuses any other `behind`, keeps a ring of what it ordered, and catches a `hello` up from the ring
 * or with the source. Frames move only when the test says.
 */
class Room {
	source: string;
	rev = 0;
	ring: Array<Edited> = [];
	ringSize = 200;
	frozen = false;
	/** Refuses the next edit as malformed, as the room does a frame a bug in the tab made. */
	malformed = false;
	/** Every edit frame a tab sent, whether or not the room heard it. */
	readonly sent: Array<EditIn> = [];
	private readonly wire: Array<{ readonly socket: Socket; readonly frame: EditIn }> = [];
	private readonly sockets: Array<Socket> = [];
	private made = 0;

	constructor(source: string) {
		this.source = source;
	}

	/** A tab joins: its `hello` answered, then admitted and its document attached, as the client and the canvas do. */
	connect(doc: WorkingDocument, person: string, canEdit = true): Socket {
		this.made += 1;

		const socket: Socket = {
			client: `c${this.made}`,
			person,
			canEdit,
			doc,
			inbox: [],
			open: true,
			detach: () => undefined,
		};

		this.sockets.push(socket);
		// The client says hello with the revs it holds, then tells the page it was admitted.
		this.hello(socket, doc.rev());
		doc.admitted(socket.client, person);

		socket.detach = doc.attach((frame) => {
			this.sent.push(frame);

			if (socket.open) {
				this.wire.push({ socket, frame });
			}
		});

		return socket;
	}

	/**
	 * A socket gone. What it sent that the room hadn't read is read first where `heard`, and lost where
	 * not; what the room sent it is lost.
	 */
	drop(socket: Socket, heard: boolean): void {
		if (heard) {
			this.process(socket);
		}

		socket.open = false;
		socket.detach();
		socket.inbox.length = 0;
		this.sockets.splice(this.sockets.indexOf(socket), 1);

		for (let index = this.wire.length - 1; index >= 0; index -= 1) {
			if (this.wire[index]?.socket === socket) {
				this.wire.splice(index, 1);
			}
		}
	}

	/** The room reads what the tabs sent, in order: everything, or one socket's. */
	process(only?: Socket): void {
		for (let index = 0; index < this.wire.length;) {
			const next = this.wire[index];

			if (next === undefined || (only !== undefined && next.socket !== only)) {
				index += 1;
				continue;
			}

			this.wire.splice(index, 1);
			this.edit(next.socket, next.frame);
		}
	}

	/** Each tab reads what the room sent it, in order. */
	deliver(): void {
		for (const socket of this.sockets) {
			while (socket.open && socket.inbox.length > 0) {
				const frame = socket.inbox.shift();

				if (frame !== undefined) {
					socket.doc.receive(frame);
				}
			}
		}
	}

	/** Frames move until none is left. */
	flush(): void {
		while (this.wire.length > 0 || this.sockets.some((each) => each.inbox.length > 0)) {
			this.process();
			this.deliver();
		}
	}

	/** Edit frames on their way to the room. */
	get travelling(): number {
		return this.wire.length;
	}

	/** The whole source, sent to one socket at the room's rev. */
	sendSource(socket: Socket): void {
		socket.inbox.push({
			v: 1,
			t: "source",
			at: { block: 1, version: 1, rev: this.rev },
			source: this.source,
		});
	}

	private hello(socket: Socket, rev: number): void {
		if (rev === this.rev) {
			return;
		}

		const first = this.ring[0];

		if (rev < this.rev && first !== undefined && first.at.rev <= rev + 1) {
			socket.inbox.push(...this.ring.filter((each) => each.at.rev > rev));

			return;
		}

		this.sendSource(socket);
	}

	private edit(socket: Socket, frame: EditIn): void {
		const refuse = (reason: Refused["reason"], rev?: number) => {
			socket.inbox.push(
				rev === undefined
					? { v: 1, t: "refused", at: frame.at, reason }
					: { v: 1, t: "refused", at: frame.at, reason, rev },
			);
		};

		if (!socket.canEdit) {
			refuse("cannot-edit");

			return;
		}

		if (this.frozen) {
			refuse("stale");

			return;
		}

		if (frame.at.rev !== this.rev) {
			refuse("behind", this.rev);

			return;
		}

		let end = 0;

		for (const change of frame.changes) {
			if (change.from < end || change.to < change.from || change.to > this.source.length) {
				refuse("invalid");

				return;
			}

			end = change.to;
		}

		if (this.malformed) {
			this.malformed = false;
			refuse("invalid");

			return;
		}

		if (
			frame.changes.reduce((sum, change) => sum + bytes(change.insert), 0) > MAX_EDIT_INSERT_BYTES
		) {
			refuse("too-large");

			return;
		}

		let result = "";
		let at = 0;

		for (const change of frame.changes) {
			result += this.source.slice(at, change.from) + change.insert;
			at = change.to;
		}

		result += this.source.slice(at);

		if (bytes(result) > MAX_ASK_BYTES) {
			refuse("too-large");

			return;
		}

		this.source = result;
		this.rev += 1;

		const edited: Edited = {
			v: 1,
			t: "edited",
			at: { ...frame.at, rev: this.rev },
			changes: frame.changes,
			says: frame.says,
			by: socket.person,
			client: socket.client,
		};

		this.ring.push(edited);

		if (this.ring.length > this.ringSize) {
			this.ring.shift();
		}

		for (const each of this.sockets) {
			if (each.open) {
				each.inbox.push(edited);
			}
		}
	}
}

/** Mermaid's first parse loads it, which a cold machine takes a while over. */
const MERMAID_WAIT = { timeout: 15_000 };

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("the working document, with the room", () => {
	it("confirms only its own connection's edits in each of one person's two tabs, and takes the other's as the person's", () => {
		const room = new Room(BOARD);
		const one = document();
		const two = document();

		room.connect(one, "p1");
		room.connect(two, "p1");
		edit(one, replaceLine(one.source(), 2, '  stripe["Stripe API"]'), "renamed Stripe");
		edit(
			two,
			replaceLine(two.source(), 7, '  dead_letters["Dead letters"]'),
			"renamed DEAD_LETTERS",
		);
		room.flush();

		// Both edits landed once, each tab's in turn: neither took the other's for its own.
		expect(room.rev).toBe(2);
		expect(lineOf(room.source, 2)).toBe('  stripe["Stripe API"]');
		expect(lineOf(room.source, 7)).toBe('  dead_letters["Dead letters"]');
		expect(one.source()).toBe(room.source);
		expect(two.source()).toBe(room.source);
		expect([one.rev(), two.rev()]).toEqual([2, 2]);
		// The other tab's edit is the person's own, as is each tab's.
		expect(one.authors().map(({ author }) => author)).toEqual([{ kind: "me" }, { kind: "me" }]);
		expect(two.authors().map(({ author }) => author)).toEqual([{ kind: "me" }, { kind: "me" }]);
	});

	it("knows an edit by the connection it had before a reconnect as its own, so the replay leaves nothing to send again", () => {
		const room = new Room(BOARD);
		const one = document();
		const oneHeard = heard(one);
		const first = room.connect(one, "p1");

		// An added line: taken for someone else's, it would land twice.
		edit(one, addAfter(one.source(), 7, '  alert["Alert"]'));
		// The room orders it, but the socket goes before its echo arrives.
		room.drop(first, true);

		expect(room.rev).toBe(1);
		expect(one.rev()).toBe(0);

		room.connect(one, "p1");
		room.flush();

		// The replay's edit by c1 confirmed the pending edit: it landed once, and nothing else did.
		expect(room.rev).toBe(1);
		expect(one.rev()).toBe(1);
		expect(one.source()).toBe(room.source);
		expect(room.source.split("\n").filter((line) => line.includes("alert"))).toHaveLength(1);
		expect(oneHeard).toEqual([]);
		expect(one.authors().map(({ author }) => author)).toEqual([{ kind: "me" }]);
	});

	it("lands two people's crossing edits on different statements, in the room's order", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		// Sam's reaches the room first; Ana's was made on the same rev.
		edit(
			sam,
			replaceLine(sam.source(), 3, '  webhooks["webhooks<br>Worker v2"]'),
			"renamed webhooks",
		);
		edit(ana, replaceLine(ana.source(), 5, '  retries["RETRIES<br>Queue"]'), "renamed RETRIES");
		room.flush();

		expect(room.ring.map(({ by }) => by)).toEqual(["sam", "ana"]);
		expect(lineOf(room.source, 3)).toBe('  webhooks["webhooks<br>Worker v2"]');
		expect(lineOf(room.source, 5)).toBe('  retries["RETRIES<br>Queue"]');
		expect(sam.source()).toBe(room.source);
		expect(ana.source()).toBe(room.source);
	});

	it("drops the later of two edits to one statement, and says whose came first on which line", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();
		const samHeard = heard(sam);
		const anaHeard = heard(ana);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(sam, replaceLine(sam.source(), 2, '  stripe["Stripe API"]'), "renamed Stripe");
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe payments"]'), "renamed Stripe");
		room.flush();

		// Sam's stands; Ana's was never merged into it, so the statement still parses as one.
		expect(room.rev).toBe(1);
		expect(lineOf(room.source, 2)).toBe('  stripe["Stripe API"]');
		expect(ana.source()).toBe(room.source);
		expect(sam.source()).toBe(room.source);
		expect(anaHeard).toEqual([{ kind: "dropped", by: "sam", line: 2 }]);
		expect(samHeard).toEqual([]);
	});

	it("keeps the person's other steps when someone's change to a statement drops a pending edit", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, replaceLine(ana.source(), 3, '  webhooks["Hooks"]'));
		room.flush();
		edit(ana, replaceLine(ana.source(), 5, '  retries["Retries"]'));
		room.flush();
		edit(sam, replaceLine(sam.source(), 2, '  stripe["Stripe API"]'));
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe payments"]'));
		room.flush();

		expect(lineOf(ana.source(), 2)).toBe('  stripe["Stripe API"]');
		// The dropped rename is no step; the two the room took still are.
		expect(ana.undo()).toBe("undone");
		expect(lineOf(ana.source(), 5)).toBe('  retries["RETRIES<br>Queue · 2s → 64s"]');
		expect(ana.undo()).toBe("undone");
		expect(lineOf(ana.source(), 3)).toBe('  webhooks["webhooks<br>Worker"]');
		expect(lineOf(ana.source(), 2)).toBe('  stripe["Stripe API"]');
		expect(ana.undo()).toBe("nothing");
	});

	it("drops a pending Undo someone's change to its statement came before, and keeps the steps under it", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();
		const anaHeard = heard(ana);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, replaceLine(ana.source(), 3, '  webhooks["Hooks"]'));
		room.flush();
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));
		room.flush();
		// Ana's Undo waits on Mermaid; Sam's rename of the same line reaches the room first.
		expect(ana.undo()).toBe("undone");
		edit(sam, replaceLine(sam.source(), 2, '  stripe["Stripe payments"]'));
		room.flush();

		expect(lineOf(ana.source(), 2)).toBe('  stripe["Stripe payments"]');
		expect(ana.source()).toBe(room.source);
		expect(anaHeard).toEqual([{ kind: "dropped", by: "sam", line: 2 }]);
		// The dropped Undo's step is gone; the rename under it is still Ana's to undo, and to redo.
		expect(ana.undo()).toBe("undone");
		expect(lineOf(ana.source(), 3)).toBe('  webhooks["webhooks<br>Worker"]');
		expect(ana.redo()).toBe("redone");
		expect(lineOf(ana.source(), 3)).toBe('  webhooks["Hooks"]');
		expect(ana.redo()).toBe("nothing");
	});

	it("takes a refusal that names no document only where an edit is waiting on the room", () => {
		const idle = document();
		const waiting = document();
		const idleHeard = heard(idle);
		const waitingHeard = heard(waiting);

		vi.spyOn(console, "error").mockImplementation(() => undefined);
		edit(idle, replaceLine(idle.source(), 2, '  stripe["S"]'));
		idle.admitted("c1", "ana");
		waiting.admitted("c1", "ana");
		waiting.attach(() => undefined);
		edit(waiting, replaceLine(waiting.source(), 2, '  stripe["S"]'));
		idle.receive({ v: 1, t: "refused", reason: "invalid" });
		waiting.receive({ v: 1, t: "refused", reason: "invalid" });

		expect(idleHeard).toEqual([]);
		expect(idle.undo()).toBe("undone");
		expect(waitingHeard).toEqual([{ kind: "invalid" }]);
	});

	it("makes a dropped move again on the new source, so the later move stands, and says nothing of it", () => {
		const room = new Room(PLACED);
		const sam = document(PLACED);
		const ana = document(PLACED);
		const anaHeard = heard(ana);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		moveStripe(sam, 10, 10);
		moveStripe(ana, 20, 20);
		room.flush();

		expect(diagramPositions(room.source).get("stripe")).toEqual({ x: 20, y: 20 });
		expect(room.ring.map(({ by }) => by)).toEqual(["sam", "ana"]);
		expect(ana.source()).toBe(room.source);
		expect(sam.source()).toBe(room.source);
		expect(anaHeard).toEqual([]);
	});

	it("keeps a move made again after someone else's change one step, which one Undo takes back", () => {
		const room = new Room(PLACED);
		const sam = document(PLACED);
		const ana = document(PLACED);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, replacing(ana.source(), 'stripe["Stripe<br>Outside"]', 'stripe["Stripe API"]'));
		room.flush();
		moveStripe(sam, 10, 10);
		moveStripe(ana, 20, 20);
		room.flush();

		expect(diagramPositions(ana.source()).get("stripe")).toEqual({ x: 20, y: 20 });
		expect(undoDepth(ana.state())).toBe(2);

		// The move made again is one step: one Undo puts Sam's move back, and the rename is next.
		expect(ana.undo()).toBe("undone");
		expect(diagramPositions(ana.source()).get("stripe")).toEqual({ x: 10, y: 10 });
		expect(stripeLine(ana.source())).toBe('  stripe["Stripe API"]');
		expect(ana.undo()).toBe("undone");
		expect(stripeLine(ana.source())).toBe('  stripe["Stripe<br>Outside"]');
		expect(undoDepth(ana.state())).toBe(0);
		expect(ana.undo()).toBe("nothing");
	});

	it("makes a dropped gantt date again on the new source", () => {
		const room = new Room(GANTT);
		const sam = document(GANTT, "gantt");
		const ana = document(GANTT, "gantt");

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		moveDesign(sam, "2026-12-02");
		moveDesign(ana, "2026-12-03");
		room.flush();

		expect(lineOf(room.source, 4)).toBe("  Design :design, 2026-12-03, 3d");
		expect(ana.source()).toBe(room.source);
		expect(sam.source()).toBe(room.source);
	});

	it("rebases an edit refused behind over the edits it heard, and sends it again", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(sam, replaceLine(sam.source(), 2, '  stripe["Stripe, the payments provider"]'));
		edit(ana, replaceLine(ana.source(), 6, '  retrier["retrier<br>Worker v2"]'));
		room.process();

		// Ana's was made on rev 0, and Sam's took rev 1.
		expect(room.rev).toBe(1);

		room.flush();

		expect(room.sent.filter(({ says }) => says === "changed it")).toHaveLength(3);
		expect(room.rev).toBe(2);
		expect(lineOf(room.source, 6)).toBe('  retrier["retrier<br>Worker v2"]');
		expect(ana.source()).toBe(room.source);
	});

	it("drops its pending edits when the version is no longer current, with no source to follow", () => {
		const room = new Room(BOARD);
		const ana = document();
		const anaHeard = heard(ana);

		room.connect(ana, "ana");
		room.frozen = true;
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));
		room.flush();

		expect(ana.source()).toBe(BOARD);
		expect(ana.changed()).toBe(false);
		expect(anaHeard).toEqual([]);
	});

	it("takes the room's source in place of its own", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();

		room.connect(sam, "sam");
		edit(sam, replaceLine(sam.source(), 2, '  stripe["Stripe API"]'));
		room.flush();
		edit(sam, replaceLine(sam.source(), 3, '  webhooks["Hooks"]'));
		room.flush();
		// Past the ring: Ana opens it with the agent's text, and gets the whole source.
		room.ring = [];
		room.connect(ana, "ana");
		room.flush();

		expect(ana.source()).toBe(room.source);
		expect(ana.rev()).toBe(2);
	});

	it("drops a pending edit the room finds too large, and says so", () => {
		// A source 150 bytes short of the most a diagram holds: either person may add 100, not both.
		const padding = `  %% ${"x".repeat(MAX_ASK_BYTES - bytes(BOARD) - 150 - 6)}\n`;
		const full = `${BOARD}${padding}`;
		const room = new Room(full);
		const sam = document(full);
		const ana = document(full);
		const anaHeard = heard(ana);

		expect(bytes(full)).toBe(MAX_ASK_BYTES - 150);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		expect(edit(sam, addAfter(full, 7, `  %% ${"s".repeat(95)}`))).toBe("applied");
		expect(edit(ana, addAfter(full, 5, `  %% ${"a".repeat(95)}`))).toBe("applied");
		room.flush();

		expect(anaHeard).toEqual([{ kind: "too-large" }]);
		expect(ana.source()).toBe(room.source);
		expect(room.rev).toBe(1);
	});

	it("drops a pending edit the room finds malformed, says so, and logs the frame", () => {
		const room = new Room(BOARD);
		const ana = document();
		const anaHeard = heard(ana);
		const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);

		room.connect(ana, "ana");
		room.malformed = true;
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));
		room.flush();

		expect(anaHeard).toEqual([{ kind: "invalid" }]);
		expect(ana.source()).toBe(BOARD);
		expect(logged).toHaveBeenCalledWith(
			expect.any(String),
			expect.objectContaining({ t: "edit", says: "changed it" }),
		);
	});

	it("drops its pending edits when it can't edit, and says so", () => {
		const room = new Room(BOARD);
		const ana = document();
		const anaHeard = heard(ana);

		room.connect(ana, "ana", false);
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));
		edit(ana, replaceLine(ana.source(), 3, '  webhooks["Hooks"]'));
		room.flush();

		expect(anaHeard).toEqual([{ kind: "cannot-edit" }]);
		expect(ana.source()).toBe(BOARD);
		expect(room.rev).toBe(0);
	});
});

describe("the working document across a reconnect", () => {
	it("sends its pending edits again once attached again", () => {
		const room = new Room(BOARD);
		const ana = document();
		const first = room.connect(ana, "ana");

		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));
		// Gone before the room heard it.
		room.drop(first, false);
		edit(ana, replaceLine(ana.source(), 3, '  webhooks["Hooks"]'));
		room.connect(ana, "ana");
		room.flush();

		expect(room.rev).toBe(2);
		expect(ana.source()).toBe(room.source);
		expect(lineOf(room.source, 2)).toBe('  stripe["Stripe API"]');
		expect(lineOf(room.source, 3)).toBe('  webhooks["Hooks"]');
	});

	it("sends its pending edits again when the room's source is at the rev they were made on", () => {
		const room = new Room(BOARD);
		const ana = document();
		const socket = room.connect(ana, "ana");

		room.drop(socket, false);
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));

		const again = room.connect(ana, "ana");

		room.sendSource(again);
		room.flush();

		expect(room.rev).toBe(1);
		expect(lineOf(room.source, 2)).toBe('  stripe["Stripe API"]');
		expect(ana.source()).toBe(room.source);
	});

	it("drops its pending edits, and says they may not have reached the others, when the room's source is at a later rev", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();
		const anaHeard = heard(ana);

		room.connect(sam, "sam");

		const socket = room.connect(ana, "ana");

		edit(ana, replaceLine(ana.source(), 5, '  retries["Retries"]'));
		room.flush();
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));
		// The room orders Ana's edit, then two of Sam's, and its ring keeps only the last.
		room.drop(socket, true);
		room.flush();
		edit(sam, replaceLine(sam.source(), 3, '  webhooks["Hooks"]'));
		room.flush();
		edit(sam, replaceLine(sam.source(), 4, '  ledger[("Ledger")]'));
		room.flush();
		room.ring = room.ring.slice(-1);
		room.connect(ana, "ana");
		room.flush();

		expect(anaHeard).toEqual([{ kind: "maybe-lost" }]);
		expect(ana.source()).toBe(room.source);
		expect(ana.rev()).toBe(4);
		// The edit the room took before is still Ana's to undo.
		expect(ana.undo()).toBe("undone");
		expect(lineOf(ana.source(), 5)).toBe(lineOf(BOARD, 5));
	});

	it("keeps the person's steps when the room's source replaces one with nothing pending", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();
		const anaHeard = heard(ana);

		room.connect(sam, "sam");

		const socket = room.connect(ana, "ana");

		edit(ana, replaceLine(ana.source(), 3, '  webhooks["Hooks"]'));
		room.flush();
		room.drop(socket, true);
		edit(sam, replaceLine(sam.source(), 6, '  retrier["Retrier"]'));
		room.flush();
		room.ring = [];
		room.connect(ana, "ana");
		room.flush();

		expect(ana.source()).toBe(room.source);
		expect(anaHeard).toEqual([]);
		expect(ana.undo()).toBe("undone");
		expect(lineOf(ana.source(), 3)).toBe('  webhooks["webhooks<br>Worker"]');
		expect(lineOf(ana.source(), 6)).toBe('  retrier["Retrier"]');
	});

	it("sends nothing before the room admits it, and sends what is pending once admitted", () => {
		const sent: Array<EditIn> = [];
		const ana = document();

		ana.attach((frame) => {
			sent.push(frame);
		});
		edit(ana, addAfter(ana.source(), 7, '  alert["Alert"]'));

		expect(sent).toHaveLength(0);

		ana.admitted("c1", "ana");

		expect(sent.map(({ at }) => at.rev)).toEqual([0]);
	});

	it("sends nothing on a connection the room hasn't admitted it on yet, so its own echo isn't taken for another's", () => {
		const sent: Array<EditIn> = [];
		const ana = document();

		ana.admitted("c1", "ana");

		const detach = ana.attach((frame) => {
			sent.push(frame);
		});

		detach();
		// Back, and attached again before the new connection is admitted.
		ana.attach((frame) => {
			sent.push(frame);
		});
		edit(ana, addAfter(ana.source(), 7, '  alert["Alert"]'));

		expect(sent).toHaveLength(0);

		ana.admitted("c2", "ana");

		const [frame] = sent;

		if (frame === undefined) {
			throw new Error("Nothing was sent once admitted.");
		}

		ana.receive({
			v: 1,
			t: "edited",
			at: { ...frame.at, rev: 1 },
			changes: frame.changes,
			says: frame.says,
			by: "ana",
			client: "c2",
		});

		expect(sent).toHaveLength(1);
		expect(ana.rev()).toBe(1);
		expect(ana.source().split("alert[")).toHaveLength(2);
	});

	it("applies an edited frame heard twice around a connect once, and none that skips a rev", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(sam, replaceLine(sam.source(), 2, '  stripe["Stripe API"]'));
		room.process();

		const [once] = room.ring;

		if (once === undefined) {
			throw new Error("The room ordered no edit.");
		}

		ana.receive(once);
		ana.receive(once);

		expect(ana.rev()).toBe(1);
		expect(ana.source()).toBe(room.source);

		ana.receive({
			...once,
			at: { ...once.at, rev: 3 },
			changes: [{ from: 0, to: 0, insert: "x" }],
		});

		expect(ana.rev()).toBe(1);
		expect(ana.source()).toBe(room.source);
	});

	it("never paces its edits: after a reconnect, 60 pending go out one frame each, each as the room answers the last, and all land", () => {
		const room = new Room(BOARD);
		const ana = document();

		for (let index = 0; index < 60; index += 1) {
			edit(ana, addAfter(ana.source(), 1, `  %% note ${index}`), `noted ${index}`);
		}

		room.connect(ana, "ana");

		// One frame at a time, never held for a clock: the next goes as soon as the room answers.
		expect(room.travelling).toBe(1);

		room.flush();

		expect(room.sent).toHaveLength(60);
		expect(room.sent.map(({ says }) => says)).toEqual(
			Array.from({ length: 60 }, (_, index) => `noted ${index}`),
		);
		expect(room.rev).toBe(60);
		expect(ana.source()).toBe(room.source);
	});

	it("sends no edit while one is unanswered, so a peer's edit between two of its own never lands the second on the wrong rev", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();

		room.connect(sam, "sam");
		// Ana's two were made one on the other while she was away; Sam's, which makes line 2 longer,
		// reaches the room before she is back. The room would take her second, made on rev 1, as
		// made on Sam's rev 1, were it sent before her first was answered.
		edit(ana, replaceLine(ana.source(), 3, '  webhooks["Hooks"]'));
		edit(ana, replaceLine(ana.source(), 5, '  retries["Retries"]'));
		edit(sam, replaceLine(sam.source(), 2, '  stripe["Stripe, the payments provider"]'));
		room.connect(ana, "ana");

		expect(room.travelling).toBe(2);

		room.flush();

		expect(room.rev).toBe(3);
		expect(lineOf(room.source, 2)).toBe('  stripe["Stripe, the payments provider"]');
		expect(lineOf(room.source, 3)).toBe('  webhooks["Hooks"]');
		expect(lineOf(room.source, 5)).toBe('  retries["Retries"]');
		expect(ana.source()).toBe(room.source);
		expect(sam.source()).toBe(room.source);
	});

	it("keeps a source with Windows line ends byte for byte, its offsets the room's", () => {
		const crlf = BOARD.replaceAll("\n", "\r\n");
		const room = new Room(crlf);
		const ana = document(crlf);

		room.connect(ana, "ana");
		edit(ana, addAfter(crlf, 7, '  alert["Alert on-call"]\r'));
		room.flush();

		expect(ana.source()).toBe(room.source);
		expect(lineOf(room.source, 8)).toBe('  alert["Alert on-call"]\r');
		expect(room.source.split("\r\n")).toHaveLength(crlf.split("\r\n").length + 1);
	});
});

describe("the one history", () => {
	it("undoes and redoes only the person's own steps, mapped over a peer's", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));
		room.flush();
		edit(sam, addAfter(sam.source(), 1, '  alert["Alert on-call"]'));
		room.flush();

		expect(ana.undo()).toBe("undone");
		expect(lineOf(ana.source(), 3)).toBe('  stripe["Stripe<br>Outside"]');
		expect(lineOf(ana.source(), 2)).toBe('  alert["Alert on-call"]');
		// Sam's is not Ana's to undo.
		expect(ana.undo()).toBe("nothing");
		expect(ana.redo()).toBe("redone");
		expect(lineOf(ana.source(), 3)).toBe('  stripe["Stripe API"]');
		expect(ana.redo()).toBe("nothing");
	});

	it("takes back an Undo whose result Mermaid refuses, drops the step, names the peer since it, and never sends it", async () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();
		const anaHeard = heard(ana);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));
		edit(ana, addAfter(ana.source(), 7, '  alert["Alert"]'));
		room.flush();
		edit(sam, replaceLine(sam.source(), 8, '  alert["Alert on-call"]'));
		room.flush();

		const before = ana.source();

		// Mapped over Sam's change, Ana's Undo takes only the line break before his line: two
		// statements on one line, which the statements alone don't see, and Mermaid refuses.
		expect(ana.undo()).toBe("undone");
		expect(ana.source()).not.toBe(before);

		ana.release();
		room.flush();

		await vi.waitFor(
			() => expect(anaHeard).toEqual([{ kind: "undo-clashed", by: "sam" }]),
			MERMAID_WAIT,
		);

		expect(ana.source()).toBe(before);
		ana.release();
		room.flush();
		expect(room.rev).toBe(3);
		expect(room.source).toBe(before);
		// The step is gone: the next Undo is the one before it, which Sam's change left alone.
		expect(ana.undo()).toBe("undone");
		expect(lineOf(ana.source(), 2)).toBe('  stripe["Stripe<br>Outside"]');
		expect(lineOf(ana.source(), 8)).toBe('  alert["Alert on-call"]');

		await vi.waitFor(() => {
			room.flush();
			expect(room.source).toBe(ana.source());
		}, MERMAID_WAIT);
	}, 20_000);

	it("takes back an Undo that would leave a diagram naming what it no longer declares", async () => {
		const room = new Room(ARCH);
		const sam = document(ARCH);
		const ana = document(ARCH);
		const anaHeard = heard(ana);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, addAfter(ana.source(), 3, "  service cache(disk)[Cache]"), "added Cache");
		room.flush();
		edit(sam, addAfter(sam.source(), 5, "  api:B --> T:cache"), "connected Cache");
		room.flush();

		const before = ana.source();

		expect(ana.undo()).toBe("undone");
		await vi.waitFor(
			() => expect(anaHeard).toEqual([{ kind: "undo-clashed", by: "sam" }]),
			MERMAID_WAIT,
		);
		expect(ana.source()).toBe(before);

		ana.release();
		room.flush();

		expect(room.rev).toBe(2);
		expect(await parses(room.source)).toBe(true);
		expect(ana.undo()).toBe("nothing");
		expect(ana.redo()).toBe("nothing");
	}, 20_000);

	it("applies no Undo of a statement someone else changed since the step, even under a later step of the person's own", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();
		const anaHeard = heard(ana);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));
		room.flush();
		edit(sam, replaceLine(sam.source(), 2, '  stripe["Stripe payments"]'));
		room.flush();
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe, by Ana"]'));
		room.flush();

		expect(ana.undo()).toBe("undone");
		expect(lineOf(ana.source(), 2)).toBe('  stripe["Stripe payments"]');
		// Ana's first rename was made before Sam's: undone over it, the line would hold both.
		expect(ana.undo()).toBe("clashed");
		expect(lineOf(ana.source(), 2)).toBe('  stripe["Stripe payments"]');
		expect(anaHeard).toEqual([{ kind: "undo-clashed", by: "sam" }]);
	});

	it("undoes an added line a peer renamed the line before, and redoes it", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();
		const anaHeard = heard(ana);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, addAfter(ana.source(), 7, '  alert["Alert"]'));
		room.flush();
		edit(sam, replaceLine(sam.source(), 7, '  dead_letters["Dead letters"]'));
		room.flush();

		expect(ana.undo()).toBe("undone");
		expect(ana.source()).not.toContain("alert");
		expect(lineOf(ana.source(), 7)).toBe('  dead_letters["Dead letters"]');
		expect(ana.redo()).toBe("redone");
		expect(lineOf(ana.source(), 8)).toBe('  alert["Alert"]');
		expect(anaHeard).toEqual([]);
	});

	it("applies no Redo that clashes with a peer's change to its statement since the Undo, and drops it", async () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();
		const anaHeard = heard(ana);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));
		edit(ana, replaceLine(ana.source(), 6, '  retrier["Retrier"]'));
		room.flush();

		expect(ana.undo()).toBe("undone");
		expect(ana.undo()).toBe("undone");

		// Each goes to the room once Mermaid says what it left parses.
		await vi.waitFor(() => {
			room.flush();
			expect(room.source).toBe(BOARD);
		}, MERMAID_WAIT);
		edit(sam, replaceLine(sam.source(), 2, '  stripe["Stripe payments"]'));
		room.flush();

		const before = ana.source();

		// Ana's rename of Stripe would go over Sam's; her rename of retrier is still hers to redo.
		expect(ana.redo()).toBe("clashed");
		expect(ana.source()).toBe(before);
		expect(anaHeard).toEqual([{ kind: "undo-clashed", by: "sam" }]);
		expect(ana.redo()).toBe("redone");
		expect(lineOf(ana.source(), 6)).toBe('  retrier["Retrier"]');
		expect(lineOf(ana.source(), 2)).toBe('  stripe["Stripe payments"]');
		expect(ana.redo()).toBe("nothing");
	}, 20_000);

	it("makes each drawing edit one step, and closes a step of typing after a second", () => {
		const ana = document();

		edit(ana, replaceLine(ana.source(), 2, '  stripe["S"]'));
		edit(ana, replaceLine(ana.source(), 2, '  stripe["St"]'));
		type(ana, ana.source().indexOf("St") + 2, "r", 10_000);
		type(ana, ana.source().indexOf("Str") + 3, "i", 10_500);
		type(ana, ana.source().indexOf("Stri") + 4, "pe", 12_000);

		expect(lineOf(ana.source(), 2)).toBe('  stripe["Stripe"]');
		expect(ana.undo()).toBe("undone");
		expect(lineOf(ana.source(), 2)).toBe('  stripe["Stri"]');
		expect(ana.undo()).toBe("undone");
		expect(lineOf(ana.source(), 2)).toBe('  stripe["St"]');
		expect(ana.undo()).toBe("undone");
		expect(lineOf(ana.source(), 2)).toBe('  stripe["S"]');
		expect(ana.undo()).toBe("undone");
		expect(ana.source()).toBe(BOARD);
		expect(ana.undo()).toBe("nothing");
	});

	it("keeps at least 100 steps", () => {
		const ana = document();

		for (let index = 0; index < 130; index += 1) {
			edit(ana, addAfter(ana.source(), 1, `  %% note ${index}`));
		}

		for (let index = 0; index < 100; index += 1) {
			expect(ana.undo()).toBe("undone");
		}

		expect(ana.source().split("\n")).toHaveLength(BOARD.split("\n").length + 30);
	});
});

describe("an Undo or Redo waiting on Mermaid", () => {
	it("takes back a refused Undo under three more pressed before Mermaid answered, and judges each of those on its own", async () => {
		const room = new Room(ARCH);
		const sam = document(ARCH);
		const ana = document(ARCH);
		const anaHeard = heard(ana);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, replaceLine(ana.source(), 2, "  service api(server)[Gateway]"));
		room.flush();
		edit(ana, replaceLine(ana.source(), 3, "  service db(database)[Store]"));
		room.flush();
		edit(ana, addAfter(ana.source(), 3, "  service cache(disk)[Cache]"));
		room.flush();
		edit(ana, addAfter(ana.source(), 1, "  service queue(disk)[Queue]"));
		room.flush();
		edit(sam, addAfter(sam.source(), 6, "  api:B --> T:cache"));
		room.flush();

		// Held down: four Undos before Mermaid answers the first. Only the one of Cache, which Sam's
		// arrow names, is refused.
		expect([ana.undo(), ana.undo(), ana.undo(), ana.undo()]).toEqual([
			"undone",
			"undone",
			"undone",
			"undone",
		]);

		const expected = [
			"architecture-beta",
			"  service api(server)[API]",
			"  service db(database)[DB]",
			"  service cache(disk)[Cache]",
			"  api:R --> L:db",
			"  api:B --> T:cache",
			"",
		].join("\n");

		await vi.waitFor(() => {
			room.flush();
			expect(room.source).toBe(expected);
		}, MERMAID_WAIT);

		expect(ana.source()).toBe(expected);
		expect(anaHeard).toEqual([{ kind: "undo-clashed", by: "sam" }]);
		// The refused step is gone; the three taken are each still Ana's to redo, in order.
		expect(ana.undo()).toBe("nothing");
		expect(ana.redo()).toBe("redone");
		expect(lineOf(ana.source(), 2)).toBe("  service api(server)[Gateway]");
		expect(ana.redo()).toBe("redone");
		expect(lineOf(ana.source(), 3)).toBe("  service db(database)[Store]");
		expect(ana.redo()).toBe("redone");
		expect(lineOf(ana.source(), 2)).toBe("  service queue(disk)[Queue]");
		expect(ana.redo()).toBe("nothing");
	}, 30_000);

	it("takes back a refused Undo with a key typed after it, and keeps the key", async () => {
		const room = new Room(ARCH);
		const sam = document(ARCH);
		const ana = document(ARCH);
		const anaHeard = heard(ana);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, addAfter(ana.source(), 3, "  service cache(disk)[Cache]"));
		room.flush();
		edit(sam, addAfter(sam.source(), 5, "  api:B --> T:cache"));
		room.flush();

		expect(ana.undo()).toBe("undone");
		type(ana, ana.source().indexOf("[API]") + 4, "s");

		await vi.waitFor(() => {
			room.flush();
			expect(room.rev).toBe(3);
		}, MERMAID_WAIT);

		expect(room.source).toBe(ana.source());
		expect(ana.source()).toContain("service cache(disk)[Cache]");
		expect(ana.source()).toContain("[APIs]");
		expect(anaHeard).toEqual([{ kind: "undo-clashed", by: "sam" }]);
		// The key is Ana's to undo and redo; the refused step is gone.
		expect(ana.undo()).toBe("undone");
		expect(ana.source()).toContain("[API]");
		expect(ana.undo()).toBe("nothing");
		expect(ana.redo()).toBe("redone");
		expect(ana.source()).toContain("[APIs]");
	}, 30_000);

	it("judges an Undo again when someone's change comes while Mermaid answers, and sends none that doesn't parse", async () => {
		const room = new Room(ARCH);
		const sam = document(ARCH);
		const ana = document(ARCH);
		const anaHeard = heard(ana);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, addAfter(ana.source(), 3, "  service cache(disk)[Cache]"));
		room.flush();
		await parses(ana.source());

		// Passed on the source without Sam's arrow, refused with it.
		expect(ana.undo()).toBe("undone");
		edit(sam, addAfter(sam.source(), 5, "  api:B --> T:cache"));
		room.flush();

		await vi.waitFor(
			() => expect(anaHeard).toEqual([{ kind: "undo-clashed", by: "sam" }]),
			MERMAID_WAIT,
		);
		room.flush();

		expect(room.rev).toBe(2);
		expect(room.source).toBe(ana.source());
		expect(await parses(room.source)).toBe(true);
	}, 30_000);

	it("sends no drawing edit made after an Undo Mermaid hasn't passed until the Undo is judged", async () => {
		const room = new Room(ARCH);
		const sam = document(ARCH);
		const ana = document(ARCH);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, addAfter(ana.source(), 3, "  service cache(disk)[Cache]"));
		room.flush();
		edit(sam, addAfter(sam.source(), 5, "  api:B --> T:cache"));
		room.flush();

		expect(ana.undo()).toBe("undone");
		edit(ana, replaceLine(ana.source(), 3, "  service db(database)[Store]"));
		room.flush();

		expect(room.rev).toBe(2);

		await vi.waitFor(() => {
			room.flush();
			expect(room.rev).toBe(3);
		}, MERMAID_WAIT);

		expect(room.source).toBe(ana.source());
		expect(room.source).toContain("service cache(disk)[Cache]");
		expect(room.source).toContain("service db(database)[Store]");
		expect(await parses(room.source)).toBe(true);
	}, 30_000);

	it("drops an Undo and the Redo of it made before Mermaid answered, as nothing done", async () => {
		const room = new Room(ARCH);
		const sam = document(ARCH);
		const ana = document(ARCH);
		const anaHeard = heard(ana);

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, addAfter(ana.source(), 3, "  service cache(disk)[Cache]"));
		room.flush();
		edit(sam, addAfter(sam.source(), 5, "  api:B --> T:cache"));
		room.flush();

		const before = ana.source();

		expect(ana.undo()).toBe("undone");
		expect(ana.redo()).toBe("redone");
		expect(await ana.settled(10_000)).toBe("confirmed");
		room.flush();

		expect(anaHeard).toEqual([]);
		expect(ana.source()).toBe(before);
		expect(room.rev).toBe(2);
		// The step is still Ana's.
		expect(ana.undo()).toBe("undone");
	}, 30_000);

	it("carries no Undo Mermaid hasn't passed in a verdict", () => {
		const ana = workingDocument({
			version: 1,
			block: 1,
			source: BOARD,
			family: "canvas",
			parses: () =>
				new Promise<boolean>(() => {
					// Mermaid never answers.
				}),
		});

		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));
		edit(ana, replaceLine(ana.source(), 6, '  retrier["Retrier"]'));

		const both = ana.source();

		expect(ana.undo()).toBe("undone");

		const workings = new Map([[1, ana]]);

		expect(editedDiagrams(workings)).toEqual([{ block: 1, source: both }]);
		expect(editCount(workings)).toBe(2);
	});
});

describe("typing in the source", () => {
	it("holds typing that doesn't parse, and sends it once it parses", async () => {
		const room = new Room(BOARD);
		const checked: Array<Promise<boolean>> = [];

		const ana = workingDocument({
			version: 1,
			block: 1,
			source: BOARD,
			family: "canvas",
			parses: (source) => {
				const answer = parses(source);

				checked.push(answer);

				return answer;
			},
		});

		room.connect(ana, "ana");

		const end = BOARD.length;

		type(ana, end, "  stripe -->");
		await vi.waitFor(() => expect(checked.length).toBeGreaterThan(0), MERMAID_WAIT);
		await Promise.all(checked);
		room.flush();

		// It doesn't parse: no one else sees it.
		expect(room.sent).toHaveLength(0);
		expect(room.source).toBe(BOARD);

		type(ana, ana.source().length, " ledger\n");

		await vi.waitFor(() => {
			room.flush();
			expect(room.source).toBe(ana.source());
		}, MERMAID_WAIT);

		expect(room.rev).toBe(2);
	}, 20_000);

	it("sends typing that doesn't parse as it stands once released", async () => {
		const room = new Room(BOARD);
		const ana = document();

		room.connect(ana, "ana");
		type(ana, BOARD.length, "  stripe -->");
		await vi.waitFor(() => expect(parses(ana.source())).resolves.toBe(false), MERMAID_WAIT);
		room.flush();

		expect(room.sent).toHaveLength(0);

		ana.release();
		room.flush();

		expect(room.source).toBe(ana.source());
	}, 20_000);

	it("sends typing that doesn't parse as a verdict is sent", async () => {
		const room = new Room(BOARD);
		const ana = document();

		room.connect(ana, "ana");
		type(ana, BOARD.length, "  stripe -->");

		const settled = ana.settled(2000);

		room.flush();

		expect(await settled).toBe("confirmed");
		expect(room.source).toBe(ana.source());
	});
});

describe("the caps", () => {
	it("answers too-large for an edit that would make the source larger than a diagram holds, in UTF-8", () => {
		// Two bytes a character: the source is within the cap in characters, past it in bytes.
		const source = `${BOARD}  %% ${"é".repeat((MAX_ASK_BYTES - bytes(BOARD) - 10) / 2)}\n`;
		const ana = document(source);

		expect(bytes(source)).toBeLessThanOrEqual(MAX_ASK_BYTES);
		expect(edit(ana, addAfter(source, 1, `  %% ${"é".repeat(10)}`))).toBe("too-large");
		expect(ana.source()).toBe(source);
		expect(edit(ana, addAfter(source, 1, "  %%"))).toBe("applied");
	});

	it("answers too-large for an insert past the limit, and applies one at it", () => {
		const ana = workingDocument({
			version: 1,
			block: 1,
			source: BOARD,
			parses,
			family: "canvas",
			insertLimit: MAX_EDIT_INSERT_BYTES,
		});

		const at = BOARD.indexOf("Outside");
		const over = { from: at, to: at, insert: "é".repeat(MAX_EDIT_INSERT_BYTES / 2) + "x" };
		const within = { from: at, to: at, insert: "é".repeat(MAX_EDIT_INSERT_BYTES / 2) };

		expect(bytes(over.insert)).toBe(32 * 1024 + 1);
		expect(ana.edit({ changes: [over], says: "pasted" })).toBe("too-large");
		expect(ana.source()).toBe(BOARD);
		expect(ana.edit({ changes: [within], says: "pasted" })).toBe("applied");
		expect(ana.source()).toHaveLength(BOARD.length + MAX_EDIT_INSERT_BYTES / 2);
	});

	it("answers too-large for an edit whose frame would be larger than the room takes", () => {
		const ana = document();
		const at = BOARD.indexOf("Outside");
		// 32 KiB of quotes is within the insert limit, and twice that once each is escaped in JSON.
		const quotes = { from: at, to: at, insert: '"'.repeat(MAX_EDIT_INSERT_BYTES) };

		expect(ana.edit({ changes: [quotes], says: "pasted" })).toBe("too-large");
		expect(ana.source()).toBe(BOARD);
	});

	it("answers too-large for an Undo that would put back more than an edit may insert, and drops the step", () => {
		const big = `${BOARD}  %% ${"x".repeat(40_000)}\n`;
		const ana = document(big);

		edit(ana, replaceLine(big, 2, '  stripe["S"]'));

		const at = ana.source().indexOf("  %% x");

		expect(
			ana.edit({ changes: [{ from: at, to: ana.source().length, insert: "" }], says: "cut" }),
		).toBe("applied");

		const cut = ana.source();

		expect(ana.undo()).toBe("too-large");
		expect(ana.source()).toBe(cut);
		expect(ana.undo()).toBe("undone");
		expect(lineOf(ana.source(), 2)).toBe(lineOf(BOARD, 2));
	});
});

describe("what the document says of its edits", () => {
	it("names who made each change: the person, a peer, or no one present", () => {
		const room = new Room(BOARD);
		const sam = document();
		const ana = document();
		const late = document();

		room.connect(sam, "sam");
		room.connect(ana, "ana");
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));
		room.flush();
		edit(sam, replaceLine(sam.source(), 7, '  dead_letters["Dead letters"]'));
		room.flush();

		expect(changed(ana)).toEqual([
			['  stripe["Stripe API"]', { kind: "me" }],
			['  dead_letters["Dead letters"]', { kind: "peer", id: "sam" }],
		]);

		// Opened past the ring: the changes it only has in the source carry no one's name.
		room.ring = [];
		room.connect(late, "lee");
		room.flush();

		expect(changed(late)).toEqual([
			['  stripe["Stripe API"]', { kind: "unknown" }],
			['  dead_letters["Dead letters"]', { kind: "unknown" }],
		]);
	});

	it("settles once the room has confirmed its edits", async () => {
		const room = new Room(BOARD);
		const ana = document();

		room.connect(ana, "ana");
		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));

		const settled = ana.settled(2000);

		room.flush();

		expect(await settled).toBe("confirmed");
	});

	it("doesn't settle in 2 seconds with no room", async () => {
		vi.useFakeTimers();

		const ana = document();

		edit(ana, replaceLine(ana.source(), 2, '  stripe["Stripe API"]'));

		const settled = ana.settled(2000);

		await vi.advanceTimersByTimeAsync(1999);

		let answer: string | undefined;

		void settled.then((value) => {
			answer = value;
		});

		await vi.advanceTimersByTimeAsync(0);

		expect(answer).toBeUndefined();

		await vi.advanceTimersByTimeAsync(1);

		expect(await settled).toBe("unconfirmed");
		expect(ana.source()).not.toBe(BOARD);
	});

	it("lists only the diagrams that changed, and counts everyone's edits", () => {
		const one = document(BOARD, "canvas", 1);
		const two = document(GANTT, "gantt", 3);

		edit(two, replaceLine(GANTT, 4, "  Design :design, 2026-12-02, 3d"));
		edit(two, addAfter(two.source(), 5, "  Ship :ship, after build, 1d"));

		const workings = new Map([
			[1, one],
			[3, two],
		]);

		expect(editedDiagrams(workings)).toEqual([{ block: 3, source: two.source() }]);
		expect(editCount(workings)).toBe(diagramEdits(GANTT, two.source()).count);
		expect(editCount(workings)).toBe(2);
		expect(editCount(new Map([[1, one]]))).toBe(0);
	});
});

describe("useWorkings", () => {
	const content: ReviewAsk["prompt"]["content"] = [
		{ type: "markdown", text: "The plan." },
		{ type: "diagram", syntax: "mermaid", source: BOARD },
		{ type: "diagram", syntax: "dot", source: "digraph { a -> b }" },
		{ type: "diagram", syntax: "mermaid", source: GANTT },
	];

	it("holds one document for each Mermaid diagram of the version shown, and none for dot", async () => {
		const { result, rerender } = renderHook(({ ask }) => useWorkings(ask), {
			wrapper: readBy(READER),
			initialProps: { ask: review("one-each", 1, content) },
		});

		await waitFor(() => expect([...result.current.keys()]).toEqual([2, 4]), MERMAID_WAIT);

		const first = result.current;

		expect(first.get(2)?.sent).toBe(BOARD);
		expect(first.get(2)?.version).toBe(1);
		expect(first.get(4)?.block).toBe(4);

		rerender({ ask: review("one-each", 1, content) });

		expect(result.current.get(2)).toBe(first.get(2));
	}, 20_000);

	it("keeps them for the tab's life with the ask open, and makes new ones for a new version", async () => {
		const ask = review("kept", 1, content);
		const opened = renderHook(() => useWorkings(ask), { wrapper: readBy(READER) });

		await waitFor(() => expect(opened.result.current.size).toBe(2), MERMAID_WAIT);

		const held = opened.result.current.get(2);

		held?.edit({ changes: [replaceLine(BOARD, 2, '  stripe["Stripe API"]')], says: "renamed" });
		opened.unmount();

		const again = renderHook(({ shown }) => useWorkings(shown), {
			wrapper: readBy(READER),
			initialProps: { shown: ask },
		});

		await waitFor(() => expect(again.result.current.get(2)).toBe(held), MERMAID_WAIT);
		expect(again.result.current.get(2)?.changed()).toBe(true);

		again.rerender({ shown: review("kept", 2, content) });

		await waitFor(() => expect(again.result.current.get(2)?.version).toBe(2), MERMAID_WAIT);
		expect(again.result.current.get(2)).not.toBe(held);
		expect(again.result.current.get(2)?.changed()).toBe(false);
	}, 20_000);
});
