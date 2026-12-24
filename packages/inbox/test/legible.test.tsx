import { act, cleanup, render, screen } from "@testing-library/react";
import mermaid from "mermaid";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Diagram, legible } from "../src/review/diagram.tsx";

/** What Mermaid draws next. */
let drawing = "";

/**
 * jsdom lays nothing out, so the geometry a browser gives is stood in for, as Chrome works it out:
 *
 * - `laidOut`: how wide the card's box lays a drawing out until it is sized, as Mermaid's shrink to
 *   fit did on a phone. A drawing with a `viewBox` is drawn at that width over its own, until its
 *   style sets one; without a `viewBox`, a unit is a pixel, however wide the drawing is.
 * - `own`: the transform each word is drawn through inside the drawing, as a `<g transform>` sets.
 * - `laid`: whether the drawing is laid out at all; hidden, it has no boxes.
 *
 * Every word's box is 100 by 20, or as `words` sets it by its text, and the drawing's own box is as wide as its style or its box sets.
 */
let laidOut = 100;
let own = { a: 1, b: 0, c: 0, d: 1 };
let laid = true;
let words = new Map<string, DOMRect>();

/**
 * The widest the browser draws anything: Chrome clamps a box past 2^25px, drawing what is in it
 * smaller than it was sized. Here, a limit as small as a test needs.
 */
let widest = Number.POSITIVE_INFINITY;

/** How many pixels one of a drawing's units is drawn at. */
const drawnAt = (svg: SVGSVGElement) => {
	const viewBox = svg.getAttribute("viewBox");

	if (viewBox === null) {
		return 1;
	}

	const width = Number.parseFloat(svg.style.width);

	return Math.min(Number.isNaN(width) ? laidOut : width, widest) / Number(viewBox.split(" ")[2]);
};

/** The boxes the browser lists for an element: one line 100 by 20 where it is laid out, else none. */
class Boxes implements DOMRectList {
	readonly [index: number]: DOMRect;
	readonly length: number;
	readonly #rects: ReadonlyArray<DOMRect>;
	constructor(rects: ReadonlyArray<DOMRect>) {
		this.#rects = rects;
		this.length = rects.length;
		Object.assign(this, rects);
	}
	item(index: number) {
		return this.#rects[index] ?? null;
	}
	[Symbol.iterator]() {
		return this.#rects.values();
	}
}

/** The `ResizeObserver`s `Diagram` sets on its box, told when the box changes. */
let observers: Array<ResizeObserverCallback> = [];

beforeEach(() => {
	// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out: `drawing`.
	vi.spyOn(mermaid, "render").mockImplementation(async () => ({
		svg: drawing,
		diagramType: "flowchart",
	}));
	laidOut = 100;
	own = { a: 1, b: 0, c: 0, d: 1 };
	laid = true;
	words = new Map();
	widest = Number.POSITIVE_INFINITY;
	observers = [];
	vi.stubGlobal(
		"ResizeObserver",
		class {
			constructor(changed: ResizeObserverCallback) {
				observers.push(changed);
			}
			observe() {}
			unobserve() {}
			disconnect() {}
		},
	);
	vi.spyOn(Element.prototype, "getClientRects").mockImplementation(
		() => new Boxes(laid ? [new DOMRect(0, 0, 100, 20)] : []),
	);
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
		if (!laid) {
			return new DOMRect(0, 0, 0, 0);
		}

		// The drawing, where this is it: an element named svg is its own closest.
		const svg = this.closest("svg");

		if (svg !== this) {
			return new DOMRect(0, 0, 100, 20);
		}

		const { style } = svg;
		const width = Number.parseFloat(style.width) || laidOut;

		return new DOMRect(0, 0, width, Number.parseFloat(style.height) || width / 5);
	});
	Object.defineProperty(Range.prototype, "getBoundingClientRect", {
		configurable: true,
		value(this: Range) {
			return words.get(this.toString()) ?? new DOMRect(0, 0, 100, 20);
		},
	});
	Object.defineProperty(SVGElement.prototype, "getScreenCTM", {
		configurable: true,
		value(this: SVGElement) {
			const svg = this.closest("svg");
			const at = svg === null ? 1 : drawnAt(svg);

			return this === svg
				? { a: at, b: 0, c: 0, d: at, e: 0, f: 0 }
				: { a: at * own.a, b: at * own.b, c: at * own.c, d: at * own.d, e: 0, f: 0 };
		},
	});
	Object.defineProperty(SVGElement.prototype, "getBBox", {
		configurable: true,
		value: () => ({ x: 0, y: 0, width: 100, height: 20 }),
	});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(SVGElement.prototype, "getScreenCTM");
	Reflect.deleteProperty(SVGElement.prototype, "getBBox");
	Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
	Reflect.deleteProperty(Range.prototype, "getClientRects");
});

