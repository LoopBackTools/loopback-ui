import { lookOf, outlineLines, outlineMarks, outlinePath } from "./outlines.ts";
import type { Outline } from "./outlines.ts";

/** The room an outline's small silhouette is drawn in, in pixels. */
const ROOM = { width: 28, height: 18 } as const;

/**
 * An outline's small silhouette, as the Add tool and the box editor offer it: drawn as the canvas
 * draws a box of it (`outlinePath`), in the current colour, at the proportions it is drawn at: a
 * box's, a circle's square, or the size Mermaid gives a dot or a bolt, centred in its room.
 */
export function OutlineIcon({ outline }: { readonly outline: Outline }) {
	const look = lookOf(outline);

	const scale =
		look.fixed === undefined
			? 1
			: Math.min(ROOM.width / look.fixed.width, ROOM.height / look.fixed.height);

	const width =
		look.fixed === undefined ? (look.square ? ROOM.height : ROOM.width) : look.fixed.width * scale;

	const height = look.fixed === undefined ? ROOM.height : look.fixed.height * scale;
	const lines = outlineLines(outline, width, height);
	const dots = outlineMarks(outline, width, height);

	return (
		<svg
			aria-hidden
			width={ROOM.width}
			height={ROOM.height}
			viewBox={`-1 -1 ${ROOM.width + 2} ${ROOM.height + 2}`}
			className="shrink-0 overflow-visible"
		>
			<g transform={`translate(${(ROOM.width - width) / 2} ${(ROOM.height - height) / 2})`}>
				<path
					d={outlinePath(outline, width, height)}
					fill="none"
					stroke="currentColor"
					strokeWidth={1.25}
					strokeLinejoin="round"
					strokeDasharray={look.bare ? "2 2" : undefined}
				/>
				{lines === "" ? null : (
					<path d={lines} fill="none" stroke="currentColor" strokeWidth={1.25} />
				)}
				{dots === "" ? null : <path d={dots} fill="currentColor" />}
			</g>
		</svg>
	);
}
