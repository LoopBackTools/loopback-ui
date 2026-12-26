import type { Change, DiagramPosition } from "@loopbacktools/client";
import {
	ConnectionMode,
	ReactFlow,
	ReactFlowProvider,
	useReactFlow,
	useViewportStore,
	ViewportPortal,
} from "@xyflow/react";
import type {
	Connection,
	EdgeChangeset,
	EdgeMouseHandler,
	FinalConnectionState,
	HandleType,
	NodeChangeset,
	NodeMouseHandler,
	OnMove,
	ReactFlowProps,
	SelectionChange,
	Viewport,
	XYPosition,
} from "@xyflow/react";
import { Predicate } from "effect";
import {
	use,
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useReducer,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type {
	FocusEvent,
	KeyboardEvent as ReactKeyboardEvent,
	PointerEvent as ReactPointerEvent,
	ReactNode,
	Ref,
	RefObject,
} from "react";
import { LOADING } from "../../sight.ts";
import { aloud, heard, SILENT } from "../aloud.ts";
import { editFailed } from "../failed.ts";
import { read } from "../mermaid.ts";
import { PinsProvider } from "../pins.tsx";
import type { PartPin } from "../pins.tsx";
import type { CanvasModel, Side } from "../model.ts";
import { groupId, newBoxId } from "../patch.ts";
import { layoutOf, movePositions, placesOf, sidesKey } from "../positions.ts";
import type { Joins } from "../positions.ts";
import { CanvasPresence, SeenContext, useStageActs, useWho } from "../presence.tsx";
import { READABLE } from "../readable.ts";
import type { Seen } from "../room.ts";
import { ZOOM_LEVELS } from "../rail.tsx";
import type { Tool, Zoom } from "../rail.tsx";
import { statementMap } from "../statements.ts";
import type { Part, StatementMap } from "../statements.ts";
import type { WorkingDocument } from "../working.ts";
import { ArrowView } from "./arrow.tsx";
import { BoxView, EndView, FrameView } from "./box.tsx";
import { PartEditor } from "./editor.tsx";
import {
	attributed,
	boxFields,
	boxSteps,
	deleteGroupSteps,
	framed,
	groupAt,
	HELD,
	patchSteps,
	marksOf,
	middleOf,
	newBox,
	NO_MARKS,
	plainArrow,
	runsIn,
	spoken,
} from "./edits.ts";
import type { Field, Made, Marks, Step, Values } from "./edits.ts";
import {
	absoluteOf,
	COVER,
	drawnLine,
	flowOf,
	handlesOf,
	idOfPart,
	positionsOf,
	SIDES,
} from "./flow.ts";
import type { ArrowEdge, CanvasNode, Flow as Drawn } from "./flow.ts";
import { directionOf, isTyping, partKey } from "./keys.ts";
import {
	boxNode,
	extentOf,
	groupNode,
	place,
	placesNothing,
	roomBeside,
	sizeOf,
} from "./layout.ts";
import { keptLaid, keptViews } from "./kept.ts";
import { OFFERED } from "./outlines.ts";
import type { Placed, Rect, Size } from "./layout.ts";
import { EditingContext } from "./toolbar.tsx";
import type { Editing, PartActions } from "./toolbar.tsx";

/** The room each part floating over the stage takes, in pixels, for the diagram to sit clear of. */
export interface Insets {
	readonly top: number;
	readonly right: number;
	readonly bottom: number;
	readonly left: number;
}

/** Whether two views are the same, to half a pixel, as React Flow may round one it is given. */
const sameView = (one: Viewport, other: Viewport): boolean =>
	Math.abs(one.x - other.x) < 0.5 &&
	Math.abs(one.y - other.y) < 0.5 &&
	Math.abs(one.zoom - other.zoom) < 0.001;

/**
 * The least a view zooms to: as far as Fit and the first view go, so that every box shows clear of
 * the floating parts however wide the diagram is laid out. The rail's levels stop at 50%.
 */
const LEAST = 0.1;
const MOST = 2;

/**
 * How Fit (⇧1) fits, and the first view opens (spec §7.1): the diagram centred in the room the card,
 * the dock, the rail and an open panel leave (`insets`), at 100% where it fits there, else fitted to
 * it, so every box shows clear of the floating parts; never above 100% (spec §7.9). React Flow's
 * `getViewportForBounds` centres in the whole stage, under the parts, so the room is reckoned here.
 * A stage that leaves no room (not laid out yet) has nothing to fit to: 100%, from the room's top left.
 */
export const fitted = (bounds: Rect, stage: Size, insets: Insets): Viewport => {
	const width = stage.width - insets.left - insets.right;
	const height = stage.height - insets.top - insets.bottom;

	if (width <= 0 || height <= 0) {
		return { x: insets.left - bounds.x, y: insets.top - bounds.y, zoom: 1 };
	}

	const zoom = Math.max(
		LEAST,
		Math.min(1, width / Math.max(bounds.width, 1), height / Math.max(bounds.height, 1)),
	);

	return {
		x: insets.left + (width - bounds.width * zoom) / 2 - bounds.x * zoom,
		y: insets.top + (height - bounds.height * zoom) / 2 - bounds.y * zoom,
		zoom,
	};
};

/** How much of the stage stays clear round a part that is brought into view, in screen pixels. */
const CLEAR = 16;

/** How far what begins at `from` and is `size` long goes to be between `low` and `high`, its start first. */
const intoRoom = (from: number, size: number, low: number, high: number): number =>
	from < low || size > high - low ? low - from : Math.min(0, high - from - size);

/**
 * The view moved by as little as brings `rect` into the room the floating parts leave, at the zoom it is
 * at, or undefined where it is there already. One larger than the room shows its top left.
 */
export const broughtIn = (
	rect: Rect,
	view: Viewport,
	stage: Size,
	insets: Insets,
): Viewport | undefined => {
	const x = intoRoom(
		rect.x * view.zoom + view.x,
		rect.width * view.zoom,
		insets.left + CLEAR,
		stage.width - insets.right - CLEAR,
	);

	const y = intoRoom(
		rect.y * view.zoom + view.y,
		rect.height * view.zoom,
		insets.top + CLEAR,
		stage.height - insets.bottom - CLEAR,
	);

	return stage.width === 0 || (x === 0 && y === 0)
		? undefined
		: { ...view, x: view.x + x, y: view.y + y };
};

/**
 * Where the first view opens. A diagram that fits the room at a readable zoom is fitted, as Fit fits
 * it; one that doesn't opens at the least that can be read (`READABLE`), its start in view: a chart laid
 * out sideways from its left, one laid out downwards from its top, centred the other way. Fit (⇧1) still
 * fits the whole of it, as far down as `LEAST`.
 */
export const firstView = (
	bounds: Rect,
	stage: Size,
	insets: Insets,
	direction: CanvasModel["direction"],
): Viewport => {
	const view = fitted(bounds, stage, insets);

	if (view.zoom >= READABLE || stage.width <= 0 || stage.height <= 0) {
		return view;
	}

	const zoom = READABLE;
	const width = stage.width - insets.left - insets.right;
	const height = stage.height - insets.top - insets.bottom;

	const across = (room: number, from: number, size: number) =>
		(room - size * zoom) / 2 - from * zoom;

	const sideways = direction === "LR" || direction === "RL";
	const wide = bounds.width * zoom > width;
	const tall = bounds.height * zoom > height;

	return {
		x: insets.left + (wide && sideways ? -bounds.x * zoom : across(width, bounds.x, bounds.width)),
		y:
			insets.top + (tall && !sideways ? -bounds.y * zoom : across(height, bounds.y, bounds.height)),
		zoom,
	};
};

/**
 * What a screen reader is told a box or an arrow takes: React Flow's own words offer Delete, which a
 * read-only canvas doesn't. While the person may edit, what each key does to it (spec §7.8).
 */
const SELECTS = "Press Enter or Space to select it.";

const READ_ONLY_WORDS = {
	"node.a11yDescription.default": SELECTS,
	"node.a11yDescription.keyboardDisabled": SELECTS,
	"edge.a11yDescription.default": SELECTS,
};

const EDITS_BOX =
	"Press Enter to edit it, the arrow keys to move it, Delete to delete it, or A to connect it to another box.";

const EDITING_WORDS = {
	"node.a11yDescription.default": EDITS_BOX,
	"node.a11yDescription.keyboardDisabled": EDITS_BOX,
	"edge.a11yDescription.default": "Press Enter to edit its label, or Delete to delete it.",
};

/** How near a dot a line being drawn snaps to it (design §2). */
const SNAP = 30;

/** How near one of its own dots a line must be let go to be drawn back to its own box. */
const ON_DOT = 8;

/** How near a line's end a press takes the end, to drag it to another dot (design §4). */
const RECONNECT = 14;

/** Adding to the selection: ⌘ or Ctrl, or Shift, as design tools have it. */
const ADDING = ["Meta", "Control", "Shift"];

/**
 * React Flow's settings for the canvas, by the tool in use, the pointer, and whether the person may
 * edit (spec §7.3, §7.9; the 2026-11-28 reading of React Flow 13). Always dark, whatever the system's
 * mode. Boxes and arrows are selected, ⌘ or Shift adding to what is; a selected arrow is drawn over
 * what it crosses. 50% to 200%. While the person may edit, Select drags a box or a frame from
 * anywhere on it, and an arrow is drawn from a grip outside a box (Select) or anywhere on it
 * (Connect) to anywhere on another box, never to itself and never by a click on a handle; read
 * only, nothing is dragged or joined. Nothing is deleted
 * by React Flow's own key. A tap never moves a box: a drag starts past 3px with a mouse or trackpad
 * and past 8px with a finger, and a pan past 1px and 8px. With Select and a fine pointer, a drag on
 * the empty stage selects what it frames and the middle button or Space pans, as two fingers
 * scrolling do; with Pan, or a finger, a drag pans and a pinch zooms. Adding a box and drawing a
 * group's frame take the drag on the empty stage for themselves.
 */
export const flowProps = (
	tool: Tool,
	coarse: boolean,
	editable = false,
): ReactFlowProps<CanvasNode, ArrowEdge> => {
	const drawing = editable && (tool === "box" || tool === "group");
	const panning = !drawing && (coarse || tool === "pan");

	return {
		forceColorMode: "dark",
		nodesDraggable: editable && tool === "select",
		nodesConnectable: editable && (tool === "select" || tool === "connect"),
		connectOnClick: false,
		connectionRadius: SNAP,
		isValidConnection: (connection) =>
			connection.targetHandle !== COVER &&
			(connection.source !== connection.target ||
				(connection.sourceHandle !== connection.targetHandle && connection.sourceHandle !== COVER)),
		edgesReconnectable: editable,
		reconnectRadius: RECONNECT,
		elementsSelectable: true,
		deleteKeyCode: null,
		multiSelectionKeyCode: ADDING,
		minZoom: LEAST,
		maxZoom: MOST,
		elevateEdgesOnSelect: false,
		zIndexMode: "manual",
		zoomOnDoubleClick: false,
		nodeDragThreshold: coarse ? 8 : 3,
		paneDragThreshold: coarse ? 8 : 1,
		panOnDrag: panning ? true : drawing ? false : [1],
		selectionOnDrag: !panning && !drawing,
		panOnScroll: !coarse,
		connectionMode: ConnectionMode.Loose,
		// React Flow's attribution link is hidden, as decided on 2026-12-01, without a Pro subscription.
		proOptions: { hideAttribution: true },
		ariaLabelConfig: editable ? EDITING_WORDS : READ_ONLY_WORDS,
	};
};

const NODE_TYPES = { box: BoxView, frame: FrameView, end: EndView };
const EDGE_TYPES = { arrow: ArrowView };

const COARSE = "(pointer: coarse)";

const coarseQuery = (): MediaQueryList | null =>
	typeof window === "undefined" || !Predicate.isFunction(window.matchMedia)
		? null
		: window.matchMedia(COARSE);

/** Whether the pointer is a finger: a phone's or a tablet's. Without a way to tell, a mouse. */
const useCoarse = (): boolean =>
	useSyncExternalStore(
		(changed) => {
			const query = coarseQuery();
			query?.addEventListener("change", changed);

			return () => query?.removeEventListener("change", changed);
		},
		() => coarseQuery()?.matches ?? false,
		() => false,
	);

/**
 * A diagram's source, its model and statement map, where each part of it is drawn, and what was
 * changed of it since the agent sent it.
 */
export interface Laid {
	readonly source: string;
	readonly model: CanvasModel;
	readonly map: StatementMap | undefined;
	readonly placed: Placed;
	readonly marks: Marks;
	/** What the layout block keeps beyond where each box is: box sizes, and each line's sides. */
	readonly layout: ReturnType<typeof layoutOf>;
}

/** A source's canvas model, or undefined for one Mermaid refuses or that is drawn otherwise. */
const canvasOf = async (source: string): Promise<CanvasModel | undefined> => {
	const answer = await read(source);

	return answer.ok && answer.value.family === "canvas" ? answer.value : undefined;
};

/**
 * What `source` draws, once Mermaid has read it and its boxes are placed, with what changed since
 * the agent sent `sent`: `undefined` until then. While a changed source is read and placed, the last
 * one stays, as does what a kept diagram drawn again (`keep`) last drew; one Mermaid refuses, or that
 * isn't a box-and-arrow diagram, leaves it. `onUnlaid` is told where there is no last one and none
 * will come.
 */
const useLaid = (
	source: string,
	sent: string | undefined,
	keep: string | undefined,
	onUnlaid: () => void,
): Laid | undefined => {
	const [laid, setLaid] = useState<Laid | undefined>(() =>
		keep === undefined ? undefined : keptLaid.get(keep),
	);

	const drew = useRef(laid !== undefined);

	useEffect(() => {
		let current = true;

		const run = async (): Promise<Laid | undefined> => {
			const model = await canvasOf(source);

			if (model === undefined) {
				return undefined;
			}

			const was = sent === undefined || sent === source ? model : await canvasOf(sent);

			const layout = layoutOf(source);

			const placed = await place(
				model,
				placesOf(source),
				layout.sizes,
				undefined,
				undefined,
				layout.sides,
			);

			// With nothing to draw the canvas would be blank, unless the person has just emptied it.
			if (!drew.current && placesNothing(placed)) {
				return undefined;
			}

			return {
				source,
				model,
				layout,
				// Whose each mark is, by the statements of what it marks.
				map:
					sent === undefined || sent === source
						? undefined
						: await statementMap(source, model.type),
				placed,
				marks: sent === undefined ? marksOf(undefined, model) : marksOf(was, model),
			};
		};

		run().then(
			(next) => {
				if (!current) {
					return;
				}

				if (next !== undefined) {
					drew.current = true;
					setLaid(next);

					if (keep !== undefined) {
						keptLaid.set(keep, next);
					}
				} else if (!drew.current) {
					onUnlaid();
				}
			},
			() => {
				// Mermaid or ELK didn't load. A drawing stays as it was, and the next change asks again; with
				// none, this view gives way to the source, until the ask is opened again.
				if (current && !drew.current) {
					onUnlaid();
				}
			},
		);

		return () => {
			current = false;
		};
	}, [source, sent, keep, onUnlaid]);

	return laid;
};

const UNMEASURED = { width: 0, height: 0 } as const;

/** What the canvas's rail and keys ask of it. */
export interface CanvasControls {
	/** A step in or out, back to 100%, or to fit. */
	readonly zoom: (to: Zoom) => void;
	/** As the first view opens: all of it where that can be read, else its start at the least that can. */
	readonly open: () => void;
	/** Moves the drawing by so many pixels of the screen, at the zoom it is. */
	readonly move: (right: number, down: number) => void;
	/** ⌘G: the selected boxes become a group named "Group". */
	readonly group: () => void;
	/** ⇧⌘G: the selected group is taken away, what it holds kept. */
	readonly ungroup: () => void;
	/** Esc: what the canvas is in the middle of is left (an editor, a frame, a connection); false where nothing was. */
	readonly escape: () => boolean;
}

export interface CanvasProps {
	/** The source to draw: the last one Mermaid took. */
	readonly source: string;
	readonly caption: string | undefined;
	/** Told where nothing is drawn and nothing will be, as when what lays it out didn't load. */
	readonly onUnlaid: () => void;
	/** Whether what is typed doesn't parse: this is its last good drawing, at half opacity. */
	readonly faded: boolean;
	readonly insets: Insets;
	readonly tool: Tool;
	readonly selected: ReadonlyArray<Part>;
	readonly onSelect: (parts: ReadonlyArray<Part>) => void;
	/** Hears the zoom as it changes, 1 for 100%. */
	readonly onZoomed: (zoom: number) => void;
	readonly controls: Ref<CanvasControls>;
	/** Takes the stage's element: where the diagram mode's keys work. */
	readonly stage: RefObject<HTMLDivElement | null>;
	/** Whether the canvas draws the dots itself: a phone's, whose stage has none of its own. */
	readonly dotted: boolean;
	/** The working document the person edits on the canvas: none while they can't change it. */
	readonly working?: WorkingEdits | undefined;
	/** Why they can't, as the greyed tools say it. */
	readonly locked?: string | undefined;
	/** The agent's source, which what was changed is drawn against. */
	readonly sent?: string | undefined;
	/**
	 * Who changed what of the working source, which each change is drawn in the colour of: the
	 * person's white, another person's tone, grey for no one present. Without it, every change is
	 * the person's.
	 */
	readonly authors?: Pick<WorkingDocument, "source" | "authors"> | undefined;
	/** Puts the person back on a tool: Select, once a box is added, a frame grouped or two boxes joined. */
	readonly onTool?: ((tool: Tool) => void) | undefined;
	/** Opens the composer for a note on a part; without it, the toolbars have no Comment. */
	readonly onComment?: ((part: Part) => void) | undefined;
	/** The notes' pins: a box's at its top right, an arrow's by its label (d1). */
	readonly pins?: ReadonlyArray<PartPin>;
	/** A pin pressed: its note shown. */
	readonly onPin?: (id: string) => void;
	/** Whether the editor opens as a sheet, a phone's, rather than a popover. */
	readonly phone?: boolean;
	/** The outline Add a box adds a box in, by its short name: the rail's choice, for a flowchart. */
	readonly outline?: string | undefined;
	/**
	 * What the person's view of the diagram is kept under while the page is open: a canvas drawn again
	 * under the same name, as a new turn of the thread draws it, opens where they left it, not at the
	 * first view. A diagram's own name, by its reader, thread, version and block.
	 */
	readonly keep?: string | undefined;
}

/** What the canvas edits: the working document's source, and its edits as steps of the one history. */
export interface WorkingEdits {
	readonly source: () => string;
	readonly edit: (edit: {
		readonly changes: ReadonlyArray<Change>;
		readonly says: string;
		readonly remake?: (source: string) => ReadonlyArray<Change> | null;
	}) => "applied" | "too-large";
	/** Hears each Undo or Redo of the person's that is applied. */
	readonly onStepped: (listener: () => void) => () => void;
}

/**
 * A box-and-arrow diagram on React Flow (spec §7.3): its boxes where the source puts them, else laid
 * out (`place`), its arrows between them, its groups framing theirs. The person selects boxes,
 * frames and arrows, and the source panel follows (`selected`, `onSelect`); they pan and zoom, and
 * the rail steps the zoom and fits (`controls`). It opens at 100%, centred in the room the floating
 * parts leave.
 *
 * While the person may change it (`working`), every move on it is an edit of the working source
 * through `patch`, one step of the one history: they add a box (Add a box, then a click), drag
 * boxes and frames, drop a box into a group or out of it, join two boxes (from a handle in Select,
 * from anywhere on a box with Connect, or by keys), group what a frame holds (Group) or what is
 * selected (⌘G), and edit a part's words (its toolbar's Edit, Enter, or a click with Text). What
 * they added and changed is drawn in their white, another person's in their tone (`authors`), and
 * each edit is said in a polite live region. A drag or drop the patch refuses goes back, and the
 * notice line says why. Where the person points is said to the room in canvas pixels, and the others'
 * cursors, selections and drags are drawn in the canvas's view (`CanvasPresence`).
 */
export function Canvas(props: CanvasProps) {
	return (
		<ReactFlowProvider>
			<PinsProvider pins={props.pins ?? NO_PINS} onPress={props.onPin}>
				<Flow {...props} />
			</PinsProvider>
		</ReactFlowProvider>
	);
}

const NO_PINS: ReadonlyArray<PartPin> = [];

/** The editor the canvas has open: on a part, or on a box or a group not made yet. */
type Open =
	| { readonly kind: "part"; readonly part: Part; readonly refused?: string }
	| {
			readonly kind: "new-box";
			readonly at: DiagramPosition;
			readonly group: string | undefined;
			readonly refused?: string;
	  }
	| {
			readonly kind: "new-group";
			readonly ids: ReadonlyArray<string>;
			readonly frame: Rect;
			readonly refused?: string;
	  };

/** A box added by a click: its size, centred on where the click was. */
const NEW_BOX = { width: 200, height: 64 } as const;

/** How far a pointer may move for its press to count as a click. */
const CLICK = 8;

const NO_MOVES: ReadonlyMap<string, XYPosition> = new Map();

/** Where boxes are being moved to, on the placing they were moved on. */
interface Moves {
	readonly on: Laid | undefined;
	readonly at: ReadonlyMap<string, XYPosition>;
	/** Where on the canvas the pointer has those it drags, whatever is placed under it meanwhile. */
	readonly dragged: ReadonlyMap<string, XYPosition>;
}

const STILL: Moves = { on: undefined, at: NO_MOVES, dragged: NO_MOVES };

/** `nodes`, those being moved at where they are being moved to. */
const movedNodes = (
	nodes: ReadonlyArray<CanvasNode>,
	moves: ReadonlyMap<string, XYPosition>,
): Array<CanvasNode> =>
	nodes.map((node) => {
		const at = moves.get(node.id);

		return at === undefined ? node : { ...node, position: at };
	});

/**
 * Where boxes are being moved to on what is placed now. A new placing has every box where the source
 * puts it, but for those the pointer still has: they stay under it, wherever their group is now.
 */
const movesOn = (
	held: Moves,
	laid: Laid | undefined,
	nodes: ReadonlyArray<CanvasNode>,
): ReadonlyMap<string, XYPosition> => {
	if (held.on === laid) {
		return held.at;
	}

	if (held.dragged.size === 0) {
		return NO_MOVES;
	}

	return new Map(
		nodes.flatMap((node): Array<readonly [string, XYPosition]> => {
			const at = held.dragged.get(node.id);

			if (at === undefined) {
				return [];
			}

			const from = absoluteOf(nodes, { ...node, position: { x: 0, y: 0 } });

			return [[node.id, { x: at.x - from.x, y: at.y - from.y }]];
		}),
	);
};

/** A box one of whose handles the person holds. */
interface Resizing {
	/** Its React Flow id. */
	readonly id: string;
	/** Where its group was drawn as they took hold: React Flow counts its place from there throughout. */
	readonly from: XYPosition;
	/** Where on the canvas they have it, whatever is placed under it meanwhile, once they moved it. */
	readonly rect: Rect | undefined;
}

/**
 * What the person has just done that the drawing shows at once (design §12), on the placing they did
 * it on, until the source with it in is read and placed: the lines they drew, the parts they deleted
 * (by React Flow id), and the boxes they resized, at their new size and place.
 */
interface Shown {
	readonly on: unknown;
	readonly drawn: ReadonlyArray<ArrowEdge>;
	readonly gone: ReadonlySet<string>;
	readonly sized: ReadonlyMap<string, Rect>;
}

const NOTHING_SHOWN: Shown = { on: undefined, drawn: [], gone: new Set(), sized: new Map() };

const NO_PEER_MOVES: ReadonlyMap<string, XYPosition> = new Map();

/**
 * How a part another person moves follows their pointer between its frames (design §13): over one
 * frame's interval at the room's rate, so it glides from frame to frame without stopping or lagging.
 */
const peerMove = (rate: number): string =>
	`transform ${Math.round(1000 / Math.max(rate, 1))}ms linear`;

/**
 * How far each box and group another person is moving is from where the source drawn puts it, by its
 * React Flow id: by their pointer's travel while they drag what they have selected, and, once they let
 * go, by where they left it while the source they let go on is still the one drawn. What a group holds
 * moves with it, so a part they have selected in a group they have selected too has no move of its own.
 */
const peerMoves = (seen: Seen, { source, model }: Laid): ReadonlyMap<string, XYPosition> => {
	const moves = new Map<string, XYPosition>();
	const parents = new Map(model.groups.map((group) => [group.id, group.parent]));
	const holders = new Map(model.boxes.map((box) => [box.id, box.group]));

	/** Whether `group`, or one it is in, is among `ids`. */
	const within = (group: string | undefined, ids: ReadonlySet<string>): boolean => {
		const passed = new Set<string>();

		for (let at = group; at !== undefined && !passed.has(at); at = parents.get(at)) {
			if (ids.has(at)) {
				return true;
			}

			passed.add(at);
		}

		return false;
	};

	for (const pointer of seen.pointers.values()) {
		const selection = seen.selections.get(pointer.client);

		const by =
			pointer.dragging &&
			pointer.from !== undefined &&
			pointer.x !== undefined &&
			pointer.y !== undefined
				? { x: pointer.x - pointer.from.x, y: pointer.y - pointer.from.y }
				: pointer.held?.on === source
					? pointer.held.by
					: undefined;

		if (selection === undefined || by === undefined) {
			continue;
		}

		const groups = new Set(
			selection.targets.flatMap((target) => (target.kind === "group" ? [target.id] : [])),
		);

		for (const target of selection.targets) {
			if (target.kind === "box" && !within(holders.get(target.id), groups)) {
				moves.set(boxNode(target.id), by);
			} else if (target.kind === "group" && !within(parents.get(target.id), groups)) {
				moves.set(groupNode(target.id), by);
			}
		}
	}

	return moves;
};

/**
 * How far the groups that hold `node` are drawn from where the source has them, as another person drags
 * them (`peers`). A group the person moves themselves (`moving`) is drawn where they have it.
 */
const carriedBy = (
	node: CanvasNode,
	nodes: ReadonlyArray<CanvasNode>,
	peers: ReadonlyMap<string, XYPosition>,
	moving: ReadonlyMap<string, XYPosition>,
): XYPosition => {
	const byId = new Map(nodes.map((each) => [each.id, each]));
	const passed = new Set([node.id]);
	const by = { x: 0, y: 0 };

	for (let at = node.parentId; at !== undefined && !passed.has(at); at = byId.get(at)?.parentId) {
		const peer = moving.has(at) ? undefined : peers.get(at);
		by.x += peer?.x ?? 0;
		by.y += peer?.y ?? 0;
		passed.add(at);
	}

	return by;
};

/** The words of an edit the room can't take whole. */
const TOO_LARGE = "That edit makes the diagram larger than a reply can hold.";

/** The words of an edit made while someone else's kept changing the source under it. */
const MOVING = "The diagram kept changing: try that again.";

/** A box's id, from its React Flow node's. */
const boxOf = (node: string): string | undefined =>
	node.startsWith("box:") ? node.slice("box:".length) : undefined;

/** What a line may join, from its React Flow node's id: a box's id or a group's (Mermaid joins both). */
const endOf = (node: string): string | undefined =>
	boxOf(node) ?? (node.startsWith("group:") ? node.slice("group:".length) : undefined);

/** The side a dot is on, by its handle's id, or undefined for the handle that covers a box. */
const sideOf = (handle: string | null | undefined): Side | undefined =>
	SIDES.find((side) => side === handle);

/** The side of `rect` whose middle is nearest `at`: the dot a line dropped on a box's body joins. */
const nearestSide = (rect: Rect, at: XYPosition): Side => {
	const middles: ReadonlyArray<readonly [Side, number, number]> = [
		["L", rect.x, rect.y + rect.height / 2],
		["R", rect.x + rect.width, rect.y + rect.height / 2],
		["T", rect.x + rect.width / 2, rect.y],
		["B", rect.x + rect.width / 2, rect.y + rect.height],
	];

	let best: readonly [Side, number] = ["L", Number.POSITIVE_INFINITY];

	for (const [side, x, y] of middles) {
		const distance = Math.hypot(x - at.x, y - at.y);

		if (distance < best[1]) {
			best = [side, distance];
		}
	}

	return best[0];
};

/** Where a pointer or a finger let go, on the page. */
const releasedAt = (event: MouseEvent | TouchEvent): { x: number; y: number } | undefined => {
	if ("changedTouches" in event) {
		const touch = event.changedTouches[0];

		return touch === undefined ? undefined : { x: touch.clientX, y: touch.clientY };
	}

	return { x: event.clientX, y: event.clientY };
};

/** The sides two boxes face each other by: across their gap, the wider one where there are two. */
const facing = (from: Rect, to: Rect): { readonly from: Side; readonly to: Side } => {
	const a = middleOf(from);
	const b = middleOf(to);

	return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)
		? b.x >= a.x
			? { from: "R", to: "L" }
			: { from: "L", to: "R" }
		: b.y >= a.y
			? { from: "B", to: "T" }
			: { from: "T", to: "B" };
};

