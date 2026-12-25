import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	DOCK,
	FOLD,
	FOLDS,
	HAS_THEM,
	LAID_OVER,
	LEFT_OUT,
	LOADING,
	nothingSeen,
	OURS,
	SHOWS,
	STAGED,
	watchSight,
} from "../src/sight.ts";
import type { PartKind, Unshown } from "../src/sight.ts";
import { watching } from "./watching.ts";

/*
 * What has been on screen, in a page laid out by hand, as jsdom lays nothing out: `data-at` says where an
 * element is in what it scrolls with, as "left top width height", and `data-room`, on one that scrolls or
 * cuts off, how wide and high what it holds is. What is pinned (`position:sticky`) stays at the edge of
 * that, and what it holds says where it is in it.
 */

const SCREEN = { width: 1000, height: 700 };

const numbers = (element: Element, name: string): ReadonlyArray<number> =>
	(element.getAttribute(name) ?? "").split(" ").map(Number);

/** Whether an edge says where something is pinned: `auto`, and what isn't said, don't. */
const isAt = (edge: string) => !Number.isNaN(Number.parseFloat(edge));

const placed = (element: Element): DOMRect => {
	const at = element.closest("[data-at]");

	if (at === null) {
		return new DOMRect(0, 0, SCREEN.width, SCREEN.height);
	}

	const [left = 0, top = 0, width = 0, height = 0] = numbers(at, "data-at");
	const around = at.parentElement?.closest('[data-room], [style*="sticky"], .pinned') ?? null;

	if (around === null) {
		return new DOMRect(left, top, width, height);
	}

	const outer = placed(around);

	const rect = new DOMRect(
		outer.left + left - around.scrollLeft,
		outer.top + top - around.scrollTop,
		width,
		height,
	);

	const pins = getComputedStyle(at);
	const scroller = at.parentElement?.closest("[data-room]") ?? null;

	if (pins.position === "sticky" && scroller !== null) {
		const edge = placed(scroller);
		rect.y = isAt(pins.top) ? Math.max(rect.y, edge.top) : rect.y;
		rect.x = isAt(pins.left) ? Math.max(rect.x, edge.left) : rect.x;
		rect.y = isAt(pins.bottom) ? Math.min(rect.y, edge.bottom - height) : rect.y;
		rect.x = isAt(pins.right) ? Math.min(rect.x, edge.right - width) : rect.x;
	}

	return rect;
};

/** Makes `box` scroll as a browser does, never past its ends; or not at all, where `still`. */
const scrolls = (box: Element) => {
	const [, , width = 0, height = 0] = numbers(box, "data-at");
	const [wide = 0, high = 0] = numbers(box, "data-room");
	const still = box.hasAttribute("data-still");
	const at = { left: 0, top: 0 };

	const within = (to: number, most: number) =>
		still ? 0 : Math.min(Math.max(0, most), Math.max(0, to));

	Object.defineProperties(box, {
		clientWidth: { get: () => width },
		clientHeight: { get: () => height },
		scrollWidth: { get: () => Math.max(width, wide) },
		scrollHeight: { get: () => Math.max(height, high) },
		scrollLeft: { get: () => at.left, set: (to: number) => (at.left = within(to, wide - width)) },
		scrollTop: { get: () => at.top, set: (to: number) => (at.top = within(to, high - height)) },
	});
};

let ask: ReturnType<typeof watchSight>;
let unshown: Array<Unshown> = [];
let reports: Array<string> = [];
let sighted = nothingSeen("1");

/** Whether `element` shows on the screen at all, past whatever cuts it off, as a browser tells it. */
const isOnScreen = (element: Element): boolean => {
	const at = placed(element);
	let { top, right, bottom, left } = new DOMRect(0, 0, SCREEN.width, SCREEN.height);

	for (
		let over = element.parentElement?.closest("[data-room]");
		over !== null && over !== undefined;
		over = over.parentElement?.closest("[data-room]")
	) {
		const rect = placed(over);
		top = Math.max(top, rect.top);
		right = Math.min(right, rect.right);
		bottom = Math.min(bottom, rect.bottom);
		left = Math.max(left, rect.left);
	}

	return at.right > left && at.left < right && at.bottom > top && at.top < bottom;
};

/** Whether the browser tells what is on screen as time passes: not where a test has it late. */
let telling = true;

let browser: ReturnType<typeof watching>;

/**
 * Lets time pass, a look at a time, and the browser tell before each what has changed and what is on
 * screen. The machine's own time takes no part in it, as its pauses add up where there is much to do.
 */
const wait = async (ms: number) => {
	let left = ms;

	do {
		await Promise.resolve();

		if (telling) {
			browser.tell(isOnScreen);
		}

		const step = Math.min(left, 100);
		vi.advanceTimersByTime(step);
		left -= step;
	} while (left > 0);

	await Promise.resolve();
};

/** Draws `html` as an ask, and follows it. */
const draw = async (
	html: string,
	dress: (box: Element) => void = () => {},
	told: () => void = () => {},
) => {
	document.body.innerHTML = `<div id="ask">${html}</div>`;
	const box = document.querySelector("#ask");

	if (box === null) {
		throw new Error("No ask.");
	}

	dress(box);

	for (const each of box.querySelectorAll("[data-room]")) {
		scrolls(each);
	}

	ask = watchSight(box, sighted, () => {}, told);
	await wait(0);
};

const find = (name: string): HTMLElement => {
	const found = document.querySelector<HTMLElement>(`#${name}`);

	if (found === null) {
		throw new Error(`No ${name}.`);
	}

	return found;
};

/** Presses for yes, on the dock where one is drawn, with nothing of the wait after it. */
const pressNow = () => {
	const yes = document.querySelector(`[${DOCK}] button`) ?? window;
	yes.dispatchEvent(new Event("pointerdown", { bubbles: true }));
	yes.dispatchEvent(new Event("click", { bubbles: true }));

	return ask.ask((kind) => unshown.push(kind));
};

/** Presses for yes, and gives what it came to once the page has gone where it goes. */
const press = async () => {
	const asked = pressNow();
	await wait(1000);

	return asked;
};

/** Presses until the yes goes, and gives how often the page moved before. */
const pressUntilYes = async (most = 40) => {
	for (let presses = 0; presses < most; presses += 1) {
		if ((await press()) === "yes") {
			return presses;
		}
	}

	throw new Error(`No yes after ${most} presses.`);
};

const go = async (box: HTMLElement, left: number, top: number) => {
	box.scrollLeft = left;
	box.scrollTop = top;
	await wait(700);
};

beforeEach(() => {
	unshown = [];
	reports = [];
	sighted = nothingSeen("1");
	telling = true;
	browser = watching();
	vi.useFakeTimers({
		toFake: ["performance", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
	});
	vi.stubGlobal("innerWidth", SCREEN.width);
	vi.stubGlobal("innerHeight", SCREEN.height);
	vi.stubGlobal("reportError", (error: Error) => reports.push(`${error.name}: ${error.message}`));
	// The page itself doesn't scroll: it is as high as the screen.
	vi.spyOn(document.documentElement, "scrollTop", "set").mockImplementation(() => {});
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function at(
		this: Element,
	) {
		return placed(this);
	});
});

