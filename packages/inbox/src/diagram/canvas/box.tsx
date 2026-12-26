import { Handle, NodeResizer, Position, useConnection } from "@xyflow/react";
import type { NodeProps, OnResize } from "@xyflow/react";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Characters, markedText } from "../../unseen.tsx";
import type { Side } from "../model.ts";
import { LEAST_SIZE, MOST_SIZE } from "../positions.ts";
import { colorOf, UNKNOWN_WORDS } from "../presence.tsx";
import type { Who } from "../room.ts";
import type { Part } from "../statements.ts";
import type { Marked } from "./edits.ts";
import type { BoxNode, EndNode, FrameNode } from "./flow.ts";
import { COVER, SIDES } from "./flow.ts";
import { GLYPHS, tileFill } from "./icons.ts";
import { POSITIONS } from "./lines.ts";
import {
	labelInset,
	lookOf,
	outlineLines,
	outlineMarks,
	outlineOf,
	outlinePath,
} from "./outlines.ts";
import type { Outline as OutlineKind } from "./outlines.ts";
import { TITLE } from "./title.ts";
import { PartChrome, useEditing } from "./toolbar.tsx";

/**
 * How a box, a group's frame and a state's start and end are drawn on the canvas (spec §7.9): a box
 * `#18191D` with a hairline edge and radius 12, its tile, its name at 15px and 600, its second line
 * and lines at 14px; a ring on each side an arrow joins.
 */

/** A box's fill, edge and shadow. */
const FILL = "#18191D";
const HAIRLINE = "#FFFFFF1F";
const SHADOW = "0 4px 14px #00000066";

/** The same shadow under a silhouette, which an SVG casts as a filter. */
const DROP_SHADOW = `drop-shadow(${SHADOW})`;

/** A selected part's edge and ring: the person's white, faint. */
const CHOSEN_EDGE = "#FFFFFF99";
const CHOSEN_RING = "#FFFFFF26";

/** The faint ring round an added box, in the colour of who added it: the person's white at 15%. */
const ringOf = (who: Who): string =>
	who.kind === "me" ? CHOSEN_RING : `color-mix(in srgb, ${colorOf(who)} 15%, transparent)`;

/**
 * A node's dots (design §1, §2): one at the middle of each side, where a line starts and ends. While
 * the person may edit, they show on hover over the box and on every box while a line is being drawn,
 * with a crosshair over each; a dot a line is snapping to lights up. One a line joins shows always,
 * small, where the person may only look. With the Connect tool a handle also covers the box, so a
 * drag from anywhere on it starts a line; it is never a line's end.
 */
function Dots({
	joined,
	cover = false,
	ends = true,
}: {
	readonly joined: ReadonlyArray<Side>;
	readonly cover?: boolean;
	/** Whether a line may start or end here: a state's start or end dot is no box to join. */
	readonly ends?: boolean;
}) {
	const { editable, arrowsFrom } = useEditing();
	const joinable = editable && ends && arrowsFrom !== undefined;
	const drawing = useConnection((connection) => connection.inProgress);

	return (
		<>
			{SIDES.map((side) => (
				<Handle
					key={side}
					id={side}
					type="source"
					position={POSITIONS[side]}
					isConnectable={joinable}
					className={
						joinable
							? `loopback-dot ${drawing ? "loopback-dot-shown" : ""}`
							: joined.includes(side)
								? "loopback-ring"
								: "opacity-0"
					}
				/>
			))}
			{cover && joinable && arrowsFrom === "anywhere" && !drawing ? (
				<Handle
					id={COVER}
					type="source"
					position={Position.Top}
					isConnectable
					isConnectableEnd={false}
					className="loopback-cover"
				/>
			) : null}
		</>
	);
}

/**
 * The badge at an added box's bottom left (spec §7.3, d1, §11.6): "You added" on the person's white,
 * or "Sam Rivera added", in another person's whole name, on their tone; 14px, 600, `#0A0A0A`, 22
 * high, over the box's lower edge. A box no one present added has none: its grey edge says so.
 */
function Added({ who }: { readonly who: Who }) {
	if (who.kind === "unknown") {
		return null;
	}

	return (
		<span
			className="pointer-events-none absolute -bottom-[11px] left-3 z-[1] h-[22px] rounded-md px-1.5 text-[14px] leading-[22px] font-semibold whitespace-nowrap text-[#0A0A0A]"
			style={{ backgroundColor: who.kind === "me" ? "#F5F5F5" : colorOf(who) }}
		>
			{who.kind === "me" ? "You added" : <Characters words={`${who.name} added`} />}
		</span>
	);
}

