import { cleanup, render, screen } from "@testing-library/react";
import { Position, ReactFlowProvider } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import { afterEach, describe, expect, it } from "vitest";
import { BoxView } from "../src/diagram/canvas/box.tsx";
import type { BoxNode } from "../src/diagram/canvas/flow.ts";
import { rowsOf, sizeOf } from "../src/diagram/canvas/layout.ts";
import { labelInset, outlineOf, outlinePath } from "../src/diagram/canvas/outlines.ts";
import type { Box } from "../src/diagram/model.ts";

/** A box as Mermaid's read gives it, its outline in the model's field for it. */
const made = (name: string, outline: string, second?: string): Box => {
	// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's word for a node's outline
	const box: Box = { id: "x", name, lines: [], shape: outline };

	return second === undefined ? box : { ...box, second };
};

/** A box of a diagram of `type` drawn as the canvas draws it, at the size the layout gives it. */
const drawn = (type: string, box: Box) => {
	const size = sizeOf(type, box);

	const props: NodeProps<BoxNode> = {
		id: "box:x",
		type: "box",
		data: {
			part: { kind: "box", id: box.id },
			box,
			rows: rowsOf(type, box),
			tile: undefined,
			sides: [],
		},
		width: size.width,
		height: size.height,
		selected: false,
		dragging: false,
		draggable: true,
		selectable: true,
		deletable: true,
		isConnectable: false,
		zIndex: 0,
		positionAbsoluteX: 0,
		positionAbsoluteY: 0,
		sourcePosition: Position.Right,
		targetPosition: Position.Left,
	};

	const view = render(
		<ReactFlowProvider>
			<BoxView {...props} />
		</ReactFlowProvider>,
	);

	return { ...view, size };
};

afterEach(cleanup);

/** Forty characters, as a long box name on a real chart runs. */
const LONG = "Move each tenant's rollout to the new one";

describe("a box's label", () => {
	it("shows a long name whole, wrapping, never cut off with an ellipsis", () => {
		const { container } = drawn("flowchart-v2", made(LONG, "squareRect", "Then check"));
		const name = screen.getByText(LONG);

		expect(name).not.toHaveClass("truncate");
		expect(container.querySelector(".truncate")).toBeNull();
		expect(name).toHaveClass("break-words");
	});

	it("wraps a class's members too, cut off nowhere", () => {
		const { container } = drawn("classDiagram", {
			...made("Retrier", "classBox"),
			lines: ["+applyEveryPendingRetryInOrder(int attempts) bool"],
		});

		expect(container.querySelector(".truncate")).toBeNull();
	});
});

describe("a flowchart box's outline", () => {
	it("is one silhouette path, Mermaid's, at the box's size", () => {
		const { container, size } = drawn("flowchart-v2", made("Decide", "diamond"));
		const paths = [...container.querySelectorAll("svg path[data-outline]")];

		expect(paths.map((path) => path.getAttribute("d"))).toEqual([
			outlinePath(outlineOf("diamond"), size.width, size.height),
		]);
		expect(container.querySelector("polygon")).toBeNull();
	});

	it("sits a diamond's label inside the diamond, not over it", () => {
		const { size } = drawn("flowchart-v2", made("Decide", "diamond"));
		const label = screen.getByText("Decide").closest<HTMLElement>("[data-label]");
		const inset = labelInset(outlineOf("diamond"), size.width, size.height);

		expect(label?.style.left).toBe(`${inset.x}px`);
		expect(label?.style.top).toBe(`${inset.y}px`);
		expect(label?.style.width).toBe(`${inset.width}px`);
		expect(label?.style.height).toBe(`${inset.height}px`);
	});

	it("draws a state's box as today, the board's box with no silhouette path", () => {
		const { container } = drawn("stateDiagram", made("Idle", "rect"));

		expect(container.querySelector("svg path[data-outline]")).toBeNull();
	});
});