/** The box nearest `from` the way an arrow key points, for moving between boxes while connecting. */
const nearest = (
	placed: Placed,
	from: string,
	way: { readonly x: number; readonly y: number },
): string | undefined => {
	const start = placed.boxes.get(from);

	if (start === undefined) {
		return undefined;
	}

	const here = middleOf(start);
	let found: { readonly id: string; readonly score: number } | undefined;

	for (const [id, rect] of placed.boxes) {
		const there = middleOf(rect);
		const along = (there.x - here.x) * way.x + (there.y - here.y) * way.y;
		const across = Math.abs((there.x - here.x) * way.y) + Math.abs((there.y - here.y) * way.x);

		if (id !== from && along > 0) {
			const score = along + 2 * across;

			if (found === undefined || score < found.score) {
				found = { id, score };
			}
		}
	}

	return found?.id;
};

/** A node's element on the canvas, by its React Flow id. */
const nodeElement = (root: HTMLElement | null, id: string): HTMLElement | undefined =>
	[...(root?.querySelectorAll<HTMLElement>(".react-flow__node") ?? [])].find(
		(element) => element.dataset.id === id,
	);

/** Whether a press is on the empty stage: on the pane, and on no box, frame or arrow. */
const onEmpty = (event: ReactPointerEvent<HTMLDivElement>): boolean =>
	// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
	event.target instanceof Element &&
	event.target.closest(".react-flow__pane") !== null &&
	event.target.closest(".react-flow__node, .react-flow__edge") === null;