/** A box's edge where nothing marks it and it isn't selected, drawn only round a bare outline's strokes. */
const BARE_LINE = "#FFFFFF66";

/** What a state's dots are filled with, as its start and end are drawn (`EndView`). */
const DOT = "#C4C4C8";

/**
 * A box's outline, at the box's size (spec §7.3). A flowchart box's (`outline`) is Mermaid's own
 * silhouette, one SVG path (`outlinePath`), with the strokes inside it (a cylinder's lip) and what it
 * fills in its edge's colour (a state's dots); a text block's and a brace's have no fill and show
 * their edge only while selected or marked. Every other box is the board's box, radius 12.
 */
function Outline({
	outline,
	width,
	height,
	chosen,
	mark,
	children,
}: {
	readonly outline: OutlineKind | undefined;
	readonly width: number;
	readonly height: number;
	readonly chosen: boolean;
	/**
	 * Who changed it, and how: an added box's edge and ring and a changed one's edge, in the person's
	 * white, another person's tone, or grey for no one present.
	 */
	readonly mark: Marked | undefined;
	readonly children: ReactNode;
}) {
	const edge = mark === undefined ? (chosen ? CHOSEN_EDGE : HAIRLINE) : colorOf(mark.who);
	const stroke = mark === undefined ? 1 : 1.5;
	const added = mark?.how === "added";
	const ring = mark !== undefined && added ? ringOf(mark.who) : CHOSEN_RING;
	const ringed = chosen || added;
	const titled = mark?.who.kind === "unknown" ? { title: UNKNOWN_WORDS } : {};

	if (outline === undefined) {
		const style: CSSProperties = {
			backgroundColor: FILL,
			borderRadius: 12,
			boxShadow: ringed
				? `inset 0 0 0 ${stroke}px ${edge}, 0 0 0 3px ${ring}, ${SHADOW}`
				: `inset 0 0 0 ${stroke}px ${edge}, ${SHADOW}`,
		};

		return (
			<div className="relative h-full w-full" style={style} {...titled}>
				{children}
				{added ? <Added who={mark.who} /> : null}
			</div>
		);
	}

	const look = lookOf(outline);
	const silhouette = outlinePath(outline, width, height);
	const lines = outlineLines(outline, width, height);
	const dots = outlineMarks(outline, width, height);
	const edged = !look.bare || chosen || mark !== undefined;

	return (
		<div className="relative h-full w-full" {...titled}>
			<svg
				aria-hidden
				width={width}
				height={height}
				viewBox={`0 0 ${width} ${height}`}
				className="pointer-events-none absolute inset-0 overflow-visible"
				style={look.bare ? undefined : { filter: DROP_SHADOW }}
			>
				{ringed ? (
					<path
						d={silhouette}
						fill="none"
						stroke={ring}
						strokeWidth={6 + stroke}
						strokeLinejoin="round"
					/>
				) : null}
				<path
					data-outline=""
					d={silhouette}
					fill={look.bare ? "none" : FILL}
					stroke={edged ? edge : "none"}
					strokeWidth={stroke}
					strokeLinejoin="round"
				/>
				{lines === "" ? null : (
					<path
						d={lines}
						fill="none"
						stroke={edged ? edge : BARE_LINE}
						strokeWidth={stroke}
						strokeLinejoin="round"
						strokeLinecap="round"
					/>
				)}
				{dots === "" ? null : <path d={dots} fill={DOT} />}
			</svg>
			{children}
			{added ? <Added who={mark.who} /> : null}
		</div>
	);
}

/**
 * What a selected box is resized by: its edges and its corners. React Flow lets go of a finger that
 * holds one as soon as it is given another function to call, so each stays the same one however often
 * the box is drawn meanwhile.
 */
function SizeHandles({ part }: { readonly part: Part }) {
	const { actions } = useEditing();
	const now = useRef({ actions, part });

	useLayoutEffect(() => {
		now.current = { actions, part };
	}, [actions, part]);

	const onResizeStart = useCallback(() => {
		now.current.actions?.resizeStart(now.current.part);
	}, []);

	const onResize = useCallback<OnResize>((_event, rect) => {
		now.current.actions?.resize(now.current.part, rect);
	}, []);

	const onResizeEnd = useCallback(() => {
		now.current.actions?.resizeEnd();
	}, []);

	// Taken away under a finger, they never hear of its end.
	useEffect(() => onResizeEnd, [onResizeEnd]);

	return (
		<NodeResizer
			minWidth={LEAST_SIZE.width}
			minHeight={LEAST_SIZE.height}
			maxWidth={MOST_SIZE}
			maxHeight={MOST_SIZE}
			lineClassName="loopback-resize-line"
			handleClassName="loopback-resize-handle"
			onResizeStart={onResizeStart}
			onResize={onResize}
			onResizeEnd={onResizeEnd}
		/>
	);
}

