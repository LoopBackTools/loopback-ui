import type {
	ClientFrame,
	Edited,
	Peer,
	PointerOut,
	RoomState,
	SelectOut,
	ServerFrame,
	SourceAt,
	Target,
} from "@loopbacktools/client";
import type { Types } from "effect";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useRoom } from "../room/provider.tsx";
import type { Room, RoomPart } from "../room/room.ts";
import { seenText } from "../unseen.tsx";
import type { Part } from "./statements.ts";
import type { Author, Notice, WorkingDocument } from "./working.ts";

/**
 * A diagram's side of its thread's room (spec §11): its working document as a part of the room, and
 * what the tab knows of who else is there, where they point and what they select. The room itself,
 * one connection a thread, is the inbox's (`room/`); a diagram only registers on it. Edits go as the
 * working document sends them, one at a time as the room answers; pointers and selections go at most
 * at the rate the room's admission names, the latest only.
 */

/**
 * Who made a change, as the stage draws it: the person in white, someone the tab has seen in the
 * room in their tone, by their whole name, or no one the tab knows of, in grey.
 */
export type Who =
	| { readonly kind: "me" }
	| { readonly kind: "peer"; readonly name: string; readonly tone: number }
	| { readonly kind: "unknown" };

const ME: Who = { kind: "me" };

const UNKNOWN: Who = { kind: "unknown" };

/** The most of a peer's words for an edit that is read out: as many as the room takes. */
const READ_OUT = 140;

/**
 * What a peer's edit did, as it is read out: who made it, by the name the room knows them by, and
 * then what their page said of it. Those words are theirs, not the inbox's, so they are kept to one
 * line, to `READ_OUT` characters and to what a person could see of them.
 */
const readOut = (name: string, says: string): string => {
	const line = seenText(says.replaceAll(/\s/g, " ")).replaceAll(/ +/g, " ").trim();
	const did = line.slice(0, READ_OUT).trimEnd();

	return `${name} ${did === "" ? "edited the diagram" : did}`;
};

/** A peer's pointer, from one of their connections, as the room last relayed it. */
export interface PeerPointer {
	readonly client: string;
	readonly by: string;
	/** On the canvas: where it is, in canvas pixels, the space `positions` uses. */
	readonly x?: number;
	readonly y?: number;
	/** Elsewhere: what it is over, and where, in fractions of that target's box. */
	readonly over?: { readonly target: Target; readonly x: number; readonly y: number };
	/** Whether they are dragging, and where on the canvas the drag began: their boxes move with it. */
	readonly dragging: boolean;
	readonly from?: { readonly x: number; readonly y: number };
	/**
	 * Where a drag of theirs that just ended left their boxes (`by`, from where it began), on the
	 * source drawn as they let go (`on`): the boxes stay there while that source is drawn, until
	 * their edit lands and places them, or a moment passes and it never came.
	 */
	readonly held?: {
		readonly by: { readonly x: number; readonly y: number };
		readonly on: string;
	};
}

/** How long a dropped drag holds its boxes where they were let go, for an edit that never lands. */
const HELD_MS = 3000;

/** A peer's selection, from one of their connections. */
export interface PeerSelection {
	readonly client: string;
	readonly by: string;
	readonly targets: ReadonlyArray<Target>;
	/** Where their caret is in the source, while their source panel has focus. */
	readonly caret?: number;
}

/** Someone the tab has seen in the room while the diagram was open: what their marks are drawn as. */
interface Known {
	readonly name: string;
	readonly tone: number;
}

/** What the tab knows of the room, as the stage draws it. */
export interface Seen {
	/**
	 * Whether presence is drawn: from each admission until the connection drops or ends. While it
	 * reconnects, no peer's cursor, selection or avatar is shown.
	 */
	readonly shown: boolean;
	/** Whom the room admitted the tab as. */
	readonly you: string | undefined;
	/** Who is in the room, as it last said, the person among them. */
	readonly peers: ReadonlyArray<Peer>;
	/** Everyone seen in the room since the diagram opened: whose marks have a name and a tone. */
	readonly known: ReadonlyMap<string, Known>;
	/** Each peer connection's pointer, by its id. */
	readonly pointers: ReadonlyMap<string, PeerPointer>;
	/** Each peer connection's selection, by its id. */
	readonly selections: ReadonlyMap<string, PeerSelection>;
	/**
	 * How many pointer frames a second the room's admission names: a peer's drag arrives this often,
	 * so the canvas glides their boxes over one frame's interval, no more and no less.
	 */
	readonly rate: number;
	/** The room ended for good under the tab: it finished, or refused the person. */
	readonly ended: boolean;
	/**
	 * Why the room refused the person for good, by the refusal's status, once it has: a 409 for a
	 * thread closed, a 403 or 404 for access lost.
	 */
	readonly refused: number | undefined;
}

