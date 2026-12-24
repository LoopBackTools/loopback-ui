import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coveredIn, solidOf } from "../src/diagram/covered.ts";

/*
 * Which words of a drawing something of it lies on, in a page laid out by hand, as jsdom lays nothing
 * out: `data-at` says where an element is on the screen, as "left top width height". Its text is one
 * line from its left, ten pixels a letter and twenty high. A shape is painted all over its box, or, as
 * `data-ring` says, but for a hole in its middle.
 */

const numbers = (element: Element): ReadonlyArray<number> =>
	(element.closest("[data-at]")?.getAttribute("data-at") ?? "0 0 0 0").split(" ").map(Number);

const placed = (element: Element): DOMRect => {
	const [left = 0, top = 0, width = 0, height = 0] = numbers(element);

	return new DOMRect(left, top, width, height);
};

/** The matrix a turned word is drawn through: `data-turn`, in degrees. */
const turnOf = (element: Element): number =>
	(Number(element.closest("[data-turn]")?.getAttribute("data-turn") ?? 0) * Math.PI) / 180;

const LETTER = { width: 10, height: 20 };

beforeEach(() => {
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function at(
		this: Element,
	) {
		return placed(this);
	});

	Object.defineProperty(Range.prototype, "getClientRects", {
		configurable: true,
		value(this: Range) {
			const text = this.startContainer;
			const parent = text.parentElement ?? document.body;
			const { left, top } = placed(parent);
			const turn = turnOf(parent);
			const from = text.nodeType === Node.TEXT_NODE ? this.startOffset : 0;

			const to =
				text.nodeType === Node.TEXT_NODE ? this.endOffset : (text.textContent ?? "").length;

			const wide = (to - from) * LETTER.width;

			// The upright box around the letters, turned about the start of their line.
			const corners = [
				[from * LETTER.width, 0],
				[from * LETTER.width + wide, 0],
				[from * LETTER.width, LETTER.height],
				[from * LETTER.width + wide, LETTER.height],
			].map(([x = 0, y = 0]) => ({
				x: left + x * Math.cos(turn) - y * Math.sin(turn),
				y: top + x * Math.sin(turn) + y * Math.cos(turn),
			}));

			const xs = corners.map(({ x }) => x);
			const ys = corners.map(({ y }) => y);
			const [x, y] = [Math.min(...xs), Math.min(...ys)];

			return [new DOMRect(x, y, Math.max(...xs) - x, Math.max(...ys) - y)];
		},
	});

	Object.defineProperty(SVGElement.prototype, "getScreenCTM", {
		configurable: true,
		value(this: SVGElement) {
			const turn = turnOf(this);
			const [a, b] = [Math.cos(turn), Math.sin(turn)];

			return { a, b, c: -b, d: a, e: 0, f: 0 };
		},
	});

	Object.defineProperty(SVGElement.prototype, "isPointInFill", {
		configurable: true,
		value(this: SVGElement, { x, y }: DOMPointInit) {
			const { left, top, right, bottom } = placed(this);
			const ring = Number(this.getAttribute("data-ring") ?? 0);

			const inside = (by: number) =>
				(x ?? 0) >= left + by &&
				(x ?? 0) <= right - by &&
				(y ?? 0) >= top + by &&
				(y ?? 0) <= bottom - by;

			return inside(0) && (ring === 0 || !inside(ring));
		},
	});

	Object.defineProperty(SVGElement.prototype, "isPointInStroke", {
		configurable: true,
		value(this: SVGElement, { y }: DOMPointInit) {
			// Every line here goes across, through the middle of its box.
			const { top, bottom } = placed(this);
			const wide = Number.parseFloat(getComputedStyle(this).getPropertyValue("stroke-width"));

			return Math.abs((y ?? 0) - (top + bottom) / 2) <= wide / 2;
		},
	});
});

afterEach(() => {
	document.body.innerHTML = "";
	vi.restoreAllMocks();
	Reflect.deleteProperty(Range.prototype, "getClientRects");

	for (const name of ["getScreenCTM", "isPointInFill", "isPointInStroke"]) {
		Reflect.deleteProperty(SVGElement.prototype, name);
	}
});