/**
 * A source for each drawing: the inbox draws a source once (`drawOnce`), and each test's drawing is
 * another.
 */
let drawings = 0;

const sourceOf = (drawing: string) =>
	`flowchart LR\n  A --> B\n  %% ${(drawings += 1)} ${drawing.length}`;

/** Lets a drawing settle: Mermaid's promise, then a frame for what an observer set off. */
const settle = () =>
	act(async () => {
		await new Promise((done) => {
			setTimeout(done, 40);
		});
	});

/**
 * A diagram drawn from `markup`, in an SVG with `attributes`, once its drawing has settled. Its source
 * writes `writes`.
 */
const drawn = async (
	markup: string,
	attributes = 'width="100" height="20" viewBox="0 0 100 20"',
	writes = "",
) => {
	drawing = `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${markup}</svg>`;

	const view = render(
		<Diagram
			block={{
				type: "diagram",
				syntax: "mermaid",
				source: `${sourceOf(drawing)}\n  ${writes}`,
				caption: "Retries",
			}}
		/>,
	);

	await settle();

	return view.container
		.querySelector<HTMLElement>("[data-drawn]")
		?.shadowRoot?.querySelector("svg");
};

/** The observer a change is told through, as a browser tells it: `Diagram` reads only that it came. */
const observer: ResizeObserver = { observe() {}, unobserve() {}, disconnect() {} };

/** Tells `Diagram` its box changed, as the browser would, and lets it measure again. */
const resized = async () => {
	for (const changed of observers) {
		changed([], observer);
	}

	await settle();
};

it("scales a diagram up until its smallest word is 14px", async () => {
	const svg = await drawn(
		'<text style="font-size: 10px">small</text><text style="font-size: 15px">fine</text>',
	);

	expect(svg?.style.width).toBe("140px");
	expect(svg?.style.height).toBe("28px");
});

it("sizes a diagram by the sizes its source set, however far its box shrinks it", async () => {
	// The box shows the drawing at a fifth of its size: its 10-unit word is 2px there.
	laidOut = 20;
	const svg = await drawn('<text style="font-size: 10px">small</text>');
	expect(svg?.style.width).toBe("140px");
	expect(svg?.style.height).toBe("28px");
});

it("keeps a diagram drawn, at the same size, as its box narrows and widens", async () => {
	laidOut = 20;
	const svg = await drawn('<text style="font-size: 10px">small</text>');

	for (const width of [1000, 10, 300]) {
		laidOut = width;
		await resized();
		expect(screen.queryByText("flowchart LR")).toBeNull();
		expect(svg?.isConnected).toBe(true);
		expect(svg?.style.width).toBe("140px");
	}
});

it("shows the source of a diagram whose smallest word is under 3.5 of its own units, however large its box draws it", async () => {
	// The box draws it three times over: the 3-unit word would be 9px there.
	laidOut = 300;

	const svg = await drawn(
		'<text style="font-size: 3px">tiny</text><text style="font-size: 15px">fine</text>',
	);

	expect(svg).toBeUndefined();
	expect(screen.getByText("flowchart LR")).toBeVisible();
	expect(screen.getByText("Retries")).toBeVisible();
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
	own = { a: 1, b: 0, c: 0, d: 0.1 };
	expect(await drawn('<text style="font-size: 15px">flat</text>')).toBeUndefined();
});

it("measures only the words it draws: none hidden, undisplayed or transparent", async () => {
	const svg = await drawn(
		[
			'<text style="font-size: 1px; visibility: hidden">hidden</text>',
			'<text style="font-size: 1px; display: none">undisplayed</text>',
			'<g style="opacity: 0"><text style="font-size: 1px">transparent</text></g>',
			'<text style="font-size: 15px">shown</text>',
		].join(""),
	);

	expect(svg).toBeDefined();
	expect(svg?.style.width).toBe("100px");
});