/** The rate pointers and selections go at where an admission names none: a Free plan's. */
const RATE = 10;

export const NOBODY: Seen = {
	shown: false,
	you: undefined,
	peers: [],
	known: new Map(),
	pointers: new Map(),
	selections: new Map(),
	rate: RATE,
	ended: false,
	refused: undefined,
};

/** Who made a change, by what the tab has seen of the room. */
export const whoOf = (seen: Seen, author: Author): Who => {
	if (author.kind !== "peer") {
		return author.kind === "me" ? ME : UNKNOWN;
	}

	if (author.id === seen.you) {
		return ME;
	}

	const known = seen.known.get(author.id);

	return known === undefined ? UNKNOWN : { kind: "peer", name: known.name, tone: known.tone };
};

/**
 * What the person is told of their own edits (spec §11.5, §4.7, §11.4, §11.2), naming whoever's
 * change came first by their whole name. Their own other tab, and someone the tab never saw, are
 * said as such.
 */
export const noticeWords = (notice: Notice, seen: Seen): string => {
	const named = (id: string): string | undefined =>
		id === "" ? undefined : seen.known.get(id)?.name;

	switch (notice.kind) {
		case "dropped": {
			const who = notice.by === seen.you ? "Your other tab" : (named(notice.by) ?? "Someone else");

			return `${who} changed line ${notice.line} first. Your edit there was undone.`;
		}

		case "undo-clashed": {
			const whose =
				notice.by === seen.you && notice.by !== ""
					? "your own"
					: `${named(notice.by) ?? "someone else"}'s`;

			return `Undo clashed with ${whose} change`;
		}

		case "maybe-lost":
			return "Your last change may not have reached the others. Check the diagram.";
		case "too-large":
			return "That edit makes the diagram larger than a reply can hold.";
		case "cannot-edit":
			return "You can't change this diagram now, so your last change was undone.";
		case "invalid":
			return "Your last change couldn't be read, so it was undone.";
	}
};

/** Where a pointer is, as the tab says it: on the canvas, over a target, or gone from the stage. */
export type Pointing =
	| { readonly x: number; readonly y: number; readonly dragging?: boolean }
	| {
			readonly over: { readonly target: Target; readonly x: number; readonly y: number };
			readonly dragging?: boolean;
	  }
	| { readonly gone: true };

/** The most targets one selection frame holds. */
const MOST_TARGETS = 200;

/**
 * Frames of one kind sent at most `rate()` a second, the latest only: one goes at once where the last
 * went a gap ago, else waits for its turn, and whatever comes meanwhile takes its place.
 */
class Paced<F> {
	private last = Number.NEGATIVE_INFINITY;
	private due: F | undefined;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private readonly send: (frame: F) => void;
	private readonly rate: () => number;

	constructor(send: (frame: F) => void, rate: () => number) {
		this.send = send;
		this.rate = rate;
	}

	push(frame: F): void {
		this.due = frame;

		if (this.timer !== undefined) {
			return;
		}

		const wait = this.last + 1000 / Math.max(this.rate(), 1) - Date.now();

		if (wait <= 0) {
			this.flush();
		} else {
			this.timer = setTimeout(() => {
				this.timer = undefined;
				this.flush();
			}, wait);
		}
	}

	/**
	 * Sends what is waiting now, ahead of its turn: an edit is about to go, and what the frame says
	 * happened before it. The room's bucket holds a second's frames, so one early frame is heard.
	 */
	now(): void {
		if (this.timer === undefined) {
			return;
		}

		clearTimeout(this.timer);
		this.timer = undefined;
		this.flush();
	}

	/** Forgets what is waiting: the connection it was for is gone. */
	stop(): void {
		clearTimeout(this.timer);
		this.timer = undefined;
		this.due = undefined;
	}

	private flush(): void {
		const frame = this.due;
		this.due = undefined;

		if (frame !== undefined) {
			this.last = Date.now();
			this.send(frame);
		}
	}
}

/** What a selection said, to send again only what changed. */
interface Selected {
	readonly targets: ReadonlyArray<Target>;
	readonly caret: number | undefined;
}

/**
 * One diagram's part of its thread's room, and what the stage draws of the room. It registers the
 * working document on the room (`join`): each hello names the document where it stands then, each
 * admission admits it and attaches its edits to the connection again, and each frame whose `at` names
 * its block reaches it. A refusal that names no document reaches the document whose edit is in
 * flight, the first that sent one.
 */