afterEach(() => {
	ask.stop();
	document.body.innerHTML = "";
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

/** Two paragraphs, one screen of the box each. */
const TWO =
	'<div id="box" style="overflow-y:auto" data-at="0 0 100 100" data-room="100 200"><p data-at="0 0 100 100">The first.</p><p id="second" data-at="0 100 100 100">And push it.</p></div>';

const scrollTo = async (top: number, ms: number) => {
	find("box").scrollTop = top;
	await wait(ms);
};

/** The first paragraph seen, and the second on screen for 200 ms. */
const blink = async () => {
	await draw(TWO);
	await wait(700);
	await scrollTo(100, 200);
};

/** One look at it, which isn't enough, and then as long as it takes. */
const isNewAgain = async () => {
	await wait(100);
	expect(pressNow()).toBe("shown");
	await wait(700);
	expect(pressNow()).toBe("yes");
};

describe("a field that shows something of the agent's", () => {
	const FIELD = `<div id="box" style="overflow-y:auto" data-at="0 0 100 100" data-room="100 200"><p data-at="0 0 100 100">The first.</p><div data-at="0 150 100 20"><input id="field" ${SHOWS}="12"></div></div>`;

	it("is waited for as its words would be", async () => {
		await draw(FIELD);
		await wait(700);
		expect(await press()).toBe("shown");
		expect(find("box").scrollTop).toBeGreaterThanOrEqual(70);
		expect(await press()).toBe("yes");
	});

	it("is waited for again once it shows something else", async () => {
		await draw(FIELD);
		await wait(700);
		await scrollTo(100, 700);
		expect(pressNow()).toBe("yes");
		await scrollTo(0, 100);
		find("field").setAttribute(SHOWS, "120");
		await wait(200);
		expect(pressNow()).toBe("shown");
	});
});

describe("what was there for a blink, went, and is back for one look", () => {
	it("hasn't been seen after it was scrolled away", async () => {
		await blink();
		await scrollTo(0, 1000);
		find("box").scrollTop = 100;
		await isNewAgain();
	});

	it("hasn't been seen where something before it hasn't either, which is what a press goes to", async () => {
		await draw(`<p id="before" data-at="0 5000 100 20">Before it.</p>${TWO}`);
		await wait(700);
		await scrollTo(100, 200);
		await scrollTo(0, 1000);
		find("before").setAttribute("data-at", "0 200 100 20");
		await wait(400);
		// Back for as long as what is before it still takes.
		await scrollTo(100, 200);
		expect(pressNow()).toBe("shown");
		await wait(700);
		expect(pressNow()).toBe("yes");
	});

	it("hasn't been seen after the window was hidden", async () => {
		await blink();
		const shown = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
		await wait(1000);
		shown.mockReturnValue("visible");
		await isNewAgain();
	});

	it("hasn't been seen after something lay over the ask", async () => {
		await blink();
		const main = document.createElement("article");
		find("ask").append(main);
		const sheet = document.createElement("div");
		document.body.append(sheet);
		const over = vi.spyOn(document, "elementFromPoint").mockReturnValue(sheet);
		await wait(1000);
		over.mockReturnValue(main);
		await isNewAgain();
	});

	it("hasn't been seen after it was taken off the page", async () => {
		await blink();
		const second = find("second");
		second.remove();
		await wait(1000);
		find("box").append(second);
		await isNewAgain();
	});

	it("hasn't been seen after the ask was left, and opened again", async () => {
		await blink();
		const seen = find("ask");
		ask.stop();
		await wait(1000);
		ask = watchSight(seen, sighted, () => {});
		await isNewAgain();
	});
});

/** An editor of the inbox's own, over the ask it belongs to. */
const editor = (at: string) =>
	`<form id="editor" ${OURS}="" ${LAID_OVER}="" data-at="${at}">Name</form>`;

describe("what is drawn over the ask from inside it", () => {
	const CARD = `<article><p data-at="0 0 100 100">The first.</p><p id="second" data-at="0 600 100 20">And push it.</p></article>`;

	const LIDS = [
		["at the foot of the screen", "0 500 1000 200"],
		["beside a box, on some of it", "50 610 300 60"],
	] as const;

	it.each(LIDS)("hides what it touches %s, until it closes", async (_, at) => {
		await draw(`${CARD}${editor(at)}`);
		await wait(5000);
		expect(pressNow()).not.toBe("yes");
		find("editor").remove();
		await isNewAgain();
	});

	it("hides nothing beside it", async () => {
		await draw(`${CARD}${editor("300 500 300 200")}`);
		await wait(1000);
		expect(pressNow()).toBe("yes");
	});

	it("holds what comes under it back, and none of what had been seen", async () => {
		await draw(CARD);
		await wait(1000);
		find("ask").insertAdjacentHTML("beforeend", editor("0 500 1000 200"));
		await wait(1000);
		expect(pressNow()).toBe("yes");
		find("second").insertAdjacentHTML("afterend", '<p data-at="0 650 100 20">To production.</p>');
		await wait(5000);
		expect(pressNow()).not.toBe("yes");
		find("editor").remove();
		await isNewAgain();
	});

	it("hides all of a card that is out of reach behind it", async () => {
		await draw(`<div id="card" inert>${CARD}</div>`);
		await wait(5000);
		expect(pressNow()).not.toBe("yes");
		find("card").removeAttribute("inert");
		await isNewAgain();
	});

	it("is no fault to report, however often somebody presses", async () => {
		await draw(`${CARD}${editor("0 500 1000 200")}`);
		await wait(1000);

		for (let presses = 0; presses < 4; presses += 1) {
			expect(await press()).not.toBe("yes");
		}

		expect(reports).toEqual([]);
	});
});

describe("what the browser says is on screen", () => {
	it("is all that counts as seen, however long the rest stands where it would be", async () => {
		telling = false;
		await draw('<p data-at="0 0 100 20">All of it.</p>');
		await wait(5000);
		expect(pressNow()).toBe("shown");
		telling = true;
		await wait(400);
		expect(pressNow()).toBe("shown");
		await wait(300);
		expect(pressNow()).toBe("yes");
	});

	it("is asked once of each part, and of a part that comes later alone", async () => {
		await draw(TWO);
		await wait(700);
		const before = browser.asked();
		find("box").insertAdjacentHTML("beforeend", '<p data-at="0 0 100 20">One more.</p>');
		await wait(700);
		expect(before).toBe(2);
		expect(browser.asked()).toBe(3);
	});
});

/** The dock's line, standing by itself over the page from `top` down, its dock out of sight. */
const said = (top: number) =>
	`<div class="surface-dock" data-at="0 900 100 50"><div data-said data-at="0 ${top} 100 ${100 - top}">Not sent yet.</div></div>`;

describe("the dock's line, where it stands by itself", () => {
	it("hides what it covers, and no more", async () => {
		await draw(
			`<p data-at="0 0 100 20">Clear of it.</p><p data-at="0 70 100 20">Under it.</p>${said(60)}`,
		);
		await wait(5000);
		expect(pressNow()).toBe("shown");
		document.querySelector("[data-said]")?.remove();
		await wait(700);
		expect(pressNow()).toBe("yes");
	});

	it("leaves what the press went to above it, until the person moves the page", async () => {
		await draw(
			'<div id="box" style="overflow-y:auto" data-at="0 0 100 100" data-room="100 400"><p data-at="0 0 100 100">The first.</p><p id="second" data-at="0 110 100 20">And push it.</p></div>',
		);
		await wait(700);
		expect(pressNow()).toBe("shown");
		const second = find("second");
		const before = placed(second).bottom;
		find("ask").insertAdjacentHTML("beforeend", said(before - 10));
		ask.onSaid();
		expect(placed(second).bottom).toBeLessThanOrEqual(before - 10);
		expect(placed(second).top).toBeGreaterThanOrEqual(0);

		expect(ask.isMoved()).toBe(false);
		// The window's own change of size moves things too, and no one has.
		second.setAttribute("data-at", "0 150 100 20");
		window.dispatchEvent(new Event("resize"));
		window.dispatchEvent(new Event("scroll"));
		expect(ask.isMoved()).toBe(false);
		find("box").scrollTop = 0;
		window.dispatchEvent(new Event("scroll"));
		expect(ask.isMoved()).toBe(true);
		ask.onSaid();
		expect(find("box").scrollTop).toBe(0);
	});
});

/** A press that has gone to the second paragraph, which the dock's line would then stand over. */
const goToSecond = async () => {
	await draw(
		'<div id="box" style="overflow-y:auto" data-at="0 0 100 100" data-room="100 400"><p data-at="0 0 100 100">The first.</p><p id="second" data-at="0 110 100 20">And push it.</p></div>',
	);
	await wait(700);
	expect(pressNow()).toBe("shown");
	find("ask").insertAdjacentHTML("beforeend", said(placed(find("second")).bottom - 10));

	return find("box").scrollTop;
};

describe("what a press went to", () => {
	it("isn't known once it is gone from the page, whatever size the window takes", async () => {
		const at = await goToSecond();
		find("second").outerHTML = '<p data-at="0 110 100 20">What came in its place.</p>';
		window.dispatchEvent(new Event("scroll"));
		expect(ask.isMoved()).toBeNull();
		window.dispatchEvent(new Event("resize"));
		ask.onSaid();
		expect(find("box").scrollTop).toBe(at);
	});

	it("is forgotten once another reply is on its way", async () => {
		const at = await goToSecond();
		ask.forget();
		expect(ask.isMoved()).toBeNull();
		ask.onSaid();
		expect(find("box").scrollTop).toBe(at);
	});
});

/** A box 100 by 100, over something three times as wide and twice as high. */
const box = (inside: string) =>
	`<div id="box" style="overflow-x:auto;overflow-y:auto" data-at="0 0 100 100" data-room="300 200">${inside}</div>`;

const PICTURE = box('<img id="wide" alt="" data-at="0 0 300 200" />');

const TABLE = box(
	`<table>${[0, 1]
		.map(
			(row) =>
				`<tr>${[0, 1, 2]
					.map(
						(column) => `<td data-at="${column * 100} ${row * 100} 100 100">${row} ${column}</td>`,
					)
					.join("")}</tr>`,
		)
		.join("")}</table>`,
);

const PARAGRAPH = box('<p data-at="0 0 300 200">All of it, on lines three times as wide.</p>');

describe.each([
	["a picture", PICTURE],
	["a table", TABLE],
	["text", PARAGRAPH],
])("%s wider and higher than its box", (_, html) => {
	it("isn't seen by going down its left edge and along its top: a corner is left", async () => {
		await draw(html);
		await go(find("box"), 0, 0);
		await go(find("box"), 0, 100);
		await go(find("box"), 0, 0);
		await go(find("box"), 100, 0);
		await go(find("box"), 200, 0);
		expect(await press()).toBe("shown");
	});

	it("is seen once each part of it has been, wherever the person went first", async () => {
		await draw(html);

		for (const top of [100, 0]) {
			for (const left of [200, 0, 100]) {
				await go(find("box"), left, top);
			}
		}

		expect(await press()).toBe("yes");
	});

	it("is gone through by presses, sideways too, to its last corner", async () => {
		await draw(html);
		const been = new Set<string>();
		let presses = 0;

		while ((await press()) === "shown" && presses < 40) {
			presses += 1;
			been.add(`${find("box").scrollLeft > 150} ${find("box").scrollTop > 50}`);
		}

		expect(presses).toBeGreaterThan(3);
		expect(presses).toBeLessThan(20);
		expect(been).toContain("true true");
		expect(unshown).toEqual([]);
	});
});

/** A box `high` of what it holds high, `at` down in one that shows 300 of it, with words before and after. */
const nested = (at: number, high: number, holds: number) =>
	`<div id="outer" style="overflow-x:hidden;overflow-y:auto" data-at="0 0 100 300" data-room="100 ${at + high + 300}"><p data-at="0 0 100 ${at}">Before it.</p><div id="box" style="overflow-x:hidden;overflow-y:auto" data-at="0 ${at} 100 ${high}" data-room="100 ${holds}"><p data-at="0 0 100 ${holds - 60}">In it.</p><p data-at="0 ${holds - 60} 100 60">Its end.</p></div><p data-at="0 ${at + high} 100 300">After it.</p></div>`;

describe("a box in a box", () => {
	// Where the outer one and the inner one stand after each press. Once the inner one is at its end, it
	// stays there: only the outer one goes on, and back.
	it.each([
		[
			"smaller than what shows",
			nested(400, 100, 160),
			[
				[252, 0],
				[259, 60],
				[500, 60],
			],
		],
		[
			"that takes several presses itself",
			nested(400, 200, 500),
			[
				[252, 0],
				[252, 104],
				[252, 208],
				[264, 300],
				[380, 300],
				[600, 300],
			],
		],
	])("is gone through to its end, %s, and then what is around it", async (_name, html, stops) => {
		await draw(html);
		await wait(700);
		const stood: Array<ReadonlyArray<number>> = [];

		while ((await press()) === "shown" && stood.length < 40) {
			stood.push([Math.round(find("outer").scrollTop), Math.round(find("box").scrollTop)]);
		}

		expect(stood).toEqual(stops);
		expect(unshown).toEqual([]);
	});

	// No page has one today. A press doesn't find the way to it, so there is no yes, and the dock says why.
	it("keeps the yes shut where it begins just below what shows", async () => {
		await draw(nested(300, 100, 160));
		await wait(700);
		const came = [await press(), await press(), await press()];
		expect(came).toEqual(["shown", "shown", "shown"]);
		expect(unshown).toEqual(["Text", "Text", "Text"]);
	});
});

describe("what a box cuts off", () => {
	it("is measured where its words stand in the very box that cuts them, as a name ending in … does", async () => {
		await draw(
			'<p id="name" style="overflow-x:hidden;overflow-y:hidden" data-at="0 0 100 20" data-room="300 20">src/a/very/long/folder/remove.ts</p>',
		);
		await wait(2000);
		expect(await press()).toBe("shown");
		await pressUntilYes();
		expect(find("name").scrollLeft).toBeGreaterThan(150);
	});

	it("is measured where its words run past their own edge in a box around it that cuts them", async () => {
		await draw(
			'<div id="around" style="overflow-x:hidden;overflow-y:hidden" data-at="0 0 100 20" data-room="300 20"><p id="line" data-at="0 0 100 20">One line that doesn\'t wrap, and goes on.</p></div>',
			(ask) => {
				const line = ask.querySelector("#line");
				Object.defineProperties(line, {
					clientWidth: { value: 100 },
					scrollWidth: { value: 300 },
				});
			},
		);
		await wait(2000);
		expect(await press()).toBe("shown");
		await pressUntilYes();
		expect(find("around").scrollLeft).toBeGreaterThan(150);
	});

	it("is measured by its words where nothing is left of its own width", async () => {
		await draw(
			'<p id="squeezed" data-at="0 0 0 20" data-room="90 20">plans/readings.md</p><p data-at="0 30 100 20">And push it.</p>',
		);
		await wait(700);
		expect(pressNow()).toBe("yes");
	});

	it("isn't taken for seen by paragraphs written like the names of its slices, seen before it came", async () => {
		const words = "All of it, on lines three times as wide.";

		const slices = Array.from(
			{ length: 12 },
			(_, at) => `<p data-at="${at * 60} 300 50 20">${words} ${at}/12</p>`,
		);

		await draw(`<div id="all">${slices.join("")}</div>`);
		await wait(2000);
		expect(await press()).toBe("yes");
		find("all").insertAdjacentHTML("beforeend", PARAGRAPH);
		scrolls(find("box"));
		await wait(2000);
		expect(await press()).toBe("shown");
	});

	it("isn't seen where it is drawn with no height at all", async () => {
		await draw(
			'<p data-at="0 0 100 20">In sight.</p><p data-at="0 20 100 0">And push it to main.</p>',
		);
		await wait(2000);
		expect(await press()).toBe("shown");
		expect(await press()).toBe("shown");
		expect(unshown).toContain("Text");
	});

	it.each<readonly [PartKind, string]>([
		["Text", '<p data-at="0 300 100 20">Out of sight.</p>'],
		["Table", '<table><tr><td data-at="0 300 100 20">Out of sight.</td></tr></table>'],
		["Picture", '<img alt="" data-at="0 300 100 20" />'],
		["Diagram", '<div data-drawn="" data-at="0 300 100 20">Out of sight.</div>'],
	])(
		"keeps the yes shut where it can't be shown, says what it is and reports it once: %s",
		async (kind, html) => {
			await draw(
				`<p data-at="0 0 100 20">In sight.</p><div style="overflow-x:hidden;overflow-y:hidden" data-still="" data-at="0 20 100 100" data-room="100 400">${html}</div>`,
			);

			for (let presses = 0; presses < 5; presses += 1) {
				expect(await press()).toBe("shown");
			}

			expect(unshown.length).toBeGreaterThan(3);
			expect(new Set(unshown)).toEqual(new Set([kind]));
			expect(reports).toHaveLength(1);
			expect(reports[0]).toMatch(new RegExp(`^${kind}NotShown: `));
			expect(reports[0]).not.toContain("Out of sight");
		},
	);
});

const drawing = (ask: Element) =>
	ask.querySelector("[data-drawn]")?.attachShadow({ mode: "open" }).append("Drawn.");

describe("a drawing in a shadow root", () => {
	it("counts, with all of its height", async () => {
		await draw(
			'<p data-at="0 0 100 20">Over it.</p><div id="box" style="overflow-x:auto;overflow-y:auto" data-at="0 20 100 100" data-room="100 300"><div role="img" data-drawn="" data-at="0 0 100 300"></div></div>',
			drawing,
		);
		await wait(2000);
		expect(await press()).toBe("shown");
		await pressUntilYes();
		expect(find("box").scrollTop).toBe(200);
	});
});

describe("what is still to come", () => {
	it("isn't seen, however long it takes, and is new once it has come", async () => {
		await draw(
			`<p data-at="0 0 100 20">Over it.</p><div id="place" ${LOADING}="" data-at="0 20 100 100"></div>`,
		);

		await wait(120_000);
		expect(await press()).toBe("loading");
		expect(await press()).toBe("loading");
		expect(unshown).toEqual([]);

		find("place").outerHTML = '<img alt="" data-at="0 20 100 100" />';
		await wait(0);
		expect(await press()).toBe("shown");
		expect(await press()).toBe("yes");
	});

	it("isn't said to be cut off where only its last pixels are left to see, once a press brings them", async () => {
		await draw(
			'<div style="overflow-y:auto" data-at="0 0 100 100" data-room="100 200"><p data-at="0 0 100 20">Over it.</p><p data-at="0 82 100 20">All but its foot.</p></div>',
		);

		await wait(1000);
		expect(await press()).toBe("shown");
		expect(unshown).toEqual([]);
		expect(await press()).toBe("yes");
	});

	it("is gone to on a stage where Fit has nothing to make smaller, by the same press", async () => {
		await draw(
			`<div ${STAGED}=""><div id="stage" style="overflow-x:auto;overflow-y:auto" data-at="0 0 100 100" data-room="100 200"><p data-at="0 0 100 20">Its source.</p><p data-at="0 150 100 20">And push it.</p></div></div>`,
		);

		ask.onStage({
			room: () => ({ top: 0, right: 100, bottom: 100, left: 0 }),
			fit: (there) => there(),
			stay: () => false,
			move: (right, down, there) => {
				find("stage").scrollLeft -= right;
				find("stage").scrollTop -= down;
				there();

				return true;
			},
		});

		await wait(1000);
		expect(await press()).toBe("shown");
		expect(unshown).toEqual([]);
		expect(await press()).toBe("yes");
	});

	it("is what it holds once its mark alone goes, with nothing else changed", async () => {
		await draw(
			`<div id="place" ${LOADING}="" data-at="0 20 100 100"><p data-at="0 20 100 20">Its source.</p></div>`,
		);
		await wait(2000);
		expect(await press()).toBe("loading");
		find("place").removeAttribute(LOADING);
		await wait(2000);
		expect(await press()).toBe("yes");
	});

	it("is what stands in its place once it has failed", async () => {
		await draw(`<div id="place" ${LOADING}="" data-at="0 20 100 100"></div>`);
		await wait(2000);
		expect(await press()).toBe("loading");
		find("place").outerHTML = '<p data-at="0 20 100 20">This image could not be loaded.</p>';
		await wait(1000);
		expect(await press()).toBe("yes");
	});
});

/** What a chart holds, each at "left top width height" in the box it scrolls in. */
interface Charted {
	/** Where that box is on the stage, and how wide and high what it holds is. */
	readonly at?: string;
	readonly holds: string;
	/** What is pinned at its top: the dates, over whatever goes by under them. */
	readonly dates?: ReadonlyArray<string>;
	/** What is pinned at its left: a name to a line, by the line's top. */
	readonly names?: ReadonlyArray<number>;
	readonly bars?: ReadonlyArray<string>;
}

/** A chart as a Gantt chart is drawn: dates 20 high over it and names 60 wide beside it, both pinned. */
const chart = ({ at = "0 0 200 100", holds, dates = [], names = [], bars = [] }: Charted) =>
	`<div id="box" style="overflow-x:auto;overflow-y:auto" data-at="${at}" data-room="${holds}">
		<div style="position:sticky;top:0px" data-at="0 0 ${holds.split(" ")[0]} 20">
			<div style="position:sticky;left:0px" data-at="0 0 60 20"><p data-at="0 0 60 20">Task</p></div>
			${dates.map((date) => `<p data-at="${date}">Date ${date}</p>`).join("")}
		</div>
		${names.map((top) => `<div style="position:sticky;left:0px" data-at="0 ${top} 60 20"><p style="overflow-x:hidden;overflow-y:hidden" data-at="0 0 60 20">Name ${top}</p></div>`).join("")}
		${bars.map((bar) => `<p data-at="${bar}">Bar ${bar}</p>`).join("")}
	</div>`;

/** Draws it on a stage 200 wide and 100 high, which can't move: only the chart's own box can. */
const drawStaged = async (html: string) => {
	await draw(`<div ${STAGED}="">${html}</div>`);

	ask.onStage({
		room: () => ({ top: 0, right: 200, bottom: 100, left: 0 }),
		fit: (there) => there(),
		stay: () => false,
		move: () => false,
	});
};

/** A stage 100 by 100 over a drawing twice as high, whose last part Fit brings from 150 down to `at`. */
interface Fits {
	/** How long Fit takes until the drawing stands there, in milliseconds: `null` where it never says so. */
	readonly late: number | null;
	readonly at?: number;
}

const drawLate = async ({ late, at = 150 }: Fits) => {
	await draw(
		`<div ${STAGED}=""><div id="stage" style="overflow-x:auto;overflow-y:auto" data-at="0 0 100 100" data-room="100 400"><p data-at="0 0 100 20">Its source.</p><p id="last" data-at="0 150 100 20">And push it.</p></div></div><div ${DOCK}="" data-at="0 900 100 50"><button type="button">Approve</button></div>`,
	);

	let coming: ReturnType<typeof setTimeout> | undefined;

	ask.onStage({
		room: () => ({ top: 0, right: 100, bottom: 100, left: 0 }),
		fit: (there) => {
			if (late !== null) {
				coming = setTimeout(() => {
					coming = undefined;
					find("last").setAttribute("data-at", `0 ${at} 100 20`);
					// The browser tells of it in the frame it is drawn in, or in the next.
					scrolled();
					there();
					scrolled();
				}, late);
			}
		},
		stay: () => {
			const comes = coming !== undefined;
			clearTimeout(coming);
			coming = undefined;

			return comes;
		},
		move: () => false,
	});

	await wait(1000);
};

/** The same, where Fit is there at once and the stage takes 100 ms to move to a part, as a canvas does. */
const drawMovedLate = async () => {
	await drawLate({ late: 0 });

	ask.onStage({
		room: () => ({ top: 0, right: 100, bottom: 100, left: 0 }),
		fit: (there) => there(),
		stay: () => false,
		move: (_right, down, there) => {
			setTimeout(() => {
				find("stage").scrollTop -= down;
				there();
			}, 100);

			return true;
		},
	});
};

const scrolled = () => window.dispatchEvent(new Event("scroll"));

/** Scrolls the stage as the person does. */
const scrollStage = (top: number) => {
	find("stage").scrollTop = top;
	scrolled();
};

describe("a stage that takes its time to stand where a press took it", () => {
	it.each([0, 50, 250, 2000])("isn't moved by the person as Fit comes %i ms late", async (late) => {
		await drawLate({ late, at: 120 });
		expect(pressNow()).toBe("shown");

		for (let gone = 0; gone < late + 200; gone += 50) {
			scrolled();
			expect(ask.isMoved()).toBe(false);
			await wait(50);
		}

		expect(ask.isMoved()).toBe(false);
	});

	it("is moved by the person who scrolls it once it stands there, and goes nowhere by itself then", async () => {
		await drawLate({ late: 250 });
		expect(pressNow()).toBe("shown");
		await wait(300);
		expect(ask.isMoved()).toBe(false);
		scrollStage(10);
		expect(ask.isMoved()).toBe(true);
		await wait(4000);
		expect(find("stage").scrollTop).toBe(10);
		expect(unshown).toEqual([]);
	});

	it.each([
		["wheel", "stage", () => new Event("wheel", { bubbles: true })],
		["finger", "stage", () => new Event("touchmove", { bubbles: true })],
		["key", "stage", () => new KeyboardEvent("keydown", { key: "PageDown", bubbles: true })],
		["mouse, on the drawing,", "last", () => new Event("pointerdown", { bubbles: true })],
		["mouse, on a scroll bar,", "stage", () => new Event("pointerdown", { bubbles: true })],
	])(
		"is the person's as soon as their %s takes it, and Fit waits for the next press",
		async (_name, at, byHand) => {
			await drawLate({ late: 250, at: 130 });
			expect(pressNow()).toBe("shown");
			await wait(100);
			expect(ask.isMoved()).toBe(false);
			find(at).dispatchEvent(byHand());
			scrollStage(10);
			expect(ask.isMoved()).toBe(true);
			await wait(4000);
			expect(ask.isMoved()).toBe(true);
			expect(find("stage").scrollTop).toBe(10);
			expect(find("last").dataset.at).toBe("0 150 100 20");
			expect(unshown).toEqual([]);
			expect(await press()).toBe("shown");
			expect(find("last").dataset.at).toBe("0 130 100 20");
		},
	);

	it("isn't the person's as they press on the dock again, which goes along with the first press", async () => {
		await drawLate({ late: 250, at: 130 });
		expect(pressNow()).toBe("shown");
		await wait(100);
		expect(pressNow()).toBe("shown");
		expect(ask.isMoved()).toBe(false);
		expect(find("stage").scrollTop).toBe(0);
		await wait(200);
		expect(find("last").dataset.at).toBe("0 130 100 20");
		expect(ask.isMoved()).toBe(false);
		await wait(1000);
		expect(find("stage").scrollTop).toBeGreaterThan(30);
		expect(unshown).toEqual([]);
		expect(await press()).toBe("yes");
	});

	it("goes on to the part only once Fit is there, though that changed nothing", async () => {
		await drawLate({ late: 1000 });
		expect(pressNow()).toBe("shown");
		await wait(900);
		expect(find("stage").scrollTop).toBe(0);
		await wait(600);
		expect(find("stage").scrollTop).toBeGreaterThan(50);
		expect(ask.isMoved()).toBe(false);
		expect(unshown).toEqual([]);
		await wait(700);
		expect(await press()).toBe("yes");
	});

	it("can't show the part where it never says that it is there, and the next press goes on", async () => {
		await drawLate({ late: null });
		expect(pressNow()).toBe("shown");
		await wait(2500);
		expect(unshown).toEqual([]);
		await wait(1000);
		expect(unshown).toHaveLength(1);
		expect(reports).toHaveLength(1);
		expect(find("stage").scrollTop).toBe(0);
		expect(await press()).toBe("shown");
		expect(find("stage").scrollTop).toBeGreaterThan(50);
		expect(await press()).toBe("yes");
	});

	it("is given up where it comes later than that: nothing moves by itself any more", async () => {
		await drawLate({ late: 3500, at: 130 });
		expect(pressNow()).toBe("shown");
		await wait(3200);
		expect(unshown).toHaveLength(1);
		// The dock says so, over the page, and that sends it nowhere.
		ask.onSaid();
		await wait(4000);
		expect(find("last").dataset.at).toBe("0 150 100 20");
		expect(find("stage").scrollTop).toBe(0);
		expect(ask.isMoved()).toBe(false);
		scrollStage(10);
		expect(ask.isMoved()).toBe(true);
		expect(await press()).toBe("shown");
		expect(find("stage").scrollTop).toBeGreaterThan(50);
		expect(ask.isMoved()).toBe(false);
		expect(await press()).toBe("yes");
		expect(unshown).toHaveLength(1);
		expect(reports).toHaveLength(1);
	});

	it("doesn't move under the next press where it comes later than that", async () => {
		await drawLate({ late: 3500, at: 130 });
		expect(pressNow()).toBe("shown");
		await wait(3200);
		expect(pressNow()).toBe("shown");
		const { scrollTop } = find("stage");
		expect(scrollTop).toBeGreaterThan(50);
		await wait(2000);
		expect(find("last").dataset.at).toBe("0 150 100 20");
		expect(find("stage").scrollTop).toBe(scrollTop);
		expect(ask.isMoved()).toBe(false);
		expect(unshown).toHaveLength(1);
		expect(await press()).toBe("yes");
	});

	it("isn't on its way any more once it is gone, and says nothing for the ask then", async () => {
		await drawLate({ late: 250, at: 130 });
		expect(pressNow()).toBe("shown");
		await wait(100);
		ask.onStage(null);
		expect(ask.isMoved()).toBe(false);
		scrollStage(10);
		expect(ask.isMoved()).toBe(true);
		await wait(400);
		expect(ask.isMoved()).toBe(true);
		expect(unshown).toEqual([]);
	});

	it("says nothing for a press that another reply has made up for", async () => {
		await drawLate({ late: 250, at: 130 });
		expect(pressNow()).toBe("shown");
		await wait(100);
		ask.forget();
		await wait(4000);
		expect(ask.isMoved()).toBeNull();
		expect(find("stage").scrollTop).toBe(0);
		expect(find("last").dataset.at).toBe("0 150 100 20");
		expect(unshown).toEqual([]);
	});

	it("isn't where a press took the page once another reply has made up for that press on its way", async () => {
		await drawMovedLate();
		expect(pressNow()).toBe("shown");
		await wait(300);
		// Fit is there and hasn't brought it: the stage is on its way to the part now.
		expect(ask.isMoved()).toBe(false);
		ask.forget();
		await wait(200);
		expect(ask.isMoved()).toBeNull();
	});

	it("is gone to once more where the dock's line came to stand over it on its way", async () => {
		await drawMovedLate();
		expect(pressNow()).toBe("shown");
		await wait(300);
		// Fit is there and hasn't brought it: the stage is on its way to the part now.
		find("ask").insertAdjacentHTML("beforeend", said(30));
		ask.onSaid();
		await wait(400);
		const { top, bottom } = placed(find("last"));
		expect(top).toBeGreaterThanOrEqual(0);
		expect(bottom).toBeLessThanOrEqual(30);
		expect(ask.isMoved()).toBe(false);
	});
});

describe("on a stage, a word that something of the drawing lies on", () => {
	const FILLED = "position:absolute;background-color:rgb(11, 11, 13)";

	const AMOUNT = '<p id="amount" data-at="10 20 100 20">1262345.68</p>';

	beforeEach(() => {
		// Each letter as wide as the next, on one line from the left of what holds it.
		Object.defineProperty(Range.prototype, "getClientRects", {
			configurable: true,
			value(this: Range) {
				const text = this.startContainer;
				const { left, top, width, height } = placed(text.parentElement ?? document.body);
				const letters = (text.textContent ?? "").length;
				const isText = text.nodeType === Node.TEXT_NODE;
				const [from, to] = isText ? [this.startOffset, this.endOffset] : [0, letters];
				const wide = width / letters;

				return [new DOMRect(left + from * wide, top, (to - from) * wide, height)];
			},
		});
	});

	afterEach(() => {
		Reflect.deleteProperty(Range.prototype, "getClientRects");
	});

	it("is seen where that lies beside it", async () => {
		await drawStaged(`${AMOUNT}<div style="${FILLED}" data-at="110 10 50 40"></div>`);
		await wait(1000);
		expect(pressNow()).toBe("yes");
	});

	it("isn't seen, however long it stands there, and the person is told that it is covered", async () => {
		await drawStaged(`${AMOUNT}<div style="${FILLED}" data-at="90 10 50 40"></div>`);
		await wait(5000);

		for (let presses = 0; presses < 4; presses += 1) {
			expect(await press()).toBe("shown");
		}

		expect(new Set(unshown)).toEqual(new Set(["Covered"]));
		// Only the person's own change leaves one like that on the stage.
		expect(reports).toEqual([]);
	});

	it("is what the yes says it waits for, until that is off it", async () => {
		await drawStaged(`${AMOUNT}<div id="box" style="${FILLED}" data-at="90 10 50 40"></div>`);
		await wait(2000);
		expect(ask.waits()).toBe("Covered");
		find("box").setAttribute("data-at", "110 10 50 40");
		await wait(2000);
		expect(ask.waits()).toBeNull();
	});

	it("is said to be covered by the press that goes to it, whatever order the page has its words in", async () => {
		// The page has the lowest first. The covered one is the first to read of what is left.
		await drawLettered([{ at: "0 600 100 20" }, { at: "0 300 100 20" }, { at: "0 0 100 20" }]);
		const box = document.createElement("div");
		box.id = "box";
		box.style.cssText = FILLED;
		box.dataset.at = "90 290 50 40";
		find("stage").append(box);
		await wait(300);
		expect(await press()).toBe("shown");
		await wait(2000);
		expect(shownBoxes()).toEqual(["Box 1"]);
		expect(ask.waits()).toBe("Covered");
		expect(await press()).toBe("shown");
		expect(unshown).toContain("Covered");
		// Once that is off it, the rest is gone through.
		box.remove();
		await wait(2000);
		expect(ask.waits()).toBe("Diagram");
		expect(await pressUntilYes()).toBe(1);
	});

	it("isn't called covered under the inbox's own, which goes again", async () => {
		await drawStaged(`${AMOUNT}<div ${OURS}="" style="${FILLED}" data-at="0 10 150 40">Edit</div>`);
		await wait(2000);
		expect(ask.waits()).toBe("Diagram");
	});

	it("isn't called covered any more once that is off it and only the inbox's own is over it", async () => {
		await drawStaged(
			`${AMOUNT}<div id="box" style="${FILLED}" data-at="90 10 50 40"></div><div id="tools" ${OURS}="" style="${FILLED}" data-at="0 60 150 40">Edit</div>`,
		);
		await wait(2000);
		expect(ask.waits()).toBe("Covered");
		find("box").setAttribute("data-at", "110 10 50 40");
		find("tools").setAttribute("data-at", "0 10 150 40");
		await wait(2000);
		expect(ask.waits()).toBe("Diagram");
	});

	it.each([
		["out of sight, with nothing on it any more", "10 150 100 20", "110 140 50 40", "Diagram"],
		["out of sight, with that still on it", "10 150 100 20", "90 140 50 40", "Diagram"],
		["half out of sight, with nothing on it any more", "10 90 100 20", "110 80 50 40", "Diagram"],
		["half out of sight, with that still on it", "10 90 100 20", "90 80 50 40", "Covered"],
	])("is called covered only as it is on screen now: %s", async (_name, amount, over, waits) => {
		await drawStaged(`${AMOUNT}<div id="box" style="${FILLED}" data-at="90 10 50 40"></div>`);
		await wait(2000);
		expect(ask.waits()).toBe("Covered");
		find("amount").setAttribute("data-at", amount);
		find("box").setAttribute("data-at", over);
		await wait(2000);
		expect(ask.waits()).toBe(waits);
		// Back on screen with that on it, it is again.
		find("amount").setAttribute("data-at", "10 20 100 20");
		find("box").setAttribute("data-at", "90 10 50 40");
		await wait(2000);
		expect(ask.waits()).toBe("Covered");
	});

	it("isn't seen where that is another word, and neither is that", async () => {
		await drawStaged(`${AMOUNT}<p data-at="80 22 100 20">reconcile</p>`);
		await wait(5000);
		expect(await press()).toBe("shown");
		expect(await press()).toBe("shown");
		expect(unshown).toContain("Covered");
	});

	it.each([
		["its own", `${OURS}=""`],
		["a selected part's tools", 'role="toolbar"'],
		["another person's pointer", 'data-peer-cursor="1"'],
	])(
		"isn't seen yet under what the inbox puts there, and is once that has gone: %s",
		async (_name, mark) => {
			await drawStaged(
				`${AMOUNT}<div id="tools" ${mark} style="${FILLED}" data-at="0 10 150 40">Edit</div>`,
			);

			await wait(5000);
			expect(await press()).toBe("shown");
			expect(await press()).toBe("shown");
			expect(unshown).toEqual([]);
			find("tools").remove();
			await wait(1000);
			expect(pressNow()).toBe("yes");
		},
	);

	it("is looked for once for all that is seen at a time, however many parts that is", async () => {
		const many = Array.from(
			{ length: 40 },
			(_, nth) => `<p data-at="${(nth % 10) * 20} ${Math.floor(nth / 10) * 25} 18 20">n${nth}</p>`,
		);

		const asked = vi.spyOn(Range.prototype, "getClientRects");
		await drawStaged(many.join(""));
		await wait(1000);
		expect(pressNow()).toBe("yes");
		// Once each for all of its words, and no letter, as none of them meets another.
		expect(asked).toHaveBeenCalledTimes(many.length);
	});

	it("is new again once it was covered before it had been seen for long enough", async () => {
		await drawStaged(`${AMOUNT}<div id="box" style="${FILLED}" data-at="300 10 150 40"></div>`);
		await wait(300);
		find("box").setAttribute("data-at", "0 10 150 40");
		await wait(1000);
		expect(pressNow()).toBe("shown");
		find("box").setAttribute("data-at", "300 10 150 40");
		await wait(1000);
		expect(pressNow()).toBe("yes");
	});
});

/** A box of a drawing, by where it stands in it and the size its letters are drawn at on screen. */
interface Lettered {
	readonly at: string;
	readonly px?: number;
}

const SCROLLS = "overflow-x:auto;overflow-y:auto";

/**
 * A stage 200 by 100 that moves by itself, over a drawing of `boxes`. Fit draws every letter at 10 px,
 * and moves nothing: what it does to the rest is the canvas's own (canvas/view.tsx).
 */
const drawLettered = async (boxes: ReadonlyArray<Lettered>, scrolling = SCROLLS) => {
	await draw(
		`<div ${STAGED}=""><div id="stage" style="${scrolling}" data-at="0 0 200 100" data-room="2000 2000">${boxes
			.map(({ at, px = 10 }, n) => `<p style="font-size:${px}px" data-at="${at}">Box ${n}</p>`)
			.join("")}</div></div>`,
	);

	const fit = vi.fn((there: () => void) => {
		for (const each of find("stage").querySelectorAll<HTMLElement>("p")) {
			each.style.fontSize = "10px";
		}

		there();
	});

	ask.onStage({
		room: () => ({ top: 0, right: 200, bottom: 100, left: 0 }),
		fit,
		stay: () => false,
		move: (right, down, there) => {
			find("stage").scrollLeft -= right;
			find("stage").scrollTop -= down;
			there();

			return true;
		},
	});

	await wait(2000);

	return fit;
};

/** Which boxes stand whole in the stage's room. */
const shownBoxes = (): ReadonlyArray<string> =>
	[...find("stage").querySelectorAll("p")].flatMap((each) => {
		const { top, right, bottom, left } = placed(each);

		return top >= 0 && left >= 0 && bottom <= 100 && right <= 200 ? [each.textContent] : [];
	});

/** The person zooms out until nothing can be read. */
const drawSmaller = async () => {
	for (const each of find("stage").querySelectorAll<HTMLElement>("p")) {
		each.style.fontSize = "4px";
	}

	await wait(300);
};

/** Presses until the yes goes, and gives the boxes each press brought on screen that weren't before. */
const newWithEach = async () => {
	const had = new Set(shownBoxes());
	const screens: Array<ReadonlyArray<string>> = [];

	while (screens.length < 20 && (await press()) === "shown") {
		const now = shownBoxes().filter((name) => !had.has(name));
		screens.push(now.toSorted());

		for (const name of now) {
			had.add(name);
		}

		await wait(1000);
	}

	return screens;
};

describe("on a stage, letters too small to read", () => {
	it("aren't seen, however long they stand on screen", async () => {
		const fit = await drawLettered([{ at: "0 0 100 20", px: 6 }]);
		await wait(5000);
		expect(ask.waits()).toBe("Diagram");
		expect(await press()).toBe("shown");
		expect(fit).toHaveBeenCalledTimes(1);
		await wait(1000);
		expect(await press()).toBe("yes");
	});

	it("are seen from the size on that a drawing opens at", async () => {
		await drawLettered([{ at: "0 0 100 20", px: 9.8 }]);
		expect(await press()).toBe("yes");
	});

	it("go by their own size, so that a large name is seen sooner than a small note", async () => {
		await drawLettered([
			{ at: "0 0 100 20", px: 12 },
			{ at: "0 40 100 20", px: 6 },
		]);
		expect(sighted.parts.size).toBeGreaterThan(0);
		expect([...sighted.parts.values()].filter(({ whole }) => whole !== null)).toHaveLength(1);
	});

	it("stay seen once they were read, however small they are drawn later", async () => {
		await drawLettered([{ at: "0 0 100 20" }]);
		expect(ask.waits()).toBeNull();
		await drawSmaller();
		expect(await press()).toBe("yes");
	});

	it("are made large again by each press, where the person has zoomed out since", async () => {
		const fit = await drawLettered([
			{ at: "0 0 100 20" },
			{ at: "0 300 100 20" },
			{ at: "0 600 100 20" },
		]);

		await drawSmaller();
		expect(await press()).toBe("shown");
		await wait(1000);
		await drawSmaller();
		const before = fit.mock.calls.length;
		expect(await press()).toBe("shown");
		expect(fit.mock.calls.length).toBeGreaterThan(before);
		await wait(1000);
		expect(await pressUntilYes()).toBeLessThan(4);
	});
});

describe("on a stage, a drawing that is larger than its room", () => {
	it("is moved by the first press already, where it stands as Fit would have it", async () => {
		// The second is half on screen.
		await drawLettered([{ at: "0 0 100 20" }, { at: "0 90 100 20" }]);
		expect(await press()).toBe("shown");
		expect(shownBoxes()).toContain("Box 1");
		await wait(1000);
		expect(await press()).toBe("yes");
	});

	it("is gone through from its top, whatever order its source has, a whole screen at a time", async () => {
		const tops = [360, 320, 280, 240, 200, 160, 120, 80, 40, 0];
		await drawLettered(tops.map((top) => ({ at: `0 ${top} 100 20` })));

		// Three of them fit at a time, and three were on screen as it opened.
		expect(await newWithEach()).toEqual([
			["Box 4", "Box 5", "Box 6"],
			["Box 1", "Box 2", "Box 3"],
			["Box 0"],
		]);
	});

	it("says how many screens are to come after the one a press went to", async () => {
		const tops = [360, 320, 280, 240, 200, 160, 120, 80, 40, 0];
		await drawLettered(tops.map((top) => ({ at: `0 ${top} 100 20` })));
		expect(ask.toCome()).toEqual({ presses: 0, isFinal: true });
		const counts = [];

		while (counts.length < 20 && pressNow() === "shown") {
			// There to see with the press already, and final once the page stands there.
			const { presses, isFinal } = ask.toCome();
			expect(isFinal).toBe(false);
			counts.push(presses);
			await wait(2000);
			expect(ask.toCome()).toEqual({ presses, isFinal: true });
		}

		expect(counts).toEqual([2, 1, 0]);
	});

	it("doesn't say how many where one of them is larger than the room", async () => {
		await drawLettered([{ at: "0 0 100 20" }, { at: "0 300 100 20" }, { at: "0 600 500 20" }]);
		expect(await press()).toBe("shown");
		await wait(1000);
		expect(ask.toCome()).toEqual({ presses: Number.POSITIVE_INFINITY, isFinal: true });
		expect(await pressUntilYes()).toBeGreaterThan(1);
	});

	it("says as many as really follow, where the dock's line stands over some of the stage", async () => {
		await drawLettered(Array.from({ length: 10 }, (_, n) => ({ at: `0 ${40 * n} 100 20` })));
		// The dock takes the lower half of the stage, as its line does in a small window.
		const dock = document.createElement("div");
		dock.setAttribute(DOCK, "");
		dock.innerHTML = '<button type="button">Approve</button>';
		dock.dataset.at = "0 50 200 650";
		find("stage").closest(`[${STAGED}]`)?.after(dock);
		await wait(300);
		const counts = [];

		while (counts.length < 20 && (await press()) === "shown") {
			await wait(1000);
			counts.push(ask.toCome().presses);
		}

		expect(counts.length).toBeGreaterThan(4);
		expect(counts).toEqual(counts.map((_, at) => counts.length - 1 - at));
	});

	it("moves a canvas one way alone while the rest is in sight the other way", async () => {
		// Down a column whose names are not equally wide, on a canvas, which nothing scrolls.
		const widths = [100, 100, 100, 140, 140, 140, 100];
		await drawLettered(
			widths.map((width, n) => ({ at: `500 ${600 + 40 * n} ${width} 20` })),
			"",
		);

		const stood = [];

		while (stood.length < 20 && (await press()) === "shown") {
			const { scrollLeft, scrollTop } = find("stage");
			stood.push([scrollLeft, scrollTop]);
			await wait(1000);
		}

		// The first in the middle; each next screen from its own top, the last one too, though it is one box.
		expect(stood).toEqual([
			[450, 600],
			[450, 720],
			[450, 816],
		]);
	});

	it("is gone through from its left, where it is laid out sideways", async () => {
		const lefts = [600, 450, 300, 150, 0];
		await drawLettered(lefts.map((left) => ({ at: `${left} 0 90 20` })));
		expect(await newWithEach()).toEqual([["Box 3"], ["Box 2"], ["Box 1"], ["Box 0"]]);
	});

	it("is gone through from its left also where that leads up", async () => {
		const steps = [0, 1, 2, 3];
		await drawLettered(steps.map((n) => ({ at: `${200 * n} ${60 - 20 * n} 90 20` })));
		expect(await newWithEach()).toEqual([["Box 1"], ["Box 2"], ["Box 3"]]);
	});

	it("goes on the way all of it is laid out, whichever way the rest of it lies", async () => {
		// Down a column, and at its foot a row that leads down from the right.
		await drawLettered([
			...[0, 40, 80, 120, 160, 200, 240, 280].map((top) => ({ at: `0 ${top} 100 20` })),
			{ at: "0 380 90 20" },
			{ at: "150 370 90 20" },
			{ at: "300 360 90 20" },
		]);

		const screens = await newWithEach();
		expect(screens.slice(-3)).toEqual([["Box 10"], ["Box 9"], ["Box 8"]]);
	});

	it("is there with the press itself, where Fit leaves it out of sight", async () => {
		const fit = await drawLettered([{ at: "0 0 100 20" }, { at: "0 300 100 20" }]);
		expect(pressNow()).toBe("shown");
		expect(fit).toHaveBeenCalledOnce();
		expect(shownBoxes()).toEqual(["Box 1"]);
	});
});

/** A file folded shut, as a review has it. */
const FOLDED = `<section ${FOLD}="a.ts" data-at="0 20 100 20"><button type="button" ${FOLDS}="" aria-expanded="false" data-at="0 20 100 20">a.ts</button></section>`;

describe("what a yes waits for", () => {
	it.each([
		["words", '<p data-at="0 150 100 20">And push it.</p>', "Text"],
		[
			"a table",
			'<table><tbody><tr><td data-at="0 150 100 20">1</td></tr></tbody></table>',
			"Table",
		],
		["a picture", '<div data-at="0 150 100 20"><svg></svg></div>', "Picture"],
		["words with an icon", '<p data-at="0 150 100 20"><svg></svg>git push</p>', "Text"],
		["what is still to come", `<div ${LOADING}="" data-at="0 20 100 20"></div>`, "loading"],
		["a fold that is shut", FOLDED, "Text"],
	])("is told as what it is: %s", async (_name, html, waits) => {
		await draw(
			`<div id="box" style="overflow-y:auto" data-at="0 0 100 100" data-room="100 200">${html}</div>`,
		);
		expect(ask.waits()).toBe(waits);
	});

	it("is a diagram on its own stage, and the ask where that is one part of it", async () => {
		await drawStaged('<p data-at="0 110 100 20">Release</p>');
		await wait(100);
		expect(ask.waits()).toBe("Diagram");

		ask.onStage({
			room: () => ({ top: 0, right: 200, bottom: 100, left: 0 }),
			fit: (there) => there(),
			stay: () => false,
			move: () => false,
			back: () => {},
		});

		await wait(100);
		expect(ask.waits()).toBe("Ask");
	});

	it("is told each time it changes, and not at each look", async () => {
		let told = 0;

		await draw(
			TWO,
			() => {},
			() => {
				told += 1;
			},
		);

		await wait(3000);
		// That it waits, and then, as the browser has told, that some of it is out of sight.
		expect([told, ask.waits()]).toEqual([2, "Text"]);
		await scrollTo(100, 2000);
		expect([told, ask.waits()]).toEqual([4, null]);
		find("box").insertAdjacentHTML("beforeend", '<p data-at="0 -200 100 100">And more.</p>');
		await wait(2000);
		expect([told, ask.waits()]).toEqual([6, "Text"]);
	});
});

const within = (html: string) =>
	`<div id="box" style="overflow-y:auto" data-at="0 0 100 100" data-room="100 200">${html}</div>`;

/** What it says at each look of the first 400 ms, before anything has stood on screen long enough. */
const saidFirst = async () => {
	const said: Array<boolean> = [];

	for (let looks = 0; looks < 4; looks += 1) {
		await wait(100);
		said.push(ask.outOfSight());
	}

	return said;
};

describe("whether some of what a yes waits for is out of sight", () => {
	it.each([
		[
			"words further down",
			within('<p data-at="0 0 100 20">Read.</p><p data-at="0 150 100 20">On.</p>'),
		],
		["the rest of a part that is on screen", within('<p data-at="0 60 100 90">And push it.</p>')],
		["what a shut fold holds", FOLDED],
	])("is known from the first look that the browser has told before: %s", async (_name, html) => {
		await draw(html);
		expect(await saidFirst()).toEqual([true, true, true, true]);
	});

	it.each([
		[
			"what is all on screen, and only has to stand there",
			'<p data-at="0 0 100 20">All of it.</p>',
		],
		["what is still to come", `<div ${LOADING}="" data-at="0 20 100 20"></div>`],
	])("is not said of %s", async (_name, html) => {
		await draw(html);
		expect(await saidFirst()).toEqual([false, false, false, false]);
	});

	it("isn't said before the browser has told what is on screen", async () => {
		telling = false;
		await draw(within('<p data-at="0 0 100 20">Read.</p><p data-at="0 150 100 20">On.</p>'));
		expect(await saidFirst()).toEqual([false, false, false, false]);
		telling = true;
		await wait(100);
		expect(ask.outOfSight()).toBe(true);
	});

	it("isn't said of a page that nobody can see", async () => {
		const shown = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
		await draw(within('<p data-at="0 0 100 20">Read.</p><p data-at="0 150 100 20">On.</p>'));
		expect(await saidFirst()).toEqual([false, false, false, false]);
		shown.mockRestore();
	});

	it("is said of a stage's drawing past its room, and of the ask behind it", async () => {
		await drawStaged('<p data-at="0 110 100 20">Release</p>');
		await wait(100);
		expect(ask.outOfSight()).toBe(true);
		find("ask").querySelector("p")?.setAttribute("data-at", "0 10 100 20");
		await wait(100);
		expect(ask.outOfSight()).toBe(false);

		ask.onStage({
			room: () => ({ top: 0, right: 200, bottom: 100, left: 0 }),
			fit: (there) => there(),
			stay: () => false,
			move: () => false,
			back: () => {},
		});

		await wait(100);
		expect([ask.waits(), ask.outOfSight()]).toEqual(["Ask", true]);
	});

	it("isn't said of a picture that was seen and has been scrolled away", async () => {
		await draw(
			within(
				'<div data-at="0 0 100 40"><svg></svg></div><p data-at="0 120 100 80">And push it.</p>',
			),
		);
		await wait(700);
		expect(ask.outOfSight()).toBe(true);
		await scrollTo(100, 100);
		// The words only have to stand there now.
		expect(ask.waits()).toBe("Text");
		expect(ask.outOfSight()).toBe(false);
	});
});

/** Three rows of a drawing on a stage 100 high, the dock over whatever is below that. */
const rows = (last: number) =>
	`<p data-at="0 0 100 20">Design</p><p data-at="0 40 100 20">Build</p><p id="last" data-at="0 ${last} 100 20">Release</p>`;

describe("on a stage, a row that lies beneath the dock", () => {
	it.each([
		["all of it", 110],
		["its lower half", 90],
	])("holds the yes, however long it lies there: %s", async (_name, top) => {
		await drawStaged(rows(top));
		await wait(20_000);
		expect(pressNow()).toBe("shown");
		await wait(20_000);
		expect(pressNow()).toBe("shown");
	});

	it("lets the yes go once it has been clear of the dock", async () => {
		await drawStaged(rows(110));
		await wait(2000);
		find("last").setAttribute("data-at", "0 70 100 20");
		scrolled();
		await wait(100);
		expect(pressNow()).toBe("shown");
		await wait(1000);
		expect(pressNow()).toBe("yes");
	});
});

describe("on a stage, what a chart pins over the rest", () => {
	it("hides the bars that go by under its names", async () => {
		await drawStaged(chart({ holds: "500 100", names: [20], bars: ["310 20 40 20"] }));
		await go(find("box"), 300, 0);
		await go(find("box"), 0, 0);
		expect(await press()).toBe("shown");
		expect(find("box").scrollLeft).toBeGreaterThan(150);
		expect(await press()).toBe("yes");
	});

	it("hides the names that go by under its dates", async () => {
		await drawStaged(chart({ holds: "200 400", names: [200] }));
		await wait(700);
		await go(find("box"), 0, 195);
		expect(await press()).toBe("shown");
		expect(placed(find("box").children.item(1) ?? find("box")).top).toBeGreaterThanOrEqual(20);
		expect(await press()).toBe("yes");
	});

	it("hides the dates that go by under the corner", async () => {
		await drawStaged(chart({ holds: "500 100", dates: ["310 0 40 20"] }));
		await go(find("box"), 300, 0);
		expect(await press()).toBe("shown");
		expect(await press()).toBe("yes");
	});

	it("doesn't hide itself: a chart that fits is seen at once", async () => {
		await drawStaged(
			chart({ holds: "200 100", dates: ["60 0 40 20"], names: [20], bars: ["60 20 90 20"] }),
		);
		await wait(1000);
		expect(await press()).toBe("yes");
	});

	it("leaves less room for a bar as wide as the box, which is gone through in slices", async () => {
		await drawStaged(chart({ holds: "300 100", names: [20], bars: ["80 20 170 20"] }));
		await wait(700);
		// All of it is in the box here, its first 10 under the names.
		await go(find("box"), 30, 0);
		await go(find("box"), 0, 0);
		expect(await press()).toBe("shown");
		await pressUntilYes(8);
		expect(unshown).toEqual([]);
	});

	it("is gone through by presses, in the chart's own box, to its last corner", async () => {
		await drawStaged(
			chart({
				holds: "900 700",
				dates: ["60 0 40 20", "460 0 40 20", "850 0 40 20"],
				names: [20, 300, 680],
				bars: ["60 20 40 20", "400 300 300 20", "850 680 40 20"],
			}),
		);
		expect(await pressUntilYes(30)).toBeGreaterThan(3);
		expect(unshown).toEqual([]);
	});

	it("isn't seen past the edge of the chart's own box, where the stage has room left", async () => {
		await drawStaged(
			chart({ at: "0 0 100 100", holds: "300 100", names: [20], bars: ["120 20 30 20"] }),
		);
		await wait(1000);
		expect(await press()).toBe("shown");
		expect(find("box").scrollLeft).toBeGreaterThan(40);
		expect(await press()).toBe("yes");
	});

	it("never scrolls a box the person couldn't scroll back", async () => {
		await drawStaged(
			'<div id="box" style="overflow-x:hidden;overflow-y:hidden" data-at="0 0 200 100" data-room="600 100"><p data-at="400 20 40 20">And push it.</p></div>',
		);
		await wait(700);
		expect(await press()).toBe("shown");
		expect(find("box").scrollLeft).toBe(0);
		expect(unshown).toEqual(["Diagram"]);
	});

	it("isn't seen where such a box cuts it off, though the stage has room left", async () => {
		await drawStaged(
			'<div id="box" style="overflow-x:hidden;overflow-y:hidden" data-at="0 0 100 100" data-room="200 100"><p data-at="120 20 40 20">And push it.</p></div>',
		);
		await wait(1000);
		expect(await press()).toBe("shown");
		expect(unshown).toEqual(["Diagram"]);
		expect(reports).toHaveLength(1);
	});

	it("hides it from when a class alone pins it, and no longer once that lets go", async () => {
		await drawStaged(
			'<style>.pinned{position:sticky;left:0px}</style><div id="box" style="overflow-x:auto;overflow-y:auto" data-at="0 0 200 100" data-room="500 100"><div id="names" data-at="0 20 60 20"></div><p id="bar" data-at="310 20 40 20">And push it.</p></div>',
		);
		await wait(200);
		find("names").className = "pinned";
		await go(find("box"), 300, 0);
		await go(find("box"), 0, 0);
		expect(await press()).toBe("shown");
		expect(placed(find("bar")).left).toBe(84);
		await go(find("box"), 0, 0);
		find("names").className = "";
		await go(find("box"), 300, 0);
		expect(await press()).toBe("yes");
	});

	it("is gone through in a box that scrolls inside what is pinned", async () => {
		await drawStaged(
			'<div style="overflow-x:auto;overflow-y:auto" data-at="0 0 200 100" data-room="400 100"><div style="position:sticky;top:0px;right:0px;bottom:0px;left:0px" data-at="0 0 100 100"><div id="box" style="overflow-x:auto;overflow-y:auto" data-at="0 0 100 100" data-room="300 300"><p data-at="0 0 40 20">Now.</p><p data-at="200 200 40 20">And push it.</p></div></div></div>',
		);
		await pressUntilYes(4);
		expect(find("box").scrollTop).toBeGreaterThan(100);
		expect(unshown).toEqual([]);
	});

	it("hides what goes by under something pinned at its right", async () => {
		await drawStaged(
			'<div id="box" style="overflow-x:auto;overflow-y:auto" data-at="0 0 200 100" data-room="400 100"><p data-at="150 10 40 20">And push it.</p><div style="position:sticky;right:0px" data-at="340 0 60 60"></div></div>',
		);
		await wait(1000);
		expect(await press()).toBe("shown");
		expect(find("box").scrollLeft).toBeGreaterThan(50);
		expect(await press()).toBe("yes");
	});

	// In the second, less shows of the page than the stage is high, so that at the chart's own end the
	// page has to go on.
	it.each([150, 60])(
		"is brought on screen with the box it scrolls in, where %i of the page shows",
		async (high) => {
			// The stage lies below what shows of the page: a card above it, the dock under it.
			await draw(
				`<div id="page" style="overflow-x:hidden;overflow-y:auto" data-at="0 0 200 ${high}" data-room="200 600"><p data-at="0 0 200 40">The card.</p><div ${STAGED}="">${chart({ at: "0 300 200 100", holds: "300 400", dates: ["60 0 40 20", "255 0 40 20"], names: [20, 350], bars: ["240 350 40 20"] })}</div></div>`,
			);

			ask.onStage({
				room: () => {
					const { top, right, bottom, left } = placed(find("box"));

					return { top, right, bottom, left };
				},
				fit: (there) => there(),
				stay: () => false,
				move: () => false,
			});

			await wait(1000);
			expect(await press()).toBe("shown");
			expect(placed(find("box")).top).toBeLessThan(high);
			await pressUntilYes(8);
			expect(find("box").scrollTop).toBeGreaterThan(200);
			expect(unshown).toEqual([]);
		},
	);

	it("is gone through where one of its names is wider than its own box shows", async () => {
		await drawStaged(
			'<div id="box" style="overflow-x:auto;overflow-y:auto" data-at="0 0 100 100" data-room="300 100"><p style="overflow-x:hidden;overflow-y:hidden" data-at="10 20 120 20">Server and agent text</p><p data-at="250 60 40 20">And push it.</p></div>',
		);
		await wait(1000);
		await pressUntilYes(5);
		expect(unshown).toEqual([]);
	});

	it("is gone down to where it lies in a table that scrolls sideways alone", async () => {
		await drawStaged(
			'<div id="box" style="overflow-x:auto;overflow-y:auto" data-at="0 0 200 100" data-room="200 300"><p data-at="0 0 40 20">Now.</p><div style="overflow-x:auto;overflow-y:auto" data-at="0 130 200 60" data-room="300 60"><p data-at="0 0 40 20">Value</p><p data-at="250 0 40 20">Share</p></div><p data-at="0 270 40 20">And push it.</p></div>',
		);
		await wait(1000);
		await pressUntilYes(5);
		expect(unshown).toEqual([]);
	});

	it("hides what goes by under something pinned at its foot", async () => {
		await drawStaged(
			'<div id="box" style="overflow-x:auto;overflow-y:auto" data-at="0 0 200 100" data-room="200 300"><p data-at="10 75 40 20">And push it.</p><div style="position:sticky;bottom:0px" data-at="0 270 200 30"></div></div>',
		);
		await wait(1000);
		expect(await press()).toBe("shown");
		expect(find("box").scrollTop).toBeGreaterThan(20);
		expect(await press()).toBe("yes");
		expect(unshown).toEqual([]);
	});
});

/** A tap on the dock's line: down and up again. */
const tap = () => {
	window.dispatchEvent(new Event("pointerdown"));
	window.dispatchEvent(new Event("click"));
};

const tapNext = () => {
	tap();

	return ask.next((kind) => unshown.push(kind));
};

const tapBack = () => {
	tap();

	return ask.back();
};

const FAR = [{ at: "0 0 100 20" }, { at: "0 300 100 20" }, { at: "0 600 100 20" }];

/** Lets time pass a look at a time, until nothing is left to see. */
const waitForAll = async () => {
	for (let looks = 0; ask.waits() !== null; looks += 1) {
		expect(looks).toBeLessThan(50);
		await wait(100);
	}
};

/** Enter goes down on it, or goes on being held. */
const enter = (repeat = false) => {
	window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat }));
	window.dispatchEvent(new Event("click"));
};

