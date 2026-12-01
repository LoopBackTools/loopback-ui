import { diagramPositions } from "@loopbacktools/client";
import {
	ConnectionMode,
	getViewportForBounds,
	ReactFlow,
	ReactFlowProvider,
	useReactFlow,
} from "@xyflow/react";
import type {
	EdgeChangeset,
	FitViewOptions,
	NodeChangeset,
	OnMove,
	ReactFlowProps,
	SelectionChange,
	Viewport,
} from "@xyflow/react";
import { Predicate } from "effect";
import {
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import type { Ref, RefObject } from "react";
import { read } from "../mermaid.ts";
import type { CanvasModel } from "../model.ts";
import { ZOOM_LEVELS } from "../rail.tsx";
import type { Tool, Zoom } from "../rail.tsx";
import type { Part } from "../statements.ts";
import { ArrowView } from "./arrow.tsx";
import { BoxView, EndView, FrameView } from "./box.tsx";
import { flowOf, idOfPart } from "./flow.ts";
import type { ArrowEdge, CanvasNode } from "./flow.ts";
import { extentOf, place } from "./layout.ts";
import type { Placed, Rect, Size } from "./layout.ts";

/** The room each part floating over the stage takes, in pixels, for the diagram to sit clear of. */
export interface Insets {
	readonly top: number;
	readonly right: number;
	readonly bottom: number;
	readonly left: number;
}

/** The least and the most a view zooms to, as the rail's levels go: Fit goes no lower. */
const LEAST = 0.5;
const MOST = 2;

/**
 * Where a diagram `size` long from `from` sits in a room `room` long from `inset`, along one way:
 * centred where it fits, else from the room's start.
 */
const along = (from: number, size: number, room: number, inset: number): number =>
	size <= room ? inset + (room - size) / 2 - from : inset - from;

/**
 * The first view (spec §7.1): 100%, the diagram centred in the stage less the card, the dock, the
 * rail and an open panel (`insets`); where it is too large for that room, at its top left there,
 * along each way it doesn't fit. Never a `fitView`: every word stays 14px.
 */
export const firstView = (bounds: Rect, stage: Size, insets: Insets): Viewport => ({
	x: along(bounds.x, bounds.width, stage.width - insets.left - insets.right, insets.left),
	y: along(bounds.y, bounds.height, stage.height - insets.top - insets.bottom, insets.top),
	zoom: 1,
});

/**
 * How Fit (⇧1) fits: in the same room as the first view, its padding in pixels on each side, never
 * above 100% (spec §7.9) and never below 50%. React Flow 13 reads a bare number as pixels, and fits
 * to 5% without one.
 */
export const fitOptions = (insets: Insets): FitViewOptions<CanvasNode> => ({
	maxZoom: 1,
	minZoom: LEAST,
	padding: {
		top: `${Math.round(insets.top)}px`,
		right: `${Math.round(insets.right)}px`,
		bottom: `${Math.round(insets.bottom)}px`,
		left: `${Math.round(insets.left)}px`,
	},
});

/**
 * What a screen reader is told a box or an arrow takes: React Flow's own words offer Delete, which a
 * read-only canvas doesn't.
 */
const SELECTS = "Press Enter or Space to select it.";

const READ_ONLY_WORDS = {
	"node.a11yDescription.default": SELECTS,
	"node.a11yDescription.keyboardDisabled": SELECTS,
	"edge.a11yDescription.default": SELECTS,
};

/**
 * React Flow's settings for the canvas, by the tool in use and the pointer (spec §7.3, §7.9; the
 * 2026-11-28 reading of React Flow 13). Always dark, whatever the system's mode. Read only: nothing
 * is dragged, joined or deleted, while boxes and arrows are selected; a selected arrow is drawn over
 * what it crosses. 50% to 200%. A tap never moves a box: a drag starts past 3px with a mouse or
 * trackpad and past 8px with a finger, and a pan past 1px and 8px. With Select and a fine pointer, a
 * drag on the empty stage selects what it frames and the middle button or Space pans, as two
 * fingers scrolling do; with Pan, or a finger, a drag pans and a pinch zooms.
 */
export const flowProps = (tool: Tool, coarse: boolean): ReactFlowProps<CanvasNode, ArrowEdge> => {
	const panning = coarse || tool === "pan";

	return {
		forceColorMode: "dark",
		nodesDraggable: false,
		nodesConnectable: false,
		edgesReconnectable: false,
		elementsSelectable: true,
		deleteKeyCode: null,
		minZoom: LEAST,
		maxZoom: MOST,
		elevateEdgesOnSelect: true,
		zoomOnDoubleClick: false,
		nodeDragThreshold: coarse ? 8 : 3,
		paneDragThreshold: coarse ? 8 : 1,
		panOnDrag: panning ? true : [1],
		selectionOnDrag: !panning,
		panOnScroll: !coarse,
		connectionMode: ConnectionMode.Loose,
		// React Flow's attribution link is hidden, as decided on 2026-12-01, without a Pro subscription.
		proOptions: { hideAttribution: true },
		ariaLabelConfig: READ_ONLY_WORDS,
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

/** A diagram's model and where each part of it is drawn. */
interface Laid {
	readonly model: CanvasModel;
	readonly placed: Placed;
}

/**
 * What `source` draws, once Mermaid has read it and its boxes are placed: `undefined` until then.
 * While a changed source is read and placed, the last one stays; one Mermaid refuses, or that
 * isn't a box-and-arrow diagram, leaves it.
 */
const useLaid = (source: string): Laid | undefined => {
	const [laid, setLaid] = useState<Laid | undefined>(undefined);

	useEffect(() => {
		let current = true;

		const run = async (): Promise<Laid | undefined> => {
			const answer = await read(source);

			if (!answer.ok || answer.value.family !== "canvas") {
				return undefined;
			}

			return { model: answer.value, placed: await place(answer.value, diagramPositions(source)) };
		};

		run().then(
			(next) => {
				if (current && next !== undefined) {
					setLaid(next);
				}
			},
			() => {
				// Mermaid or ELK didn't load: the drawing stays as it was, and the next change asks again.
			},
		);

		return () => {
			current = false;
		};
	}, [source]);

	return laid;
};

const UNMEASURED = { width: 0, height: 0 } as const;

/** What the canvas's rail asks of it: a step in or out, back to 100%, or to fit. */
export interface CanvasControls {
	readonly zoom: (to: Zoom) => void;
}

export interface CanvasProps {
	/** The source to draw: the last one Mermaid took. */
	readonly source: string;
	readonly caption: string | undefined;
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
}

/**
 * A box-and-arrow diagram on React Flow (spec §7.3), read only: its boxes where the source puts
 * them, else laid out (`place`), its arrows between them, its groups framing theirs. The person
 * selects boxes, frames and arrows, and the source panel follows (`selected`, `onSelect`); they pan
 * and zoom, and the rail steps the zoom and fits (`controls`). It opens at 100%, centred in the room
 * the floating parts leave.
 */
export function Canvas(props: CanvasProps) {
	return (
		<ReactFlowProvider>
			<Flow {...props} />
		</ReactFlowProvider>
	);
}

function Flow({
	source,
	caption,
	faded,
	insets,
	tool,
	selected,
	onSelect,
	onZoomed,
	controls,
	stage: stageRef,
	dotted,
}: CanvasProps) {
	const laid = useLaid(source);
	const coarse = useCoarse();
	const flow = useReactFlow<CanvasNode, ArrowEdge>();
	const [stage, setStage] = useState<Size>(UNMEASURED);

	const [first, setFirst] = useState<Viewport | undefined>(undefined);
	// What Fit reads when it is pressed: the room left now, what is drawn, and the stage's size.
	const insetsNow = useRef(insets);
	const laidNow = useRef(laid);
	const stageNow = useRef(stage);

	useLayoutEffect(() => {
		insetsNow.current = insets;
		laidNow.current = laid;
		stageNow.current = stage;
	}, [insets, laid, stage]);

	const measured = useCallback(
		(element: HTMLDivElement | null) => {
			stageRef.current = element;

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
			};
		},
		[stageRef],
	);

	// The first view, once the diagram is first placed, in the room the stage has then.
	useLayoutEffect(() => {
		if (first === undefined && laid !== undefined) {
			setFirst(firstView(extentOf(laid.placed), stage, insetsNow.current));
		}
	}, [first, laid, stage]);

	/**
	 * Fits everything drawn, the frames and the starts and ends with the boxes, as `fitView` fits the
	 * nodes it has measured (`getViewportForBounds`, with `fitOptions`), at once: `fitView` waits for
	 * the next frame and for every node's measure.
	 */
	const fit = useCallback(() => {
		const drawnLaid = laidNow.current;

		if (drawnLaid === undefined) {
			return;
		}

		const options = fitOptions(insetsNow.current);
		const { width, height } = stageNow.current;

		void flow.setViewport(
			getViewportForBounds(
				extentOf(drawnLaid.placed),
				width,
				height,
				options.minZoom,
				options.maxZoom,
				options.padding,
			),
		);
	}, [flow]);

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
		}),
		[flow, fit],
	);

	const drawn = useMemo(
		() => (laid === undefined ? undefined : flowOf(laid.model, laid.placed, selected)),
		[laid, selected],
	);

	// What is selected as React Flow last said it, by its ids: a click selects a node and clears
	// the edges at once, in two calls before the next draw.
	const chosen = useRef<ReadonlySet<string>>(new Set());
	const drawnNow = useRef(drawn);

	useLayoutEffect(() => {
		chosen.current = new Set(selected.flatMap((part) => idOfPart(part) ?? []));
		drawnNow.current = drawn;
	}, [selected, drawn]);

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
				...(drawnNow.current?.nodes ?? []).flatMap((node) =>
					node.type !== "end" && next.has(node.id) ? [node.data.part] : [],
				),
				...(drawnNow.current?.edges ?? []).flatMap((edge) =>
					next.has(edge.id) && edge.data !== undefined ? [edge.data.part] : [],
				),
			];

			onSelect(parts);
		},
		[onSelect],
	);

	const onNodesChange = useCallback(
		(changes: NodeChangeset<CanvasNode>) => choose(changes.getByType("select")),
		[choose],
	);

	const onEdgesChange = useCallback(
		(changes: EdgeChangeset<ArrowEdge>) => choose(changes.getByType("select")),
		[choose],
	);

	const onMove: OnMove = useCallback((_event, viewport) => onZoomed(viewport.zoom), [onZoomed]);
	const settings = useMemo(() => flowProps(tool, coarse), [tool, coarse]);

	return (
		<div
			ref={measured}
			className={`absolute inset-0 ${dotted ? "canvas-dots" : ""} ${faded ? "opacity-50" : ""}`}
		>
			{drawn === undefined || first === undefined ? null : (
				<ReactFlow<CanvasNode, ArrowEdge>
					{...settings}
					className="loopback-canvas"
					aria-label={caption ?? "A diagram"}
					nodes={drawn.nodes}
					edges={drawn.edges}
					nodeTypes={NODE_TYPES}
					edgeTypes={EDGE_TYPES}
					defaultViewport={first}
					onNodesChange={onNodesChange}
					onEdgesChange={onEdgesChange}
					onMove={onMove}
				/>
			)}
		</div>
	);
}