export class DiagramRoom {
	readonly working: WorkingDocument;
	private seen: Seen = NOBODY;
	private room: Room | undefined;
	private readonly listeners = new Set<() => void>();
	private readonly sayers = new Set<(words: string) => void>();
	private readonly noticers = new Set<(notice: Notice) => void>();
	/** Every connection id the room has admitted the tab on: an edit from any is the tab's own. */
	private readonly clients = new Set<string>();
	private readonly pointers: Paced<Pointing>;
	private readonly selects: Paced<Selected>;
	private selected: Selected = { targets: [], caret: undefined };
	/** Whether the last pointer frame the person's pointer made was a drag's. */
	private dragging = false;

	constructor(working: WorkingDocument) {
		this.working = working;
		this.pointers = new Paced(
			(pointing) => this.sendPointer(pointing),
			() => this.rate(),
		);
		this.selects = new Paced(
			(selection) => this.sendSelect(selection),
			() => this.rate(),
		);
	}

	/** What the stage draws of the room now: a new value each time it changes. */
	readonly snapshot = (): Seen => this.seen;

	readonly subscribe = (listener: () => void): (() => void) => {
		this.listeners.add(listener);

		return () => {
			this.listeners.delete(listener);
		};
	};

	/** Hears what a peer's edit did, in their whole name, as the live region says it. */
	onSaid(listener: (words: string) => void): () => void {
		this.sayers.add(listener);

		return () => {
			this.sayers.delete(listener);
		};
	}

	/** Hears what the person is told as the room ends under a change of theirs the room never took. */
	onNotice(listener: (notice: Notice) => void): () => void {
		this.noticers.add(listener);

		return () => {
			this.noticers.delete(listener);
		};
	}

	/** Registers the working document on `room` until the function it answers is called. */
	join(room: Room): () => void {
		this.room = room;

		const stops = [
			room.onState((state) => this.moved(state)),
			room.on("peers", () => this.heardPeers()),
		];

		this.moved(room.state());
		const leave = room.register(this.part());

		return () => {
			leave();

			for (const stop of stops) {
				stop();
			}

			this.pointers.stop();
			this.selects.stop();
			this.room = undefined;
			this.update({ ...this.seen, shown: false, pointers: new Map(), selections: new Map() });
		};
	}

	/**
	 * Where the person's pointer is now: sent at the room's rate, the latest only. The first frame of
	 * a drag doesn't take the place of one waiting from before it: that one is where the drag began,
	 * which the others move the boxes from, so it goes at once, and the drag after it in its turn.
	 */
	point(pointing: Pointing): void {
		if (!this.seen.shown) {
			return;
		}

		const dragging = !("gone" in pointing) && pointing.dragging === true;

		if (dragging && !this.dragging) {
			this.pointers.now();
		}

		this.dragging = dragging;
		this.pointers.push(pointing);
	}

	/**
	 * What the person has selected, and their caret in the source while it has focus: sent at the
	 * room's rate on every change, the latest only, its first 200 targets.
	 */
	select(parts: ReadonlyArray<Part>, caret?: number): void {
		const next: Selected = { targets: parts.slice(0, MOST_TARGETS), caret };

		if (JSON.stringify(next) === JSON.stringify(this.selected)) {
			return;
		}

		this.selected = next;

		if (this.seen.shown) {
			this.selects.push(next);
		}
	}

	// -------------------------------------------------------------------------------------------
	// The part.
	// -------------------------------------------------------------------------------------------

	// A refusal that names no document reaches this part when its edit was the room's last: the
	// room routes it (`room.ts`), and the working document takes it as the answer to that edit.
	private part(): RoomPart {
		const { working } = this;

		return {
			key: { version: working.version, block: working.block },
			at: () => this.at(),
			admitted: (client, you) => {
				this.clients.add(client);
				working.admitted(client, you);
				this.admitted(you);
			},
			// Where the pointer let go goes before the edit the drop made, so the others hear the drag
			// end where it did before the edit lands, never after it.
			attach: (send) =>
				working.attach((frame) => {
					this.pointers.now();
					send(frame);
				}),
			receive: (frame) => this.receive(frame),
		};
	}

	private at(): SourceAt {
		return { block: this.working.block, version: this.working.version, rev: this.working.rev() };
	}

	private receive(frame: ServerFrame): void {
		switch (frame.t) {
			case "edited":
				this.edited(frame);
				break;
			case "source":
			case "refused":
				this.working.receive(frame);
				break;
			case "pointer":
				this.pointed(frame);
				break;
			case "select":
				this.chose(frame);
				break;
			default:
		}
	}