/** Has every word on a line of its own, from the left, or all of them on the first. */
const writeOut = (onEachOther: boolean) => {
	const lines = new Map<Node, number>();

	Object.defineProperty(Range.prototype, "getClientRects", {
		configurable: true,
		value(this: Range) {
			const text = this.startContainer;
			lines.set(text, lines.get(text) ?? lines.size);
			const isText = text.nodeType === Node.TEXT_NODE;

			const [from, to] = isText
				? [this.startOffset, this.endOffset]
				: [0, text.textContent?.length ?? 0];

			const top = onEachOther ? 0 : 30 * (lines.get(text) ?? 0);

			return new Boxes([new DOMRect(from * 10, top, (to - from) * 10, 20)]);
		},
	});
};

it("shows the source of a diagram that writes a word over another, as an amount under a name", async () => {
	const both = "<text>Webhooks 1262345.68</text><text>reconciliation 1250000</text>";
	writeOut(false);
	expect(await drawn(both)).toBeDefined();
	cleanup();
	writeOut(true);
	expect(await drawn(both)).toBeUndefined();
	expect(screen.getByText("This diagram could not be drawn. Here is its source.")).toBeVisible();
});

/** A word clipped to a box 100 by 20, as a treemap clips a name to its own. */
const CLIPPED = (word: string) =>
	`<clipPath id="c"><rect width="100" height="20"/></clipPath><text clip-path="url(#c)">${word}</text>`;

const FINE = 'width="200" height="40" viewBox="0 0 200 40"';

it.each([
	["hidden, as a treemap hides a name", '<text style="display: none">Docs</text>', '"Docs": 20'],
	[
		"hidden, and is a number set with a comma",
		'<text style="display: none">1,250</text>',
		"x: 1250",
	],
	[
		"hidden once, and shown once of the twice the source has it",
		'<text style="display: none">20</text><text>20</text>',
		"a: 20, b: 20",
	],
	[
		"hidden, and shown only by a sum that comes to the same",
		'<text class="value" style="display: none">20</text><text class="value">20</text><text class="sum">20</text>',
		"a: 20, b: 20",
	],
	["cut short", "<text>Every webhook Stri...</text>", "Every webhook Stripe sends"],
	["past its right edge", "<text>right</text>", "right"],
	["past its left edge", "<text>left</text>", "left"],
	["past its top", "<text>top</text>", "top"],
	["past its foot", "<text>foot</text>", "foot"],
	["past the box it is clipped to", CLIPPED("box"), "box"],
	["hidden, and is a name of digits", '<text style="display: none">18-24</text>', '"18-24": 5'],
	["hidden, and is a year's", '<text style="display: none">2025/26</text>', '"2025/26": 5'],
	[
		"hidden, and is set as the source sets it",
		'<text style="display: none">1,250</text>',
		"x: 1,250",
	],
])("shows the source of a diagram with a word that is %s", async (_how, markup, writes) => {
	words = new Map([
		["right", new DOMRect(110, 0, 100, 20)],
		["left", new DOMRect(-10, 0, 100, 20)],
		["top", new DOMRect(0, -10, 100, 20)],
		["foot", new DOMRect(0, 30, 100, 20)],
		["box", new DOMRect(10, 0, 100, 20)],
	]);
	expect(await drawn(`<g style="font-size: 15px">${markup}</g>`, FINE, writes)).toBeUndefined();
	expect(screen.getByText("flowchart LR")).toBeVisible();
});

it.each([
	["ends in dots as the source ends it", "<text>wait...</text>", "a[wait...]"],
	["is hidden, and Mermaid's own", '<text style="display: none">100</text>', "a: 30, b: 70"],
	[
		"is hidden, and shown as often as the source has it",
		'<text style="display: none">30</text><text>30</text>',
		"a: 30",
	],
	["fits the box it is clipped to", CLIPPED("fits"), "fits"],
	[
		"is hidden, and shown with a comma where the source has none",
		'<text style="display: none">1,250</text><text>1,250</text>',
		"a: 1250",
	],
	["reaches past the edge by no more than its line's own room", "<text>low</text>", "low"],
])("draws a diagram with a word that %s", async (_how, markup, writes) => {
	words = new Map([["low", new DOMRect(0, 24, 100, 20)]]);
	expect(await drawn(`<g style="font-size: 15px">${markup}</g>`, FINE, writes)).toBeDefined();
});

