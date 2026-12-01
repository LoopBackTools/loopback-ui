import type { Peer, Target } from "@loopbacktools/client";
import { useViewportStore } from "@xyflow/react";
import {
	createContext,
	use,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import type { CSSProperties, ReactNode } from "react";
import { AgentAvatar, initials, Picture } from "../people.tsx";
import type { Insets } from "./canvas/view.tsx";
import type { Placed, Rect } from "./canvas/layout.ts";
import { NOBODY, noticeWords, whoOf } from "./room.ts";
import type { DiagramRoom, PeerPointer, Pointing, Seen, Who } from "./room.ts";
import type { Family } from "./types.ts";
import type { Author } from "./working.ts";

/**
 * What a diagram's stage draws of its room (spec §11.6, §7.9): who is in it, as avatars; where each
 * other person points, as a cursor in their tone with their whole name; what they select, ringed in
 * their tone; what they drag, as ghosts; and what everyone changed, in their own colour: the person
 * white, each other person their tone, a change no one present made grey.
 */

// ---------------------------------------------------------------------------------------------
// Tones.
// ---------------------------------------------------------------------------------------------

/**
 * Each room tone (spec §7.9), by slot: `--loopback-tone-<slot>`, with its colour where a page has no
 * tokens. None is the waiting orange, the person's white, danger's red or done's green.
 */
const TONES = [
	"#4DA3FF",
	"#F472B6",
	"#2DD4BF",
	"#A78BFA",
	"#A3E635",
	"#E879F9",
	"#FACC15",
	"#67E8F9",
] as const;

const slotOf = (slot: number): number =>
	((Math.trunc(slot) % TONES.length) + TONES.length) % TONES.length;

/** A room tone's colour, by its slot: a slot past the palette wraps round it. */
export const toneColor = (slot: number): string => {
	const at = slotOf(slot);

	return `var(--loopback-tone-${at}, ${TONES[at] ?? TONES[0]})`;
};

/** An edge in a room tone, by slot: written out whole, so the stylesheet has each. */
export const TONE_BORDERS = [
	"border-(--loopback-tone-0,#4da3ff)",
	"border-(--loopback-tone-1,#f472b6)",
	"border-(--loopback-tone-2,#2dd4bf)",
	"border-(--loopback-tone-3,#a78bfa)",
	"border-(--loopback-tone-4,#a3e635)",
	"border-(--loopback-tone-5,#e879f9)",
	"border-(--loopback-tone-6,#facc15)",
	"border-(--loopback-tone-7,#67e8f9)",
] as const;

/** A fill in a room tone, by slot, written out whole. */
export const TONE_FILLS = [
	"bg-(--loopback-tone-0,#4da3ff)",
	"bg-(--loopback-tone-1,#f472b6)",
	"bg-(--loopback-tone-2,#2dd4bf)",
	"bg-(--loopback-tone-3,#a78bfa)",
	"bg-(--loopback-tone-4,#a3e635)",
	"bg-(--loopback-tone-5,#e879f9)",
	"bg-(--loopback-tone-6,#facc15)",
	"bg-(--loopback-tone-7,#67e8f9)",
] as const;

/** A tone's edge class, by slot. */
export const toneBorder = (slot: number): string => TONE_BORDERS[slotOf(slot)] ?? TONE_BORDERS[0];

/** A tone's fill class, by slot. */
export const toneFill = (slot: number): string => TONE_FILLS[slotOf(slot)] ?? TONE_FILLS[0];

/** The person's own white (`--loopback-avatar-me`). */
export const ME_COLOR = "var(--loopback-avatar-me, #f5f5f5)";

/** A change no one present made (spec §7.9). */
export const UNKNOWN_COLOR = "#A1A1A6";

/** What a change no one present made is titled. */
export const UNKNOWN_WORDS = "Changed before you opened it";

/** The colour a change is drawn in, by who made it. */
export const colorOf = (who: Who): string => {
	switch (who.kind) {
		case "me":
			return ME_COLOR;
		case "peer":
			return toneColor(who.tone);
		case "unknown":
			return UNKNOWN_COLOR;
	}
};

/**
 * The colour a change is drawn in as a plain hex, where a colour names an element rather than styles
 * it (an arrow's head): the tokens hold the same.
 */
export const hexOf = (who: Who): string => {
	switch (who.kind) {
		case "me":
			return "#F5F5F5";
		case "peer":
			return TONES[slotOf(who.tone)] ?? TONES[0];
		case "unknown":
			return UNKNOWN_COLOR;
	}
};

/** Text on a tone, or on the person's white. */
const ON_TONE = "#0A0A0A";

// ---------------------------------------------------------------------------------------------
// What each part of the stage reads.
// ---------------------------------------------------------------------------------------------

const FIRST_SEEN = (author: Author): Who => whoOf(NOBODY, author);

/**
 * Who made a change, by what the tab has seen of the room: what each family's marks are drawn in.
 * It changes only as who is known changes, never with a pointer.
 */
export const WhoContext = createContext<(author: Author) => Who>(FIRST_SEEN);

export const useWho = (): ((author: Author) => Who) => use(WhoContext);

/** What the stage says to the room, and to the person: the same functions while the stage lives. */
export interface StageActs {
	/** Where the person points now, sent at the room's rate. */
	readonly point: (pointing: Pointing) => void;
	/** Shows why something the person did on the drawing didn't go, on the notice line. */
	readonly notify: (words: string) => void;
}

const NO_ACTS: StageActs = { point: () => {}, notify: () => {} };

export const ActsContext = createContext<StageActs>(NO_ACTS);

export const useStageActs = (): StageActs => use(ActsContext);

/** What the tab knows of the room now: read only by what draws the others. */
export const SeenContext = createContext<Seen>(NOBODY);

// ---------------------------------------------------------------------------------------------
// Avatars.
// ---------------------------------------------------------------------------------------------

/**
 * A person as a circle, named in full on hover and to a screen reader: their picture where the host
 * knows one, ringed in the colour they are drawn in (`style`), so it matches their cursor; else, and
 * once it fails to load, their initials on that colour.
 */
function Face({
	person,
	name,
	style,
}: {
	readonly person: string;
	readonly name: string;
	readonly style: CSSProperties;
}) {
	return (
		<span
			role="img"
			aria-label={name}
			title={name}
			className="flex size-7 items-center justify-center rounded-full p-0.5 text-[14px] leading-5 font-semibold shadow-[0_0_0_2px_#1c1d22]"
			style={style}
		>
			<Picture person={person}>{initials(name)}</Picture>
		</span>
	);
}

/**
 * Who is in a room, as its avatars read it: who the room lists and whom it admitted the tab as, and
 * on a diagram's stage whether presence is drawn at all (`Seen.shown`). Where nothing says, it is.
 */
export type InRoom = Pick<Seen, "peers" | "you"> & { readonly shown?: boolean };

/** The other people in the room, not the person and not an agent. */
const othersIn = (seen: InRoom): ReadonlyArray<Peer> =>
	seen.peers.filter((peer) => peer.kind === "person" && peer.id !== seen.you);

/**
 * Who is in the room (spec §11.6, d3, d5), while another person is: the person first in white, then
 * each other person in their tone, then each agent with its glyph, named as the room names it. On the
 * stage they sit in a pill of the dock's surface (d3); in a phone's bar, on the bar itself (`bare`, d5).
 */
export function Avatars({
	seen,
	bare = false,
}: {
	readonly seen: InRoom;
	readonly bare?: boolean;
}) {
	if (!present(seen)) {
		return null;
	}

	const me = seen.peers.find((peer) => peer.id === seen.you);
	const agents = seen.peers.filter((peer) => peer.kind === "agent");

	const faces: Array<{ readonly peer: Peer; readonly face: ReactNode }> = [
		...(me === undefined
			? []
			: [
					{
						peer: me,
						face: (
							<Face
								person={me.id}
								name={me.name}
								style={{
									backgroundColor: ME_COLOR,
									color: "var(--loopback-avatar-me-text, #0a0a0a)",
								}}
							/>
						),
					},
				]),
		...othersIn(seen).map((peer) => ({
			peer,
			face: (
				<Face
					person={peer.id}
					name={peer.name}
					style={{ backgroundColor: toneColor(peer.tone), color: ON_TONE }}
				/>
			),
		})),
		...agents.map((peer) => ({
			peer,
			face: (
				<span role="img" aria-label={peer.name} title={peer.name} className="flex rounded-full">
					<AgentAvatar inRoom />
				</span>
			),
		})),
	];

	return (
		<ul
			aria-label="Who is here"
			className={`flex items-center ${
				bare
					? "px-1"
					: "rounded-xl border border-(--loopback-dock-edge,#ffffff1f) bg-(--loopback-dock,#1c1d22) px-2 py-1.5"
			}`}
		>
			{faces.map(({ peer, face }, index) => (
				<li key={peer.id} className={index === 0 ? "flex" : "-ml-1.5 flex"}>
					{face}
				</li>
			))}
		</ul>
	);
}

/** Whether the avatars are drawn: while presence is, and another person is in the room. */
export const present = (seen: InRoom): boolean => seen.shown !== false && othersIn(seen).length > 0;

// ---------------------------------------------------------------------------------------------
// Cursors, rings and ghosts.
// ---------------------------------------------------------------------------------------------

/** The person a connection's pointer or selection is from, as the stage names and colours them. */
const personOf = (
	seen: Seen,
	by: string,
): { readonly person: string; readonly name: string; readonly color: string } | undefined => {
	const known = seen.known.get(by);

	return known === undefined
		? undefined
		: { person: by, name: known.name, color: toneColor(known.tone) };
};

/**
 * A peer's cursor (spec §11.6, d3, d5): an arrow in their tone, and their whole name in a pill beside
 * it, 14px, 600, `#0A0A0A` on the tone, radius 6, led by their picture where the host knows one. Near
 * the stage's right edge, under the rail, the name goes to the arrow's left (`flipped`).
 */
function Cursor({
	person,
	name,
	color,
	flipped = false,
}: {
	readonly person: string;
	readonly name: string;
	readonly color: string;
	readonly flipped?: boolean;
}) {
	return (
		<>
			<svg
				aria-hidden
				width="18"
				height="20"
				viewBox="0 0 18 20"
				className="absolute -top-px -left-px overflow-visible"
			>
				<path
					d="M1 1 L1 16 L5 12.2 L8 18.6 L10.6 17.4 L7.7 11.2 L13 11.2 Z"
					fill={color}
					stroke={ON_TONE}
					strokeWidth={1.25}
					strokeLinejoin="round"
				/>
			</svg>
			<span
				className={`absolute top-[18px] flex items-center gap-1 rounded-md px-1.5 text-[14px] leading-5 font-semibold whitespace-nowrap text-[#0A0A0A] ${
					flipped ? "right-[4px]" : "left-[14px]"
				}`}
				style={{ backgroundColor: color }}
			>
				<Picture person={person} className="-ml-1 size-4">
					{null}
				</Picture>
				{name}
			</span>
		</>
	);
}

/** Eased over 50 ms between the room's frames (spec §11.6). */
const EASED = "transform 50ms linear";

/** Over every box, arrow and label, a selected one too, and under an open editor. */
const OVER_PARTS = 1002;

const rectOf = (placed: Placed, target: Target): Rect | undefined => {
	switch (target.kind) {
		case "box":
			return placed.boxes.get(target.id);
		case "group":
			return placed.groups.get(target.id);
		default:
			return undefined;
	}
};

/** A target's name in the page, for a ring or a ghost on it. */
const nameOfTarget = (target: Target): string => {
	switch (target.kind) {
		case "box":
		case "group":
		case "column":
		case "task":
			return `${target.kind}:${target.id}`;
		case "arrow":
			return `arrow:${target.from}:${target.to}:${target.nth}`;
		case "row":
			return `row:${target.nth}`;
		case "cell":
			return `cell:${target.row}:${target.column}`;
		case "lines":
			return `lines:${target.start}:${target.end}`;
	}
};

/**
 * The others on the canvas, in canvas pixels, drawn in its view so any pan and zoom agree (spec
 * §11.8): each connection's cursor at the same size whatever the zoom, each selection's boxes and
 * frames ringed 1.5px in their tone, and while they drag, their selected boxes as ghosts at half
 * opacity, moved by the pointer's travel since the drag began. Drawn in React Flow's viewport.
 */
export function CanvasPresence({ placed }: { readonly placed: Placed }) {
	const seen = use(SeenContext);
	const zoom = useViewportStore((state) => state.transform[2]);

	if (!seen.shown) {
		return null;
	}

	const rings = [...seen.selections.values()].flatMap((selection) => {
		const person = personOf(seen, selection.by);

		return person === undefined
			? []
			: selection.targets.flatMap((target) => {
					const rect = rectOf(placed, target);

					return rect === undefined
						? []
						: [
								<div
									key={`${selection.client}:${nameOfTarget(target)}`}
									aria-hidden
									data-peer-ring={nameOfTarget(target)}
									className="pointer-events-none absolute top-0 left-0 rounded-xl"
									style={{
										transform: `translate(${rect.x}px, ${rect.y}px)`,
										width: rect.width,
										height: rect.height,
										boxShadow: `0 0 0 ${1.5 / zoom}px ${person.color}`,
										zIndex: OVER_PARTS,
									}}
								/>,
							];
				});
	});

	const ghosts = [...seen.pointers.values()].flatMap((pointer) => {
		const person = personOf(seen, pointer.by);
		const selection = seen.selections.get(pointer.client);

		if (
			person === undefined ||
			selection === undefined ||
			!pointer.dragging ||
			pointer.from === undefined ||
			pointer.x === undefined ||
			pointer.y === undefined
		) {
			return [];
		}

		const by = { x: pointer.x - pointer.from.x, y: pointer.y - pointer.from.y };

		return selection.targets.flatMap((target) => {
			const rect = target.kind === "box" ? placed.boxes.get(target.id) : undefined;

			return rect === undefined
				? []
				: [
						<div
							key={`${pointer.client}:${nameOfTarget(target)}`}
							aria-hidden
							data-peer-ghost={nameOfTarget(target)}
							className="pointer-events-none absolute top-0 left-0 rounded-xl bg-[#18191D] opacity-50"
							style={{
								transform: `translate(${rect.x + by.x}px, ${rect.y + by.y}px)`,
								width: rect.width,
								height: rect.height,
								boxShadow: `inset 0 0 0 ${1.5 / zoom}px ${person.color}`,
								zIndex: OVER_PARTS,
							}}
						/>,
					];
		});
	});

	const drawn = [...seen.pointers.values()].flatMap((pointer) => {
		const person = personOf(seen, pointer.by);

		return person === undefined || pointer.x === undefined || pointer.y === undefined
			? []
			: [
					<div
						key={pointer.client}
						aria-hidden
						data-peer-cursor={pointer.client}
						className="pointer-events-none absolute top-0 left-0"
						style={{
							transform: `translate(${pointer.x}px, ${pointer.y}px)`,
							transition: EASED,
							zIndex: OVER_PARTS,
						}}
					>
						<div style={{ transform: `scale(${1 / zoom})`, transformOrigin: "top left" }}>
							<Cursor person={person.person} name={person.name} color={person.color} />
						</div>
					</div>,
				];
	});

	return (
		<>
			{rings}
			{ghosts}
			{drawn}
		</>
	);
}

/** The element a target is drawn as, in a sequence, a gantt or a chart, by what its parts carry. */
const elementOf = (root: HTMLElement, target: Target): Element | undefined => {
	const all = (attribute: string) => [...root.querySelectorAll<HTMLElement>(`[${attribute}]`)];

	switch (target.kind) {
		case "row":
			return all("data-row").find((each) => each.dataset.row === String(target.nth));
		case "column":
			return all("data-column").find((each) => each.dataset.column === target.id);
		case "task": {
			const row = all("data-task").find((each) => each.dataset.task === target.id);

			return row === undefined ? undefined : barOf(row);
		}

		case "cell":
			return all("data-cell").find(
				(each) => each.dataset.cell === `${target.row}:${target.column}`,
			);
		default:
			return undefined;
	}
};

/** A gantt task's bar, or its milestone's diamond, else its row: what a pointer on it is measured by. */
const barOf = (row: Element): Element =>
	row.querySelector("[data-bar]") ?? row.querySelector("[data-milestone] > span") ?? row;

/** What a pointer is over in a sequence, a gantt or a chart, and the box it is measured by. */
const targetAt = (
	element: Element,
): { readonly target: Target; readonly box: Element } | undefined => {
	const cell = element.closest<HTMLElement>("[data-cell]");

	if (cell?.dataset.cell !== undefined) {
		const split = cell.dataset.cell.indexOf(":");

		return {
			target: {
				kind: "cell",
				row: Number(cell.dataset.cell.slice(0, split)),
				column: cell.dataset.cell.slice(split + 1),
			},
			box: cell,
		};
	}

	const task = element.closest<HTMLElement>("[data-task]");

	if (task?.dataset.task !== undefined) {
		return { target: { kind: "task", id: task.dataset.task }, box: barOf(task) };
	}

	const row = element.closest<HTMLElement>("[data-row]");

	if (row?.dataset.row !== undefined) {
		return { target: { kind: "row", nth: Number(row.dataset.row) }, box: row };
	}

	const column = element.closest<HTMLElement>("[data-column]");

	if (column?.dataset.column !== undefined) {
		return { target: { kind: "column", id: column.dataset.column }, box: column };
	}

	return undefined;
};

/**
 * How near the stage's right edge a cursor's name goes to its left instead: the rail's room and a
 * name's.
 */
const NAME_ROOM = 220;

/** Where in a box a point is, from 0 to 1 each way: its middle where the box has no size. */
const fractionOf = (at: number, start: number, size: number): number => {
	const fraction = (at - start) / size;

	return size > 0 && Number.isFinite(fraction) ? fraction : 0.5;
};

/** Where each peer's cursor and ring are drawn over a sequence, a gantt or a chart, in the layer. */
interface Laid {
	readonly cursors: ReadonlyArray<{
		readonly client: string;
		readonly x: number;
		readonly y: number;
		readonly person: string;
		readonly name: string;
		readonly color: string;
		readonly flipped: boolean;
	}>;
	readonly rings: ReadonlyArray<{
		readonly key: string;
		readonly name: string;
		readonly rect: Rect;
		readonly color: string;
	}>;
}

const NOTHING_LAID: Laid = { cursors: [], rings: [] };

/** Where the others are on a stage whose parts carry their targets, measured off the page. */
const layOut = (root: HTMLElement, layer: HTMLElement, seen: Seen): Laid => {
	const origin = layer.getBoundingClientRect();

	const placedAt = (target: Target, x: number, y: number) => {
		const element = elementOf(root, target);

		if (element === undefined) {
			return undefined;
		}

		const box = element.getBoundingClientRect();

		return { x: box.left - origin.left + x * box.width, y: box.top - origin.top + y * box.height };
	};

	const cursors = [...seen.pointers.values()].flatMap((pointer: PeerPointer) => {
		const person = personOf(seen, pointer.by);

		const at =
			pointer.over === undefined
				? undefined
				: placedAt(pointer.over.target, pointer.over.x, pointer.over.y);

		return person === undefined || at === undefined
			? []
			: [{ client: pointer.client, ...at, ...person, flipped: origin.width - at.x < NAME_ROOM }];
	});

	const rings = [...seen.selections.values()].flatMap((selection) => {
		const person = personOf(seen, selection.by);

		return person === undefined
			? []
			: selection.targets.flatMap((target) => {
					const element = elementOf(root, target);

					if (element === undefined) {
						return [];
					}

					const box = element.getBoundingClientRect();

					return [
						{
							key: `${selection.client}:${nameOfTarget(target)}`,
							name: nameOfTarget(target),
							rect: {
								x: box.left - origin.left,
								y: box.top - origin.top,
								width: box.width,
								height: box.height,
							},
							color: person.color,
						},
					];
				});
	});

	return { cursors, rings };
};

/**
 * The stage, as presence reads it: where the person points is sent from here (a sequence's, a gantt's
 * or a chart's over the part under it, at a fraction of its box; the canvas's own in canvas pixels,
 * from the canvas), and gone as the pointer leaves it. Over a stage whose parts carry their targets,
 * the others' cursors and selections are drawn in a layer of their own, measured off the page again
 * as the stage scrolls, and as what it draws changes under them: an edit that moves a bar or a row
 * moves the ring and the cursor on it with it.
 */
export function PresenceStage({
	family,
	children,
}: {
	readonly family: Family | undefined;
	readonly children: ReactNode;
}) {
	const seen = use(SeenContext);
	const { point } = useStageActs();
	const root = useRef<HTMLDivElement>(null);
	const layer = useRef<HTMLDivElement>(null);
	const [laid, setLaid] = useState<Laid>(NOTHING_LAID);
	const [scrolled, setScrolled] = useState(0);
	const drawsOwn = family === "canvas" || family === undefined;

	// What the stage draws, changed under the layer, while others are shown on it: measured again a
	// frame later, once it is laid out.
	const shown = seen.shown;

	useEffect(() => {
		const element = root.current;

		if (drawsOwn || !shown || element === null) {
			return undefined;
		}

		let frame = 0;

		const observer = new MutationObserver((records) => {
			if (records.every((record) => layer.current?.contains(record.target) === true)) {
				return;
			}

			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => setScrolled((was) => was + 1));
		});

		observer.observe(element, {
			subtree: true,
			childList: true,
			attributes: true,
			characterData: true,
		});

		return () => {
			observer.disconnect();
			cancelAnimationFrame(frame);
		};
	}, [drawsOwn, shown]);

	// The pointer, as the person moves it over the stage and off it.
	useEffect(() => {
		const element = root.current;

		if (element === null) {
			return undefined;
		}

		const moved = (event: PointerEvent) => {
			// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
			if (drawsOwn || !(event.target instanceof Element)) {
				return;
			}

			const found = targetAt(event.target);

			if (found === undefined) {
				point({ gone: true });

				return;
			}

			const box = found.box.getBoundingClientRect();

			const over = {
				target: found.target,
				x: fractionOf(event.clientX, box.left, box.width),
				y: fractionOf(event.clientY, box.top, box.height),
			};

			// A button held as it moves: a drag, of a row or a bar or the stage.
			point(event.buttons === 0 ? { over } : { over, dragging: true });
		};

		const left = () => point({ gone: true });
		const scroll = () => setScrolled((was) => was + 1);

		element.addEventListener("pointermove", moved);
		element.addEventListener("pointerleave", left);
		element.addEventListener("scroll", scroll, { capture: true, passive: true });

		return () => {
			element.removeEventListener("pointermove", moved);
			element.removeEventListener("pointerleave", left);
			element.removeEventListener("scroll", scroll, { capture: true });
		};
	}, [point, drawsOwn]);

	useLayoutEffect(() => {
		const element = root.current;
		const over = layer.current;

		setLaid(
			drawsOwn || !seen.shown || element === null || over === null
				? NOTHING_LAID
				: layOut(element, over, seen),
		);
	}, [seen, scrolled, drawsOwn]);

	return (
		<div ref={root} data-presence-stage="" className="absolute inset-0">
			{children}
			{drawsOwn ? null : (
				<div
					ref={layer}
					aria-hidden
					className="pointer-events-none absolute inset-0 z-[5] overflow-hidden"
				>
					{laid.rings.map((ring) => (
						<div
							key={ring.key}
							data-peer-ring={ring.name}
							className="absolute top-0 left-0 rounded-md"
							style={{
								transform: `translate(${ring.rect.x}px, ${ring.rect.y}px)`,
								width: ring.rect.width,
								height: ring.rect.height,
								boxShadow: `0 0 0 1.5px ${ring.color}`,
							}}
						/>
					))}
					{laid.cursors.map((cursor) => (
						<div
							key={cursor.client}
							data-peer-cursor={cursor.client}
							className="absolute top-0 left-0"
							style={{ transform: `translate(${cursor.x}px, ${cursor.y}px)`, transition: EASED }}
						>
							<Cursor
								person={cursor.person}
								name={cursor.name}
								color={cursor.color}
								flipped={cursor.flipped}
							/>
						</div>
					))}
				</div>
			)}
		</div>
	);
}