	/**
	 * An edit the room ordered: a peer's is said in their whole name, once, as the document takes it
	 * (only the next rev, so never twice around a connect), before any notice it gives the person.
	 * One the room replays on hello (`past`) happened while the tab was away: taken, never said.
	 */
	private edited(frame: Edited): void {
		const own = this.clients.has(frame.client);
		const name = this.seen.known.get(frame.by)?.name;
		const next = frame.at.rev === this.working.rev() + 1;

		if (next && frame.past !== true && !own && frame.by !== this.seen.you && name !== undefined) {
			for (const say of this.sayers) {
				say(readOut(name, frame.says));
			}
		}

		this.dropped(frame.client);
		this.working.receive(frame);
	}

	/**
	 * A connection whose pointer is dragging made an edit: its drag is over, and the edit is where it
	 * let go. A canvas edits only once a drag ends, and sends the edit at once, while its next pointer
	 * frame waits for the pointer to move and for its turn: so the edit comes first, and the drag ends
	 * here. Its boxes stay where the drag left them while the source before the edit is drawn, and the
	 * source after it places them there, so they neither run on by the drag a second time nor go back.
	 */
	private dropped(client: string): void {
		const was = this.seen.pointers.get(client);

		if (
			was?.dragging !== true ||
			was.from === undefined ||
			was.x === undefined ||
			was.y === undefined
		) {
			return;
		}

		const held = {
			by: { x: was.x - was.from.x, y: was.y - was.from.y },
			on: this.working.source(),
		};

		const { from: _, ...rest } = was;
		const pointer: PeerPointer = { ...rest, dragging: false, held };

		this.update({ ...this.seen, pointers: new Map(this.seen.pointers).set(client, pointer) });
		this.release(client, held);
	}

	// -------------------------------------------------------------------------------------------
	// Presence.
	// -------------------------------------------------------------------------------------------

	private rate(): number {
		return this.room?.hz() ?? RATE;
	}

	private sendPointer(pointing: Pointing): void {
		const at = this.at();

		if ("gone" in pointing) {
			this.room?.send({ v: 1, t: "pointer", at, gone: true });

			return;
		}

		const dragging = pointing.dragging === true ? { dragging: true } : {};

		const frame: ClientFrame =
			"over" in pointing
				? { v: 1, t: "pointer", at, over: pointing.over, ...dragging }
				: { v: 1, t: "pointer", at, x: pointing.x, y: pointing.y, ...dragging };

		this.room?.send(frame);
	}

	private sendSelect({ targets, caret }: Selected): void {
		const at = this.at();

		this.room?.send(
			caret === undefined
				? { v: 1, t: "select", at, targets }
				: { v: 1, t: "select", at, targets, caret },
		);
	}

	/** The room admitted the tab: presence is drawn, and what the person has selected is said again. */
	private admitted(you: string): void {
		this.update({ ...this.seen, shown: true, you, rate: this.rate(), ...this.peersNow() });

		if (this.selected.targets.length > 0 || this.selected.caret !== undefined) {
			this.selects.push(this.selected);
		}
	}

	private heardPeers(): void {
		this.update({ ...this.seen, ...this.peersNow() });
	}

	/**
	 * Who is in the room now, everyone seen so far, and the pointers and selections still held: none
	 * from a connection no one in the room holds any more.
	 */
	private peersNow(): Pick<Seen, "peers" | "known" | "pointers" | "selections"> {
		const peers = this.room?.peers() ?? [];
		const known = new Map(this.seen.known);
		const present = new Set<string>();

		for (const peer of peers) {
			known.set(peer.id, { name: peer.name, tone: peer.tone });

			for (const client of peer.clients) {
				present.add(client);
			}
		}

		return {
			peers,
			known,
			pointers: new Map([...this.seen.pointers].filter(([client]) => present.has(client))),
			selections: new Map([...this.seen.selections].filter(([client]) => present.has(client))),
		};
	}

	/**
	 * Where the connection moved to. Connecting hides every peer's cursor, selection and avatar until
	 * the next admission; ended for good (finished, or the person refused), the stage is read only,
	 * and a change of the person's the room never took is said to be maybe lost. Ended because the
	 * tab left is nothing to tell.
	 */
	private moved(state: RoomState): void {
		if (state.status === "open") {
			return;
		}

		this.pointers.stop();
		this.selects.stop();

		const hidden = { shown: false, pointers: new Map(), selections: new Map() };

		if (state.status === "connecting") {
			this.update({ ...this.seen, ...hidden, ended: false, refused: undefined });

			return;
		}

		if (state.reason === "closed") {
			this.update({ ...this.seen, ...hidden });

			return;
		}

		const already = this.seen.ended;

		this.update({
			...this.seen,
			...hidden,
			ended: true,
			refused: state.reason === "refused" ? state.error.status : undefined,
		});

		if (!already) {
			void this.working.settled(0).then((settled) => {
				if (settled === "unconfirmed") {
					for (const notice of this.noticers) {
						notice({ kind: "maybe-lost" });
					}
				}
			});
		}
	}