/**
 * A box: its tile at the left where its type gives one, its name and second line beside it, and
 * its lines under them, a line each (a class's members, an entity's attributes). Each wraps inside
 * the room its outline leaves it (`labelInset`), centred where Mermaid centres it; the layout makes
 * the box tall enough for them, so none is cut short. Where Mermaid draws no words (a state's dot,
 * an hourglass, a bolt) none are drawn, and the name is the box's title.
 */
export function BoxView({ id, data, selected, width = 0, height = 0 }: NodeProps<BoxNode>) {
	const { box, rows, tile, sides, mark, part } = data;
	const { editable, actions } = useEditing();

	if (box.shape === "junction") {
		return (
			<div className="relative flex h-full w-full items-center justify-center">
				<Dots joined={sides} cover />
				<span aria-hidden className="size-2.5 rounded-full bg-[#6B6B75]" />
				<PartChrome id={id} part={part} />
			</div>
		);
	}

	// A state's choice is drawn as the diamond it is, as it always was.
	const outline = rows.outline ?? (box.shape === "choice" ? outlineOf("diamond") : undefined);
	const look = lookOf(outline);
	const inset = labelInset(outline, width, height);
	const Glyph = tile === undefined ? undefined : GLYPHS[tile.tile];

	return (
		<Outline outline={outline} width={width} height={height} chosen={selected} mark={mark}>
			<Dots joined={sides} cover />
			{editable && selected && actions !== undefined ? <SizeHandles part={part} /> : null}
			<PartChrome id={id} part={part} />
			{look.labelled ? (
				<div
					data-label=""
					className={`absolute flex flex-col justify-center ${look.centred ? "text-center" : ""}`}
					style={{ left: inset.x, top: inset.y, width: inset.width, height: inset.height }}
				>
					<div
						className={`flex min-w-0 items-center gap-3 ${look.centred ? "justify-center" : ""}`}
					>
						{tile === undefined || Glyph === undefined ? null : (
							<span
								aria-hidden
								className="flex size-8 shrink-0 items-center justify-center rounded-lg"
								style={{ backgroundColor: tileFill(tile.tint), color: tile.tint }}
							>
								<Glyph size={18} />
							</span>
						)}
						<div className="min-w-0 flex-1">
							<p
								title={markedText(rows.name)}
								className="break-words text-[15px] leading-5 font-semibold text-kumo-strong"
							>
								<Characters words={rows.name} />
							</p>
							{rows.second === undefined ? null : (
								<p
									title={markedText(rows.second)}
									className="break-words text-[14px] leading-5 text-kumo-subtle"
								>
									<Characters words={rows.second} />
								</p>
							)}
						</div>
					</div>
					{rows.lines.length === 0 ? null : (
						<ul className="mt-2 flex min-w-0 flex-col">
							{rows.lines.map((line, index) => (
								<li
									// Two members may read the same: a line's place tells them apart.
									key={index}
									title={markedText(line)}
									className="break-words text-[14px] leading-5 text-(--loopback-body)"
								>
									<Characters words={line} />
								</li>
							))}
						</ul>
					)}
				</div>
			) : (
				<span title={markedText(rows.name)} className="absolute inset-0" />
			)}
		</Outline>
	);
}

/** A group's frame: a hairline round what it holds, its name at the top left. */
export function FrameView({ id, data, selected }: NodeProps<FrameNode>) {
	const { group, sides, part } = data;

	return (
		<div
			className="relative h-full w-full rounded-2xl bg-[#FFFFFF05]"
			style={{ boxShadow: `inset 0 0 0 1px ${selected ? CHOSEN_EDGE : HAIRLINE}` }}
		>
			<Dots joined={sides} />
			<PartChrome id={id} part={part} />
			<p title={markedText(group.name)} className={`${TITLE} text-kumo-subtle`}>
				<Characters words={group.name} />
			</p>
		</div>
	);
}

/** A state diagram's start, a dot, and its end, a dot in a ring, as Mermaid draws them. */
export function EndView({ data }: NodeProps<EndNode>) {
	return (
		<div className="flex h-full w-full items-center justify-center">
			<Dots joined={[]} ends={false} />
			{data.kind === "start" ? (
				<span aria-hidden className="size-4 rounded-full bg-[#C4C4C8]" />
			) : (
				<span
					aria-hidden
					className="flex size-5 items-center justify-center rounded-full border-2 border-[#C4C4C8]"
				>
					<span className="size-2 rounded-full bg-[#C4C4C8]" />
				</span>
			)}
		</div>
	);
}