/** Draws `html`, and gives the ids of what in it holds a word that can't be read. */
const covered = (html: string, beside?: string): ReadonlyArray<string> => {
	document.body.innerHTML = `<div id="drawing" data-at="0 0 1000 1000">${html}</div>`;
	const drawing = document.querySelector("#drawing");

	if (drawing === null) {
		throw new Error("No drawing.");
	}

	return [...coveredIn(drawing, beside)].map(({ id }) => id).toSorted();
};

const BLACK = "background-color:rgb(11, 11, 13)";

/** A box and a line's label, each where it is told to be, in the canvas's own layers. */
const canvas = ({
	box = "100 100 200 60",
	name = "110 120 100 20",
	label = "400 400 100 24",
	says = "410 402 80 20",
	z = { box: 2, label: 4 },
	mouse = "",
} = {}) => `
	<div style="position:absolute;z-index:${z.box}" data-at="${box}">
		<div style="${BLACK}" data-at="${box}"><p id="name" data-at="${name}">Billing 86</p></div>
	</div>
	<div style="position:absolute">
		<span id="label" style="position:absolute;z-index:${z.label};${mouse}${BLACK}" data-at="${label}"><span id="says" data-at="${says}">Retried</span></span>
	</div>`;

describe("a word on a canvas", () => {
	it("can be read where nothing lies on it, on a box of its own", () => {
		expect(covered(canvas())).toEqual([]);
	});

	it("can't under a line's label", () => {
		expect(covered(canvas({ label: "150 118 100 24", says: "160 160 80 20" }))).toEqual(["name"]);
	});

	it("can't, and nor can the label's own, where their letters lie on each other", () => {
		expect(covered(canvas({ label: "150 118 100 24", says: "160 120 80 20" }))).toEqual([
			"name",
			"says",
		]);
	});

	it("can't under a label that takes no mouse, which the browser's own answer passes over", () => {
		expect(
			covered(
				canvas({ label: "150 118 100 24", says: "160 160 80 20", mouse: "pointer-events:none;" }),
			),
		).toEqual(["name"]);
	});

	it("can't as a label under a box", () => {
		expect(
			covered(canvas({ label: "220 118 100 24", says: "230 120 80 20", z: { box: 4, label: 2 } })),
		).toEqual(["says"]);
	});

	it("can't as a label under another label", () => {
		expect(
			covered(`
				<span style="position:absolute;z-index:4;${BLACK}" data-at="100 100 200 24"><span id="under" data-at="110 102 180 20">Every webhook sent</span></span>
				<span style="position:absolute;z-index:4;${BLACK}" data-at="270 100 60 24"><span id="over" data-at="290 102 20 20">no</span></span>`),
		).toEqual(["under"]);
	});

	it("can't with a single letter under something, wherever in the word that is", () => {
		for (const left of [105, 155, 205]) {
			expect(
				covered(
					`<p id="word" data-at="110 100 100 20">1262345.68</p><div style="position:absolute;${BLACK}" data-at="${left} 95 12 30"></div>`,
				),
			).toEqual(["word"]);
		}
	});

	it("can with what is over it only touching its letters' edge, or the room above them", () => {
		for (const at of ["206 95 40 30", "100 80 200 24"]) {
			expect(
				covered(
					`<p id="word" data-at="110 100 100 20">1262345.68</p><div style="position:absolute;${BLACK}" data-at="${at}"></div>`,
				),
			).toEqual([]);
		}
	});
});

const under = (over: string) =>
	covered(`<p id="word" data-at="100 100 100 20">1262345.68</p>${over}`);

