import { redoDepth, undoDepth } from "@codemirror/commands";
import type { EditorState } from "@codemirror/state";
import type { DiagramBlock } from "@loopbacktools/client";
import { ArrowLeft, CaretDown, CaretUp } from "@phosphor-icons/react";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { PointerEvent, ReactNode, RefObject } from "react";
import { carriedDiagrams, ownerOf } from "../asks.ts";
import type { DiagramAsk } from "../asks.ts";
import { Prose, QuotedLine } from "../content.tsx";
import { useInboxKeys, useWallOver } from "../context.tsx";
import { isTyping, railKey } from "../diagram/canvas/keys.ts";
import { Canvas } from "../diagram/canvas/view.tsx";
import type { CanvasControls, Insets } from "../diagram/canvas/view.tsx";
import { ChartStage } from "../diagram/chart/view.tsx";
import { GanttView } from "../diagram/gantt/view.tsx";
import type { GanttControls } from "../diagram/gantt/view.tsx";
import { parsed } from "../diagram/mermaid.ts";
import {
	anchorOn,
	byId,
	linedSource,
	notedSources,
	partOn,
	placeWords,
	readingOf,
	useCarriedNotes,
	useReadings,
} from "../diagram/notes.ts";
import type { Reading } from "../diagram/notes.ts";
import type { LinePin, PartPin } from "../diagram/pins.tsx";
import {
	ActsContext,
	Avatars,
	NoticeLine,
	PresenceStage,
	present,
	SeenContext,
	toneColor,
	useNotices,
	WhoContext,
} from "../diagram/presence.tsx";
import type { StageActs } from "../diagram/presence.tsx";
import { DiagramRail, TOOLS, ZOOM_LEVELS } from "../diagram/rail.tsx";
import { NOBODY, useDiagramRoom, useSeen, whoOf } from "../diagram/room.ts";
import type { DiagramRoom, Seen } from "../diagram/room.ts";
import { Sequence } from "../diagram/sequence/view.tsx";
import type { Tool, Zoom } from "../diagram/rail.tsx";
import { SourcePanel, useSettled, useSourceOpen } from "../diagram/source.tsx";
import type { PeerCaret } from "../diagram/source.tsx";
import type { Part } from "../diagram/statements.ts";
import { familyOf } from "../diagram/types.ts";

/** The diagram types whose boxes have outlines to choose: a flowchart's (Mermaid's flowchart db). */
const FLOWCHART_TYPES: ReadonlySet<string> = new Set(["flowchart-v2", "flowchart-elk", "swimlane"]);

import type { Family } from "../diagram/types.ts";
import { editableDiagrams, heldKey, useWorkings } from "../diagram/working.ts";
import type { Author, WorkingDocument } from "../diagram/working.ts";
import { CardHeader } from "../frame.tsx";
import { useWide } from "../hooks.ts";
import { asker, useMe, useMoves } from "../people.tsx";
import { FIELD_NAMES } from "../review/anchor.ts";
import { CodeLines } from "../review/code.tsx";
import type { Placed } from "../review/comments.tsx";
import { isDraft } from "../review/comments.tsx";
import { CommentingLayer, useCommenting } from "../review/commenting.tsx";
import type { DiagramPin } from "../review/commenting.tsx";
import { drawOnce, legible, mountSvg } from "../review/diagram.tsx";
import { DIAGRAM_LAYOUT } from "../review/notes.tsx";
import { shownOn } from "../review/place.ts";
import { ShareButton, SharedWith } from "../share.tsx";
import { PhoneBar } from "../sheet.tsx";
import { SnoozeButton } from "../snooze.tsx";
import { Thread } from "../thread.tsx";
import { useWaitingDock } from "../waiting-dock.tsx";
import { ReviewDock } from "./review.tsx";
import type { ClosedParts } from "./review.tsx";

/** The block diagram mode shows of a review of one diagram: its only block. */
const ONLY = 1;

/**
 * The agent the dock's box asks the person to tell, as the card's header names it (`asker`): "Claude
 * Code", or "your agent" where it gave no name.
 */
const agentOf = (ask: DiagramAsk, me: string | undefined): string => {
	const named = asker(ask, me);

	return named === "Your agent" ? "your agent" : named;
};

/** What every editing tool says while a closed review's diagram can't be changed. */
const CLOSED_LINE = "This thread is closed";

/** What the drawing's tools say while the source doesn't parse (spec §4.7). */
const HELD_LINE = "Fix the source to edit the drawing";

/** What Group says where the diagram's type has no groups (spec §7.3), in the patch's words. */
const NO_GROUPS = "An er diagram has no groups";

/**
 * The diagram diagram mode shows, by its number (`editableDiagrams`): a review of one diagram's only
 * block (`isDiagramReview`), the block Edit opened on a review's or an update's figure, or the fence
 * Edit opened in a plan's markdown.
 */
const diagramOf = (ask: DiagramAsk, number: number): DiagramBlock => {
	const editable = editableDiagrams(ask).find((diagram) => diagram.number === number);

	if (editable === undefined) {
		throw new Error("Diagram mode shows a diagram of the ask.");
	}

	return { type: "diagram", syntax: "mermaid", source: editable.source };
};

/**
 * The source the person's reply carried for the diagram, read only (spec §7.7): their verdict's, while
 * it has handed the move to the agent, and their approval's once it closed the review. `undefined`
 * while the review is theirs to answer, and where the reply left the diagram as it was.
 */
const carriedSource = (ask: DiagramAsk, number: number): string | undefined =>
	ask.kind === "review" && !ask.plan ? carriedDiagrams(ask).get(number) : undefined;

