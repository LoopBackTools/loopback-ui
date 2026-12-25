import { createRef } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { read } from "../../../inbox/src/diagram/mermaid.ts";
import { Canvas } from "../../../inbox/src/diagram/canvas/view.tsx";
import type { CanvasControls } from "../../../inbox/src/diagram/canvas/view.tsx";
import "../../src/styles.css";

/** How a source came to be drawn on the canvas. */
interface Drew {
	/** The longest the page stood still, in milliseconds: no press, key or word of the page's in it. */
	readonly stood: number;
	/** How long it took until the diagram was drawn, or the canvas gave way to the source. */
	readonly took: number;
	/** The canvas's own view, as its layer is placed. */
	readonly view: string;
	/** Each part drawn: its React Flow id, and where the page puts it. */
	readonly parts: ReadonlyArray<{
		readonly id: string;
		readonly x: number;
		readonly y: number;
		readonly width: number;
		readonly height: number;
	}>;
}

const pause = (milliseconds: number) =>
	new Promise<void>((done) => {
		setTimeout(done, milliseconds);
	});

const frame = () =>
	new Promise<void>((done) => {
		requestAnimationFrame(() => done());
	});

declare global {
	interface Window {
		/** A source on the canvas, as an ask shows it, and how it came to be drawn. */
		canvas: (source: string) => Promise<Drew>;
	}
}

const INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

let root: Root | undefined;

window.canvas = async (source) => {
	// Mermaid is loaded before the clock starts: how long that takes says nothing of the source.
	await read("flowchart LR\n  a --> b");

	root?.unmount();
	const box = document.querySelector("#root");

	if (box === null) {
		throw new Error("No page to draw in.");
	}

	root = createRoot(box);
	let stood = 0;
	let last = performance.now();
	const began = last;

	// A beat every few milliseconds: how far two are apart is how long the page did nothing else.
	const beat = setInterval(() => {
		const now = performance.now();
		stood = Math.max(stood, now - last);
		last = now;
	}, 4);

	let unlaid = false;

	root.render(
		<div style={{ width: 1000, height: 700, position: "relative", display: "flex" }}>
			<Canvas
				source={source}
				caption={undefined}
				onUnlaid={() => {
					unlaid = true;
				}}
				faded={false}
				insets={INSETS}
				tool="select"
				selected={[]}
				onSelect={() => undefined}
				onZoomed={() => undefined}
				controls={createRef<CanvasControls>()}
				stage={createRef<HTMLDivElement>()}
				dotted={false}
			/>
		</div>,
	);

	while (!unlaid && box.querySelector(".react-flow__node") === null) {
		await pause(4);
	}

	// Two frames more, so what drawing it takes is counted.
	await frame();
	await frame();
	await pause(8);
	clearInterval(beat);

	return {
		stood: Math.round(stood),
		took: Math.round(last - began),
		view: box.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform ?? "",
		parts: Array.from(box.querySelectorAll(".react-flow__node"), (node) => {
			const { x, y, width, height } = node.getBoundingClientRect();

			return { id: node.getAttribute("data-id") ?? "", x, y, width, height };
		}),
	};
};