it.each([
	[
		"a symbol a use draws",
		'<defs><symbol id="w"><text style="font-size: 15px">used</text></symbol></defs><use href="#w" transform="scale(0.1)"/>',
	],
	[
		"a group in its definitions a use draws",
		'<defs><g id="w"><text style="font-size: 15px">used</text></g></defs><use href="#w" transform="scale(0.1)"/>',
	],
	[
		"a pattern a fill draws",
		'<defs><pattern id="p" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="scale(0.1)"><text style="font-size: 15px">tiled</text></pattern></defs><rect width="100" height="20" fill="url(#p)"/>',
	],
	[
		"a marker a line draws",
		'<defs><marker id="m" markerWidth="1" markerHeight="1"><text style="font-size: 15px">marked</text></marker></defs><path d="M0 0 L10 0" marker-end="url(#m)"/>',
	],
	[
		"a mask a shape is drawn through",
		'<defs><mask id="k"><text fill="white" style="font-size: 15px">masked</text></mask></defs><rect width="100" height="20" mask="url(#k)" transform="scale(0.1)"/>',
	],
	[
		"a clip a shape is drawn through",
		'<defs><clipPath id="c"><text style="font-size: 15px">clipped</text></clipPath></defs><rect width="100" height="20" clip-path="url(#c)" transform="scale(0.1)"/>',
	],
])(
	"shows the source of a diagram with a word in %s, which can draw it at any size",
	async (_where, markup) => {
		expect(await drawn(`${markup}<text style="font-size: 15px">fine</text>`)).toBeUndefined();
		expect(screen.getByText("flowchart LR")).toBeVisible();
	},
);

it("gives a drawing with no viewBox one from what it draws, so measuring it again sizes it the same", async () => {
	// It declares 300 by 100, and draws 100 by 20 of it (getBBox).
	const svg = await drawn('<text style="font-size: 10px">small</text>', 'width="300" height="100"');
	expect(svg?.getAttribute("viewBox")).toBe("0 0 100 20");
	expect(svg?.style.width).toBe("140px");

	if (svg === undefined || svg === null) {
		return;
	}

	for (let again = 0; again < 3; again += 1) {
		legible(svg, "small");
	}

	await resized();
	expect(svg.style.width).toBe("140px");
	expect(svg.style.height).toBe("28px");
});

it("leaves a diagram drawn while hidden as it is, and measures it once it shows", async () => {
	laid = false;
	const svg = await drawn('<text style="font-size: 10px">small</text>');
	expect(svg).toBeDefined();
	expect(svg?.style.width).toBe("");
	expect(svg?.style.height).toBe("");
	laid = true;
	await resized();
	expect(svg?.style.width).toBe("140px");
});

it.each([
	["wider", 'width="100001" height="20" viewBox="0 0 100001 20"'],
	["taller", 'width="100" height="100001" viewBox="0 0 100 100001"'],
])(
	"shows the source of a diagram %s than 100,000px once sized, as an agent's gantt width of 2e8 would be",
	async (_way, attributes) => {
		expect(await drawn('<text style="font-size: 15px">fine</text>', attributes)).toBeUndefined();
		expect(screen.getByText("flowchart LR")).toBeVisible();
		expect(screen.getByText("Retries")).toBeVisible();
	},
);

it("draws a diagram 100,000px wide, the most it may be", async () => {
	const svg = await drawn(
		'<text style="font-size: 15px">fine</text>',
		'width="100000" height="20" viewBox="0 0 100000 20"',
	);

	expect(svg?.style.width).toBe("100000px");
});

it("shows the source of a diagram the browser draws smaller than it was sized, its words under 14px", async () => {
	// Sized to 140px, so its 10-unit word is 14px; the browser draws it at 120.
	widest = 120;
	expect(await drawn('<text style="font-size: 10px">small</text>')).toBeUndefined();
	expect(screen.getByText("flowchart LR")).toBeVisible();
});