	private pointed(frame: PointerOut): void {
		if (frame.by === this.seen.you || !this.seen.shown) {
			return;
		}

		const pointers = new Map(this.seen.pointers);

		if ("gone" in frame) {
			pointers.delete(frame.client);
			this.update({ ...this.seen, pointers });

			return;
		}

		const was = pointers.get(frame.client);
		const dragging = frame.dragging === true;

		const here =
			frame.x === undefined || frame.y === undefined ? undefined : { x: frame.x, y: frame.y };

		// A drag's ghosts move by the pointer's travel since it began: from where it was before it.
		const from = !dragging
			? undefined
			: was?.dragging === true
				? was.from
				: was?.x === undefined || was.y === undefined
					? here
					: { x: was.x, y: was.y };

		const pointer: Types.Mutable<PeerPointer> = { client: frame.client, by: frame.by, dragging };

		// Let go: the boxes stay where the drag left them until the peer's edit places them there.
		const dropped =
			!dragging && was?.dragging === true && was.from !== undefined
				? (here ??
					(was.x === undefined || was.y === undefined ? undefined : { x: was.x, y: was.y }))
				: undefined;

		const held =
			dropped !== undefined && was?.from !== undefined
				? {
						by: { x: dropped.x - was.from.x, y: dropped.y - was.from.y },
						on: this.working.source(),
					}
				: dragging
					? undefined
					: was?.held;

		if (held !== undefined) {
			pointer.held = held;
		}

		if (dropped !== undefined && held !== undefined) {
			this.release(frame.client, held);
		}

		if (here !== undefined) {
			pointer.x = here.x;
			pointer.y = here.y;
		}

		if (frame.over !== undefined) {
			pointer.over = frame.over;
		}

		if (from !== undefined) {
			pointer.from = from;
		}

		pointers.set(frame.client, pointer);

		this.update({ ...this.seen, pointers });
	}

	/** Lets a dropped drag's boxes go after a while, where no edit came to place them. */
	private release(client: string, held: NonNullable<PeerPointer["held"]>): void {
		setTimeout(() => {
			const pointer = this.seen.pointers.get(client);

			if (pointer?.held !== held) {
				return;
			}

			const { held: _, ...rest } = pointer;
			this.update({ ...this.seen, pointers: new Map(this.seen.pointers).set(client, rest) });
		}, HELD_MS);
	}

	private chose(frame: SelectOut): void {
		if (frame.by === this.seen.you || !this.seen.shown) {
			return;
		}

		const selections = new Map(this.seen.selections);

		const selection: Types.Mutable<PeerSelection> = {
			client: frame.client,
			by: frame.by,
			targets: frame.targets,
		};

		if (frame.caret !== undefined) {
			selection.caret = frame.caret;
		}

		selections.set(frame.client, selection);

		this.update({ ...this.seen, selections });
	}

	private update(next: Seen): void {
		this.seen = next;

		for (const listener of this.listeners) {
			listener();
		}
	}
}

/**
 * The diagram's part of the thread's room, registered while it is drawn: its working document once
 * Mermaid has said its type and it is made. A new round's document, made a moment after the last
 * one goes, joins the same connection: the room waits a moment before it closes. None outside a
 * thread's room.
 */
export const useDiagramRoom = (working: WorkingDocument | undefined): DiagramRoom | undefined => {
	const room = useRoom();

	const diagram = useMemo(
		() => (working === undefined ? undefined : new DiagramRoom(working)),
		[working],
	);

	// A plan's fence isn't a diagram the room holds: it is edited in the tab alone, and its edits go
	// with the person's answer.
	useEffect(() => {
		if (room === null || diagram === undefined || diagram.working.fence !== undefined) {
			return undefined;
		}

		return diagram.join(room);
	}, [room, diagram]);

	return diagram;
};

const unheard = () => () => {};

/** What the stage draws of the room, as it changes. */
export const useSeen = (diagram: DiagramRoom | undefined): Seen =>
	useSyncExternalStore(diagram?.subscribe ?? unheard, () => diagram?.snapshot() ?? NOBODY);
