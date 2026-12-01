import { EdgeLabelRenderer, getBezierPath } from "@xyflow/react";
import type { EdgeProps } from "@xyflow/react";
import type { ArrowEdge } from "./flow.ts";
import { ARROW_GREY, SELECTED_WHITE } from "./flow.ts";

/** How wide an arrow's line is by its stroke (spec §7.9), and its dashes where Mermaid's is dotted. */
const WIDTHS = { normal: 1.5, dotted: 1.5, thick: 2.5 } as const;
const DOTTED = "6 4";

/** How far from its line a pointer still takes an arrow. */
const REACH = 20;

/**
 * A label's place in the stack: over every arrow, a selected one too (React Flow lifts it to
 * 1000), and over the boxes, so its words are read wherever the boxes are put.
 */
const OVER_ALL = 1001;

/**
 * An arrow (spec §7.9): a bezier from side to side, `#6B6B75` at 1.5px, dashed 6/4 where Mermaid's
 * stroke is dotted and 2.5px where it is thick, white once selected, its heads closed. Its label sits
 * in a pill at its middle: 14px, 24 high, on `#0B0B0D` with a hairline edge.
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
	const [path, labelX, labelY] = getBezierPath({
		sourceX,
		sourceY,
		sourcePosition,
		targetX,
		targetY,
		targetPosition,
	});

	const stroke = data?.stroke ?? "normal";
	const label = data?.label;

	return (
		<>
			<path
				id={id}
				d={path}
				fill="none"
				className="react-flow__edge-path"
				markerStart={markerStart}
				markerEnd={markerEnd}
				style={{
					stroke: selected === true ? SELECTED_WHITE : ARROW_GREY,
					strokeWidth: WIDTHS[stroke],
					strokeDasharray: stroke === "dotted" ? DOTTED : "none",
				}}
			/>
			<path
				d={path}
				fill="none"
				strokeOpacity={0}
				strokeWidth={REACH}
				className="react-flow__edge-interaction"
			/>
			{label === undefined ? null : (
				<EdgeLabelRenderer>
					<span
						className="absolute h-6 rounded-md border border-[#FFFFFF1F] bg-[#0B0B0D] px-2 text-[14px] leading-[22px] whitespace-nowrap text-(--loopback-body)"
						style={{
							transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
							zIndex: OVER_ALL,
						}}
					>
						{label}
					</span>
				</EdgeLabelRenderer>
			)}
		</>
	);
}
