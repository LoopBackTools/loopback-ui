import { useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";

/**
 * An edge of a column, to drag or to focus and move with the arrow keys: the list's right edge, or
 * the left edge of a review's comments. It shows itself on hover: an edge and a grip in the label
 * grey (orange means only an agent waiting), and the width while it is dragged. A double click sets
 * the width back. The arrow keys move the edge as the pointer would: on a left edge, Left widens.
 */
export function ResizeHandle({
	label,
	edge,
	width,
	min,
	max,
	onResize,
	onReset,
}: {
	/** What it resizes, to assistive technology: "Resize the inbox list". */
	readonly label: string;
	/** Which edge of its column it is. */
	readonly edge: "left" | "right";
	readonly width: number;
	readonly min: number;
	/** The widest it can be drawn now, which a narrow window holds under its own widest. */
	readonly max: number;
	readonly onResize: (width: number) => void;
	/** Sets the width back, on a double click. */
	readonly onReset: () => void;
}) {
	const drag = useRef<{ readonly x: number; readonly width: number } | null>(null);
	const [dragging, setDragging] = useState(false);
	// Which way the pointer moves the column's width: with it on a right edge, against it on a left.
	const way = edge === "right" ? 1 : -1;

	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		event.preventDefault();
		drag.current = { x: event.clientX, width };
		event.currentTarget.setPointerCapture(event.pointerId);
		setDragging(true);
	};

	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		if (drag.current !== null) {
			onResize(drag.current.width + way * (event.clientX - drag.current.x));
		}
	};

	const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
		drag.current = null;
		event.currentTarget.releasePointerCapture(event.pointerId);
		setDragging(false);
	};

	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key === "ArrowLeft") {
			onResize(width - way * 16);
		} else if (event.key === "ArrowRight") {
			onResize(width + way * 16);
		} else {
			return;
		}

		event.preventDefault();
	};

	return (
		// An <hr> is a static separator; a splitter that resizes is the focusable kind, which only
		// role="separator" can express.
		<div
			role="separator"
			aria-orientation="vertical"
			aria-label={label}
			aria-valuenow={width}
			aria-valuemin={min}
			aria-valuemax={max}
			tabIndex={0}
			data-dragging={dragging ? "" : undefined}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onKeyDown={onKeyDown}
			onDoubleClick={onReset}
			className={`group absolute inset-y-0 z-20 w-3 cursor-col-resize touch-none outline-none ${
				edge === "right" ? "-right-2.5" : "-left-2.5"
			}`}
		>
			<span
				aria-hidden
				className={`absolute inset-y-5 w-0.5 rounded-full bg-(--loopback-label,var(--text-color-kumo-subtle)) opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-data-dragging:opacity-100 ${
					edge === "right" ? "left-0" : "right-0"
				}`}
			/>
			<span
				aria-hidden
				className={`absolute top-1/2 h-14 w-2 -translate-y-1/2 rounded-full bg-(--loopback-label,var(--text-color-kumo-subtle)) opacity-0 shadow-[0_0_0_3px_var(--loopback-ground,var(--color-kumo-canvas)),0_2px_8px_rgb(0_0_0/0.12)] transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-data-dragging:opacity-100 ${
					edge === "right" ? "-left-[3px]" : "-right-[3px]"
				}`}
			/>
			{dragging ? (
				<output
					className={`absolute top-1/2 flex h-7 -translate-y-1/2 items-center rounded-lg bg-kumo-brand px-2.5 text-[14px] font-medium whitespace-nowrap text-kumo-inverse tabular-nums ${
						edge === "right" ? "left-4" : "right-4"
					}`}
				>
					{width} px
				</output>
			) : null}
		</div>
	);
}
