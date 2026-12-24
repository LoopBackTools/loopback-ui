import { EdgeLabelRenderer, getBezierPath, Position } from "@xyflow/react";
import type { EdgeProps } from "@xyflow/react";
import { Characters } from "../../unseen.tsx";
import { colorOf } from "../presence.tsx";
import type { ArrowEdge } from "./flow.ts";
import { ARROW_GREY, LAYERS } from "./flow.ts";
import { ArrowPins, PartChrome, useEditing } from "./toolbar.tsx";

/** How wide an arrow's line is by its stroke (spec §7.9), and its dashes where Mermaid's is dotted. */
const WIDTHS = { normal: 1.5, dotted: 1.5, thick: 2.5 } as const;

/**
 * An added arrow: in the colour of who added it, the person's white or another's tone, 1.75px (spec
 * §7.9), or wider where Mermaid's stroke is thick.
 */
const ADDED_WIDTH = 1.75;
const DOTTED = "6 4";

/**
 * A line's end moved `by` pixels along the side it meets: down a left or right side, across a top
 * or bottom one. Two lines between one pair are drawn apart so (design §5).
 */
const along = (x: number, y: number, side: Position, by: number): { x: number; y: number } =>
	side === Position.Left || side === Position.Right ? { x, y: y + by } : { x: x + by, y };

/** How far from its line a pointer still takes an arrow. */
const REACH = 20;

/**
 * An arrow (spec §7.9): a bezier from side to side, `#6B6B75` at 1.5px, dashed 6/4 where Mermaid's
 * stroke is dotted and 2.5px where it is thick, white once selected or focused, its heads closed. Its label sits
 * in a pill at its middle: 14px, 24 high, on `#0B0B0D` with a hairline edge. One added is drawn at
 * 1.75px in the colour of who added it, the person's white or another person's tone; a changed
 * label's edge is in the colour of who changed it. Its toolbar and editor float over and under its
 * label.
 */
export function ArrowView({
	id,
	sourceX,
	sourceY,
	targetX,
	targetY,
	sourcePosition,
	targetPosition,
	data,
	selected,
	markerStart,
	markerEnd,
}: EdgeProps<ArrowEdge>) {
	const spread = data?.spread ?? 0;
	const source = along(sourceX, sourceY, sourcePosition, spread);
	const target = along(targetX, targetY, targetPosition, spread);

	const [path, labelX, labelY] = getBezierPath({
		sourceX: source.x,
		sourceY: source.y,
		sourcePosition,
		targetX: target.x,
		targetY: target.y,
		targetPosition,
	});

	const stroke = data?.stroke ?? "normal";
	const label = data?.label;
	// A short arrow's label covers its line, so the ring a focused box has goes on the label.
	const ringed = useEditing().ringed === id;
	const mark = data?.mark;
	const added = mark?.how === "added";
	const marked = mark === undefined ? undefined : colorOf(mark.who);

	return (
		<>
			<path
				id={id}
				d={path}
				fill="none"
				className="react-flow__edge-path"
				// A selected line is drawn over the boxes for its ends to be dragged; its line takes no press.
				pointerEvents={selected === true ? "none" : undefined}
				markerStart={markerStart}
				markerEnd={markerEnd}
				// Its colour at rest: the stylesheet draws it white once it is selected or focused.
				style={{
					color: added ? marked : ARROW_GREY,
					strokeWidth: added ? Math.max(ADDED_WIDTH, WIDTHS[stroke]) : WIDTHS[stroke],
					strokeDasharray: stroke === "dotted" ? DOTTED : "none",
				}}
			/>
			{selected === true ? null : (
				<path
					d={path}
					fill="none"
					strokeOpacity={0}
					strokeWidth={REACH}
					className="react-flow__edge-interaction"
				/>
			)}
			<EdgeLabelRenderer>
				{label === undefined ? null : (
					<span
						className={`absolute h-6 rounded-md border bg-[#0B0B0D] px-2 text-[14px] leading-[22px] whitespace-nowrap text-(--loopback-body) ${
							ringed ? "outline-2 outline-offset-3 outline-(--loopback-avatar-me,#f5f5f5)" : ""
						}`}
						style={{
							transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
							zIndex: LAYERS.label,
							borderColor: marked ?? "#FFFFFF1F",
						}}
					>
						<Characters words={label} />
						{data === undefined ? null : <ArrowPins part={data.part} />}
					</span>
				)}
				{data === undefined || label !== undefined ? null : (
					<ArrowPins part={data.part} at={{ x: labelX, y: labelY }} />
				)}
				{data === undefined ? null : (
					<PartChrome id={id} part={data.part} arrow={{ x: labelX, y: labelY }} />
				)}
			</EdgeLabelRenderer>
		</>
	);
}