// ---------------------------------------------------------------------------------------------
// The notice line.
// ---------------------------------------------------------------------------------------------

/** How long a notice stays in view; it is said once, as it comes. */
const NOTICE_MS = 6000;

/** What the notice line shows and the live region says. */
export interface Notices {
	/** Shows why something done on the drawing didn't go, which the drawing has said already. */
	readonly notify: (words: string) => void;
	/** What the line shows now, if anything. */
	readonly shown: string | null;
	/** What the live region says: the last notice, or what a peer's edit did, in their whole name. */
	readonly said: string;
}

/**
 * The person's notices (spec §11.5, §4.7, §11.4): the working document's, in words naming whose
 * change came first; the room's ending under a change it never took; and why a drag or a drop on the
 * drawing went back, in the patch's words. Each is shown on one line under the stage for a while and
 * said once; what a peer's edit did is said too.
 */
export const useNotices = (diagram: DiagramRoom | undefined, seen: Seen): Notices => {
	const [shown, setShown] = useState<{ readonly words: string } | null>(null);
	// Counted, so the same words said twice (a second Undo) change the region and are said again.
	const [said, setSaid] = useState({ words: "", count: 0 });
	const seenNow = useRef(seen);

	useLayoutEffect(() => {
		seenNow.current = seen;
	});

	const say = useCallback((words: string) => {
		setSaid((was) => ({ words, count: was.count + 1 }));
	}, []);

	const show = useCallback(
		(words: string, aloud: boolean) => {
			setShown({ words });

			if (aloud) {
				say(words);
			}
		},
		[say],
	);

	useEffect(() => {
		if (diagram === undefined) {
			return undefined;
		}

		const stops = [
			diagram.working.notices((notice) => show(noticeWords(notice, seenNow.current), true)),
			diagram.onNotice((notice) => show(noticeWords(notice, seenNow.current), true)),
			diagram.onSaid(say),
			diagram.working.onStepped((side) =>
				say(side === "undo" ? "You undid an edit" : "You redid an edit"),
			),
		];

		return () => {
			for (const stop of stops) {
				stop();
			}
		};
	}, [diagram, show, say]);

	useEffect(() => {
		if (shown === null) {
			return undefined;
		}

		const timer = setTimeout(() => setShown((was) => (was === shown ? null : was)), NOTICE_MS);

		return () => clearTimeout(timer);
	}, [shown]);

	const notify = useCallback((words: string) => show(words, false), [show]);

	return {
		notify,
		shown: shown?.words ?? null,
		said: said.count % 2 === 0 ? said.words : `${said.words}\u00A0`,
	};
};

/**
 * The notice line, at the foot of the stage above the dock, on the dock's surface (14px), and the
 * polite live region that says each notice and each peer's edit.
 */
export function NoticeLine({
	notices,
	insets,
}: {
	readonly notices: Notices;
	readonly insets: Insets;
}) {
	return (
		<>
			<div aria-live="polite" aria-atomic className="sr-only">
				{notices.said}
			</div>
			{notices.shown === null ? null : (
				<div
					aria-hidden
					className="pointer-events-none absolute z-20 flex justify-center px-3"
					style={{ left: insets.left, right: insets.right, bottom: insets.bottom }}
				>
					<p
						data-notice=""
						className="max-w-[480px] rounded-[10px] border border-(--loopback-dock-edge,#ffffff1f) bg-(--loopback-dock,#26272deb) px-3 py-2 text-[14px] leading-5 text-kumo-default shadow-[0_8px_24px_#00000066]"
					>
						{notices.shown}
					</p>
				</div>
			)}
		</>
	);
}