describe("the way on that says no yes", () => {
	it("goes on part by part, and however often it is pressed then, nothing goes", async () => {
		await drawLettered(FAR);
		const seen: Array<ReadonlyArray<string>> = [];

		while (tapNext() === "shown") {
			await wait(1000);
			seen.push(shownBoxes());
		}

		expect(seen).toEqual([["Box 1"], ["Box 2"]]);

		for (let taps = 0; taps < 5; taps += 1) {
			expect(tapNext()).toBe("held");
			await wait(1000);
		}

		expect(shownBoxes()).toEqual(["Box 2"]);
	});

	it("passes no part by where it is tapped twice", async () => {
		await drawLettered(FAR);
		tapNext();
		await wait(200);
		tapNext();
		await wait(1000);
		expect(shownBoxes()).toEqual(["Box 1"]);
		expect(ask.waits()).toBe("Diagram");
	});

	it("goes back to the yes only by a press that came after all had been seen", async () => {
		await drawLettered(FAR);
		tapNext();
		await wait(1000);
		tapNext();
		await waitForAll();
		expect(tapBack()).toBe(false);
		await wait(300);
		expect(tapBack()).toBe(false);
		await wait(300);
		expect(tapBack()).toBe(true);
		// The second of two quick taps finds the yes under it.
		await wait(200);
		expect(pressNow()).toBe("held");
		await wait(400);
		expect(pressNow()).toBe("yes");
	});

	it("says no yes with the key that went back to it, however long it is held", async () => {
		await drawLettered(FAR);
		tapNext();
		await wait(1000);
		tapNext();
		await wait(2000);

		enter();
		expect(ask.back()).toBe(true);

		for (let repeats = 0; repeats < 30; repeats += 1) {
			await wait(100);
			enter(true);
			expect(ask.ask((kind) => unshown.push(kind))).toBe("held");
		}

		enter();
		expect(ask.ask((kind) => unshown.push(kind))).toBe("yes");
	});
});