describe("what lies over a word", () => {
	it.each([
		[
			"a layer that shows it through",
			`<div style="position:absolute;background-color:rgba(0, 0, 0, 0.3)" data-at="90 90 200 40"></div>`,
		],
		[
			"a box with nothing in it",
			`<div style="position:absolute;border:1px solid red" data-at="90 90 200 40"></div>`,
		],
		[
			"a box that isn't drawn",
			`<div style="position:absolute;display:none;${BLACK}" data-at="90 90 200 40"></div>`,
		],
		[
			"a hidden box",
			`<div style="position:absolute;visibility:hidden;${BLACK}" data-at="90 90 200 40"></div>`,
		],
		[
			"a box as good as gone",
			`<div style="position:absolute;opacity:0.2;${BLACK}" data-at="90 90 200 40"></div>`,
		],
		[
			"a box under it by its level",
			`<div style="position:absolute;z-index:-1;${BLACK}" data-at="90 90 200 40"></div>`,
		],
		["a box before its words, in the flow", `<div style="${BLACK}" data-at="90 90 200 40"></div>`],
		[
			"a box cut off before it",
			`<div style="overflow-x:hidden;overflow-y:hidden" data-at="300 90 100 40"><div style="position:absolute;${BLACK}" data-at="90 90 300 40"></div></div>`,
		],
	])("hides nothing of it: %s", (_name, over) => {
		expect(under(over)).toEqual([]);
	});

	it.each([
		["a filled box", `<div style="position:absolute;${BLACK}" data-at="90 90 200 40"></div>`],
		["a picture", `<img alt="" style="position:absolute" data-at="90 90 200 40">`],
		[
			"two layers that each show it through, and together don't",
			`<div style="position:absolute;background-color:rgba(0, 0, 0, 0.4)" data-at="90 90 200 40"></div>`.repeat(
				2,
			),
		],
		[
			"a box in a box over it",
			`<div style="position:absolute;z-index:1" data-at="0 0 0 0"><div style="${BLACK}" data-at="90 90 200 40"></div></div>`,
		],
	])("hides it: %s", (_name, over) => {
		expect(under(over)).toEqual(["word"]);
	});

	it("is told by its own stacking context, whatever its level inside that", () => {
		expect(
			covered(`
				<div style="position:relative;z-index:1"><p id="word" data-at="100 100 100 20">1262345.68</p></div>
				<div style="position:relative;z-index:0"><div style="position:absolute;z-index:99;${BLACK}" data-at="90 90 200 40"></div></div>`),
		).toEqual([]);

		expect(
			covered(`
				<div style="position:relative;z-index:1"><p id="word" data-at="100 100 100 20">1262345.68</p></div>
				<div style="position:relative"><div style="position:absolute;z-index:99;${BLACK}" data-at="90 90 200 40"></div></div>`),
		).toEqual(["word"]);
	});

	it("isn't the inbox's own, where that is left out", () => {
		const toolbar = `<p id="word" data-at="100 100 100 20">1262345.68</p><div data-ours="" style="position:absolute;${BLACK}" data-at="90 90 200 40">Edit</div>`;
		expect(covered(toolbar)).toEqual(["word"]);
		expect(covered(toolbar, "[data-ours]")).toEqual([]);
	});

	it("isn't what is pinned while the rest goes by under it", () => {
		expect(
			under(`<div style="position:sticky;left:0px;${BLACK}" data-at="90 90 200 40">Name</div>`),
		).toEqual([]);
	});

	it("counts in a box that scrolls, out of sight as well", () => {
		expect(
			covered(
				`<div style="overflow-x:auto;overflow-y:auto" data-at="0 0 50 50"><p id="word" data-at="100 100 100 20">1262345.68</p><div style="position:absolute;${BLACK}" data-at="90 90 200 40"></div></div>`,
			),
		).toEqual(["word"]);
	});
});

const two = (other: string, says = "reconciliation") =>
	covered(
		`<svg data-at="0 0 900 900"><text id="amount" data-at="100 100 180 20">Webhooks 1262345.68</text><text id="other" data-at="${other} 140 20">${says}</text></svg>`,
	);

const turned = (left: number) =>
	covered(
		`<svg data-at="0 0 900 900"><g data-turn="45"><text id="one" data-at="100 100 0 0">retries</text></g><g data-turn="45"><text id="two" data-at="${left} 100 0 0">reconcile</text></g></svg>`,
	);