/**
 * Why the person can't change the diagram, as each greyed editing tool says it, or `null` while they
 * can: it is closed; the owner's asks are paused or the workspace walled, as the dock's line says it;
 * the person can't decide it (`permissionsOf(ask, me).decide`), naming its owner as the dock does;
 * the thread's room ended for good under them, in those same words and none of its own (finished, or
 * refused for a thread closed, as closed; refused the person, as one who can't decide); or it is the
 * agent's move.
 */
const useReadOnly = (ask: DiagramAsk, closed: boolean, seen: Seen): string | null => {
	const { decide } = useMoves(ask);
	const wall = useWallOver(ask);
	const undecided = `Only ${ownerOf(ask)} and those they let decide can change it`;

	if (closed || ask.status === "closed") {
		return CLOSED_LINE;
	}

	if (wall !== null) {
		return wall.line;
	}

	if (!decide) {
		return undecided;
	}

	if (seen.ended) {
		return seen.refused === 403 || seen.refused === 404 ? undecided : CLOSED_LINE;
	}

	return ask.status === "awaiting_human" ? null : "It's the agent's move";
};

/**
 * The family of a source's editor, and its type, once Mermaid has said it: `undefined` until then.
 * A source Mermaid refuses has the source panel's alone.
 */
const useFamily = (
	source: string,
): { readonly family: Family; readonly type: string | undefined } | undefined => {
	const [known, setKnown] = useState<{
		readonly of: string;
		readonly family: Family;
		readonly type: string | undefined;
	} | null>(null);

	useEffect(() => {
		let current = true;

		const take = (family: Family, type: string | undefined) => {
			if (current) {
				setKnown({ of: source, family, type });
			}
		};

		parsed(source, () => undefined).then(
			(answer) =>
				answer.ok ? take(familyOf(answer.type), answer.type) : take("source", undefined),
			() => take("source", undefined),
		);

		return () => {
			current = false;
		};
	}, [source]);

	return known?.of === source ? { family: known.family, type: known.type } : undefined;
};

const unheard = () => {};

/**
 * A working document's state as it changes, the room's edits and the person's alike, or `undefined`
 * until it is made. A change redraws what reads it, never the view around it.
 */
const useWorkingState = (working: WorkingDocument | undefined): EditorState | undefined =>
	useSyncExternalStore(
		useCallback(
			(changed: () => void) => (working === undefined ? unheard : working.subscribe(changed)),
			[working],
		),
		() => working?.state(),
	);

/** The room an open source panel takes beside the rail: 360, and 12 between it and the rail. */
const SOURCE_ROOM = 360 + 12;

/** The least Fit zooms a drawing to: the rail's lowest level. */
const LEAST = ZOOM_LEVELS[0];

const UNMEASURED = { width: 0, height: 0 } as const;

/**
 * The size of the element its ref is on, as laid out, kept as it changes: 0 while it isn't drawn,
 * and until it is laid out, as in jsdom. Whichever element the ref is on now is the one measured: a
 * dock that comes and goes, or a card drawn for a phone after a wide screen.
 */
const useSize = () => {
	const [size, setSize] = useState<{ readonly width: number; readonly height: number }>(UNMEASURED);

	const ref = useCallback((element: HTMLElement | null) => {
		if (element === null) {
			return undefined;
		}

		const measure = () => {
			const next = { width: element.offsetWidth, height: element.offsetHeight };
			setSize((was) => (was.width === next.width && was.height === next.height ? was : next));
		};

		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(element);

		return () => {
			observer.disconnect();
			setSize(UNMEASURED);
		};
	}, []);

	return [ref, size] as const;
};

/**
 * Mermaid's own drawing of a source, at the size where its smallest word is 14px (`legible`, 100%),
 * times `zoom`. While a changed source is drawn, the last drawing stays; one that can't be drawn is
 * shown at half opacity, as it last was, and so is the last good one while what is typed doesn't
 * parse (`faded`). Until a first drawing, a source that can't be drawn shows as its lines. `onDrawn`
 * hears the drawing's size at 100%, for Fit.
 */
function Drawing({
	source,
	caption,
	zoom,
	faded,
	onDrawn,
}: {
	readonly source: string;
	readonly caption: string | undefined;
	readonly zoom: number;
	/** Whether the source as typed doesn't parse: this is its last good drawing, at half opacity. */
	readonly faded: boolean;
	readonly onDrawn: (size: { readonly width: number; readonly height: number }) => void;
}) {
	const [last, setLast] = useState<{ readonly of: string; readonly svg: SVGSVGElement } | null>(
		null,
	);

	// The source that couldn't be drawn, and the drawing whose words are too small to read.
	const [failed, setFailed] = useState<string | null>(null);
	const [unreadable, setUnreadable] = useState<string | null>(null);
	const host = useRef<HTMLDivElement>(null);
	const zoomer = useRef<HTMLDivElement>(null);

	useEffect(() => {
		let current = true;
		drawOnce(source).then(
			(svg) => {
				if (current) {
					setLast({ of: source, svg });
				}
			},
			() => {
				if (current) {
					setFailed(source);
				}
			},
		);

		return () => {
			current = false;
		};
	}, [source]);

	const of = last?.of;
	const svg = last !== null && unreadable !== of ? last.svg : null;

	useLayoutEffect(() => {
		const target = host.current;
		const scaled = zoomer.current;

		if (svg === null || target === null || scaled === null || of === undefined) {
			return;
		}

		// Measured at 100%: `legible` reads the size its words are drawn at on screen.
		const kept = scaled.style.zoom;
		scaled.style.zoom = "1";
		const mounted = mountSvg(target, svg);
		const readable = legible(mounted) !== null;
		const box = target.getBoundingClientRect();
		scaled.style.zoom = kept;

		if (readable) {
			onDrawn({ width: box.width, height: box.height });
		} else {
			setUnreadable(of);
		}
	}, [svg, of, onDrawn]);

	if (svg === null) {
		// Nothing while it is first drawn; its lines once it can't be, or can't be read.
		return failed === source || (unreadable !== null && unreadable === of) ? (
			<div className="w-[min(640px,100%)]">
				<CodeLines code={source} wrap />
			</div>
		) : null;
	}

	return (
		<div ref={zoomer} style={{ zoom }} className={failed === source || faded ? "opacity-50" : ""}>
			<div ref={host} role="img" aria-label={caption ?? "A diagram"} data-drawn="" />
		</div>
	);
}