describe("in the ask itself, what a table pins over the rest", () => {
	it("hides what goes by under it, and a press brings that out", async () => {
		await draw(chart({ holds: "200 400", names: [200] }));
		await wait(700);
		await go(find("box"), 0, 195);
		expect(await press()).toBe("shown");
		expect(placed(find("box").children.item(1) ?? find("box")).top).toBeGreaterThanOrEqual(20);
		expect(await press()).toBe("yes");
	});

	it("is gone through by presses to its last corner", async () => {
		await draw(
			chart({
				holds: "900 700",
				dates: ["60 0 40 20", "850 0 40 20"],
				names: [20, 680],
				bars: ["400 300 300 20", "850 680 40 20"],
			}),
		);
		await pressUntilYes(30);
		expect(unshown).toEqual([]);
	});
});

/** Two files of one name, each with a line in it. */
const files = (open: readonly [boolean, boolean]) =>
	open
		.map(
			(each, at) =>
				`<section ${FOLD}="same.ts" data-at="0 ${at * 100} 100 40"><button type="button" id="fold-${at}" ${FOLDS}="" aria-expanded="${each}" data-at="0 ${at * 100} 100 20">same.ts</button>${each ? `<p data-at="0 ${at * 100 + 20} 100 20">Line of ${at}.</p>` : ""}</section>`,
		)
		.join("");