describe("a word written over a word", () => {
	it("can't be read, and neither can the other", () => {
		expect(two("260 98")).toEqual(["amount", "other"]);
	});

	it("can a line below it, however close", () => {
		expect(two("260 113")).toEqual([]);
	});

	it("can beside it", () => {
		expect(two("290 100")).toEqual([]);
	});

	it("can where it is the same word drawn twice, as one with an edge of its own is", () => {
		expect(two("100 100", "Webhooks 1262345.68")).toEqual([]);
		expect(two("100 100", "Webhooks 1262845.68")).toEqual(["amount", "other"]);
	});

	it("isn't where nothing is painted", () => {
		expect(
			covered(
				'<svg data-at="0 0 900 900"><text id="amount" data-at="100 100 180 20">Webhooks 86</text><text id="other" style="fill:none" data-at="100 100 180 20">reconciliation</text></svg>',
			),
		).toEqual([]);
	});

	it("is told by the letters as they are turned, not by the upright boxes around them", () => {
		// Side by side, 21 pixels apart across the letters' own height of 20.
		expect(turned(130)).toEqual([]);
		expect(turned(106)).toEqual(["one", "two"]);
	});
});

const drawn = (written: string) =>
	covered(
		`<div id="host" data-at="0 0 900 900"><svg data-at="0 0 900 900"><text id="word" data-at="100 100 100 20">has failed</text>${written}</svg></div>`,
	);

const line = (wide: number) =>
	`<path style="fill:none;stroke:rgb(255, 0, 0);stroke-width:${wide}" data-at="90 110 200 0"></path>`;

describe("a shape of a drawing Mermaid drew", () => {
	it("hides a word written before it, and none after", () => {
		const box = '<rect style="fill:rgb(20, 20, 24)" data-at="150 90 100 40"></rect>';
		expect(drawn(box)).toEqual(["word"]);
		expect(drawn(`${box}<text id="own" data-at="200 100 60 20">Server</text>`)).toEqual(["word"]);
	});

	it("hides nothing where it has no fill, or one that shows through", () => {
		expect(drawn('<rect style="fill:none" data-at="150 90 100 40"></rect>')).toEqual([]);
		expect(
			drawn('<rect style="fill:rgb(0, 0, 0);fill-opacity:0.3" data-at="150 90 100 40"></rect>'),
		).toEqual([]);
	});

	it("hides nothing where it isn't painted, as in the hole of a ring", () => {
		expect(
			drawn('<path data-ring="20" style="fill:rgb(0, 0, 0)" data-at="60 60 180 100"></path>'),
		).toEqual([]);
	});

	it("hides nothing as a line across it, and all of it as one as thick as its letters", () => {
		expect(drawn(line(2))).toEqual([]);
		expect(drawn(line(18))).toEqual(["word"]);
	});

	it("is found in a shadow root too, whose word is then its host's", () => {
		document.body.innerHTML = '<div id="drawing" data-at="0 0 900 900"><div id="host"></div></div>';
		const host = document.querySelector("#host");
		const root = host?.attachShadow({ mode: "open" });

		if (host === null || root === undefined) {
			throw new Error("No host.");
		}

		root.innerHTML =
			'<svg data-at="0 0 900 900"><text data-at="100 100 100 20">has failed</text><rect style="fill:rgb(20, 20, 24)" data-at="150 90 100 40"></rect></svg>';

		expect([...coveredIn(document.body)]).toEqual([host]);
	});
});

describe("how solid a colour is", () => {
	it.each([
		["none", 0],
		["", 0],
		["rgba(0, 0, 0, 0)", 0],
		["rgba(232, 232, 232, 0.8)", 0.8],
		["rgb(11, 11, 13)", 1],
		["color(srgb 1 1 1 / 0.25)", 0.25],
		["oklab(0.5 0 0 / 40%)", 0.4],
		['url("#gradient")', 1],
	])("%s", (colour, solid) => {
		expect(solidOf(colour)).toBeCloseTo(solid);
	});
});