/** Where a popover is in the canvas's stack: over the labels, which are over every arrow and box. */
const OVER_EVERYTHING = 1003;

/** What is drawn at a part not made yet, a box's outline or a group's frame, and its editor under it. */
function Draft({
	rect,
	outlined = true,
	children,
}: {
	readonly rect: Rect;
	/** Whether the part is drawn here, not made yet: a dashed outline. A part made has its own. */
	readonly outlined?: boolean;
	readonly children?: ReactNode;
}) {
	const zoom = useViewportStore((state) => state.transform[2]);

	return (
		<div
			className={`pointer-events-none absolute ${
				outlined ? "rounded-xl border-[1.5px] border-dashed border-[#F5F5F5]" : ""
			}`}
			style={{
				transform: `translate(${rect.x}px, ${rect.y}px)`,
				width: rect.width,
				height: rect.height,
				// Over every box, arrow and label, a selected one too (React Flow lifts it to 1000).
				zIndex: OVER_EVERYTHING,
			}}
		>
			{children === undefined ? null : (
				<div
					className="pointer-events-auto absolute top-full left-0 pt-4"
					style={{ transform: `scale(${1 / zoom})`, transformOrigin: "top left" }}
				>
					{children}
				</div>
			)}
		</div>
	);
}

function Flow({
	source,
	caption,
	faded,
	onUnlaid,
	insets,
	tool,
	selected,
	onSelect,
	onZoomed,
	controls,
	stage: stageRef,
	dotted,
	working,
	locked = HELD,
	sent,
	authors,
	onTool,
	onComment,
	phone = false,
	keep,
	outline,
}: CanvasProps) {
	const laid = useLaid(source, sent, keep, onUnlaid);
	const who = useWho();
	const acts = useStageActs();
	const coarse = useCoarse();
	const flow = useReactFlow<CanvasNode, ArrowEdge>();
	const [stage, setStage] = useState<Size>(UNMEASURED);
	const editable = working !== undefined && !faded;

	// Where a kept diagram drawn again opens: where the person left it.
	const [first, setFirst] = useState<Viewport | undefined>(() =>
		keep === undefined ? undefined : keptViews.get(keep),
	);

	// What Fit and the edits read when they are made: the room left now, what is drawn, the stage's
	// size, and the document edited.
	const insetsNow = useRef(insets);
	const laidNow = useRef(laid);
	const stageNow = useRef(stage);
	const workingNow = useRef(editable ? working : undefined);
	// Why there is no document to edit, where there is none.
	const lockedNow = useRef(locked);
	const root = useRef<HTMLDivElement | null>(null);

	useLayoutEffect(() => {
		insetsNow.current = insets;
		laidNow.current = laid;
		stageNow.current = stage;
		workingNow.current = editable ? working : undefined;
		lockedNow.current = locked;
	}, [insets, laid, stage, editable, working, locked]);

	const measured = useCallback(
		(element: HTMLDivElement | null) => {
			stageRef.current = element;
			root.current = element;

			if (element === null) {
				return undefined;
			}

			const measure = () => {
				const next = { width: element.clientWidth, height: element.clientHeight };
				setStage((was) => (was.width === next.width && was.height === next.height ? was : next));
			};

			measure();
			const observer = new ResizeObserver(measure);
			observer.observe(element);

			return () => {
				observer.disconnect();
				stageRef.current = null;
				root.current = null;
			};
		},
		[stageRef],
	);

	// The first view, once the diagram is first placed, in the room the stage has then.
	useLayoutEffect(() => {
		if (first === undefined && laid !== undefined) {
			setFirst(firstView(extentOf(laid.placed), stage, insetsNow.current, laid.model.direction));
		}
	}, [first, laid, stage]);

	// React Flow tells `onMove` of moves only, never of the view it opens at: the rail hears it here
	// (it read 100% while the view was at 40%).
	useEffect(() => {
		if (first !== undefined) {
			onZoomed(first.zoom);
		}
	}, [first, onZoomed]);

	/**
	 * Fits everything drawn, the frames and the starts and ends with the boxes (`fitted`), at once:
	 * `fitView` waits for the next frame and for every node's measure.
	 */
	const fit = useCallback(() => {
		const drawnLaid = laidNow.current;

		if (drawnLaid === undefined) {
			return;
		}

		void flow.setViewport(fitted(extentOf(drawnLaid.placed), stageNow.current, insetsNow.current));
	}, [flow]);

	// ---------------------------------------------------------------------------------------------
	// What is drawn: the diagram as placed, boxes being moved where they are being moved to.
	// ---------------------------------------------------------------------------------------------

	const arrowsFrom = !editable
		? undefined
		: tool === "connect"
			? "anywhere"
			: tool === "select"
				? "dots"
				: undefined;

	// Each mark in the colour of who made the last change to what it marks.
	const marks = useMemo(
		() =>
			laid === undefined
				? NO_MARKS
				: attributed(
						laid.marks,
						laid.model,
						laid.map,
						authors === undefined ? [] : runsIn(authors.authors(), authors.source(), laid.source),
						who,
					),
		[laid, authors, who],
	);

	const base = useMemo(
		() =>
			laid === undefined
				? undefined
				: flowOf(laid.model, laid.placed, selected, { marks, sides: laid.layout.sides }),
		[laid, selected, marks],
	);

	const baseNow = useRef(base);

	useLayoutEffect(() => {
		baseNow.current = base;
	}, [base]);

	// The box or frame the pointer drags, with every other that goes along: the room hears the pointer
	// as dragging meanwhile.
	const dragging = useRef<
		{ readonly grabbed: string; readonly ids: ReadonlySet<string> } | undefined
	>(undefined);

	// Where boxes and frames are being dragged or moved by keys, until the source places them there.
	const [held, setHeld] = useState<Moves>(STILL);
	const heldNow = useRef(held);
	const moving = useMemo(() => movesOn(held, laid, base?.nodes ?? []), [held, laid, base]);

	/** Where boxes are being moved to now, on what is placed now. */
	const movingNow = useCallback(
		(): ReadonlyMap<string, XYPosition> =>
			movesOn(heldNow.current, laidNow.current, baseNow.current?.nodes ?? []),
		[],
	);

	const moveTo = useCallback((next: ReadonlyMap<string, XYPosition>) => {
		const ids = dragging.current?.ids;
		const nodes = movedNodes(baseNow.current?.nodes ?? [], next);

		heldNow.current = {
			on: laidNow.current,
			at: next,
			dragged: new Map(
				nodes.flatMap((node) =>
					ids?.has(node.id) === true && next.has(node.id)
						? [[node.id, absoluteOf(nodes, node)] as const]
						: [],
				),
			),
		};

		setHeld(heldNow.current);
	}, []);

	// Boxes and groups another person is dragging, where their drag has them, and where they let go until
	// their edit places them there: the parts themselves move, as they would under the person's own hand.
	const seen = use(SeenContext);

	const peers = useMemo(
		() => (laid === undefined ? NO_PEER_MOVES : peerMoves(seen, laid)),
		[seen, laid],
	);

	const [instantState, setInstant] = useState<Shown>(NOTHING_SHOWN);
	const instant = instantState.on === laid ? instantState : NOTHING_SHOWN;

	// The box the person is resizing: as with a drag, what they hold stays under their hand on every new
	// placing.
	const [resizing, setResizing] = useState<Resizing | undefined>();
	const resizingNow = useRef(resizing);

	const holdSize = useCallback((next: Resizing | undefined) => {
		resizingNow.current = next;
		setResizing(next);
	}, []);

	// With the drawing gone altogether there is nothing left to resize. This comes before its handles say
	// that they are.
	useLayoutEffect(
		() => () => {
			resizingNow.current = undefined;
		},
		[],
	);

	/** Shows what the person just did at once, on what is placed now, with what was shown already. */
	const show = useCallback(
		(what: {
			readonly drawn?: ReadonlyArray<ArrowEdge>;
			readonly gone?: Iterable<string>;
			readonly sized?: ReadonlyMap<string, Rect>;
		}) => {
			setInstant((was) => {
				const now = was.on === laidNow.current ? was : { ...NOTHING_SHOWN, on: laidNow.current };

				return {
					on: now.on,
					drawn: [...now.drawn, ...(what.drawn ?? [])],
					gone: new Set([...now.gone, ...(what.gone ?? [])]),
					sized: new Map([...now.sized, ...(what.sized ?? [])]),
				};
			});
		},
		[],
	);

	/** Stops showing what an edit the patch refused would have done. */
	const unshow = useCallback(() => setInstant(NOTHING_SHOWN), []);

	// What the person did is shown until the source is drawn with it in. Undone before that, the source is
	// what the drawing has already, and none comes: it is shown no longer, or a box would stay where, or
	// as, nobody has it.
	useEffect(
		() =>
			working?.onStepped(() => {
				if (working.source() !== laidNow.current?.source) {
					return;
				}

				unshow();

				// What is being dragged stays under the pointer. A move taken back isn't written again with it.
				const ids = dragging.current?.ids;
				moveTo(
					ids === undefined ? NO_MOVES : new Map([...movingNow()].filter(([id]) => ids.has(id))),
				);
			}),
		[working, unshow, moveTo, movingNow],
	);

	const drawn = useMemo((): Drawn | undefined => {
		if (
			base === undefined ||
			(moving.size === 0 &&
				peers.size === 0 &&
				resizing?.rect === undefined &&
				instant.drawn.length === 0 &&
				instant.gone.size === 0 &&
				instant.sized.size === 0)
		) {
			return base;
		}

		const byId = new Map(base.nodes.map((node) => [node.id, node]));
		const gliding = new Set<string>();

		return {
			...base,
			edges: [
				...base.edges.filter(
					(edge) =>
						!instant.gone.has(edge.id) &&
						!instant.gone.has(edge.source) &&
						!instant.gone.has(edge.target),
				),
				...instant.drawn,
			],
			nodes: base.nodes.flatMap((node): Array<CanvasNode> => {
				if (instant.gone.has(node.id)) {
					return [];
				}

				const sized =
					(resizing?.id === node.id ? resizing.rect : undefined) ?? instant.sized.get(node.id);

				if (sized !== undefined) {
					// The rect is on the canvas; React Flow places a node in its group relative to the group,
					// wherever someone else has that.
					const parent = node.parentId === undefined ? undefined : byId.get(node.parentId);
					const offset = parent === undefined ? { x: 0, y: 0 } : absoluteOf(base.nodes, parent);
					const by = carriedBy(node, base.nodes, peers, moving);

					return [
						{
							...node,
							position: { x: sized.x - offset.x - by.x, y: sized.y - offset.y - by.y },
							width: sized.width,
							height: sized.height,
							measured: { width: sized.width, height: sized.height },
							handles: handlesOf(sized.width, sized.height),
						},
					];
				}

				const at = moving.get(node.id);

				if (at !== undefined) {
					// Where the person has it, whatever the group it is in does under someone else's hand.
					const by = carriedBy(node, base.nodes, peers, moving);

					return [{ ...node, position: { x: at.x - by.x, y: at.y - by.y } }];
				}

				const by = peers.get(node.id);

				// What a group holds is placed by it, so it moves with it, and glides as it does. A group
				// comes before what it holds.
				if (by === undefined && (node.parentId === undefined || !gliding.has(node.parentId))) {
					return [node];
				}

				gliding.add(node.id);

				return [
					{
						...node,
						position: { x: node.position.x + (by?.x ?? 0), y: node.position.y + (by?.y ?? 0) },
						style: { ...node.style, transition: peerMove(seen.rate) },
					},
				];
			}),
		};
	}, [base, moving, peers, resizing, instant, seen.rate]);

	// What is selected as React Flow last said it, by its ids: a click selects a node and clears
	// the edges at once, in two calls before the next draw.
	const chosen = useRef<ReadonlySet<string>>(new Set());
	const peersNow = useRef(peers);

	useLayoutEffect(() => {
		chosen.current = new Set(selected.flatMap((part) => idOfPart(part) ?? []));
		peersNow.current = peers;
	}, [selected, peers]);

	/** The nodes as they are drawn this moment, boxes being moved where they are being moved to. */
	const nodesNow = useCallback(
		(): Array<CanvasNode> => movedNodes(baseNow.current?.nodes ?? [], movingNow()),
		[movingNow],
	);

	/** Every box's top left on the canvas this moment, in whole pixels, as a positions line has it. */
	const positionsNow = useCallback(
		(): Map<string, DiagramPosition> =>
			new Map(
				[...positionsOf(nodesNow())].map(([id, at]) => [
					id,
					{ x: Math.round(at.x), y: Math.round(at.y) },
				]),
			),
		[nodesNow],
	);

	// ---------------------------------------------------------------------------------------------
	// Edits: each move a step of the history, said in the live region.
	// ---------------------------------------------------------------------------------------------

	const [said, setSaid] = useReducer(aloud, SILENT);

	/**
	 * Makes a move's steps on the working source as it is, and adds them to it as one edit: again on
	 * the newer source where someone else's edit came while they were made. A refusal is said.
	 */
	const run = useCallback(
		async (
			steps: ReadonlyArray<Step>,
			options: {
				readonly drawn?: ReadonlyMap<string, DiagramPosition>;
				readonly remake?: (source: string) => ReadonlyArray<Change> | null;
			} = {},
		): Promise<Made> => {
			const document = workingNow.current;

			if (document === undefined) {
				return { refused: lockedNow.current };
			}

			const at = options.drawn ?? positionsNow();

			for (let tries = 0; tries < 3; tries += 1) {
				const before = document.source();
				let made: Made;

				try {
					made = await patchSteps(before, steps, at);
				} catch (error) {
					made = { refused: editFailed(error) };
				}

				if (document.source() !== before) {
					continue;
				}

				if ("refused" in made) {
					setSaid(made.refused);

					return made;
				}

				if (made.changes.length === 0) {
					return made;
				}

				const answer = document.edit(
					options.remake === undefined
						? { changes: made.changes, says: made.says }
						: { changes: made.changes, says: made.says, remake: options.remake },
				);

				if (answer === "too-large") {
					setSaid(TOO_LARGE);

					return { refused: TOO_LARGE };
				}

				setSaid(spoken(made.says));

				return made;
			}

			setSaid(MOVING);

			return { refused: MOVING };
		},
		[positionsNow],
	);

	/**
	 * Writes where the moved boxes went (spec §4.6), from where they are drawn now: the boxes whose
	 * place changed, a frame's every box with it. One box dropped on a group's frame goes into the
	 * group, and one dragged off its group's frame comes out of it, in the same step.
	 */
	const settle = useCallback(
		async (dragged: ReadonlyArray<string>) => {
			const now = laidNow.current;

			if (now === undefined) {
				return;
			}

			const at = positionsNow();

			const moved = new Map(
				[...at].filter(([id, where]) => {
					const was = now.placed.boxes.get(id);

					return (
						was !== undefined && (Math.round(was.x) !== where.x || Math.round(was.y) !== where.y)
					);
				}),
			);

			if (moved.size === 0) {
				moveTo(NO_MOVES);

				return;
			}

			const steps: Array<Step> = [];
			const [only] = dragged;
			const id = dragged.length === 1 && only !== undefined ? boxOf(only) : undefined;
			const box = id === undefined ? undefined : now.model.boxes.find((each) => each.id === id);
			const where = id === undefined ? undefined : at.get(id);
			const size = id === undefined ? undefined : now.placed.boxes.get(id);

			if (box !== undefined && where !== undefined && size !== undefined) {
				const into = groupAt(now.model, now.placed, middleOf({ ...size, ...where }));

				if (into !== box.group) {
					steps.push(({ model }) =>
						into === undefined
							? { kind: "regroup", model, id: box.id }
							: { kind: "regroup", model, id: box.id, group: into },
					);
				}
			}

			// Each line of a moved box keeps the dots it is drawn on now (design §3): the layout block keeps
			// them, so nothing flips once the box is dropped.
			const sides = new Map<string, Joins>();

			for (const edge of baseNow.current?.edges ?? []) {
				const part = edge.data?.part;
				const from = sideOf(edge.sourceHandle);
				const to = sideOf(edge.targetHandle);

				const touches = [edge.source, edge.target].some((node) => {
					const id = endOf(node);

					return id !== undefined && moved.has(id);
				});

				if (
					touches &&
					part !== undefined &&
					part.kind === "arrow" &&
					from !== undefined &&
					to !== undefined
				) {
					sides.set(sidesKey(part), { from, to });
				}
			}

			steps.push(({ model }) => ({ kind: "move-boxes", model, moved, sides }));

			// A move alone is made again on a newer source where someone else's edit to its lines came first.
			const remake = (newer: string) => [...movePositions(newer, moved, at)];

			const made = await run(
				steps,
				steps.length === 1 && sides.size === 0 ? { drawn: at, remake } : { drawn: at },
			);

			if ("refused" in made) {
				// The box goes back, and the notice line says why, in the patch's words.
				acts.notify(made.refused);
			}

			if ("refused" in made || made.changes.length === 0) {
				moveTo(NO_MOVES);
			}
		},
		[positionsNow, run, moveTo, acts],
	);

	// ---------------------------------------------------------------------------------------------
	// The editor, the toolbars' actions, and joining two boxes.
	// ---------------------------------------------------------------------------------------------

	const [open, setOpen] = useState<Open | undefined>(undefined);
	const [focused, setFocused] = useState<string | undefined>(undefined);
	/** The arrow the keyboard is on, by its React Flow id: its label is drawn apart from its line. */
	const [ringed, setRinged] = useState<string | undefined>(undefined);

	// The box an arrow is being joined from by keys: read at each key, whatever has been drawn since.
	const [linking, setLinkingState] = useState<string | undefined>(undefined);
	const linkingNow = useRef<string | undefined>(undefined);

	const setLinking = useCallback((from: string | undefined) => {
		linkingNow.current = from;
		setLinkingState(from);
	}, []);

	/** Closes the editor, giving the keyboard back to the part it was open on. */
	const close = useCallback(() => {
		setOpen((was) => {
			if (was?.kind === "part") {
				const id = idOfPart(was.part);

				queueMicrotask(() => {
					if (id !== undefined) {
						nodeElement(root.current, id)?.focus();
					}
				});
			}

			return undefined;
		});
	}, []);

	/** Saves what an open editor holds: one step of the history, or its refusal said in it. */
	const save = useCallback(
		async (values: Values) => {
			const now = laidNow.current;
			const editing = open;

			if (now === undefined || editing === undefined) {
				return;
			}

			let steps: Array<Step> = [];
			let picked: (() => Part | undefined) | undefined;

			if (editing.kind === "new-box") {
				const name = (values.name ?? "").trim();
				let made: string | undefined;

				steps = [
					({ source: text, model }) => {
						made = newBoxId(text, model, name);

						return {
							kind: "add-box",
							model,
							box: newBox(
								model,
								{ name, second: values.second?.trim() },
								editing.group,
								OFFERED.find((each) => each.id === outline),
							),
							at: editing.at,
						};
					},
				];
				picked = () => (made === undefined ? undefined : { kind: "box", id: made });
			} else if (editing.kind === "new-group") {
				const name = (values.name ?? "").trim();
				let made: string | undefined;

				steps = [
					({ source: text, model }) => {
						const parent = model.boxes.find((each) => each.id === editing.ids[0])?.group;
						made = groupId(model.type, model, text, name, parent);

						return { kind: "group", model, ids: editing.ids, name };
					},
				];
				picked = () => (made === undefined ? undefined : { kind: "group", id: made });
			} else {
				const { part } = editing;

				if (part.kind === "box") {
					const box = now.model.boxes.find((each) => each.id === part.id);
					steps = box === undefined ? [] : boxSteps(part.id, box, values);
				} else if (part.kind === "group") {
					const group = now.model.groups.find((each) => each.id === part.id);
					const name = (values.name ?? "").trim();

					steps =
						group === undefined || name === group.name
							? []
							: [({ model }) => ({ kind: "rename-group", model, id: part.id, name })];
				} else if (part.kind === "arrow") {
					const arrow = now.model.arrows.find(
						(each) => each.from === part.from && each.to === part.to && each.nth === part.nth,
					);

					const label = (values.label ?? "").trim();
					const ref = { from: part.from, to: part.to, nth: part.nth };

					steps =
						arrow === undefined || label === (arrow.label ?? "")
							? []
							: [
									({ model }) =>
										label === ""
											? { kind: "relabel-arrow", model, arrow: ref }
											: { kind: "relabel-arrow", model, arrow: ref, label },
								];
				}
			}

			if (steps.length === 0) {
				close();

				return;
			}

			const made = await run(steps);

			if ("refused" in made) {
				setOpen({ ...editing, refused: made.refused });

				return;
			}

			if (editing.kind === "part") {
				close();

				return;
			}

			setOpen(undefined);
			const next = picked?.();

			if (next !== undefined) {
				onSelect([next]);
			}

			onTool?.("select");
		},
		[open, run, close, onSelect, onTool, outline],
	);

	/**
	 * Joins two parts, boxes or groups, with the type's plain line, on the dots given, or for a side
	 * not given (by keys), the one facing the other part. The line shows at once (design §12) and the
	 * layout block keeps its dots (design §3).
	 */
	const join = useCallback(
		async (
			from: string,
			to: string,
			given: { readonly from?: Side | undefined; readonly to?: Side | undefined } = {},
		) => {
			const now = laidNow.current;
			const rectOf = (id: string) => now?.placed.boxes.get(id) ?? now?.placed.groups.get(id);
			const a = rectOf(from);
			const b = rectOf(to);

			if (now === undefined || a === undefined || b === undefined) {
				return;
			}

			const faced = facing(a, b);
			const joins: Joins = { from: given.from ?? faced.from, to: given.to ?? faced.to };
			const nodeOf = (id: string) => (now.placed.boxes.has(id) ? boxNode(id) : groupNode(id));

			show({ drawn: [drawnLine(nodeOf(from), nodeOf(to), joins)] });

			const made = await run([
				({ model }) => ({
					kind: "connect",
					model,
					arrow: plainArrow(model.type, from, to, joins),
					sides: joins,
				}),
			]);

			if ("refused" in made) {
				unshow();
			}
		},
		[run, show, unshow],
	);

	/**
	 * Deletes every part named, as one step of the history (design §11): the lines first, the later of
	 * two between one pair first so the earlier keeps its place, then the groups, then the boxes. All
	 * of it goes from the drawing at once.
	 */
	const removeAll = useCallback(
		(parts: ReadonlyArray<Part>) => {
			const now = laidNow.current;

			if (now === undefined || parts.length === 0) {
				return;
			}

			const arrows = parts
				.flatMap((part) => (part.kind === "arrow" ? [part] : []))
				.toSorted((a, b) => b.nth - a.nth);

			const groups = parts.flatMap((part) => (part.kind === "group" ? [part.id] : []));
			const boxes = parts.flatMap((part) => (part.kind === "box" ? [part.id] : []));

			const steps: Array<Step> = [
				...arrows.map((arrow): Step => ({ model }) => ({
					kind: "delete-arrow",
					model,
					arrow: { from: arrow.from, to: arrow.to, nth: arrow.nth },
				})),
				...groups.flatMap((id) => deleteGroupSteps(now.model, id)),
				...boxes.map((id): Step => ({ model }) => ({ kind: "delete-box", model, id })),
			];

			show({ gone: parts.flatMap((part) => idOfPart(part) ?? []) });

			void run(steps).then((done) => {
				if ("refused" in done) {
					unshow();
				} else {
					onSelect([]);
				}
			});
		},
		[run, show, unshow, onSelect],
	);

	/** What Delete deletes from a part: everything selected, where the part is among it, else the part. */
	const deleting = useCallback(
		(part: Part): ReadonlyArray<Part> => {
			const key = idOfPart(part);

			return selected.some((each) => idOfPart(each) === key) ? selected : [part];
		},
		[selected],
	);

	/** Ends the resizing, where one is still on: the box goes where the person has it, at its size. */
	const letGoSize = useCallback(() => {
		const held = resizingNow.current;

		if (held === undefined) {
			return;
		}

		holdSize(undefined);

		if (baseNow.current?.nodes.every((node) => node.id !== held.id) === true) {
			const words = "The box you were resizing was removed.";
			setSaid(words);
			acts.notify(words);

			return;
		}

		const { rect } = held;
		const id = boxOf(held.id);

		// A handle pressed and let go where it was changes nothing.
		if (rect === undefined || id === undefined) {
			return;
		}

		show({ sized: new Map([[held.id, rect]]) });

		void run([
			({ model }) => ({
				kind: "resize-box",
				model,
				id,
				at: { x: rect.x, y: rect.y },
				size: { width: rect.width, height: rect.height },
			}),
		]).then((made) => {
			if ("refused" in made) {
				unshow();
				acts.notify(made.refused);
			}
		});
	}, [holdSize, show, unshow, run, acts]);

	// A copy just made, until it is drawn, and the box it is of.
	const copied = useRef<{ readonly id: string; readonly of: string } | undefined>(undefined);

	// One undone before it was drawn isn't waited for: a Redo much later would move the view to it.
	useEffect(
		() =>
			working?.onStepped(() => {
				copied.current = undefined;
			}),
		[working],
	);

	// It is brought into view, as it can stand a screen away zoomed in, and takes the keyboard from its box.
	useEffect(() => {
		const copy = copied.current;
		const rect = copy === undefined ? undefined : laid?.placed.boxes.get(copy.id);

		if (copy === undefined || rect === undefined) {
			return undefined;
		}

		// React Flow has it on the page by the next frame.
		const frame = requestAnimationFrame(() => {
			copied.current = undefined;
			const to = broughtIn(rect, flow.getViewport(), stageNow.current, insetsNow.current);

			if (to !== undefined) {
				void flow.setViewport(to);
			}

			const from = nodeElement(root.current, boxNode(copy.of));

			if (from?.contains(document.activeElement) === true) {
				nodeElement(root.current, boxNode(copy.id))?.focus({ preventScroll: true });
			}
		});

		return () => cancelAnimationFrame(frame);
	}, [laid, flow]);

	const actions = useMemo((): PartActions | undefined => {
		if (!editable) {
			return undefined;
		}

		return {
			edit: (part) => setOpen({ kind: "part", part }),
			duplicate: (part) => {
				if (part.kind !== "box") {
					return;
				}

				let made: string | undefined;
				const drawnAt = positionsNow();

				void run([
					({ source: text, model }) => {
						const box = model.boxes.find((each) => each.id === part.id);
						made = box === undefined ? undefined : newBoxId(text, model, box.name);
						copied.current = made === undefined ? undefined : { id: made, of: part.id };

						// By the source, which may hold a copy that isn't drawn yet, else by what is drawn.
						const places = placesOf(text);
						const { sizes } = layoutOf(text);

						const rects = new Map(
							model.boxes.flatMap((each) => {
								const at = places.get(each.id) ?? drawnAt.get(each.id);

								return at === undefined
									? []
									: [
											[
												each.id,
												{ ...at, ...sizeOf(model.type, each, sizes.get(each.id)) },
											] as const,
										];
							}),
						);

						const at = roomBeside(model, rects, laidNow.current?.placed.ends ?? [], part.id);

						return at === undefined
							? { kind: "duplicate-box", model, id: part.id }
							: { kind: "duplicate-box", model, id: part.id, at };
					},
				]).then((done) => {
					if ("refused" in done) {
						copied.current = undefined;
					} else if (made !== undefined) {
						onSelect([{ kind: "box", id: made }]);
					}
				});
			},
			ungroup: (part) => {
				if (part.kind === "group") {
					void run([({ model }) => ({ kind: "ungroup", model, id: part.id })]).then((done) => {
						if (!("refused" in done)) {
							onSelect([]);
						}
					});
				}
			},
			remove: (part) => removeAll(deleting(part)),
			resizeStart: (part) => {
				const id = idOfPart(part);
				const nodes = baseNow.current?.nodes ?? [];
				const node = nodes.find((each) => each.id === id);

				if (part.kind !== "box" || node === undefined) {
					return;
				}

				const over = movingNow();
				const drawnNow = movedNodes(nodes, over);
				const parent = drawnNow.find((each) => each.id === node.parentId);
				const group = parent === undefined ? { x: 0, y: 0 } : absoluteOf(drawnNow, parent);

				const by = carriedBy(node, nodes, peersNow.current, over);
				const was = resizingNow.current;

				holdSize({
					id: node.id,
					from: { x: group.x + by.x, y: group.y + by.y },
					// A second finger on a handle takes over from the first.
					rect: was?.id === node.id ? was.rect : undefined,
				});
			},
			resize: (part, rect) => {
				const held = resizingNow.current;

				if (held === undefined || held.id !== idOfPart(part)) {
					return;
				}

				holdSize({
					...held,
					rect: {
						x: Math.round(rect.x + held.from.x),
						y: Math.round(rect.y + held.from.y),
						width: Math.round(rect.width),
						height: Math.round(rect.height),
					},
				});
			},
			resizeEnd: letGoSize,
			comment: onComment,
		};
	}, [
		editable,
		run,
		onSelect,
		onComment,
		removeAll,
		deleting,
		movingNow,
		positionsNow,
		holdSize,
		letGoSize,
	]);

	useImperativeHandle(
		controls,
		() => ({
			zoom: (to: Zoom) => {
				const now = flow.getZoom();

				if (to === "fit") {
					fit();
				} else if (to === "reset") {
					void flow.zoomTo(1);
				} else if (to === "in") {
					void flow.zoomTo(ZOOM_LEVELS.find((level) => level > now + 0.001) ?? now);
				} else {
					void flow.zoomTo(ZOOM_LEVELS.findLast((level) => level < now - 0.001) ?? now);
				}
			},
			open: () => {
				const drawnLaid = laidNow.current;

				if (drawnLaid !== undefined) {
					const { placed, model } = drawnLaid;

					void flow.setViewport(
						firstView(extentOf(placed), stageNow.current, insetsNow.current, model.direction),
					);
				}
			},
			move: (right: number, down: number) => {
				const { x, y, zoom } = flow.getViewport();
				void flow.setViewport({ x: x + right, y: y + down, zoom });
			},
			group: () => {
				const ids = selected.flatMap((part) => (part.kind === "box" ? [part.id] : []));

				if (!editable || ids.length === 0) {
					return;
				}

				let made: string | undefined;

				void run([
					({ source: text, model }) => {
						const parent = model.boxes.find((each) => each.id === ids[0])?.group;
						made = groupId(model.type, model, text, "Group", parent);

						return { kind: "group", model, ids, name: "Group" };
					},
				]).then((done) => {
					if (!("refused" in done) && made !== undefined) {
						onSelect([{ kind: "group", id: made }]);
					}
				});
			},
			ungroup: () => {
				const [group, ...others] = selected.filter((part) => part.kind === "group");

				if (editable && group !== undefined && others.length === 0) {
					actions?.ungroup(group);
				}
			},
			escape: () => {
				if (linking !== undefined) {
					setLinking(undefined);
					setSaid("Not connected.");

					return true;
				}

				if (open !== undefined) {
					close();

					return true;
				}

				return false;
			},
		}),
		[flow, fit, selected, editable, run, onSelect, actions, linking, setLinking, open, close],
	);

	// ---------------------------------------------------------------------------------------------
	// React Flow's events.
	// ---------------------------------------------------------------------------------------------

	const choose = useCallback(
		(changes: ReadonlyArray<SelectionChange>) => {
			if (changes.length === 0) {
				return;
			}

			const next = new Set(chosen.current);

			for (const change of changes) {
				if (change.selected) {
					next.add(change.id);
				} else {
					next.delete(change.id);
				}
			}

			chosen.current = next;

			const parts = [
				...(baseNow.current?.nodes ?? []).flatMap((node) =>
					node.type !== "end" && next.has(node.id) ? [node.data.part] : [],
				),
				...(baseNow.current?.edges ?? []).flatMap((edge) =>
					next.has(edge.id) && edge.data !== undefined ? [edge.data.part] : [],
				),
			];

			onSelect(parts);
		},
		[onSelect],
	);

	// Whether the view goes along where a drag comes to its edge: only during one, as React Flow goes on
	// panning after a drag that ended without its own stop.
	const [pans, setPans] = useState(false);

	const onNodeDragStart = useCallback(
		(_event: MouseEvent | TouchEvent, node: CanvasNode, nodes: Array<CanvasNode>) => {
			dragging.current = { grabbed: node.id, ids: new Set(nodes.map((each) => each.id)) };
			setPans(true);
		},
		[],
	);

	/** Ends the drag, where one is still on: what was dragged goes where the pointer has it. */
	const letGo = useCallback(() => {
		const drag = dragging.current;

		if (drag === undefined) {
			return;
		}

		dragging.current = undefined;
		setPans(false);
		// From here it is held on what is placed now, until its own edit is.
		moveTo(movingNow());
		void settle([...drag.ids]);
	}, [moveTo, movingNow, settle]);

	// React Flow begins a drag anew as a second finger comes down on the same box, and never ends the
	// first. So the fingers are heard here too: a second one ends the drag, and so does the last to go.
	useEffect(() => {
		if (!pans) {
			return undefined;
		}

		const onFingers = ({ type, touches }: TouchEvent) => {
			if (type === "touchstart" ? touches.length > 1 : touches.length === 0) {
				letGo();
			}
		};

		const heard = ["touchstart", "touchend", "touchcancel"] as const;

		// Before the box's own listeners, which let none of these go on.
		for (const type of heard) {
			window.addEventListener(type, onFingers, { capture: true, passive: true });
		}

		return () => {
			for (const type of heard) {
				window.removeEventListener(type, onFingers, { capture: true });
			}
		};
	}, [pans, letGo]);

	// A drag may be ended under the person's hand: what they drag is taken away, or nothing is dragged
	// any more. React Flow never hears of a finger's end then, as it listens for it on the box itself.
	const draggable = editable && tool === "select";

	useEffect(() => {
		const drag = dragging.current;

		if (drag === undefined || base === undefined) {
			return;
		}

		const there = base.nodes.some((node) => node.id === drag.grabbed);

		if (there && draggable) {
			return;
		}

		// With another tool chosen it can still be placed: it goes where they have it.
		if (there && editable) {
			letGo();

			return;
		}

		dragging.current = undefined;
		setPans(false);
		moveTo(NO_MOVES);

		const what = boxOf(drag.grabbed) === undefined ? "group" : "box";

		const words = there
			? `The ${what} you were moving went back. ${lockedNow.current}.`
			: `The ${what} you were moving was removed.`;

		setSaid(words);
		acts.notify(words);
	}, [base, draggable, editable, letGo, moveTo, acts]);

	const onNodesChange = useCallback(
		(changes: NodeChangeset<CanvasNode>) => {
			choose(changes.getByType("select"));

			const placed = changes.getByType("position");

			// As a drag ends, React Flow says again where each box was at its last move, counted from its group
			// as that stood then: what is held already is right, wherever the group is now. A drag that a
			// second finger ended has no other word of its end.
			if (placed.some((change) => change.dragging === false)) {
				letGo();

				return;
			}

			// A box being resized is placed too, and by no drag: `resizing` has that.
			const moves = placed.filter((change) => change.dragging === true);

			if (moves.length > 0 && dragging.current !== undefined && workingNow.current !== undefined) {
				const next = new Map(movingNow());
				const nodes = baseNow.current?.nodes ?? [];

				for (const change of moves) {
					const node = nodes.find((each) => each.id === change.id);

					if (change.position !== undefined && node !== undefined) {
						// React Flow places it in its group as drawn: here it is held as the source would place it.
						const by = carriedBy(node, nodes, peersNow.current, next);
						next.set(change.id, { x: change.position.x + by.x, y: change.position.y + by.y });
					}
				}

				moveTo(next);
			}
		},
		[choose, letGo, moveTo, movingNow],
	);

	const onEdgesChange = useCallback(
		(changes: EdgeChangeset<ArrowEdge>) => choose(changes.getByType("select")),
		[choose],
	);

	/** Where the pointer last was on the page, for a line let go back on its own box. */
	const pointerNow = useRef<{ readonly x: number; readonly y: number } | undefined>(undefined);

	const onConnect = useCallback(
		(connection: Connection) => {
			const from = endOf(connection.source);
			const to = endOf(connection.target);
			const sides = { from: sideOf(connection.sourceHandle), to: sideOf(connection.targetHandle) };

			if (from === undefined || to === undefined) {
				return;
			}

			// A line back to its own box is drawn only when let go on one of its dots, never by the snap
			// reaching another dot of the box a short drag never left.
			if (from === to) {
				const internal = flow.getInternalNode(connection.target);
				const at = pointerNow.current;

				if (internal === undefined || at === undefined || sides.to === undefined) {
					return;
				}

				const { x, y } = internal.internals.positionAbsolute;
				const { width = 0, height = 0 } = internal.measured;

				const dot = {
					L: { x, y: y + height / 2 },
					R: { x: x + width, y: y + height / 2 },
					T: { x: x + width / 2, y },
					B: { x: x + width / 2, y: y + height },
				}[sides.to];

				const screen = flow.flowToScreenPosition(dot);

				if (Math.hypot(screen.x - at.x, screen.y - at.y) > ON_DOT) {
					return;
				}
			}

			void join(from, to, sides);

			if (tool === "connect") {
				onTool?.("select");
			}
		},
		[flow, join, tool, onTool],
	);

	/**
	 * A line let go on a box's or a group's body, out of reach of its dots (design §2): it joins the
	 * dot of that side nearest the pointer. Let go on the box it came from, or on nothing, it is no line.
	 */
	/** Whether a line's end is being dragged to another dot: no new line is drawn meanwhile. */
	const reconnecting = useRef(false);

	/** The node a pointer let go over, and the side of it whose dot is nearest the pointer. */
	const droppedOn = useCallback(
		(
			event: MouseEvent | TouchEvent,
		): { readonly node: string; readonly side: Side } | undefined => {
			const at = releasedAt(event);

			const element =
				at === undefined
					? undefined
					: document.elementFromPoint(at.x, at.y)?.closest(".react-flow__node");

			const node = element?.getAttribute("data-id") ?? undefined;
			const internal = node === undefined ? undefined : flow.getInternalNode(node);

			if (at === undefined || node === undefined || internal === undefined) {
				return undefined;
			}

			const rect: Rect = {
				...internal.internals.positionAbsolute,
				width: internal.measured.width ?? 0,
				height: internal.measured.height ?? 0,
			};

			return { node, side: nearestSide(rect, flow.screenToFlowPosition(at)) };
		},
		[flow],
	);

	const onConnectEnd = useCallback(
		(event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
			const fromNode = state.fromNode?.id;

			if (state.isValid === true || fromNode === undefined || reconnecting.current) {
				return;
			}

			const dropped = droppedOn(event);
			const from = endOf(fromNode);
			const to = dropped === undefined ? undefined : endOf(dropped.node);

			if (
				dropped === undefined ||
				from === undefined ||
				to === undefined ||
				dropped.node === fromNode
			) {
				return;
			}

			const side = sideOf(state.fromHandle?.id);

			void join(from, to, { from: side, to: dropped.side });

			if (tool === "connect") {
				onTool?.("select");
			}
		},
		[droppedOn, join, tool, onTool],
	);

	/**
	 * A line's end dragged to another dot (design §4): the line leaves its statement and joins its new
	 * ends, on the dots it was dropped on, at once.
	 */
	const onReconnect = useCallback(
		(old: ArrowEdge, connection: Connection) => {
			const part = old.data?.part;
			const from = endOf(connection.source);
			const to = endOf(connection.target);
			const fromSide = sideOf(connection.sourceHandle);
			const toSide = sideOf(connection.targetHandle);

			if (
				part === undefined ||
				part.kind !== "arrow" ||
				from === undefined ||
				to === undefined ||
				fromSide === undefined ||
				toSide === undefined
			) {
				return;
			}

			const sides: Joins = { from: fromSide, to: toSide };

			show({ gone: [old.id], drawn: [drawnLine(connection.source, connection.target, sides)] });

			void run([
				({ model }) => ({
					kind: "reconnect",
					model,
					arrow: { from: part.from, to: part.to, nth: part.nth },
					from,
					to,
					sides,
				}),
			]).then((made) => {
				if ("refused" in made) {
					unshow();
					acts.notify(made.refused);
				}
			});
		},
		[run, show, unshow, acts],
	);

	const onReconnectStart = useCallback(() => {
		reconnecting.current = true;
	}, []);

	/**
	 * A line's end let go on a box's or a group's body, out of reach of its dots: it joins the dot of
	 * that side nearest the pointer, as a new line does (design §2, §4). Let go on nothing, the line
	 * stays as it was.
	 */
	const onReconnectEnd = useCallback(
		(
			event: MouseEvent | TouchEvent,
			edge: ArrowEdge,
			held: HandleType,
			state: FinalConnectionState,
		) => {
			// React Flow may tell `onConnectEnd` of the same gesture after this: it is still a reconnection then.
			setTimeout(() => {
				reconnecting.current = false;
			}, 0);

			const dropped = state.isValid === true ? undefined : droppedOn(event);

			if (dropped === undefined) {
				return;
			}

			// React Flow names the end the line is held by, the one not dragged.
			onReconnect(
				edge,
				held === "source"
					? {
							source: edge.source,
							sourceHandle: edge.sourceHandle ?? null,
							target: dropped.node,
							targetHandle: dropped.side,
						}
					: {
							source: dropped.node,
							sourceHandle: dropped.side,
							target: edge.target,
							targetHandle: edge.targetHandle ?? null,
						},
			);
		},
		[droppedOn, onReconnect],
	);

	/** With Text, a click on a box, a frame or an arrow edits its words; a double click does with any tool. */
	const onNodeClick: NodeMouseHandler<CanvasNode> = useCallback(
		(_event, node) => {
			if (editable && tool === "text" && node.type !== "end") {
				setOpen({ kind: "part", part: node.data.part });
			}
		},
		[editable, tool],
	);

	const onNodeDoubleClick: NodeMouseHandler<CanvasNode> = useCallback(
		(_event, node) => {
			if (editable && node.type !== "end") {
				setOpen({ kind: "part", part: node.data.part });
			}
		},
		[editable],
	);

	const onEdgeClick: EdgeMouseHandler<ArrowEdge> = useCallback(
		(_event, edge) => {
			if (editable && tool === "text" && edge.data !== undefined) {
				setOpen({ kind: "part", part: edge.data.part });
			}
		},
		[editable, tool],
	);

	const onEdgeDoubleClick: EdgeMouseHandler<ArrowEdge> = useCallback(
		(_event, edge) => {
			if (editable && edge.data !== undefined) {
				setOpen({ kind: "part", part: edge.data.part });
			}
		},
		[editable],
	);

	// ---------------------------------------------------------------------------------------------
	// Adding a box and drawing a group's frame, on the empty stage.
	// ---------------------------------------------------------------------------------------------

	const [frame, setFrame] = useState<{ readonly from: XYPosition; readonly to: XYPosition }>();

	const pressed = useRef<{ readonly x: number; readonly y: number; readonly at: XYPosition }>(
		undefined,
	);

	const drawing = editable && open === undefined && (tool === "box" || tool === "group");

	const onPointerDownCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (!drawing || event.button !== 0 || !onEmpty(event)) {
			return;
		}

		event.stopPropagation();
		event.preventDefault();
		const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
		pressed.current = { x: event.clientX, y: event.clientY, at };
		event.currentTarget.setPointerCapture?.(event.pointerId);

		if (tool === "group") {
			setFrame({ from: at, to: at });
		}
	};

	const onPointerMoveCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
		pointerNow.current = { x: event.clientX, y: event.clientY };
		// Where the person points, in canvas pixels, which any pan and zoom of another's agree on.
		const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
		acts.point(
			dragging.current === undefined ? { x: at.x, y: at.y } : { x: at.x, y: at.y, dragging: true },
		);

		if (pressed.current === undefined) {
			return;
		}

		event.stopPropagation();

		if (tool === "group") {
			const from = pressed.current.at;
			setFrame({ from, to: flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }) });
		}
	};

	const onPointerUpCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
		const down = pressed.current;
		const now = laidNow.current;

		if (down === undefined) {
			return;
		}

		event.stopPropagation();
		pressed.current = undefined;
		setFrame(undefined);

		if (now === undefined) {
			return;
		}

		const at = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });

		if (tool === "box") {
			if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > CLICK) {
				return;
			}

			setOpen({
				kind: "new-box",
				at: {
					x: Math.round(at.x - NEW_BOX.width / 2),
					y: Math.round(at.y - NEW_BOX.height / 2),
				},
				group: groupAt(now.model, now.placed, at),
			});

			return;
		}

		const rect: Rect = {
			x: Math.min(down.at.x, at.x),
			y: Math.min(down.at.y, at.y),
			width: Math.abs(at.x - down.at.x),
			height: Math.abs(at.y - down.at.y),
		};

		const ids = framed(now.model, now.placed, rect);

		if (ids.length === 0) {
			setSaid("Draw the frame round the boxes to group.");

			return;
		}

		setOpen({ kind: "new-group", ids, frame: rect });
	};

	// ---------------------------------------------------------------------------------------------
	// Keys on a focused box or arrow (spec §7.8).
	// ---------------------------------------------------------------------------------------------

	/** Moves a focused box, or a frame and what it holds, by a key: one step, as a drag would be. */
	const nudge = (node: CanvasNode, by: { readonly x: number; readonly y: number }) => {
		const was = movingNow().get(node.id) ?? node.position;
		moveTo(new Map([...movingNow(), [node.id, { x: was.x + by.x, y: was.y + by.y }]]));
		void settle([node.id]);
	};

	const onKeyDownCapture = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
		if (isTyping(event.target) || !(event.target instanceof Element)) {
			return;
		}

		const element = event.target.closest(".react-flow__node, .react-flow__edge");
		const id = element?.getAttribute("data-id") ?? undefined;
		const key = partKey(event.nativeEvent);
		const now = laidNow.current;

		// Delete with the keyboard on the stage, not on a part: what is selected goes (design §11).
		if (id === undefined && key?.kind === "delete" && editable && selected.length > 0) {
			event.preventDefault();
			event.stopPropagation();
			removeAll(selected);

			return;
		}

		if (id === undefined || key === undefined || now === undefined) {
			return;
		}

		const node = baseNow.current?.nodes.find((each) => each.id === id);
		const edge = baseNow.current?.edges.find((each) => each.id === id);
		const part = node !== undefined && node.type !== "end" ? node.data.part : edge?.data?.part;
		const box = boxOf(id);

		const stop = () => {
			event.preventDefault();
			event.stopPropagation();
		};

		// Connecting: the arrow keys go from box to box, Enter joins, Esc leaves it.
		const from = linkingNow.current;

		if (from !== undefined) {
			if (key.kind === "move") {
				stop();
				const way = directionOf(event.key);

				const next =
					box === undefined || way === undefined ? undefined : nearest(now.placed, box, way);

				if (next !== undefined) {
					nodeElement(root.current, boxNode(next))?.focus();
				}
			} else if (key.kind === "edit") {
				stop();
				setLinking(undefined);

				if (box !== undefined) {
					void join(from, box);
				}
			} else if (key.kind === "cancel") {
				stop();
				setLinking(undefined);
				setSaid("Not connected.");
			}

			return;
		}

		if (!editable || part === undefined) {
			return;
		}

		switch (key.kind) {
			case "edit":
				stop();
				setOpen({ kind: "part", part });
				break;
			case "move":
				if (node !== undefined && node.type !== "end") {
					stop();
					nudge(node, key);
				}

				break;
			case "delete":
				stop();
				removeAll(deleting(part));
				break;
			case "duplicate":
				stop();
				actions?.duplicate(part);
				break;
			case "connect":
				if (box !== undefined) {
					stop();
					setLinking(box);
					const name = now.model.boxes.find((each) => each.id === box)?.name || box;
					setSaid(`Connecting from ${name}. Go to a box and press Enter, or Escape.`);
				}

				break;
			case "cancel":
				break;
		}
	};

	/** Which node has the keyboard: its toolbar shows, next in the tab order after it. */
	const onFocus = (event: FocusEvent<HTMLDivElement>) => {
		// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
		const on = event.target instanceof Element ? event.target : null;
		setFocused(on?.closest(".react-flow__node")?.getAttribute("data-id") ?? undefined);

		setRinged(
			on?.matches(".react-flow__edge:focus-visible") === true
				? (on.getAttribute("data-id") ?? undefined)
				: undefined,
		);
	};

	const onBlur = (event: FocusEvent<HTMLDivElement>) => {
		const next = event.relatedTarget;
		// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
		const node = next instanceof Element ? next.closest(".react-flow__node") : null;
		setFocused(node?.getAttribute("data-id") ?? undefined);
		// An arrow the focus goes on to says so itself, as it takes it.
		setRinged(undefined);
	};

	// ---------------------------------------------------------------------------------------------
	// The editor, and what the parts read of editing.
	// ---------------------------------------------------------------------------------------------

	/** The open editor's title, its fields and where it is, for what it edits. */
	const editorOf = (
		editing: Open,
		model: CanvasModel,
	): { title: string; fields: ReadonlyArray<Field>; on?: string | undefined } | undefined => {
		switch (editing.kind) {
			case "new-box":
				return {
					title: "New box",
					fields: boxFields(model.type, { name: "New box", lines: [] }, true),
				};
			case "new-group":
				return {
					title: "New group",
					fields: [{ key: "name", label: "Name", value: "Group", many: false }],
				};
			case "part": {
				const { part } = editing;

				if (part.kind === "box") {
					const box = model.boxes.find((each) => each.id === part.id);

					return box === undefined
						? undefined
						: {
								title: "Edit box",
								fields: boxFields(model.type, box, false),
								on: boxNode(part.id),
							};
				}

				if (part.kind === "group") {
					const group = model.groups.find((each) => each.id === part.id);

					return group === undefined
						? undefined
						: {
								title: "Edit group",
								fields: [{ key: "name", label: "Name", value: group.name, many: false }],
								on: groupNode(part.id),
							};
				}

				if (part.kind === "arrow") {
					const arrow = model.arrows.find(
						(each) => each.from === part.from && each.to === part.to && each.nth === part.nth,
					);

					return arrow === undefined
						? undefined
						: {
								title: "Edit label",
								fields: [{ key: "label", label: "Label", value: arrow.label ?? "", many: false }],
								on: idOfPart(part),
							};
				}

				return undefined;
			}
		}
	};

	const shown =
		open !== undefined && laid !== undefined && editable ? editorOf(open, laid.model) : undefined;

	// The editor stays the popover or the sheet it was opened as, whatever the window becomes.
	const [asSheet, setAsSheet] = useState(phone);

	if (open === undefined && asSheet !== phone) {
		setAsSheet(phone);
	}

	const editor =
		open === undefined || shown === undefined ? null : (
			<PartEditor
				key={JSON.stringify(open.kind === "part" ? open.part : open.kind)}
				title={shown.title}
				fields={shown.fields}
				phone={asSheet}
				low={phone && !asSheet}
				refused={open.refused}
				onSave={(values) => void save(values)}
				onCancel={close}
			/>
		);

	// A popover past the room the card and the dock leave is brought into it, as it opens and as the
	// window takes another size: the view moves by as much as it is out, as the person would scroll it,
	// and no more. Once it closes, the view goes back, unless the person has moved it since.
	const opened = open === undefined || phone || asSheet ? undefined : JSON.stringify(open);

	useEffect(() => {
		if (opened === undefined) {
			return undefined;
		}

		let brought: { readonly from: Viewport; readonly to: Viewport } | undefined;

		const bring = () => {
			const stageBox = root.current?.getBoundingClientRect();
			const popover = root.current?.querySelector("[data-canvas-editor]")?.getBoundingClientRect();

			if (stageBox === undefined || popover === undefined) {
				return;
			}

			const room = insetsNow.current;
			const below = popover.bottom - (stageBox.bottom - room.bottom);
			const above = stageBox.top + room.top - popover.top;

			const by = above > 0 ? above : below > 0 ? -Math.min(below, Math.max(0, -above)) : 0;

			if (by !== 0) {
				const was = flow.getViewport();
				const to = { ...was, y: was.y + by };
				brought = { from: brought?.from ?? was, to };
				void flow.setViewport(to);
			}
		};

		let timer: ReturnType<typeof setTimeout> | undefined;

		const resized = () => {
			clearTimeout(timer);
			// Once the view and the room around it have taken the window's new size.
			timer = setTimeout(bring, 200);
		};

		const frame = requestAnimationFrame(bring);
		resized();
		window.addEventListener("resize", resized);

		return () => {
			cancelAnimationFrame(frame);
			clearTimeout(timer);
			window.removeEventListener("resize", resized);

			if (brought !== undefined && sameView(flow.getViewport(), brought.to)) {
				void flow.setViewport(brought.from);
			}
		};
	}, [opened, flow]);

	const single = selected.length === 1 ? selected[0] : undefined;
	const settling = moving.size > 0;

	const editing: Editing = {
		editable,
		arrowsFrom,
		toolbar:
			!editable || settling || linking !== undefined
				? undefined
				: (focused ?? (single === undefined ? undefined : idOfPart(single))),
		// A box's and a frame's editor are drawn over everything (`Draft`); an arrow's under its label.
		editing: asSheet || open?.kind !== "part" || open.part.kind !== "arrow" ? undefined : shown?.on,
		editor: asSheet ? null : editor,
		ringed,
		actions,
	};

	const onMove: OnMove = useCallback(
		(_event, viewport) => {
			onZoomed(viewport.zoom);

			if (keep !== undefined) {
				keptViews.set(keep, viewport);
			}
		},
		[onZoomed, keep],
	);

	const settings = useMemo(() => flowProps(tool, coarse, editable), [tool, coarse, editable]);

	/** Where a box's or a frame's editor goes: under it, as drawn now. An arrow's goes under its label. */
	const partRect = (part: Part): Rect | undefined => {
		if (laid === undefined) {
			return undefined;
		}

		if (part.kind === "group") {
			return laid.placed.groups.get(part.id);
		}

		const size = part.kind === "box" ? laid.placed.boxes.get(part.id) : undefined;
		const at = part.kind === "box" ? positionsOf(drawn?.nodes ?? []).get(part.id) : undefined;

		return size === undefined || at === undefined ? size : { ...size, x: at.x, y: at.y };
	};

	const draft =
		open === undefined || asSheet || editor === null
			? null
			: open.kind === "new-box"
				? { rect: { ...open.at, ...NEW_BOX }, outlined: true }
				: open.kind === "new-group"
					? { rect: open.frame, outlined: true }
					: open.part.kind === "box" || open.part.kind === "group"
						? (() => {
								const rect = partRect(open.part);

								return rect === undefined ? null : { rect, outlined: false };
							})()
						: null;

	const framing =
		frame === undefined
			? null
			: {
					x: Math.min(frame.from.x, frame.to.x),
					y: Math.min(frame.from.y, frame.to.y),
					width: Math.abs(frame.to.x - frame.from.x),
					height: Math.abs(frame.to.y - frame.from.y),
				};

	return (
		<div
			ref={measured}
			{...(drawn === undefined || first === undefined ? { [LOADING]: "" } : {})}
			className={`absolute inset-0 ${dotted ? "canvas-dots" : ""} ${faded ? "opacity-50" : ""}`}
			onKeyDownCapture={onKeyDownCapture}
			onPointerDownCapture={onPointerDownCapture}
			onPointerMoveCapture={onPointerMoveCapture}
			onPointerUpCapture={onPointerUpCapture}
			onFocus={onFocus}
			onBlur={onBlur}
		>
			{drawn === undefined || first === undefined ? null : (
				<EditingContext value={editing}>
					<ReactFlow<CanvasNode, ArrowEdge>
						{...settings}
						className={`loopback-canvas ${drawing ? "loopback-canvas-adding" : ""} ${
							linking === undefined ? "" : "loopback-canvas-linking"
						}`}
						aria-label={caption ?? "A diagram"}
						nodes={drawn.nodes}
						edges={drawn.edges}
						nodeTypes={NODE_TYPES}
						edgeTypes={EDGE_TYPES}
						defaultViewport={first}
						onNodesChange={onNodesChange}
						onEdgesChange={onEdgesChange}
						onNodeDragStart={onNodeDragStart}
						onNodeDragStop={letGo}
						autoPanOnNodeDrag={pans}
						onConnect={onConnect}
						onConnectEnd={onConnectEnd}
						onReconnect={onReconnect}
						onReconnectStart={onReconnectStart}
						onReconnectEnd={onReconnectEnd}
						onNodeClick={onNodeClick}
						onNodeDoubleClick={onNodeDoubleClick}
						onEdgeClick={onEdgeClick}
						onEdgeDoubleClick={onEdgeDoubleClick}
						onMove={onMove}
					>
						<ViewportPortal>
							<CanvasPresence />
							{framing === null ? null : <Draft rect={framing} />}
							{draft === null ? null : (
								<Draft rect={draft.rect} outlined={draft.outlined}>
									{editor}
								</Draft>
							)}
						</ViewportPortal>
					</ReactFlow>
				</EditingContext>
			)}
			{asSheet ? editor : null}
			<div aria-live="polite" aria-atomic className="sr-only">
				{heard(said)}
			</div>
		</div>
	);
}