/**
 * The stage: everything beside the list, the drawing over it, under the parts that float over it.
 * The drawing sits centred in the room they leave (`insets`), at 100% where it fits, else from its
 * top left, and scrolls. With Pan, a drag moves it. A canvas has the inbox's dots under it, as the
 * wide screen's canvas already does.
 */
function Stage({
	source,
	caption,
	family,
	tool,
	zoom,
	faded,
	insets,
	stage,
	onDrawn,
	dotted,
}: {
	readonly source: string;
	readonly caption: string | undefined;
	readonly family: Family | undefined;
	readonly tool: Tool;
	readonly zoom: number;
	readonly faded: boolean;
	readonly insets: Insets;
	readonly stage: RefObject<HTMLDivElement | null>;
	readonly onDrawn: (size: { readonly width: number; readonly height: number }) => void;
	/** Whether the stage draws the dots itself: a phone's, whose canvas has none of its own. */
	readonly dotted: boolean;
}) {
	const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
	const panning = tool === "pan";

	// The handlers are the stage's own: the element each event is on is the one that scrolls.
	const down = (event: PointerEvent<HTMLDivElement>) => {
		if (!panning) {
			return;
		}

		const scroller = event.currentTarget;
		scroller.setPointerCapture(event.pointerId);
		drag.current = {
			x: event.clientX,
			y: event.clientY,
			left: scroller.scrollLeft,
			top: scroller.scrollTop,
		};
	};

	const move = (event: PointerEvent<HTMLDivElement>) => {
		const from = drag.current;

		if (from === null) {
			return;
		}

		event.currentTarget.scrollLeft = from.left - (event.clientX - from.x);
		event.currentTarget.scrollTop = from.top - (event.clientY - from.y);
	};

	const up = () => {
		drag.current = null;
	};

	return (
		<div
			ref={stage}
			onPointerDown={down}
			onPointerMove={move}
			onPointerUp={up}
			onPointerCancel={up}
			className={`absolute inset-0 overflow-auto ${dotted && family === "canvas" ? "canvas-dots" : ""} ${
				panning ? "cursor-grab active:cursor-grabbing" : ""
			}`}
		>
			<div
				className="box-border flex min-h-full w-max min-w-full items-center-safe justify-center-safe"
				style={{
					paddingTop: insets.top,
					paddingRight: insets.right,
					paddingBottom: insets.bottom,
					paddingLeft: insets.left,
				}}
			>
				<Drawing source={source} caption={caption} zoom={zoom} faded={faded} onDrawn={onDrawn} />
			</div>
		</div>
	);
}

/** The card's summary: 15px, as board 1 sets it. */
const SUMMARY = "text-[15px] text-(--loopback-body) [--prose-leading:22px]";

/** The card's title: 24px on a wide screen, as board 1 sets it; a phone's at 17. */
const CARD_TITLE =
	"text-[17px] leading-6 font-semibold tracking-[-0.01em] text-kumo-strong md:text-[24px] md:leading-[30px] md:tracking-[-0.02em]";

/** Folds the card to its header and title, or opens it again. */
function FoldButton({
	folded,
	onToggle,
}: {
	readonly folded: boolean;
	readonly onToggle: () => void;
}) {
	return (
		<button
			type="button"
			aria-label={folded ? "Unfold" : "Fold"}
			aria-expanded={!folded}
			onClick={onToggle}
			className="flex size-9 shrink-0 items-center justify-center rounded-lg text-kumo-subtle transition-colors hover:bg-(--loopback-row-on,#ffffff17) hover:text-kumo-default"
		>
			{folded ? <CaretDown size={18} /> : <CaretUp size={18} />}
		</button>
	);
}

/**
 * A review of one Mermaid diagram (`isDiagramReview`), in diagram mode, in every state: the
 * person's move, the agent's, shared with someone who can only see or ask back, paused, walled, and
 * closed (`closed`, from `ClosedView`).
 *
 * The stage takes everything beside the list, the drawing on it, and floats the rest over it (spec
 * §7.1): the ask's card at the top left (its header, title and summary, the notes, and from round 2
 * the thread; at most 40% of the screen, folding to its header and title); the tools on the right
 * (`DiagramRail`); and the review's own dock at the bottom, centred beside the rail. On a phone the
 * same parts stack at a thumb's size: the bar, the card folded, the rail, the dock.
 *
 * The draft, the notes and the dock are the review's (`useCommenting`, `ReviewDock`), laid out as
 * `DIAGRAM_LAYOUT` says: inline, with no Side to fold the list for.
 *
 * The stage draws the working source (`useWorkings`), again as it changes, with no change of it ever
 * drawing the view afresh: a box-and-arrow diagram on the canvas (`Canvas`), where the selection
 * follows the source panel's; a gantt chart as its bars on their dates (`GanttView`); a sequence as
 * columns and message rows (`Sequence`), edited there; a chart as Mermaid draws it, its numbers in a
 * table beside it (`ChartStage`); every other type as Mermaid draws it, until its family's editor. Once
 * the person's reply carried their edits, the diagram is the source it carried, read only
 * (`carriedSource`): while the move is the agent's, and once an approval closed the review; a review
 * the agent closed shows its last round as sent.
 *
 * While it is open, the diagram's working document is a part of the thread's room
 * (`useDiagramRoom`, spec §11): who else is in the room shows at the stage's top right, or in a
 * phone's bar (`Avatars`); where they point, what they select and what they drag is drawn in their
 * tone over the stage (`PresenceStage`, `CanvasPresence`), and every family draws each change in the
 * colour of who made it (`WhoContext`). What the person is told of their own edits shows on one line
 * above the dock (`NoticeLine`). A room that ends for good turns the stage read only.
 *
 * A review of more than one diagram opens it on one of its Mermaid diagrams, `block`, by its Edit
 * (`ReviewView`): Back to the review, at the card's top left, and Esc with nothing selected and no
 * tool to leave, go back to it (`onBack`).
 */
