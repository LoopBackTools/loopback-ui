import { Handle, Position, useConnection } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import type { CSSProperties, ReactNode } from "react";
import { Characters, markedText } from "../../unseen.tsx";
import type { Side } from "../model.ts";
import { colorOf, UNKNOWN_WORDS } from "../presence.tsx";
import type { Who } from "../room.ts";
import type { Marked } from "./edits.ts";
import type { BoxNode, EndNode, FrameNode } from "./flow.ts";
import { COVER, gripOf, POSITIONS } from "./flow.ts";
import { GLYPHS, tileFill } from "./icons.ts";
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

/** A selected part's edge and ring: the person's white, faint. */
const CHOSEN_EDGE = "#FFFFFF99";
const CHOSEN_RING = "#FFFFFF26";

/** The faint ring round an added box, in the colour of who added it: the person's white at 15%. */
const ringOf = (who: Who): string =>
	who.kind === "me" ? CHOSEN_RING : `color-mix(in srgb, ${colorOf(who)} 15%, transparent)`;

const SIDES: ReadonlyArray<Side> = ["L", "R", "T", "B"];

/**
 * A node's handles. A ring at the middle of each side, shown where an arrow joins it, drawn shown or
 * not so the page measures every side an arrow may name; it takes no pointer, so a drag anywhere on
 * a box moves it. While the person may edit with Select, a grip outside each side shows on hover, a
 * dot to drag an arrow from; with Connect, a handle covers the box (`cover`), so a drag from
 * anywhere on it starts one. While an arrow is being drawn, the cover takes its drop anywhere on the
 * box.
 */