/** Folds and opens a file as the page does, on a click. */
const folding = (ask: Element) => {
	for (const [at, button] of ask.querySelectorAll("button").entries()) {
		button.addEventListener("click", () => {
			const open = button.getAttribute("aria-expanded") === "true";
			button.setAttribute("aria-expanded", String(!open));

			if (open) {
				button.nextElementSibling?.remove();
			} else {
				button.insertAdjacentHTML(
					"afterend",
					`<p data-at="0 ${at * 100 + 20} 100 20">Line of ${at}.</p>`,
				);
			}
		});
	}
};

/** A shut fold at 50 in a box 200 high, with a text at `held` in it, and something after it at 900. */
const drawFold = async (held: string) => {
	const shut = `<section ${FOLD}="more" data-at="0 50 100 20"><button type="button" id="fold" ${FOLDS}="" aria-expanded="false" data-at="0 50 100 20">More</button></section>`;
	await draw(
		`<div id="box" style="overflow-x:auto;overflow-y:auto" data-at="0 0 100 200" data-room="100 1000">${shut}<p data-at="0 900 100 20">After it.</p></div>`,
		() => {
			find("fold").addEventListener("click", () => {
				find("fold").setAttribute("aria-expanded", "true");
				find("fold").insertAdjacentHTML(
					"afterend",
					`<p id="held" data-at="${held}">What it held.</p>`,
				);
			});
		},
	);
	await wait(1000);
};