export function DiagramReviewView({
	ask,
	onReplied,
	closed,
	block = ONLY,
	onBack,
}: {
	readonly ask: DiagramAsk;
	readonly onReplied: () => void;
	/** What a closed review's card adds (`ClosedView`). */
	readonly closed?: ClosedParts;
	/** The diagram shown, by its block's number from 1: a review of one diagram's only block. */
	readonly block?: number;
	/** Back to the review the diagram is one block of, where Edit opened it. */
	readonly onBack?: () => void;
}) {
	const back = onBack === undefined ? {} : { onBack };

	return closed === undefined ? (
		<Working ask={ask} onReplied={onReplied} number={block} {...back} />
	) : (
		<Mode
			ask={ask}
			onReplied={onReplied}
			closed={closed}
			number={block}
			source={carriedSource(ask, block) ?? diagramOf(ask, block).source}
			{...back}
		/>
	);
}

/**
 * An open review's diagram mode, on the diagram's working document; once the person's reply carried
 * their edits to the agent, on the source it carried, read only.
 */
function Working({
	ask,
	onReplied,
	number,
	onBack,
}: {
	readonly ask: DiagramAsk;
	readonly onReplied: () => void;
	readonly number: number;
	readonly onBack?: () => void;
}) {
	const held = useWorkings(ask).get(number);
	// A part of the thread's room while diagram mode shows it, whether or not a reply carried it.
	const diagram = useDiagramRoom(held);
	const carried = carriedSource(ask, number);
	const working = carried === undefined ? held : undefined;
	const state = useWorkingState(working);

	const source =
		carried ?? (working === undefined ? diagramOf(ask, number).source : working.source());

	// The state is read for its history; its document is the source above.
	const undoable = state !== undefined && undoDepth(state) > 0;
	const redoable = state !== undefined && redoDepth(state) > 0;

	return (
		<Mode
			ask={ask}
			onReplied={onReplied}
			number={number}
			source={source}
			working={working}
			diagram={diagram}
			onUndo={working === undefined || !undoable ? null : () => void working.undo()}
			onRedo={working === undefined || !redoable ? null : () => void working.redo()}
			{...(onBack === undefined ? {} : { onBack })}
		/>
	);
}

