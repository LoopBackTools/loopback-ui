import { Handle } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import type { CSSProperties, ReactNode } from "react";
import type { Side } from "../model.ts";
import type { BoxNode, EndNode, FrameNode } from "./flow.ts";
import { POSITIONS } from "./flow.ts";
import { GLYPHS, tileFill } from "./icons.ts";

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

const SIDES: ReadonlyArray<Side> = ["L", "R", "T", "B"];

/**
 * A node's handles: a ring at the middle of each side, shown where an arrow joins it. Each is
 * drawn, shown or not, so the page measures every side an arrow may name.
 */
function Rings({ joined }: { readonly joined: ReadonlyArray<Side> }) {
	return SIDES.map((side) => (
		<Handle
			key={side}
			id={side}
			type="source"
			position={POSITIONS[side]}
			isConnectable={false}
			className={joined.includes(side) ? "" : "opacity-0"}
		/>
	));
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
	children,
}: {
	readonly outline: string;
	readonly chosen: boolean;
	readonly children: ReactNode;
}) {
	const polygon = POLYGONS.get(outline);
	const edge = chosen ? CHOSEN_EDGE : HAIRLINE;

	if (polygon !== undefined) {
		return (
			<div className="relative h-full w-full">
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
						strokeWidth={1}
						vectorEffect="non-scaling-stroke"
					/>
				</svg>
				<div className="relative h-full w-full">{children}</div>
			</div>
		);
	}

	const style: CSSProperties = {
		backgroundColor: FILL,
		borderRadius: ROUND.has(outline) ? 9999 : 12,
		boxShadow: chosen
			? `inset 0 0 0 1px ${edge}, 0 0 0 3px ${CHOSEN_RING}, ${SHADOW}`
			: `inset 0 0 0 1px ${edge}, ${SHADOW}`,
	};

	return (
		<div className="h-full w-full" style={style}>
			{children}
		</div>
	);
}

/**
 * A box: its tile at the left where its type gives one, its name and second line beside it, and
 * its lines under them, a line each (a class's members, an entity's attributes). A word too long
 * for the box is cut short, the whole of it in its title.
 */
export function BoxView({ data, selected }: NodeProps<BoxNode>) {
	const { box, rows, tile, sides } = data;

	if (box.shape === "junction") {
		return (
			<div className="flex h-full w-full items-center justify-center">
				<Rings joined={sides} />
				<span aria-hidden className="size-2.5 rounded-full bg-[#6B6B75]" />
			</div>
		);
	}

	const Glyph = tile === undefined ? undefined : GLYPHS[tile.tile];

	return (
		<Outline outline={box.shape} chosen={selected}>
			<Rings joined={sides} />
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
							title={rows.name}
							className="truncate text-[15px] leading-5 font-semibold text-kumo-strong"
						>
							{rows.name}
						</p>
						{rows.second === undefined ? null : (
							<p title={rows.second} className="truncate text-[14px] leading-5 text-kumo-subtle">
								{rows.second}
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
								title={line}
								className="truncate text-[14px] leading-5 text-(--loopback-body)"
							>
								{line}
							</li>
						))}
					</ul>
				)}
			</div>
		</Outline>
	);
}

/** A group's frame: a hairline round what it holds, its name at the top left. */
export function FrameView({ data, selected }: NodeProps<FrameNode>) {
	const { group, sides } = data;

	return (
		<div
			className="h-full w-full rounded-2xl bg-[#FFFFFF05]"
			style={{ boxShadow: `inset 0 0 0 1px ${selected ? CHOSEN_EDGE : HAIRLINE}` }}
		>
			<Rings joined={sides} />
			<p
				title={group.name}
				className="truncate px-3 pt-2.5 text-[14px] leading-5 font-semibold text-kumo-subtle"
			>
				{group.name}
			</p>
		</div>
	);
}

/** A state diagram's start, a dot, and its end, a dot in a ring, as Mermaid draws them. */
export function EndView({ data }: NodeProps<EndNode>) {
	return (
		<div className="flex h-full w-full items-center justify-center">
			<Rings joined={[]} />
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