describe("a fold", () => {
	it("the person shut isn't waited for", async () => {
		await draw(files([true, true]), folding);
		find("fold-1").click();
		await wait(1000);
		expect(await press()).toBe("yes");
		expect(find("fold-1")).toHaveAttribute("aria-expanded", "false");
	});

	it("the page shut is, and a press opens it", async () => {
		await draw(files([true, false]), folding);
		await wait(1000);
		expect(await press()).toBe("shown");
		expect(find("fold-1")).toHaveAttribute("aria-expanded", "true");
		expect(sighted.shut.size).toBe(0);
		expect(await press()).toBe("yes");
	});

	it("shut over something further down is opened and gone through to that with one press", async () => {
		await drawFold("0 400 100 20");
		expect(await press()).toBe("shown");
		expect(placed(find("held")).top).toBeGreaterThanOrEqual(0);
		expect(placed(find("held")).bottom).toBeLessThanOrEqual(200);
		// What comes after the fold is for the press after this one.
		expect(await press()).toBe("shown");
		expect(await press()).toBe("yes");
	});

	it("is left where it stands once some of what it held is on screen", async () => {
		await drawFold("0 70 100 300");
		pressNow();
		await wait(200);
		const { top } = placed(find("held"));
		await wait(1000);
		expect(placed(find("held")).top).toBe(top);
	});

	it("isn't gone on from where the person moves the page meanwhile", async () => {
		await drawFold("0 400 100 20");
		pressNow();
		await wait(100);
		find("box").scrollTop = 150;
		find("box").dispatchEvent(new Event("scroll"));
		await wait(1000);
		expect(find("box").scrollTop).toBe(150);
	});

	it("is known by its place, not by its name", async () => {
		await draw(files([true, false]), folding);
		// The first of two files of one name, shut by the person: the second is still waited for.
		find("fold-0").click();
		await wait(1000);
		expect(await press()).toBe("shown");
		expect(find("fold-0")).toHaveAttribute("aria-expanded", "false");
		expect(find("fold-1")).toHaveAttribute("aria-expanded", "true");
	});

	it("is waited for again once the person has opened it", async () => {
		await draw(files([true, true]), folding);
		find("fold-1").click();
		find("fold-1").click();
		await wait(100);
		expect(await press()).toBe("shown");
	});
});

