import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Diagram } from "../src/review/diagram.tsx";

/** What the mocked Mermaid draws next. */
let drawing = "";
vi.mock("mermaid", () => ({
	default: {
		mermaidAPI: { defaultConfig: {} },
		initialize: () => {},
		render: async () => ({ svg: drawing }),
	},
}));

/**
 * jsdom lays nothing out, so the geometry a browser gives is stood in for: every element 100 by 20,
 * on screen, drawn at the scale `scale` sets.
 */
let scale = { a: 1, b: 0, c: 0, d: 1 };
beforeEach(() => {
	scale = { a: 1, b: 0, c: 0, d: 1 };
	vi.spyOn(Element.prototype, "getClientRects").mockImplementation(
		() => [{ width: 100, height: 20 }] as unknown as DOMRectList,
	);
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
		() => ({ width: 100, height: 20, x: 0, y: 0 }) as DOMRect,
	);
	Object.defineProperty(SVGElement.prototype, "getScreenCTM", {
		configurable: true,
		value: () => scale,
	});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	delete (SVGElement.prototype as { getScreenCTM?: unknown }).getScreenCTM;
});

const SOURCE = "flowchart LR\n  A --> B";

/** A diagram drawn from `markup`, once its drawing has settled. */
const drawn = async (markup: string) => {
	drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="20" viewBox="0 0 100 20">${markup}</svg>`;
	const view = render(
		<Diagram block={{ type: "diagram", syntax: "mermaid", source: SOURCE, caption: "Retries" }} />,
	);
	await act(async () => {
		await new Promise((done) => setTimeout(done, 20));
	});
	return view.container
		.querySelector<HTMLElement>("[data-drawn]")
		?.shadowRoot?.querySelector("svg");
};

it("scales a diagram up until its smallest word is 14px", async () => {
	const svg = await drawn(
		'<text style="font-size: 10px">small</text><text style="font-size: 15px">fine</text>',
	);
	expect(svg?.style.width).toBe("140px");
	expect(svg?.style.height).toBe("28px");
});

it("shows the source of a diagram that would need more than four times its size, with its caption", async () => {
	const svg = await drawn(
		'<text style="font-size: 1px">tiny</text><text style="font-size: 15px">fine</text>',
	);
	expect(svg).toBeUndefined();
	expect(screen.getByText("flowchart LR")).toBeVisible();
	expect(screen.getByText("Retries")).toBeVisible();
});

it("measures a word squashed on one axis by the axis it is squashed on", async () => {
	scale = { a: 1, b: 0, c: 0, d: 0.1 };
	expect(await drawn('<text style="font-size: 15px">flat</text>')).toBeUndefined();
});

it("measures only the words it draws: none in definitions, hidden, undisplayed or transparent", async () => {
	const svg = await drawn(
		[
			'<defs><text style="font-size: 1px">defined</text></defs>',
			'<text style="font-size: 1px; visibility: hidden">hidden</text>',
			'<text style="font-size: 1px; display: none">undisplayed</text>',
			'<g style="opacity: 0"><text style="font-size: 1px">transparent</text></g>',
			'<text style="font-size: 15px">shown</text>',
		].join(""),
	);
	expect(svg).toBeDefined();
	expect(svg?.style.width).toBe("");
});

it("leaves a diagram drawn while hidden as it is, to measure once it shows", async () => {
	// Under display: none a browser gives no client rects and a box of 0 by 0.
	vi.spyOn(Element.prototype, "getClientRects").mockImplementation(
		() => [] as unknown as DOMRectList,
	);
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
		() => ({ width: 0, height: 0, x: 0, y: 0 }) as DOMRect,
	);
	const svg = await drawn('<text style="font-size: 10px">small</text>');
	expect(svg).toBeDefined();
	expect(svg?.style.width).toBe("");
	expect(svg?.style.height).toBe("");
});