function Mode({
	ask,
	onReplied,
	closed,
	number,
	source,
	working,
	diagram,
	onUndo = null,
	onRedo = null,
	onBack,
}: {
	readonly ask: DiagramAsk;
	readonly onReplied: () => void;
	readonly closed?: ClosedParts;
	/** The diagram's block, by its number from 1. */
	readonly number: number;
	/** Back to the review, where Edit opened the diagram from it. */
	readonly onBack?: (() => void) | undefined;
	/** The source the stage draws: the working one, or the one a reply carried, or the last round's. */
	readonly source: string;
	/**
	 * The diagram's working document, which the source panel types in: none for a closed review, or
	 * once a reply carried the source shown.
	 */
	readonly working?: WorkingDocument | undefined;
	/** The diagram's part of the thread's room: who else is in it, where they point, what they change. */
	readonly diagram?: DiagramRoom | undefined;
	readonly onUndo?: (() => void) | null;
	readonly onRedo?: (() => void) | null;
}) {
	const wide = useWide();
	const me = useMe();
	const live = ask.status === "awaiting_human";
	const { decide } = useMoves(ask);
	// While it is the agent's move: Dismiss, for a review whose agent has gone.
	const waitingDock = useWaitingDock(ask, onReplied);
	const seen = useSeen(diagram);
	const readOnly = useReadOnly(ask, closed !== undefined, seen);
	const block = diagramOf(ask, number);
	// The family is the type's, which the agent's source says; a closed one's, the source it shows.
	const typed = useFamily(closed === undefined ? block.source : source);
	const family = typed?.family;
	// What Mermaid made of the source once typing paused: the drawing shows its last good one.
	const settled = useSettled(source);
	const faded = settled !== undefined && settled.error !== null;
	// A plan's fences take no comments in diagram mode: a comment names a block, and a fence is one
	// part of a markdown block's text.
	const commenting = live && decide && !(ask.kind === "review" && ask.plan);

	// The sources the notes on the diagram count their lines in, as Mermaid reads them: the one drawn,
	// which the person's own count in, and each round's that has notes sent on it.
	const drawnSource = settled?.good ?? source;
	const noted = useMemo(() => notedSources(ask, number), [ask, number]);
	const readings = useReadings(useMemo(() => [drawnSource, ...noted], [drawnSource, noted]));

	const readingFor = (note: {
		readonly draft: boolean;
		readonly round: number;
	}): Reading | undefined =>
		readings.get(note.draft ? drawnSource : (linedSource(ask, note.round, number) ?? drawnSource));

	const notes = useCommenting(ask, {
		commenting,
		layout: DIAGRAM_LAYOUT,
		closed: closed !== undefined,
		diagram: {
			block: number,
			placeWords: (comment: Placed) => {
				const on = shownOn(comment.on);

				return on === undefined
					? ""
					: placeWords(on, readingFor({ draft: isDraft(comment), round: comment.round }));
			},
		},
	});

	// The person's notes on the diagram's lines, kept on their parts as the working source changes.
	useCarriedNotes(working, notes.draft, number);

	const [tool, setTool] = useState<Tool>("select");

	// Open at first where the source is the only editor: a type only it edits, or one that won't parse.
	const [sourceOpen, toggleSource] = useSourceOpen(
		family === undefined ? undefined : family === "source",
	);

	// What is selected, on the drawing or by the caret in a statement.
	const [selected, setSelected] = useState<ReadonlyArray<Part>>([]);
	// Where the caret is in the source while the panel has focus: the room hears it with the selection.
	const [caret, setCaret] = useState<number | undefined>(undefined);
	const notices = useNotices(diagram, seen);
	const { known, you, selections, shown } = seen;

	// Who made a change, as every family's marks draw it, by who the tab has seen in the room.
	const who = useMemo(() => {
		const basis = { ...NOBODY, you, known };

		return (author: Author) => whoOf(basis, author);
	}, [you, known]);

	const acts = useMemo(
		(): StageActs => ({ point: (pointing) => diagram?.point(pointing), notify: notices.notify }),
		[diagram, notices.notify],
	);

	// The room hears each change of what is selected, and of the caret while the source has focus.
	useEffect(() => {
		diagram?.select(selected, caret);
	}, [diagram, selected, caret]);

	// A person's room tone, for the edge of the lines they changed: none for no one present.
	const toneOf = useCallback(
		(person: string) => {
			const by = who({ kind: "peer", id: person });

			return by.kind === "peer" ? by.tone : undefined;
		},
		[who],
	);

	// Each peer's caret in the source, while their panel has focus.
	const carets = useMemo(
		(): ReadonlyArray<PeerCaret> =>
			shown
				? [...selections.values()].flatMap((selection) => {
						const person = known.get(selection.by);

						return person === undefined || selection.caret === undefined
							? []
							: [
									{
										key: selection.client,
										offset: selection.caret,
										name: person.name,
										color: toneColor(person.tone),
									},
								];
					})
				: [],
		[shown, selections, known],
	);

	// A phone's card opens folded, to leave the stage the screen.
	const [folded, setFolded] = useState(!wide);
	const [zoom, setZoom] = useState(1);
	// The outline Add a box adds a flowchart's boxes in, chosen on the rail (design §6).
	const [outline, setOutline] = useState("rect");
	const outlined = typed?.type !== undefined && FLOWCHART_TYPES.has(typed.type);
	const drawn = useRef({ width: 0, height: 0 });
	// A box-and-arrow diagram is drawn on the canvas, which zooms and fits itself.
	const canvas = family === "canvas";
	const canvasControls = useRef<CanvasControls>(null);
	// A gantt chart zooms its days and fits itself.
	const gantt = family === "gantt";
	const ganttControls = useRef<GanttControls>(null);
	const stage = useRef<HTMLDivElement>(null);
	const [card, cardSize] = useSize();
	const [docked, dockSize] = useSize();
	const [railed, railSize] = useSize();
	const [sheeted, sheetSize] = useSize();
	const railBox = useRef<HTMLDivElement | null>(null);

	// The notes' pins: on the parts of the drawing each is on, and on their first lines in the source
	// where they are counted in the source it shows.
	const diagramNotes = notes.diagram;
	const pinned: ReadonlyArray<DiagramPin> = diagramNotes?.pins ?? [];

	const partPins = pinned.flatMap((pin): Array<PartPin> => {
		const part = partOn(pin.on, readingFor(pin));

		return part === undefined ? [] : [{ id: pin.id, number: pin.number, mine: pin.mine, part }];
	});

	const panelSource = working?.source() ?? source;

	const linePins = pinned.flatMap((pin): Array<LinePin> =>
		pin.on.lines !== undefined && (pin.draft || linedSource(ask, pin.round, number) === panelSource)
			? [{ id: pin.id, number: pin.number, mine: pin.mine, line: pin.on.lines.start }]
			: [],
	);

	/** A pin pressed: its note shown in the card, opened if folded, or on a phone, in the sheet. */
	const showPin = (id: string) => {
		if (wide) {
			setFolded(false);
		}

		diagramNotes?.show(id);
	};

	/**
	 * Comment on a part's toolbar: the composer opens in the card's list, naming the part. A box, a
	 * group or a participant is noted by its id; anything else by its statement's lines in the
	 * working source as it is now (spec §5.2).
	 */
	const commentOn = (part: Part) => {
		if (diagramNotes === null) {
			return;
		}

		setFolded(false);

		if (byId(part)) {
			diagramNotes.begin({ block: number, region: part.id });

			return;
		}

		void readingOf(working?.source() ?? source).then((reading) => {
			const on = reading === null ? undefined : anchorOn(number, part, reading.map);

			if (on !== undefined) {
				diagramNotes.begin(on, part);
			}
		});
	};

	/** Comment on a chart's row: a note on its statement's lines, holding the row they are. */
	const commentOnLines = (lines: { readonly start: number; readonly end: number }) => {
		if (diagramNotes === null) {
			return;
		}

		setFolded(false);
		const on = { block: number, lines: { start: lines.start, end: lines.end } };

		void readingOf(working?.source() ?? source).then((reading) => {
			const row = reading?.map.statements
				.find((each) => each.line === lines.start && each.endLine === lines.end)
				?.declares.find((part) => part.kind === "row");

			diagramNotes.begin(on, row);
		});
	};

	/** A source's line picked by its number: a note on it, the card opened to write it. */
	const commentOnLine = (line: number, extend: boolean) => {
		setFolded(false);
		diagramNotes?.onLine(line, extend);
	};

	const noting = commenting && diagramNotes !== null;

	const rails = useCallback(
		(element: HTMLDivElement | null) => {
			railBox.current = element;

			return railed(element);
		},
		[railed],
	);

	const onDrawn = useCallback((size: { readonly width: number; readonly height: number }) => {
		drawn.current = size;
	}, []);

	// The room the card, the dock, the rail and an open source panel leave the drawing, 12 clear of
	// each and of the list's edge, where the stage starts (spec §7.1): the rail is 72 wide at the
	// stage's right edge. A phone's source sheet covers the dock.
	const insets: Insets = wide
		? {
				top: 24 + cardSize.height + 12,
				right: 72 + 12 + (sourceOpen ? SOURCE_ROOM : 0),
				bottom: (dockSize.height === 0 ? 0 : 12 + dockSize.height) + 12,
				left: 12,
			}
		: {
				// Under the phone's bar (44) and the card.
				top: 44 + cardSize.height + 12,
				right: railSize.width + 24,
				bottom:
					(sourceOpen ? sheetSize.height : dockSize.height === 0 ? 0 : dockSize.height + 12) + 12,
				left: 12,
			};

	const zoomTo = (to: Zoom) => {
		if (canvas) {
			canvasControls.current?.zoom(to);
		} else if (gantt) {
			ganttControls.current?.zoom(to);
		} else if (to === "reset") {
			setZoom(1);
		} else if (to === "in") {
			setZoom((was) => ZOOM_LEVELS.find((level) => level > was + 0.001) ?? was);
		} else if (to === "out") {
			setZoom((was) => ZOOM_LEVELS.findLast((level) => level < was - 0.001) ?? was);
		} else {
			const scroller = stage.current;
			const { width, height } = drawn.current;

			if (scroller === null || width === 0 || height === 0) {
				return;
			}

			// Fit is never above 100%, and goes down to 50% only when the person presses it.
			const room = Math.min(
				(scroller.clientWidth - insets.left - insets.right) / width,
				(scroller.clientHeight - insets.top - insets.bottom) / height,
			);

			setZoom(Math.min(1, Math.max(LEAST, room)));
		}
	};

	// The rail's keys (spec §7.3, §7.8), where a tool key works: the stage or the rail has focus, or
	// nothing has. Never while a field or the source is typed in. A tool the person can't use now,
	// greyed on the rail, does nothing; the view's keys and the source always work.
	useInboxKeys((event) => {
		const key = railKey(event);
		const target = event.target;

		if (key === undefined || event.repeat || isTyping(target)) {
			return;
		}

		const onPage = target === document.body || target === document.documentElement;

		const within =
			// oxlint-disable-next-line @nkzw/no-instanceof -- a shape check would also pass other realms' nodes
			target instanceof Node &&
			(stage.current?.contains(target) === true || railBox.current?.contains(target) === true);

		if (!onPage && !within) {
			return;
		}

		const stopped = readOnly ?? (faded ? HELD_LINE : null);

		switch (key.kind) {
			case "tool": {
				const spec = TOOLS[family ?? "source"].flat().find((each) => each.tool === key.tool);
				const groupless = key.tool === "group" && typed?.type === "er";

				if (spec === undefined || (spec.edits && (stopped !== null || groupless))) {
					return;
				}

				setTool(key.tool);
				break;
			}

			case "source":
				toggleSource();
				break;
			case "undo":
				if (readOnly !== null || onUndo === null) {
					return;
				}

				onUndo();
				break;
			case "redo":
				if (readOnly !== null || onRedo === null) {
					return;
				}

				onRedo();
				break;
			case "zoom":
				zoomTo(key.to);
				break;
			case "group":
				canvasControls.current?.group();
				break;
			case "ungroup":
				canvasControls.current?.ungroup();
				break;
			case "escape":
				// What Esc leaves, the first it finds: what the canvas is in the middle of, a tool for
				// Select, the selection; with none of them, the review Edit opened this from.
				if (canvasControls.current?.escape() === true) {
					break;
				}

				if (tool !== "select") {
					setTool("select");
				} else if (selected.length > 0) {
					setSelected([]);
				} else {
					onBack?.();
				}

				break;
		}

		event.preventDefault();
	});

	// An update's reply, and a plan's answer, is sent from the update or the plan, where Back goes: here
	// the dock says the edits go with it.
	const dock =
		closed !== undefined ? null : ask.kind === "update" || ask.plan ? (
			live ? (
				<p
					role="status"
					className="rounded-xl bg-(--loopback-dock,#1c1d22) px-4 py-3 text-[14px] leading-5 text-kumo-subtle"
				>
					Your edits go to {agentOf(ask, me)} with your{" "}
					{ask.kind === "update" ? "reply on the update" : "answer on the plan"}.
				</p>
			) : null
		) : live ? (
			<ReviewDock
				ask={ask}
				onReplied={onReplied}
				{...notes.dock}
				placeholder={`Tell ${agentOf(ask, me)} what to change`}
			/>
		) : (
			(waitingDock ?? null)
		);

	const fold = <FoldButton folded={folded} onToggle={() => setFolded(!folded)} />;

	// The way back to the review Edit opened this from, at the card's top left.
	const back =
		onBack === undefined ? null : (
			<button
				type="button"
				onClick={onBack}
				className="-ml-2 flex h-8 w-fit shrink-0 items-center gap-1.5 rounded-lg px-2 text-[14px] leading-5 font-medium text-kumo-subtle transition-colors hover:bg-(--loopback-row-on,#ffffff17) hover:text-kumo-default md:mb-1.5"
			>
				<ArrowLeft size={16} aria-hidden />
				{ask.kind === "update"
					? "Back to the update"
					: ask.plan
						? "Back to the plan"
						: "Back to the review"}
			</button>
		);

	// A phone's fold is at the header's right, as d5 draws it; a wide screen's beside the title, so
	// the header keeps Snooze and Share on its line in a card 600 wide.
	const header = (
		<CardHeader
			ask={ask}
			actions={
				wide ? (
					closed?.actions
				) : (
					<>
						{closed?.actions}
						{fold}
					</>
				)
			}
		/>
	);

	const quoted = notes.part({ block: "title" }, FIELD_NAMES.title, (hooks) => (
		<QuotedLine
			text={ask.prompt.title}
			{...hooks}
			line={(words) => <h1 className={CARD_TITLE}>{words}</h1>}
		/>
	));

	const title = wide ? (
		<div className="flex items-start gap-3">
			<div className="min-w-0 flex-1">{quoted}</div>
			<div className="-mt-[3px]">{fold}</div>
		</div>
	) : (
		quoted
	);

	const counted = closed?.snapshot !== undefined || (closed !== undefined && notes.countsComments);

	// A review's summary sits under its title; an update's words are on the update, where Back goes.
	const summary = ask.kind === "review" ? ask.prompt.summary : undefined;

	const opened = folded ? null : (
		<>
			{closed?.reason}
			{summary === undefined ? null : (
				<div className="pt-2.5">
					{notes.part({ block: "summary" }, FIELD_NAMES.summary, (hooks) => (
						<Prose text={summary} className={SUMMARY} {...hooks} />
					))}
				</div>
			)}
			{diagramNotes?.list}
			{counted ? (
				<div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-4">
					{closed?.snapshot === undefined ? null : (
						<h2 className="text-[15px] leading-[22px] font-semibold text-kumo-subtle">
							{closed.snapshot}
						</h2>
					)}
					{notes.countLine}
				</div>
			) : null}
			{notes.dropped === null ? null : <div className="pt-4">{notes.dropped}</div>}
			{notes.openLine === null ? null : (
				<p className="pt-4 text-[15px] leading-[22px] text-kumo-subtle">{notes.openLine}</p>
			)}
			{notes.earlier}
			{notes.answered}
			{notes.closedComments === null ? null : <div className="pt-4">{notes.closedComments}</div>}
			{closed === undefined ? <Thread ask={ask} {...notes.thread} /> : closed.after}
		</>
	);

	const rail = (
		<DiagramRail
			family={family}
			readOnly={readOnly}
			noGroups={typed?.type === "er" ? NO_GROUPS : null}
			tool={tool}
			onTool={setTool}
			held={faded ? HELD_LINE : null}
			source={sourceOpen}
			onSource={toggleSource}
			onUndo={readOnly === null ? onUndo : null}
			onRedo={readOnly === null ? onRedo : null}
			zoom={zoom}
			onZoom={zoomTo}
			phone={!wide}
			{...(outlined ? { outline, onOutline: setOutline } : {})}
		/>
	);

	// Nothing until Mermaid has said the type, then the family's own drawing.
	const drawing =
		family === undefined ? null : family === "sequence" ? (
			<Sequence
				source={settled?.good ?? source}
				working={working}
				editable={readOnly === null && !faded}
				caption={block.caption}
				faded={faded}
				insets={insets}
				tool={tool}
				onTool={setTool}
				selected={selected}
				onSelect={setSelected}
				zoom={zoom}
				onDrawn={onDrawn}
				stage={stage}
				dotted={!wide}
				phone={!wide}
				{...(noting ? { onComment: commentOn } : {})}
				pins={partPins}
				onPin={showPin}
			/>
		) : family === "chart" ? (
			<ChartStage
				source={source}
				good={settled?.good}
				faded={faded}
				working={working}
				stopped={readOnly ?? (faded ? HELD_LINE : null)}
				insets={insets}
				stage={stage}
				phone={!wide}
				onComment={noting ? commentOnLines : undefined}
				draw={(drawn) => (
					<Drawing
						source={drawn}
						caption={block.caption}
						zoom={zoom}
						faded={faded}
						onDrawn={onDrawn}
					/>
				)}
			/>
		) : canvas ? (
			<Canvas
				authors={working}
				source={settled?.good ?? source}
				caption={block.caption}
				faded={faded}
				insets={insets}
				tool={tool}
				selected={selected}
				onSelect={setSelected}
				onZoomed={setZoom}
				controls={canvasControls}
				stage={stage}
				dotted={!wide}
				working={readOnly === null ? working : undefined}
				sent={working?.sent}
				onTool={setTool}
				phone={!wide}
				onComment={noting ? commentOn : undefined}
				pins={partPins}
				onPin={showPin}
				keep={`${heldKey(me, ask)}:${ask.version}:${number}`}
				outline={outlined ? outline : undefined}
			/>
		) : gantt ? (
			<GanttView
				source={settled?.good ?? source}
				working={working}
				editable={readOnly === null && !faded}
				caption={block.caption}
				faded={faded}
				insets={insets}
				tool={tool}
				onTool={setTool}
				selected={selected}
				onSelect={setSelected}
				onZoomed={setZoom}
				controls={ganttControls}
				stage={stage}
				phone={!wide}
				onComment={noting ? commentOn : undefined}
				pins={partPins}
				onPin={showPin}
			/>
		) : (
			<Stage
				source={settled?.good ?? source}
				caption={block.caption}
				family={family}
				tool={tool}
				zoom={zoom}
				faded={faded}
				insets={insets}
				stage={stage}
				onDrawn={onDrawn}
				dotted={!wide}
			/>
		);

	// The source panel types in the working document; without one, it shows the source drawn.
	const panel = (place: "card" | "sheet") => (
		<SourcePanel
			document={working ?? source}
			readOnly={readOnly !== null}
			settled={settled}
			selected={selected}
			onSelect={setSelected}
			toneOf={toneOf}
			carets={carets}
			onCaret={setCaret}
			onClose={toggleSource}
			onLeave={() => railBox.current?.querySelector<HTMLElement>('[aria-label="Source"]')?.focus()}
			onLine={noting ? commentOnLine : undefined}
			pins={linePins}
			onPin={showPin}
			place={place}
		/>
	);

	// The stage, the others on it, and what the person is told of their own edits.
	const staged = (
		<>
			<PresenceStage family={family}>{drawing}</PresenceStage>
			<NoticeLine notices={notices} insets={insets} />
		</>
	);

	// What every part of diagram mode reads of the room: who changed what, and where to say pointing.
	const inRoom = (children: ReactNode) => (
		<WhoContext value={who}>
			<ActsContext value={acts}>
				<SeenContext value={seen}>{children}</SeenContext>
			</ActsContext>
		</WhoContext>
	);

	if (wide) {
		return inRoom(
			<CommentingLayer notes={notes}>
				{/*
				 * The stage: everything right of the list, from its edge to 12 from the window's right, as
				 * the inbox's canvas gives it (`inbox.tsx`, `[data-stage]`).
				 */}
				<div data-stage="" className="relative flex min-h-0 flex-1">
					{staged}
					{/*
					 * 24 from the list's edge and from the top; 24 short of the source panel where it is
					 * open, else of the rail: 512 beside the panel at 1440, as d1 draws it. Beside the panel
					 * it is narrower (352 at 1280), so its words take more lines: it may take half the
					 * stage's height there, where it takes 40% at full width, so a short thread's last reply
					 * shows whole.
					 */}
					<article
						ref={card}
						className={`surface-card absolute top-6 left-6 z-10 flex flex-col overflow-y-auto px-5 pt-[18px] pb-5 ${
							sourceOpen
								? "max-h-[50dvh] w-[min(600px,calc(100%_-_504px))]"
								: "max-h-[40dvh] w-[min(600px,calc(100%_-_132px))]"
						}`}
					>
						{back}
						{header}
						{title}
						{opened}
					</article>
					{present(seen) ? (
						// Who is in the room: 12 left of the rail and 12 from the top.
						<div data-avatars="" className="absolute top-3 right-[84px] z-10">
							<Avatars seen={seen} />
						</div>
					) : null}
					{sourceOpen ? (
						// 360 wide, 12 left of the rail, from 12 under the top (under the avatars, while they
						// show) to 12 above the dock.
						<div
							className={`absolute right-[84px] z-10 w-[360px] ${present(seen) ? "top-16" : "top-3"}`}
							style={{ bottom: dock === null ? 12 : 12 + dockSize.height + 12 }}
						>
							{panel("card")}
						</div>
					) : null}
					{/* 12 from the top and the bottom, at the canvas's right edge. */}
					<div ref={rails} className="absolute top-3 right-0 bottom-3 z-10">
						{rail}
					</div>
					{dock === null ? null : (
						// Centred from the list's edge to 12 short of the rail, 24 in from each side: 820 at most;
						// 12 from the bottom, as the rail is.
						<div className="pointer-events-none absolute right-[84px] bottom-3 left-0 z-10 flex justify-center px-6">
							<div ref={docked} className="pointer-events-auto w-full max-w-[820px]">
								{dock}
							</div>
						</div>
					)}
				</div>
			</CommentingLayer>,
		);
	}

	return inRoom(
		<CommentingLayer notes={notes}>
			<div className="relative flex min-h-0 flex-1 flex-col">
				{staged}
				<div className="pointer-events-none relative z-10 flex min-h-0 flex-1 flex-col">
					<div className="pointer-events-auto px-5">
						<PhoneBar
							end={
								ask.status === "closed" ? (
									<SharedWith ask={ask} />
								) : (
									<>
										<Avatars seen={seen} bare />
										<SnoozeButton ask={ask} />
										<ShareButton ask={ask} />
									</>
								)
							}
						/>
					</div>
					<article
						ref={card}
						className="surface-card pointer-events-auto mx-3 flex max-h-[50dvh] shrink-0 flex-col overflow-y-auto px-4 pt-3 pb-4"
					>
						{back}
						{header}
						{title}
						{opened}
					</article>
					<div className="relative min-h-0 flex-1">
						<div
							ref={rails}
							className="pointer-events-auto absolute top-3 right-3 bottom-3 flex items-start"
						>
							{rail}
						</div>
					</div>
					{dock === null ? null : (
						// Under the source's sheet while it is open, out of reach until it closes.
						<div
							ref={docked}
							hidden={sourceOpen}
							className="pointer-events-auto mx-3 mb-[max(env(safe-area-inset-bottom),12px)]"
						>
							{dock}
						</div>
					)}
					{/* The room the sheet takes, so the rail stays whole above it. */}
					{sourceOpen ? <div ref={sheeted} aria-hidden className="h-[30dvh] shrink-0" /> : null}
				</div>
				{sourceOpen ? panel("sheet") : null}
			</div>
		</CommentingLayer>,
	);
}