function Rings({
	joined,
	cover = false,
	ends = true,
}: {
	readonly joined: ReadonlyArray<Side>;
	readonly cover?: boolean;
	/** Whether an arrow may start or end here: a state's start or end dot is no box to join. */
	readonly ends?: boolean;
}) {
	const { editable, arrowsFrom } = useEditing();
	const joinable = editable && ends;
	const drawing = useConnection((connection) => connection.inProgress);

	return (
		<>
			{SIDES.map((side) => (
				<Handle
					key={side}
					id={side}
					type="source"
					position={POSITIONS[side]}
					isConnectable={false}
					className={joined.includes(side) ? "" : "opacity-0"}
				/>
			))}
			{joinable && arrowsFrom === "grips"
				? SIDES.map((side) => (
						<Handle
							key={gripOf(side)}
							id={gripOf(side)}
							type="source"
							position={POSITIONS[side]}
							isConnectable
							className="loopback-grip"
						/>
					))
				: null}
			{cover && joinable && (arrowsFrom === "anywhere" || drawing) ? (
				<Handle
					id={COVER}
					type="source"
					position={Position.Top}
					isConnectable
					className={drawing ? "loopback-cover loopback-target" : "loopback-cover"}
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

/** Mermaid's outlines whose ends are round, drawn as a pill at the box's size. */
const ROUND = new Set(["stadium", "circle", "doublecircle", "ellipse", "roundedRect"]);

/** Mermaid's outlines drawn as a polygon at the box's size: its corners, in fractions of it. */
const POLYGONS: ReadonlyMap<string, string> = new Map([
	["diamond", "0,50 50,0 100,50 50,100"],
	["question", "0,50 50,0 100,50 50,100"],
	["choice", "0,50 50,0 100,50 50,100"],
	["hexagon", "8,0 92,0 100,50 92,100 8,100 0,50"],
]);

/**
 * A box's outline: Mermaid's own, at the box's size (spec §7.3). A rectangle, a rounded one and a
 * cylinder are the board's box, radius 12; a stadium or a circle is a pill; a diamond or a hexagon
 * is drawn as one behind the words.
 */
function Outline({
	outline,
	chosen,
	mark,
	children,
}: {
	readonly outline: string;
	readonly chosen: boolean;
	/**
	 * Who changed it, and how: an added box's edge and ring and a changed one's edge, in the person's
	 * white, another person's tone, or grey for no one present.
	 */
	readonly mark: Marked | undefined;
	readonly children: ReactNode;
}) {
	const polygon = POLYGONS.get(outline);
	const edge = mark === undefined ? (chosen ? CHOSEN_EDGE : HAIRLINE) : colorOf(mark.who);
	const width = mark === undefined ? 1 : 1.5;
	const added = mark?.how === "added";
	const ring = mark !== undefined && added ? ringOf(mark.who) : CHOSEN_RING;
	const ringed = chosen || added;
	const titled = mark?.who.kind === "unknown" ? { title: UNKNOWN_WORDS } : {};

	if (polygon !== undefined) {
		return (
			<div className="relative h-full w-full" {...titled}>
				<svg
					aria-hidden
					viewBox="0 0 100 100"
					preserveAspectRatio="none"
					className="absolute inset-0 h-full w-full overflow-visible"
					style={{ filter: "drop-shadow(0 4px 14px #00000066)" }}
				>
					<polygon
						points={polygon}
						fill={FILL}
						stroke={edge}
						strokeWidth={width}
						vectorEffect="non-scaling-stroke"
					/>
				</svg>
				<div className="relative h-full w-full">{children}</div>
				{added ? <Added who={mark.who} /> : null}
			</div>
		);
	}

	const style: CSSProperties = {
		backgroundColor: FILL,
		borderRadius: ROUND.has(outline) ? 9999 : 12,
		boxShadow: ringed
			? `inset 0 0 0 ${width}px ${edge}, 0 0 0 3px ${ring}, ${SHADOW}`
			: `inset 0 0 0 ${width}px ${edge}, ${SHADOW}`,
	};

	return (
		<div className="relative h-full w-full" style={style} {...titled}>
			{children}
			{added ? <Added who={mark.who} /> : null}
		</div>
	);
}

/**
 * A box: its tile at the left where its type gives one, its name and second line beside it, and
 * its lines under them, a line each (a class's members, an entity's attributes). A word too long
 * for the box is cut short, the whole of it in its title.
 */
export function BoxView({ id, data, selected }: NodeProps<BoxNode>) {
	const { box, rows, tile, sides, mark, part } = data;

	if (box.shape === "junction") {
		return (
			<div className="relative flex h-full w-full items-center justify-center">
				<Rings joined={sides} cover />
				<span aria-hidden className="size-2.5 rounded-full bg-[#6B6B75]" />
				<PartChrome id={id} part={part} />
			</div>
		);
	}

	const Glyph = tile === undefined ? undefined : GLYPHS[tile.tile];

	return (
		<Outline outline={box.shape} chosen={selected} mark={mark}>
			<Rings joined={sides} cover />
			<PartChrome id={id} part={part} />
			<div className="flex h-full w-full flex-col justify-center py-3 pr-3 pl-3.5">
				<div className="flex min-w-0 items-center gap-3">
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
							className="truncate text-[15px] leading-5 font-semibold text-kumo-strong"
						>
							<Characters words={rows.name} />
						</p>
						{rows.second === undefined ? null : (
							<p
								title={markedText(rows.second)}
								className="truncate text-[14px] leading-5 text-kumo-subtle"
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
								className="truncate text-[14px] leading-5 text-(--loopback-body)"
							>
								<Characters words={line} />
							</li>
						))}
					</ul>
				)}
			</div>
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
			<Rings joined={sides} ends={false} />
			<PartChrome id={id} part={part} />
			<p
				title={markedText(group.name)}
				className="truncate px-3 pt-2.5 text-[14px] leading-5 font-semibold text-kumo-subtle"
			>
				<Characters words={group.name} />
			</p>
		</div>
	);
}

/** A state diagram's start, a dot, and its end, a dot in a ring, as Mermaid draws them. */
export function EndView({ data }: NodeProps<EndNode>) {
	return (
		<div className="flex h-full w-full items-center justify-center">
			<Rings joined={[]} ends={false} />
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