const view = (inside: string) =>
	`<div id="view" data-views="content/rendered"><p data-at="0 0 100 20">In it.</p>${inside}</div>`;

describe("a view", () => {
	it("seen in full isn't seen of what comes into it later", async () => {
		await draw(view(""));
		await wait(1000);
		find("view").insertAdjacentHTML("beforeend", '<p data-at="0 20 100 20">And push it.</p>');
		await wait(0);
		expect(await press()).toBe("shown");
		expect(await press()).toBe("yes");
	});

	it("doesn't stand for the other once something has come into it", async () => {
		await draw(view(""));
		await wait(1000);
		find("view").insertAdjacentHTML("beforeend", '<p data-at="0 5000 100 20">And push it.</p>');
		await wait(200);
		expect(sighted.views.size).toBe(0);
	});

	it("isn't seen in full while a file in it is shut", async () => {
		await draw(
			view(
				`<section ${FOLD}="a.ts" data-at="0 20 100 20"><button type="button" id="fold" ${FOLDS}="" aria-expanded="false" data-at="0 20 100 20">a.ts</button></section>`,
			),
		);
		await wait(1000);
		expect(sighted.views.size).toBe(0);
	});
});

describe("a view that leaves some of it out", () => {
	it("isn't all of it: a press opens the other, for what was left out alone", async () => {
		const rendered = `<button type="button" id="raw" ${HAS_THEM}="" data-at="0 0 50 20">Raw</button><div data-views="content/rendered"><p data-at="0 20 100 600">The rest of it.</p></div>`;
		const raw = `<button type="button" id="raw" data-at="0 0 50 20">Raw</button><div id="box" style="overflow-x:auto;overflow-y:auto" data-at="0 20 100 100" data-room="100 700" data-views="content/raw"><p data-at="0 0 100 300">The rest</p><p ${LEFT_OUT}="" data-at="0 300 100 20">left out</p><p data-at="0 320 100 380">of it.</p></div>`;
		await draw(rendered, (ask) => {
			ask.addEventListener("click", () => {
				ask.innerHTML = raw;
				scrolls(find("box"));
			});
		});
		await wait(1000);
		expect(await press()).toBe("shown");
		// Raw is open, at the line Rendered left out, and nothing else of it is waited for.
		const line = placed(document.querySelector(`[${LEFT_OUT}]`) ?? document.body);
		expect(line.top).toBeGreaterThanOrEqual(20);
		expect(line.bottom).toBeLessThanOrEqual(120);
		expect(await press()).toBe("yes");
	});
});
