import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { fixtures } from "../src/fixtures.ts";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * Something new comes just as somebody presses an answer: their finger was on its way to what stood there
 * before, and nothing goes. In Chrome, as jsdom lays nothing out, so that no button comes under a finger.
 *
 * The page's clock is held where the time between two presses decides, so the computer's load never does.
 */

const ask = (id: string) => `/w/playground/asks/${id}?owner=person-1`;

let server: Awaited<ReturnType<typeof createViteServer>> | undefined;
let browser: Browser | undefined;
let page: Tab | undefined;

const tab = (): Tab => {
	if (page === undefined) {
		throw new Error("No page to look at.");
	}

	return page;
};

const until = async (expression: string) => {
	// Vite readies the playground on its first load, which can take some seconds.
	for (let tries = 0; tries < 600; tries += 1) {
		if (await tab().evaluate(`Boolean(${expression})`, Schema.Boolean)) {
			return;
		}

		await pause(100);
	}

	throw new Error(`It never came to this: ${expression}`);
};

const size = async (width: number, height: number) => {
	await tab().send(
		"Emulation.setDeviceMetricsOverride",
		{ width, height, deviceScaleFactor: 1, mobile: false },
		Schema.Unknown,
	);
	// The page follows its window a moment later, and the field is brought into sight after that.
	await pause(700);
};

const press = async (x: number, y: number) => {
	for (const type of ["mousePressed", "mouseReleased"] as const) {
		await tab().send(
			"Input.dispatchMouseEvent",
			{ type, x, y, button: "left", clickCount: 1 },
			Schema.Unknown,
		);
	}
};

/** ⌘↵, or Ctrl↵ off a Mac. */
const pressKeys = async () => {
	const enter = {
		key: "Enter",
		code: "Enter",
		windowsVirtualKeyCode: 13,
		modifiers: process.platform === "darwin" ? 4 : 2,
	};

	await tab().send("Input.dispatchKeyEvent", { type: "keyDown", ...enter }, Schema.Unknown);
	await tab().send("Input.dispatchKeyEvent", { type: "keyUp", ...enter }, Schema.Unknown);
};

/**
 * The page's clock: `hold` stops it, `later` moves it on, and `go` has it run on from there.
 */
const CLOCK = `(() => {
	const real = performance.now.bind(performance);
	let held = null;
	let ahead = 0;
	performance.now = () => held ?? real() + ahead;
	// An event says when it happened on the same clock.
	const happened = Object.getOwnPropertyDescriptor(Event.prototype, "timeStamp").get;
	Object.defineProperty(Event.prototype, "timeStamp", {
		configurable: true,
		get() {
			return held ?? happened.call(this) + ahead;
		},
	});
	window.clock = {
		hold: () => (held = performance.now(), true),
		later: (by) => (held += by, true),
		go: () => (ahead = held - real(), held = null, true),
	};
	return true;
})()`;

const later = (by: number) => tab().evaluate(`clock.later(${by})`, Schema.Boolean);

/**
 * What is in the page now has been drawn. Something new counts from then, and not from when its words are
 * there, so the clock is moved on only after it.
 */
const drawn = () =>
	tab().evaluate(
		"new Promise((then) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => then(true)))))",
		Schema.Boolean,
	);

const open = async (path: string) => {
	await tab().send(
		"Page.navigate",
		{ url: new URL(path, server?.resolvedUrls?.local[0]).href },
		Schema.Unknown,
	);
	await until(
		`document.querySelector("main") !== null && document.querySelector("[data-loading]") === null`,
	);
	await tab().evaluate(CLOCK, Schema.Boolean);
	// An ask is drawn once more as Loopback says who is reading.
	await pause(500);
};

beforeAll(async () => {
	server = await createViteServer({
		root: join(import.meta.dirname, ".."),
		logLevel: "error",
		server: { host: "127.0.0.1", port: 0 },
	});
	await server.listen();
	browser = await openChrome();
	page = await browser.open();
	await page.send("Emulation.setFocusEmulationEnabled", { enabled: true }, Schema.Unknown);
	await open("/w/playground");
}, 180_000);

afterAll(async () => {
	await browser?.close();
	await server?.close();
});

/** Opens the ask `id`, in a window of this size, with nothing left of what a case before did. */
const opened = async (id: string, width: number, height: number) => {
	await size(width, height);
	await tab().evaluate("(localStorage.clear(), true)", Schema.Boolean);
	await open(ask(id));
	await until(`document.querySelector(".surface-dock button") !== null`);
};

/** Leaves only `ids` open, so that which one is next is known. */
const onlyOpen = (...ids: ReadonlyArray<string>) =>
	tab().evaluate(
		`(${JSON.stringify(
			fixtures()
				.open.map(({ id }) => id)
				.filter((id) => !ids.includes(id)),
		)}.forEach((id) => loopbackPlayground.change(id, (ask) => ({ ...ask, status: "closed", waiting: false, closedAt: ask.updatedAt }))), true)`,
		Schema.Boolean,
	);

/** Has everything of the ask on screen for long enough to count as seen, a window at a time. */
const read = () =>
	tab().evaluate(
		`(async () => {
			let page = document.querySelector("article");
			while (page !== null && !(page.scrollHeight > page.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(page).overflowY))) page = page.parentElement;
			for (let top = 0; page !== null && top <= page.scrollHeight; top += Math.max(60, page.clientHeight * 0.4)) {
				const scroll = () => page.scrollTo({ top, behavior: "instant" });
				(window.scrolling ?? ((go) => go()))(scroll);
				await new Promise((resolve) => setTimeout(resolve, 620));
			}
			return true;
		})()`,
		Schema.Boolean,
	);

/** The ask's yes. */
const YES = `[...document.querySelectorAll(".surface-dock button")].find((each) => each.getClientRects().length > 0 && /^(Approve|Allow)/.test(each.innerText.trim()))`;

/** Where the yes is, once it is in the window. */
const yesAt = () =>
	tab().evaluate(
		`(async () => {
			${YES}.scrollIntoView({ block: "nearest", behavior: "instant" });
			await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
			const { left, right, top, bottom } = ${YES}.getBoundingClientRect();
			return [(left + right) / 2, (top + bottom) / 2];
		})()`,
		Schema.Tuple([Schema.Number, Schema.Number]),
	);

/** The agent sends another version of the ask `id`, a review, with less in it. */
const newVersion = (id: string, text = "Drop the table, and the backups with it.") =>
	tab().evaluate(
		`(loopbackPlayground.change(${JSON.stringify(id)}, (ask) => ({
			...ask,
			version: ask.version + 1,
			updatedAt: new Date().toISOString(),
			prompt: { ...ask.prompt, content: [{ type: "markdown", text: ${JSON.stringify(text)} }] },
			thread: [...ask.thread, { author: "agent", at: new Date().toISOString(), replaced: { kind: ask.kind, version: ask.version, prompt: ask.prompt } }],
		})), true)`,
		Schema.Boolean,
	);

/** The agent sends another version of the ask `id`, a diagram that takes many presses to go through. */
const longDrawing = (id: string) =>
	tab().evaluate(
		`(loopbackPlayground.change(${JSON.stringify(id)}, (ask) => ({
			...ask,
			version: ask.version + 1,
			updatedAt: new Date().toISOString(),
			prompt: { ...ask.prompt, content: [{ type: "diagram", syntax: "mermaid", source: ${JSON.stringify(
				[
					"flowchart TD",
					...Array.from(
						{ length: 60 },
						(_, at) => `S${at}[Step ${at}] --> S${at + 1}[Step ${at + 1}]`,
					),
				].join("\n"),
			)} }] },
			thread: [...ask.thread, { author: "agent", at: new Date().toISOString(), replaced: { kind: ask.kind, version: ask.version, prompt: ask.prompt } }],
		})), true)`,
		Schema.Boolean,
	);

/** What Loopback holds of the ask: whether it waits, and which version was answered with what. */
const heldOf = (id: string) =>
	tab().evaluate(
		`(() => {
			let is = "";
			loopbackPlayground.change(${JSON.stringify(id)}, (ask) => {
				const given = ask.thread.findLast((entry) => entry.author === "human")?.reply;
				is = ask.status === "closed" ? given.outcome + ", version " + given.version : "waits";
				return ask;
			});
			return is;
		})()`,
		Schema.String,
	);

/** What the inbox says, where it can be read. */
const SAYS = `(() => {
	const line = document.querySelector("[role=alert]");
	if (line === null) return "nothing";
	const { top, bottom } = line.getBoundingClientRect();
	return top >= 0 && bottom <= innerHeight ? line.textContent.trim() : "out of sight: " + line.textContent.trim();
})()`;

const HELD = "Not sent yet. Something new came in. Press again to send.";
const WAIT = "Something new came in. Wait a moment, then press again.";

describe.each([
	["a wide window", 1280, 800],
	["a window 480 high", 1280, 480],
	["200%", 640, 400],
	["400%", 320, 200],
	["a phone", 390, 844],
] as const)("a new version as the yes is pressed, in %s", (_, width, height) => {
	it("isn't approved, and the dock says why", { timeout: 120_000 }, async () => {
		await opened("x-table", width, height);
		await read();
		await tab().evaluate("clock.hold()", Schema.Boolean);
		await newVersion("x-table");
		// Long enough for it to count as seen, all of it where the window holds it.
		await pause(700);
		await later(620);
		await press(...(await yesAt()));
		await pause(200);
		expect(await heldOf("x-table")).toBe("waits");
		expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);
	});
});

describe.each([
	["a wide window", 1280, 800],
	["a window 480 high", 1280, 480],
	["200%", 640, 400],
	["400%", 320, 200],
	["a phone", 390, 844],
] as const)("a run of presses that a new version comes into, in %s", (_, width, height) => {
	it("approves nothing, and one after a pause does", { timeout: 120_000 }, async () => {
		await opened("x-table", width, height);
		await read();
		await tab().evaluate("clock.hold()", Schema.Boolean);
		await newVersion("x-table");
		await pause(700);
		const at = await yesAt();
		const under: Array<boolean> = [];
		const says: Array<string> = [];

		for (let presses = 0; presses < 6; presses += 1) {
			await later(250);
			// Where it stood at first: whoever presses that fast doesn't look where it is now.
			await press(...at);
			await pause(100);
			says.push(await tab().evaluate(SAYS, Schema.String));
			under.push(
				await tab().evaluate(
					`${YES}.contains(document.elementFromPoint(${at.join()}))`,
					Schema.Boolean,
				),
			);
		}

		expect(await heldOf("x-table")).toBe("waits");
		expect(says).toEqual([HELD, HELD, WAIT, WAIT, WAIT, WAIT]);
		// What the dock says doesn't push the yes from under the finger.
		expect(under).toEqual(Array(6).fill(true));

		// Where the window doesn't hold all of the new version, it has to be read first.
		await tab().evaluate("clock.go()", Schema.Boolean);
		await read();
		await pause(750);
		await press(...(await yesAt()));
		await pause(200);
		expect(await heldOf("x-table")).toBe("approved, version 2");
	});
});

describe("the next ask that opens", () => {
	it("isn't approved by the second of two clicks", { timeout: 120_000 }, async () => {
		await opened("x-table", 1280, 800);
		await onlyOpen("x-table", "d-queue-limit");
		await read();
		await tab().evaluate("clock.hold()", Schema.Boolean);
		const at = await yesAt();
		await press(...at);
		await until(`location.pathname.endsWith("d-queue-limit")`);
		await pause(700);
		await later(620);
		await press(...(await yesAt()));
		await pause(200);
		expect(await heldOf("x-table")).toBe("approved, version 1");
		expect(await heldOf("d-queue-limit")).toBe("waits");
		expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);
	});

	it("isn't allowed by the keys pressed twice", { timeout: 120_000 }, async () => {
		await opened("x-table", 1280, 800);
		await onlyOpen("x-table", "q-deploy-staging");
		await read();
		await tab().evaluate("clock.hold()", Schema.Boolean);
		await pressKeys();
		await until(`location.pathname.endsWith("q-deploy-staging")`);
		await pause(700);
		await later(620);
		await pressKeys();
		await pause(200);
		expect(await heldOf("x-table")).toBe("approved, version 1");
		expect(await heldOf("q-deploy-staging")).toBe("waits");
	});
});

/** What has the focus: the dock itself, or a control by its name, with what is written in it. */
const FOCUS = `(() => {
	const at = document.activeElement;
	if (at === document.body) return "the page";
	if (at.classList.contains("surface-dock")) return "the dock";
	const name = at.getAttribute("aria-label") ?? at.getAttribute("placeholder") ?? at.innerText.replace(/\\s+/g, " ").trim();
	return at.selectionStart === undefined ? name : name + ": " + at.value + ", at " + at.selectionStart;
})()`;

/** What a screen reader has been told by itself. */
const READ_OUT = `[...document.querySelectorAll("[aria-live=polite]")].map((each) => each.textContent).join("")`;

/** Puts the focus on what `where` finds, and answers what then has it. */
const focusOn = (where: string) => tab().evaluate(`(${where}.focus(), ${FOCUS})`, Schema.String);

const key = async (name: "Enter" | "Tab", code: number, modifiers = 0) => {
	const pressed = { key: name, code: name, windowsVirtualKeyCode: code, modifiers };

	await tab().send(
		"Input.dispatchKeyEvent",
		{ type: "keyDown", ...pressed, ...(name === "Enter" && { text: "\r" }) },
		Schema.Unknown,
	);
	await tab().send("Input.dispatchKeyEvent", { type: "keyUp", ...pressed }, Schema.Unknown);
};

const letter = async (name: string) => {
	const pressed = {
		key: name,
		code: `Key${name.toUpperCase()}`,
		windowsVirtualKeyCode: name.toUpperCase().charCodeAt(0),
	};

	await tab().send(
		"Input.dispatchKeyEvent",
		{ type: "keyDown", ...pressed, text: name },
		Schema.Unknown,
	);
	await tab().send("Input.dispatchKeyEvent", { type: "keyUp", ...pressed }, Schema.Unknown);
};

/** The agent sends the ask `id` once more, with the same in it and a word along with it. */
const sameAgain = (id: string) =>
	tab().evaluate(
		`(loopbackPlayground.change(${JSON.stringify(id)}, (ask) => ({
			...ask,
			version: ask.version + 1,
			updatedAt: new Date().toISOString(),
			thread: [...ask.thread, { author: "agent", at: new Date().toISOString(), message: "I took the index out.", replaced: { kind: ask.kind, version: ask.version, prompt: ask.prompt } }],
		})), true)`,
		Schema.Boolean,
	);

const Picture = Schema.Struct({ data: Schema.String });

/** A part of the window, in CSS pixels. */
interface Part {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

const picture = async (part: Part) =>
	(
		await tab().send(
			"Page.captureScreenshot",
			{ format: "png", clip: { ...part, scale: 1 } },
			Picture,
		)
	).data;

/**
 * How much of each side of the dock that is in the window shows the focus, from 0 to 1, as `focus.test.ts`
 * measures a control: from pictures with the focus and without. A dock higher than the window has no top or
 * no foot in it.
 */
const ringOf = async () => {
	const dock = await tab().evaluate(
		`(async () => {
			await import("/test/browser/controls.ts");
			const { left, top, right, bottom } = document.querySelector(".surface-dock").getBoundingClientRect();
			return { left, top, right, bottom, width: innerWidth, height: innerHeight };
		})()`,
		Schema.Struct({
			left: Schema.Number,
			top: Schema.Number,
			right: Schema.Number,
			bottom: Schema.Number,
			width: Schema.Number,
			height: Schema.Number,
		}),
	);

	const [from, to] = [Math.max(0, dock.top), Math.min(dock.height, dock.bottom)];
	const [near, far] = [Math.max(0, dock.left), Math.min(dock.width, dock.right)];
	const upright = { y: from, width: 8, height: Math.max(0, to - from) };
	const flat = { x: near, width: Math.max(0, far - near), height: 8 };

	const sides = new Map<string, Part>(
		Object.entries({
			left: { ...upright, x: dock.left - 4 },
			right: { ...upright, x: dock.right - 4 },
			top: { ...flat, y: dock.top - 4 },
			foot: { ...flat, y: dock.bottom - 4 },
		}).filter(
			([, { x, y, width, height }]) =>
				x >= 0 && y >= 0 && x + width <= dock.width && y + height <= dock.height && height > 0,
		),
	);

	const pictures = async () => {
		const taken = new Map<string, string>();

		for (const [side, part] of sides) {
			taken.set(side, await picture(part));
		}

		return taken;
	};

	const withIt = await pictures();
	await tab().evaluate("(document.activeElement.blur(), true)", Schema.Boolean);
	await pause(200);
	const without = await pictures();
	const seen: Record<string, number> = {};

	for (const [side, part] of sides) {
		seen[side] = await tab().evaluate(
			`changed(...${JSON.stringify([
				without.get(side),
				withIt.get(side),
				{ ...part, unboxed: true, around: 0, within: 0, scale: 1 },
			])})`,
			Schema.Number,
		);
	}

	return seen;
};

describe("the focus, as the agent's next version comes", () => {
	it.each([
		["a wide window", 1280, 800],
		["200%", 640, 400],
		["400%", 320, 200],
		["a phone", 390, 844],
		["a phone at 200%", 195, 422],
		["a phone at 400%", 98, 211],
	])("is seen around the dock in %s", { timeout: 120_000 }, async (_, width, height) => {
		await opened("x-table", width, height);
		// Somebody at the keyboard: a focus that came by the mouse has no ring.
		await key("Tab", 9);
		expect(await focusOn(YES)).toMatch(/^Approve/);
		await newVersion("x-table");
		await pause(900);
		expect(await tab().evaluate(FOCUS, Schema.String)).toBe("the dock");

		const seen = await ringOf();

		expect(Object.keys(seen)).toEqual(expect.arrayContaining(["left", "right"]));
		expect(Object.entries(seen).filter(([, part]) => part < 0.6)).toEqual([]);
	});

	it.each([100, 900, 3000])(
		"goes from the yes to the dock, where ↵ sends nothing after %d ms",
		{ timeout: 120_000 },
		async (after) => {
			await opened("x-table", 1280, 800);
			await read();
			expect(await focusOn(YES)).toMatch(/^Approve/);
			await newVersion("x-table");
			await pause(after);
			expect(await tab().evaluate(FOCUS, Schema.String)).toBe("the dock");
			await key("Enter", 13);
			await pause(200);
			expect(await heldOf("x-table")).toBe("waits");
			// One Tab leads to the first button.
			await key("Tab", 9);
			expect(
				await tab().evaluate(
					`document.activeElement.matches(".surface-dock button, .surface-dock textarea")`,
					Schema.Boolean,
				),
			).toBe(true);
			await pause(700);
			expect(await tab().evaluate(READ_OUT, Schema.String)).toContain("There's a new version.");
		},
	);

	it.each([
		["a line of a diff", "r-webhooks", `document.querySelector("article [data-line] button")`],
		["a comment", "r-console-2", `document.querySelector("article button[aria-expanded]")`],
	])("stays on %s", { timeout: 120_000 }, async (_, id, where) => {
		await opened(id, 1280, 800);
		const on = await focusOn(where);
		await sameAgain(id);
		await pause(900);
		expect(await tab().evaluate(FOCUS, Schema.String)).toBe(on);
		expect(on).not.toBe("the page");
		expect(await tab().evaluate(READ_OUT, Schema.String)).toContain(
			"There's a new version. The agent says: I took the index out.",
		);
	});

	it(
		"stays in the reply field, with the words and the caret where they were",
		{ timeout: 120_000 },
		async () => {
			await opened("x-table", 1280, 800);
			await focusOn(`document.querySelector(".surface-dock textarea")`);
			await tab().send("Input.insertText", { text: "Why the backups" }, Schema.Unknown);

			const on = await tab().evaluate(
				`(document.activeElement.setSelectionRange(3, 3), ${FOCUS})`,
				Schema.String,
			);

			await newVersion("x-table");
			await pause(900);
			expect(on).toContain("Why the backups, at 3");
			expect(await tab().evaluate(FOCUS, Schema.String)).toBe(on);
		},
	);
});

/** Something is said in the thread of the ask `id` by `who`, and nothing else changes. */
const newWord = (id: string, who: string) =>
	tab().evaluate(
		`(loopbackPlayground.change(${JSON.stringify(id)}, (ask) => ({
			...ask,
			updatedAt: new Date().toISOString(),
			thread: [...ask.thread, ${who}],
		})), true)`,
		Schema.Boolean,
	);

const AGENT = `{ author: "agent", at: new Date().toISOString(), message: "The backup is done." }`;

const SOMEBODY = `{ author: "human", at: new Date().toISOString(), by: { kind: "person", id: "person-2", name: "Robin" }, reply: { outcome: "follow_up", question: "Is there a backup?" } }`;

/** The mouse goes down, or comes up, at this place. */
const mouse = (type: "mousePressed" | "mouseReleased", [x, y]: readonly [number, number]) =>
	tab().send(
		"Input.dispatchMouseEvent",
		{ type, x, y, button: "left", clickCount: 1 },
		Schema.Unknown,
	);

const space = (type: "keyDown" | "keyUp") =>
	tab().send(
		"Input.dispatchKeyEvent",
		{
			type,
			key: " ",
			code: "Space",
			windowsVirtualKeyCode: 32,
			...(type === "keyDown" && { text: " " }),
		},
		Schema.Unknown,
	);

describe("a yes held down for more than a second", () => {
	const NEWS = [
		["nothing", () => Promise.resolve(true), true],
		["a word of the agent's", () => newWord("x-table", AGENT), false],
		["a word of somebody else's", () => newWord("x-table", SOMEBODY), false],
		["a new version", () => newVersion("x-table"), false],
	] as const;

	it.each(NEWS)("with the mouse, as %s comes in", { timeout: 120_000 }, async (_, comes, goes) => {
		await opened("x-table", 1280, 800);
		await read();
		const at = await yesAt();
		await mouse("mousePressed", at);
		await pause(150);
		await comes();
		await pause(1050);
		await mouse("mouseReleased", at);
		await pause(400);
		expect(await heldOf("x-table")).toBe(goes ? "approved, version 1" : "waits");

		if (!goes) {
			expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);
		}
	});

	it.each(NEWS)("with Space, as %s comes in", { timeout: 120_000 }, async (_, comes, goes) => {
		await opened("x-table", 1280, 800);
		await read();
		await focusOn(YES);
		await space("keyDown");
		await pause(150);
		await comes();
		await pause(1050);
		await space("keyUp");
		await pause(400);
		expect(await heldOf("x-table")).toBe(goes ? "approved, version 1" : "waits");

		if (!goes) {
			expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);
		}
	});
});

describe("Enter kept down on a yes", () => {
	it("is one press: held, it isn't sent as the key repeats", { timeout: 120_000 }, async () => {
		const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };

		const down = (autoRepeat: boolean) =>
			tab().send(
				"Input.dispatchKeyEvent",
				{ type: "keyDown", ...enter, text: "\r", autoRepeat },
				Schema.Unknown,
			);

		await opened("x-table", 1280, 800);
		await read();
		await tab().evaluate("clock.hold()", Schema.Boolean);
		await newVersion("x-table");
		await pause(700);
		await later(620);
		await focusOn(YES);
		await down(false);
		await pause(100);

		// As long as somebody can set a Mac to wait before a key repeats, and then a few of them.
		for (const wait of [2000, 750, 750]) {
			await later(wait);
			await down(true);
			await pause(100);
		}

		expect(await heldOf("x-table")).toBe("waits");
		expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);

		await tab().send("Input.dispatchKeyEvent", { type: "keyUp", ...enter }, Schema.Unknown);
		await later(1000);
		await key("Enter", 13);
		await pause(200);
		expect(await heldOf("x-table")).toBe("approved, version 2");
	});
});

const CHOICE = `[...document.querySelectorAll("article button")].find((each) => each.innerText.includes("Supabase, on Pro"))`;

/** Where Tab goes in an ask itself, above its dock. */
const STOPS = `[...document.querySelectorAll("article a[href], article button, article [tabindex='0']")].filter((each) => each.getClientRects().length > 0 && !each.disabled && each.closest("[data-dock], .surface-dock, [data-phone-bar]") === null)`;

/** By ask, what can have the focus there, and the press for an answer that somebody makes from it. */
const PRESSED_FROM = [
	[
		"a question's choice",
		"q-retention",
		`${STOPS}.filter((each) => /Enough to replay|A quarter:|Every failed event/.test(each.innerText))`,
		() => key("Enter", 13),
	],
	["a button of a plan", "x-table", STOPS, pressKeys],
] as const;

const SHIFT = 8;

/** Where the first words of something stand: a row of them at most, as its box may be a whole table's. */
const FIRST_WORDS = `((element) => {
	const letters = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
	const words = document.createRange();
	while (letters.nextNode()) {
		words.selectNodeContents(letters.currentNode);
		const seen = [...words.getClientRects()].find(({ width, height }) => width > 1 && height > 1);
		if (seen !== undefined && letters.currentNode.data.trim() !== "") return seen;
	}
	return element.getBoundingClientRect();
})`;

/** How much room the inbox leaves over its line for what has the focus, clear of its edges. */
const ROOM = `(() => {
	const foot = document.querySelector("[data-said]")?.getBoundingClientRect().top ?? innerHeight;
	const bar = document.querySelector("[data-phone-bar]")?.getBoundingClientRect().bottom ?? 0;
	return { foot, high: foot - bar - 24 };
})()`;

/**
 * What has the focus, and whether something the inbox lays over the page hides it: its first words in any
 * case, and all of it where there is room for that.
 */
const HAS_FOCUS = `(() => {
	const at = document.activeElement;
	const box = at.getBoundingClientRect();
	const first = ${FIRST_WORDS}(at);
	const isClear = ({ left, right }, y) => {
		const over = document.elementFromPoint(Math.max(1, Math.min(innerWidth - 1, (left + right) / 2)), y);
		return over !== null && over.closest("[data-said], [data-phone-bar], [data-dock]") === null;
	};
	const isShown = isClear(first, (first.top + first.bottom) / 2) && (box.height > ${ROOM}.high || (isClear(box, box.top + 2) && isClear(box, box.bottom - 2)));
	return { name: (at.getAttribute("aria-label") ?? at.innerText).replace(/\\s+/g, " ").trim().slice(0, 40), isShown };
})()`;

const HasFocus = Schema.Struct({ name: Schema.String, isShown: Schema.Boolean });

/**
 * The ask with a new version just in, so that no answer goes and the dock's line says so. The line says the
 * same thing once, so each look has an ask of its own.
 */
const withNews = async (id: string, width: number, height: number) => {
	await opened(id, width, height);
	await tab().evaluate("clock.hold()", Schema.Boolean);
	await tab().evaluate(
		`(loopbackPlayground.change(${JSON.stringify(id)}, (ask) => ({
			...ask,
			version: ask.version + 1,
			updatedAt: new Date().toISOString(),
			thread: [...ask.thread, { author: "agent", at: new Date().toISOString(), replaced: { kind: ask.kind, version: ask.version, prompt: ask.prompt } }],
		})), true)`,
		Schema.Boolean,
	);
	await pause(700);

	// Somebody who scrolls, from where on the page stays where it is, and then takes the keyboard.
	await tab().send(
		"Input.dispatchMouseEvent",
		{ type: "mouseWheel", x: width / 2, y: height / 2, deltaX: 0, deltaY: -40 },
		Schema.Unknown,
	);
	await pause(200);
	await key("Tab", 9);
};

/** Where something stands in the window with the focus on it, and the middle of its first words. */
const Place = Schema.Struct({ top: Schema.Number, bottom: Schema.Number, words: Schema.Number });

/**
 * Has the page stand with `to` at the window's foot, or as near to it as the page goes, and the focus on
 * `from`. Of one higher than two fifths of the window the beginning stands there, as the line may leave no
 * room for all of it, and then only its first words have to be clear of the line. Answers where `to` is
 * then, as high as it gets with the focus.
 */
const stand = (stops: string, to: number, from: number) =>
	tab().evaluate(
		`(async () => {
			const drawn = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
			const stops = ${stops};
			const [to, from] = [stops[${to}], stops[${from}]];
			const page = [...document.querySelectorAll("*")].filter((each) => each.contains(to) && /auto|scroll/.test(getComputedStyle(each).overflowY) && each.scrollHeight > each.clientHeight + 4).at(-1);
			to.focus({ preventScroll: true });
			await drawn();
			const box = to.getBoundingClientRect();
			const first = ${FIRST_WORDS}(to);
			const words = (first.top + first.bottom) / 2 - box.top;
			from.focus({ preventScroll: true });
			await drawn();
			page.scrollTop += to.getBoundingClientRect().top - Math.max(60, innerHeight - 4 - Math.min(box.height, innerHeight * 0.4));
			await drawn();
			const { top } = to.getBoundingClientRect();
			return { top, bottom: top + box.height, words: top + words };
		})()`,
		Place,
	);

/** Whether the line that has come would hide what stood at `place`, had the page stayed as it was. */
const wouldHide = async ({ top, bottom, words }: typeof Place.Type) => {
	const { foot, high } = await tab().evaluate(
		ROOM,
		Schema.Struct({ foot: Schema.Number, high: Schema.Number }),
	);

	return words > foot || (bottom - top <= high && bottom - 2 > foot);
};

const NOTHING_HIDDEN = "nothing would have been hidden, so this says nothing";

describe.each([
	["a phone at 200%", 195, 422],
	["400%", 320, 200],
] as const)(
	"the keyboard's focus under what the dock says over the page, in %s",
	(_, width, height) => {
		it.each(PRESSED_FROM)(
			"isn't left there as the line comes: %s",
			{ timeout: 170_000 },
			async (_what, id, stops, press) => {
				const hidden: Array<string> = [];
				let count = 1;
				let covered = 0;

				for (let at = 0; at < count; at += 1) {
					await withNews(id, width, height);
					count = await tab().evaluate(`${stops}.length`, Schema.Number);
					const stood = await stand(stops, at, at);
					await press();
					await pause(250);
					// What it says stays in sight as well.
					expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);
					covered += (await wouldHide(stood)) ? 1 : 0;
					const { name, isShown } = await tab().evaluate(HAS_FOCUS, HasFocus);

					if (!isShown) {
						hidden.push(name);
					}
				}

				expect(covered, NOTHING_HIDDEN).toBeGreaterThan(0);
				expect(hidden).toEqual([]);
				expect(await heldOf(id)).toBe("waits");
			},
		);

		it.each(
			PRESSED_FROM.flatMap(
				([what, ...rest]) =>
					[
						["Tab", what, ...rest, 0, -1],
						["Shift+Tab", what, ...rest, SHIFT, 1],
					] as const,
			),
		)(
			"doesn't go there by %s: %s",
			{ timeout: 170_000 },
			async (_by, _what, id, stops, press, modifiers, beside) => {
				const hidden: Array<string> = [];
				let count = 2;
				let covered = 0;

				for (let to = Math.max(0, -beside); to < count - Math.max(0, beside); to += 1) {
					await withNews(id, width, height);
					count = await tab().evaluate(`${stops}.length`, Schema.Number);
					const stood = await stand(stops, to, to + beside);
					await press();
					await pause(250);
					expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);
					covered += (await wouldHide(stood)) ? 1 : 0;
					await key("Tab", 9, modifiers);
					await pause(250);
					const { name, isShown } = await tab().evaluate(HAS_FOCUS, HasFocus);

					if (!isShown) {
						hidden.push(name);
					}
				}

				expect(covered, NOTHING_HIDDEN).toBeGreaterThan(0);
				expect(hidden).toEqual([]);
			},
		);
	},
);

describe("a choice that is sent at once, held down for more than a second", () => {
	const AT = `(() => {
		const { left, top } = ${CHOICE}.getBoundingClientRect();
		return [left + 30, top + 12];
	})()`;

	it.each(["the mouse", "Space"])(
		"with %s, as a word comes in",
		{ timeout: 120_000 },
		async (by) => {
			await opened("q-postgres", 1280, 800);
			await read();
			const at = await tab().evaluate(AT, Schema.Tuple([Schema.Number, Schema.Number]));
			await (by === "Space" ? focusOn(CHOICE) : Promise.resolve());
			await (by === "Space" ? space("keyDown") : mouse("mousePressed", at));
			await pause(150);
			await newWord("q-postgres", AGENT);
			await pause(1050);
			await (by === "Space" ? space("keyUp") : mouse("mouseReleased", at));
			await pause(400);
			expect(await heldOf("q-postgres")).toBe("waits");
			expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);
		},
	);
});

/** The agent asks the question `id` anew, its choices the other way round: a number then stands for another one. */
const turnedRound = (id: string) =>
	tab().evaluate(
		`(loopbackPlayground.change(${JSON.stringify(id)}, (ask) => ({
			...ask,
			version: ask.version + 1,
			updatedAt: new Date().toISOString(),
			prompt: {
				...ask.prompt,
				questions: ask.prompt.questions.map((each) => ({ ...each, options: each.options.toReversed() })),
			},
			thread: [...ask.thread, { author: "agent", at: new Date().toISOString(), replaced: { kind: ask.kind, version: ask.version, prompt: ask.prompt } }],
		})), true)`,
		Schema.Boolean,
	);

describe("a choice's number kept down", () => {
	it("is one press: held, it isn't sent as the key repeats", { timeout: 120_000 }, async () => {
		const one = { key: "1", code: "Digit1", windowsVirtualKeyCode: 49 };

		const down = (autoRepeat: boolean) =>
			tab().send(
				"Input.dispatchKeyEvent",
				{ type: "keyDown", ...one, text: "1", autoRepeat },
				Schema.Unknown,
			);

		const up = () =>
			tab().send("Input.dispatchKeyEvent", { type: "keyUp", ...one }, Schema.Unknown);

		await opened("q-postgres", 1280, 800);
		await read();
		await tab().evaluate("clock.hold()", Schema.Boolean);
		await turnedRound("q-postgres");
		await pause(700);
		await later(620);
		await down(false);
		await pause(100);

		// As with Enter: a long wait before the key repeats, and then a few of them.
		for (const wait of [2000, 750, 750]) {
			await later(wait);
			await down(true);
			await pause(100);
		}

		expect(await heldOf("q-postgres")).toBe("waits");
		expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);

		await up();
		await later(1000);
		await down(false);
		await up();
		await pause(200);
		expect(await heldOf("q-postgres")).toBe("answered, version 2");
		expect(
			await tab().evaluate(
				`(() => {
					let picked = "";
					loopbackPlayground.change("q-postgres", (ask) => {
						picked = ask.thread.findLast((entry) => entry.author === "human").reply.answers[0].selected.join();
						return ask;
					});
					return picked;
				})()`,
				Schema.String,
			),
		).toBe("Crunchy Bridge");
	});
});

/**
 * Keeps the page from anything else for `ms`, once `what` is written into it: the glass still shows what was
 * there. `isWritten` hears of it before the page is busy, as nothing does while it is.
 */
const busyOnce = (what: string, ms: number) =>
	tab().evaluate(
		`(() => {
			window.written = new Promise((then) => {
				const seen = new MutationObserver(async () => {
					if (${what}) {
						seen.disconnect();
						then(true);
						// Before any frame, but after whoever waits for it has been told.
						for (let turn = 0; turn < 10; turn += 1) await null;
						const from = Date.now();
						while (Date.now() - from < ${ms});
					}
				});
				seen.observe(document.body, { subtree: true, childList: true, characterData: true });
			});
			return true;
		})()`,
		Schema.Boolean,
	);

const isWritten = () => tab().evaluate("window.written", Schema.Boolean);

/** What was written into the page has been drawn, however long the page took to it: `then` is run at once. */
const asDrawn = (then: string) =>
	tab().evaluate(
		`(async () => {
			await window.written;
			for (let frame = 0; frame < 3; frame += 1) await new Promise(requestAnimationFrame);
			return ${then};
		})()`,
		Schema.Boolean,
	);

/** The page is busy with what was written into it, and will be for a while. */
const whileBusy = async () => {
	await isWritten();
	await pause(100);
};

/** The page's clock stands still a moment after the drawing. */
const justDrawn = async () => {
	await asDrawn("clock.hold()");
	await later(100);
};

/** Long enough after the drawing for a yes: it has to count as seen too, which takes time on a clock that runs. */
const aSecondLater = async () => {
	await asDrawn("true");
	await pause(1000);
};

/** The ask "x-table" on screen, and the next one read before, so that nothing holds a yes to it but the time. */
const bothRead = async () => {
	await opened("q-deploy-staging", 1280, 800);
	await read();
	await tab().evaluate(
		`(document.querySelector('a[href*="x-table"]').click(), true)`,
		Schema.Boolean,
	);
	await pause(900);
	await onlyOpen("x-table", "q-deploy-staging");
	await read();
};

describe("a page that is busy for 900 ms once something new is written into it", () => {
	const NEXT = `location.pathname.endsWith("q-deploy-staging") && /Allow/.test(document.querySelector(".surface-dock")?.innerText ?? "")`;

	it.each([
		["the keys pressed twice", whileBusy, "waits"],
		["the keys pressed again just after it was drawn", justDrawn, "waits"],
		["the keys pressed again once it has been there for a second", aSecondLater, "allowed"],
	])("%s", { timeout: 120_000 }, async (_, then, is) => {
		await bothRead();
		await busyOnce(NEXT, 900);
		// Asked for before the page is busy, when it answers nothing.
		const comes = then();
		void pressKeys();
		await comes;
		await pressKeys();
		await pause(1500);
		expect(await heldOf("x-table")).toBe("approved, version 1");
		expect(await heldOf("q-deploy-staging")).toMatch(is === "waits" ? /^waits$/ : /^(?!waits)/);
		expect(await tab().evaluate(SAYS, Schema.String)).toBe(is === "waits" ? HELD : "nothing");
	});

	it("a click just after a word of the agent's isn't sent", { timeout: 120_000 }, async () => {
		await opened("x-table", 1280, 800);
		await read();
		const at = await yesAt();
		await busyOnce(`document.body.innerText.includes("The backup is done.")`, 900);
		const comes = whileBusy();
		void newWord("x-table", AGENT);
		await comes;
		await press(...at);
		await pause(1500);
		expect(await heldOf("x-table")).toBe("waits");
		expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);
	});

	it("a click just after it was drawn isn't sent", { timeout: 120_000 }, async () => {
		await opened("x-table", 1280, 800);
		await read();
		await busyOnce(`document.body.innerText.includes("The backup is done.")`, 900);
		await newWord("x-table", AGENT);
		await justDrawn();
		await press(...(await yesAt()));
		await pause(300);
		expect(await heldOf("x-table")).toBe("waits");
		expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);
	});
});

describe("the focus, as an answer goes and the next ask opens", () => {
	const DISMISS = `[...document.querySelectorAll(".surface-dock button")].find((each) => /^Dismiss/.test(each.getAttribute("aria-label") ?? each.innerText.trim()))`;

	const HEADED = `(() => {
		const at = document.activeElement;
		const top = document.querySelector("main").scrollTop;
		return [at.matches("main h1, main h2, main [role=heading]"), at.tabIndex, getComputedStyle(at).outlineStyle, top].join(", ");
	})()`;

	it.each([
		["Approve", "x-table", YES, "Enter"],
		["Dismiss", "x-table", DISMISS, "Enter"],
		["a choice", "q-postgres", CHOICE, "Enter"],
		["⌘↵ in the reply", "x-table", `document.querySelector(".surface-dock textarea")`, "keys"],
	])("goes to the next one's heading from %s", { timeout: 120_000 }, async (_, id, where, by) => {
		await opened(id, 1280, 800);
		await onlyOpen(id, "d-queue-limit");
		await read();
		await focusOn(where);
		await (by === "keys" ? pressKeys() : key("Enter", 13));
		await until(`location.pathname.endsWith("d-queue-limit")`);
		await pause(400);
		expect(await tab().evaluate(HEADED, Schema.String)).toBe("true, -1, none, 0");
		await key("Enter", 13);
		await pause(200);
		expect(await heldOf("d-queue-limit")).toBe("waits");
	});

	it("leaves a diagram that opens next its tool keys", { timeout: 120_000 }, async () => {
		const TAKEN = `(document.querySelector('[aria-label="Diagram tools"] [aria-pressed=true]')?.getAttribute("aria-label") ?? "none")`;
		await opened("x-table", 1280, 800);
		await onlyOpen("x-table", "d-release");
		await read();
		await focusOn(YES);
		await key("Enter", 13);
		// "Select" is there from the first drawing on, the others once the page knows the diagram's type.
		await until(
			`location.pathname.endsWith("d-release") && document.querySelector('[aria-label="Diagram tools"] [aria-label="Pan"]') !== null`,
		);
		await pause(400);
		expect(await tab().evaluate(TAKEN, Schema.String)).toBe("Select");
		await letter("h");
		await pause(200);
		expect(await tab().evaluate(TAKEN, Schema.String)).toBe("Pan");
	});

	it("goes to the heading that says nothing is left", { timeout: 120_000 }, async () => {
		await opened("x-table", 1280, 800);
		await onlyOpen("x-table");
		await read();
		await focusOn(YES);
		await key("Enter", 13);
		await until(`!location.pathname.endsWith("x-table")`);
		await pause(400);
		expect(await tab().evaluate(HEADED, Schema.String)).toBe("true, -1, none, 0");
	});
});

describe("where the yes stands, as the dock says what it waits for", () => {
	const NEW = "Drop the table, and the backups with it.";

	/**
	 * Notes how far the yes goes, across and down, and the end of the ask over it, in the frame in which those
	 * words come, and in which they go. It looks at every frame from before the new version is there: some of
	 * that is out of sight in a low window, or with high letters, and the dock then says so at once. What the
	 * version before it said, of a table wider than the window, goes with it and isn't counted. Nor is how far
	 * the test itself scrolls (`scrolling`), which may fall into the same frame.
	 */
	const FOLLOWS = `(() => {
		window.went = [];
		let was = null;
		const look = () => {
			const yes = ${YES};
			const article = document.querySelector("article");
			if (yes === undefined || article?.innerText.includes(${JSON.stringify(NEW)}) !== true) return;
			const says = [...document.querySelectorAll(".surface-dock p[id]")].some((each) => each.innerText.trim() !== "");
			// Not before the dock has said nothing of the new version.
			if (was === null && says) return;
			const { left, top } = yes.getBoundingClientRect();
			const { bottom } = article.getBoundingClientRect();
			if (was !== null && was.says !== says) window.went.push([says ? "come" : "go", Math.round(left - was.left), Math.round(top - was.top), Math.round(bottom - was.bottom)].join(" "));
			was = { says, left, top, bottom };
		};
		window.scrolling = (go) => {
			look();
			go();
			look();
		};
		const each = () => {
			look();
			requestAnimationFrame(each);
		};
		each();
		return true;
	})()`;

	it.each([
		// More than the window shows at once: what it shows whole has been seen before the words would come.
		// The dock grows upwards there, and its height is part of the page's: at the end of the ask the text
		// goes down as the words go, and the yes stays.
		["a wide window", 1280, 800, 40, /^come 0 0 -?\d+,go 0 0 -?\d+$/],
		["200%", 640, 400, 1, /^come 0 0 0,go 0 0 0$/],
		["400%", 320, 200, 1, /^come 0 0 0,go 0 0 0$/],
	])(
		"is the same with those words and without them: %s",
		{ timeout: 120_000 },
		async (_, width, height, steps, moves) => {
			await opened("x-table", width, height);
			await read();
			await pause(1200);
			await tab().evaluate(FOLLOWS, Schema.Boolean);
			// Something new makes the yes wait afresh.
			await newVersion("x-table", Array.from({ length: steps }, () => NEW).join("\n\n"));
			await until(`window.went.length > 0`);
			await read();
			await until(`window.went.length === 2`);
			expect(await tab().evaluate(`window.went.join()`, Schema.String)).toMatch(moves);
		},
	);

	/** Presses Enter on the yes of a long drawing, once that has been there for long enough to be no news. */
	const pressLong = async () => {
		await longDrawing("d-release");
		await until(
			`[...document.querySelectorAll(".loopback-canvas .react-flow__node")].some((each) => each.innerText.trim() === "Step 0")`,
		);
		await drawn();
		await tab().evaluate("clock.hold()", Schema.Boolean);
		await later(1500);
		await tab().evaluate("clock.go()", Schema.Boolean);
		await focusOn(YES);
		await key("Enter", 13);
		await until(
			`/^Not sent yet\\. Here's what you hadn't seen/.test(document.querySelector("[role=alert]")?.textContent.trim() ?? "")`,
		);
	};

	// The line on the press says it on screen, so the dock's own words are for a screen reader alone, and
	// what they took of the dock goes: between the field and the yes is the dock's own gap, and no more.
	it.each([
		["200%", 640, 400],
		["400%", 320, 200],
	])(
		"has no room for those words over it after a press that didn't go: %s",
		{ timeout: 120_000 },
		async (_, width, height) => {
			await opened("d-release", width, height);
			await pressLong();

			const { gap, over, words } = await tab().evaluate(
				`(() => {
					const dock = document.querySelector(".surface-dock");
					const field = dock.querySelector("textarea");
					return {
						gap: parseFloat(getComputedStyle(dock).rowGap),
						over: ${YES}.getBoundingClientRect().top - field.getBoundingClientRect().bottom,
						words: document.getElementById(${YES}.getAttribute("aria-describedby"))?.innerText.trim() ?? "",
					};
				})()`,
				Schema.Struct({ gap: Schema.Number, over: Schema.Number, words: Schema.String }),
			);

			expect(words).toMatch(/^There's more to /);
			expect(gap).toBeGreaterThan(0);
			expect(Math.abs(over - gap)).toBeLessThanOrEqual(1);
			expect(await heldOf("d-release")).toBe("waits");
		},
	);

	it(
		"is the same as they come with the offer of a long drawing as text: a wide window",
		{ timeout: 120_000 },
		async () => {
			await opened("d-release", 1280, 800);
			await until(`${YES} !== undefined`);
			await tab().evaluate(
				`(() => {
					window.stood = new Set();
					const look = () => {
						const { left, top } = ${YES}.getBoundingClientRect();
						window.stood.add(Math.round(left) + " " + Math.round(top));
						requestAnimationFrame(look);
					};
					look();
					return true;
				})()`,
				Schema.Boolean,
			);
			await pressLong();
			await until(
				`[...document.querySelectorAll(".surface-dock p[id] button")].some((each) => each.innerText === "show it as text")`,
			);
			await pause(500);
			expect(await tab().evaluate("window.stood.size", Schema.Number)).toBe(1);
			expect(await heldOf("d-release")).toBe("waits");
		},
	);
});

/** So many paragraphs of a new version: more than a window holds, or nearly none. */
const paragraphs = (many: number) =>
	Array.from(
		{ length: many },
		(_, at) =>
			`Step ${at}: drop the table, and the backups with it, once its last reader has gone.`,
	).join("\n\n");

// A scroll bar takes room from the page on Windows, on Linux, and on a Mac with a mouse, and lies over it on
// any other. An agent's new version makes the page longer than the window, or shorter again, as somebody's
// pointer is on its way to the yes: the bar that comes or goes must not move it. The page is given a bar that
// takes room, so that this looks at one on every machine.
describe("where the yes stands, as the page's scroll bar comes and goes", () => {
	it.each([
		["Side", true],
		["Inline", false],
	])("is the same, with the comments drawn %s", { timeout: 120_000 }, async (drawn, beside) => {
		await opened("x-table", 1280, 800);
		await tab().evaluate(
			`(() => {
				document.head.append(Object.assign(document.createElement("style"), { textContent: "::-webkit-scrollbar { width: 15px; height: 15px; }" }));
				[...document.querySelectorAll("main button")].find((each) => each.innerText.trim() === ${JSON.stringify(drawn)}).click();
				return true;
			})()`,
			Schema.Boolean,
		);
		const seen = [];

		for (const many of [1, 60, 1, 60]) {
			await newVersion("x-table", paragraphs(many));
			await until(
				`document.querySelector("article")?.innerText.includes("Step ${many - 1}:") && !document.querySelector("article").innerText.includes("Step ${many}:")`,
			);
			await pause(700);
			seen.push(
				await tab().evaluate(
					`(() => {
						const yes = ${YES};
						// What scrolls around the ask, the column beside the comments or the whole page: from the inside out.
						const around = [];
						for (let each = yes.parentElement; each !== null; each = each.parentElement) {
							if (/auto|scroll/.test(getComputedStyle(each).overflowY)) around.push(each);
						}
						return {
							left: Math.round(yes.getBoundingClientRect().left),
							dock: Math.round(yes.closest(".surface-dock").getBoundingClientRect().width),
							column: around[0].tagName !== "MAIN",
							long: around[0].scrollHeight > around[0].clientHeight,
							kept: around.reduce((sum, each) => sum + each.offsetWidth - each.clientWidth, 0),
						};
					})()`,
					Schema.Struct({
						left: Schema.Number,
						dock: Schema.Number,
						column: Schema.Boolean,
						long: Schema.Boolean,
						kept: Schema.Number,
					}),
				),
			);
		}

		// What is looked at is a page that gets longer than the window and shorter again, with a bar when it is.
		expect(seen.map(({ long }) => long)).toEqual([false, true, false, true]);
		expect(seen.map(({ column }) => column)).toEqual(seen.map(() => beside));
		expect(seen.filter(({ long, kept }) => long && kept === 0)).toEqual([]);
		expect([...new Set(seen.map(({ left }) => left))]).toHaveLength(1);
		expect([...new Set(seen.map(({ dock }) => dock))]).toHaveLength(1);
		// The bar's room is kept once, by what scrolls.
		expect(seen.map(({ kept }) => kept)).toEqual([15, 15, 15, 15]);
	});
});

/** Where the yes is, what a press at `at` would go to, and whether all of the yes can be seen and has the focus. */
const standing = (at: readonly [number, number]) =>
	tab().evaluate(
		`(() => {
			const yes = ${YES};
			const { left, top, bottom, width } = yes.getBoundingClientRect();
			const under = document.elementFromPoint(${at.join()});
			const line = document.querySelector("[role=alert]")?.parentElement;
			const move = under?.closest("button");
			const inSight = [top + 1, bottom - 1].every((y) => yes.contains(document.elementFromPoint(left + width / 2, y)));
			return {
				top,
				under: yes.contains(under) ? "the yes" : line?.contains(under) ? "the line" : move ? move.innerText.trim() : "no move",
				seen: inSight && document.activeElement === yes,
			};
		})()`,
		Schema.Struct({ top: Schema.Number, under: Schema.String, seen: Schema.Boolean }),
	);

/** Presses three times, the last of them too fast, and says how the yes stood after each, and later. */
const pressed = async (at: readonly [number, number], go: () => Promise<void>) => {
	const stood = [];
	const says = [];

	for (const by of [50, 250, 250]) {
		await later(by);
		await go();
		await pause(60);
		stood.push(await standing(at));
		await pause(400);
		stood.push(await standing(at));
		says.push(await tab().evaluate(SAYS, Schema.String));
	}

	await pause(1100);
	stood.push(await standing(at));

	return { stood, says };
};

/**
 * A press on a yes that waits for the rest of the ask, just as something new came: it is held, and the page
 * stays. What the dock said goes, what it says of the press comes, and in a low window it may move to the
 * end of the ask for want of room. The next press comes at the same place, by whoever hasn't looked.
 */
describe.each([
	["a wide window", 1280, 800, 30],
	["200%", 640, 400, 30],
	["400%", 320, 200, 30],
	["a small phone", 320, 568, 30],
	["a phone", 390, 844, 30],
	["a phone that nearly holds the ask", 390, 844, 7],
] as const)(
	"a yes that says what it waits for, as a press on it is held, in %s",
	(_, width, height, many) => {
		const waiting = async () => {
			await opened("x-table", width, height);
			await read();
			await tab().evaluate("clock.hold()", Schema.Boolean);
			await newVersion("x-table", paragraphs(many));
			await until(
				`document.getElementById(${YES}.getAttribute("aria-describedby"))?.innerText.trim()`,
			);
			await later(400);
			const [x, middle] = await yesAt();
			await pause(300);

			// Low on the button, where the move below it is nearest.
			return [x, middle + 14] as const;
		};

		it(
			"stays under the finger, or under the line that says why",
			{ timeout: 120_000 },
			async () => {
				const at = await waiting();
				const was = await standing(at);
				expect(was.under).toBe("the yes");
				const { stood, says } = await pressed(at, () => press(...at));
				expect(stood.filter(({ under }) => under !== "the yes" && under !== "the line")).toEqual(
					[],
				);
				expect(stood.filter(({ top }) => Math.abs(top - was.top) > 1)).toEqual([]);
				expect(says).toEqual([HELD, HELD, WAIT]);
				expect(await heldOf("x-table")).toBe("waits");
			},
		);

		it("keeps the focus, all of it in sight", { timeout: 120_000 }, async () => {
			const at = await waiting();
			await focusOn(YES);
			const was = await standing(at);
			const { stood, says } = await pressed(at, () => key("Enter", 13));
			expect(stood.filter(({ seen }) => !seen)).toEqual([]);

			// In the lowest window that line stands over the page, and the yes comes out from under it.
			if (height > 200) {
				expect(stood.filter(({ top }) => Math.abs(top - was.top) > 1)).toEqual([]);
			}

			expect(says).toEqual([HELD, HELD, WAIT]);
			expect(await heldOf("x-table")).toBe("waits");
		});
	},
);

const rests = () =>
	tab().evaluate(`document.querySelector("[data-rests]") !== null`, Schema.Boolean);

/** Opens an ask in a window 844 high, with a new version of it that is much longer than that. */
const long = async (width: number) => {
	await opened("x-table", width, 844);
	await read();
	await tab().evaluate("clock.hold()", Schema.Boolean);
	await newVersion("x-table", paragraphs(30));
	await later(400);
};

describe("what is read after a press on a yes was held", () => {
	/** Where the words `Step 9` of the ask are, in the window. */
	const STEP = `[...document.querySelectorAll("article p")].find((each) => each.innerText.startsWith("Step 9:"))`;

	const stepAt = () => tab().evaluate(`${STEP}.getBoundingClientRect().top`, Schema.Number);

	const scrollUp = async () => {
		await tab().evaluate(
			`(${STEP}.scrollIntoView({ block: "start", behavior: "instant" }), true)`,
			Schema.Boolean,
		);
		await pause(300);
	};

	// The button that was pressed has the focus in Chrome, and none has it in Safari.
	it.each([
		["with the focus on the button", "true"],
		["with none", "(document.activeElement.blur(), true)"],
	])(
		"stays where it is as the window gets too low for the dock, %s",
		{ timeout: 120_000 },
		async (_, then) => {
			await long(320);
			await press(...(await yesAt()));
			await pause(200);
			expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);
			await tab().evaluate(then, Schema.Boolean);
			await scrollUp();
			expect(await rests()).toBe(false);
			const was = await stepAt();
			await size(320, 560);
			expect(await rests()).toBe(true);
			expect(Math.abs((await stepAt()) - was)).toBeLessThanOrEqual(24);
		},
	);

	// The field is held by `useFocusInSight` as well, which follows it through any change of the window.
	it.each([
		["the button a key went to", "key"],
		["the button a screen reader went to", "reader"],
		["the field somebody writes in", "field"],
	])(
		"gives way to %s, as the window gets too low for the dock",
		{ timeout: 120_000 },
		async (_, by) => {
			await long(320);

			if (by === "field") {
				const field = `document.querySelector(".surface-dock textarea")`;

				await press(
					...(await tab().evaluate(
						`(() => { const { left, top } = ${field}.getBoundingClientRect(); return [left + 20, top + 10]; })()`,
						Schema.Tuple([Schema.Number, Schema.Number]),
					)),
				);
				await letter("a");
			} else {
				await focusOn(YES);

				if (by === "key") {
					await key("Tab", 9);
					await key("Tab", 9, 8);
				}
			}

			await scrollUp();
			// In a window as low as this the dock is always at the end of the ask, out of sight from here.
			await size(320, 500);

			const [top, bottom] = await tab().evaluate(
				`(() => { const { top, bottom } = document.activeElement.getBoundingClientRect(); return [top, bottom]; })()`,
				Schema.Tuple([Schema.Number, Schema.Number]),
			);

			expect(top).toBeGreaterThanOrEqual(0);
			expect(bottom).toBeLessThanOrEqual(500);
		},
	);

	it(
		"is what the press went to, where it went to the rest of the ask",
		{ timeout: 120_000 },
		async () => {
			await opened("x-table", 640, 400);
			await read();
			await newVersion("x-table", paragraphs(30));
			await until(`document.querySelector("article")?.innerText.includes("Step 29:")`);
			await drawn();
			await tab().evaluate("clock.hold()", Schema.Boolean);
			await later(1500);
			await tab().evaluate("clock.go()", Schema.Boolean);
			await yesAt();
			await focusOn(YES);
			await key("Enter", 13);
			await until(
				`/Here's what you hadn't seen/.test(document.querySelector("[role=alert]")?.textContent ?? "")`,
			);
			await pause(500);
			const { top } = await standing([1, 1]);
			expect(top).toBeGreaterThan(400);
			expect(await heldOf("x-table")).toBe("waits");
		},
	);
});

/** The agent sends `x-table` again, as an action with these steps. */
const sendAction = (steps: string) =>
	tab().evaluate(
		`(loopbackPlayground.change("x-table", (ask) => ({
			...ask,
			kind: "action",
			version: ask.version + 1,
			updatedAt: new Date().toISOString(),
			prompt: { title: "Drop the table", steps: ${JSON.stringify(steps)} },
			thread: [...ask.thread, { author: "agent", at: new Date().toISOString(), replaced: { kind: "action", version: ask.version, prompt: { title: "Drop the table", steps: "Drop it." } } }],
		})), true)`,
		Schema.Boolean,
	);

/** The same with steps to tick, which the dock counts on a line of its own. */
const sendHigher = async () => {
	await sendAction(`${paragraphs(30)}\n\n1. One\n2. Two\n3. Three`);
	await pause(700);
};

describe("an action, as its dock gets higher after Done was held", () => {
	const DONE = `[...document.querySelectorAll(".surface-dock button")].find((each) => each.innerText.trim().startsWith("Done"))`;
	const STEP = `[...document.querySelectorAll("article p")].find((each) => each.innerText.startsWith("Step 9:"))`;

	const Seen = Schema.Struct({
		rests: Schema.Boolean,
		stays: Schema.Boolean,
		step: Schema.Number,
		done: Schema.Number,
	});

	const look = () =>
		tab().evaluate(
			`({
				rests: document.querySelector("[data-rests]") !== null,
				stays: document.querySelector("[data-pressed^=stays]") !== null,
				step: ${STEP}.getBoundingClientRect().top,
				done: ${DONE}.getBoundingClientRect().top,
			})`,
			Seen,
		);

	/** As far as Done was held, with eight lines written before it. */
	const held = async (height: number) => {
		await opened("x-table", 320, height);
		await sendAction("Drop it.");
		await pause(400);
		await read();
		await tab().evaluate(
			`(() => {
				const field = document.querySelector(".surface-dock textarea");
				Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, "A line\\n".repeat(8));
				field.dispatchEvent(new Event("input", { bubbles: true }));
				return true;
			})()`,
			Schema.Boolean,
		);
		await pause(300);
		await tab().evaluate("clock.hold()", Schema.Boolean);
		await sendAction(paragraphs(30));
		await pause(300);
		await later(400);

		const at = await tab().evaluate(
			`(() => {
				${DONE}.scrollIntoView({ block: "nearest", behavior: "instant" });
				const { left, top } = ${DONE}.getBoundingClientRect();
				return [left + 20, top + 20];
			})()`,
			Schema.Tuple([Schema.Number, Schema.Number]),
		);

		await pause(100);
		const before = await look();
		await press(...at);
		await pause(300);
		expect(await tab().evaluate(SAYS, Schema.String)).toBe(HELD);

		return { ...(await look()), before };
	};

	/** The lowest window, to 4 px, in which the dock still stands at the foot once Done was held. */
	const lowest = async () => {
		let rests = 480;
		let stands = 960;

		while (stands - rests > 4) {
			const height = Math.round((stands + rests) / 2);

			if ((await held(height)).rests) {
				rests = height;
			} else {
				stands = height;
			}
		}

		return stands;
	};

	it("leaves what somebody has scrolled to where it is", { timeout: 240_000 }, async () => {
		await held(await lowest());

		await tab().evaluate(
			`(${STEP}.scrollIntoView({ block: "start", behavior: "instant" }), true)`,
			Schema.Boolean,
		);
		await pause(300);
		const was = await look();
		await sendHigher();
		const now = await look();
		expect([was.rests, now.rests]).toEqual([false, true]);
		expect(Math.abs(now.step - was.step)).toBeLessThanOrEqual(24);
	});

	it("leaves Done where it is, with no scroll", { timeout: 240_000 }, async () => {
		const was = await held(await lowest());
		await sendHigher();
		const now = await look();
		expect([was.rests, now.rests, now.stays]).toEqual([false, true, true]);
		expect(Math.abs(now.done - was.done)).toBeLessThanOrEqual(1);
	});

	it(
		"leaves Done where it is as the press itself has the dock rest",
		{ timeout: 240_000 },
		async () => {
			const { rests, stays, done, before } = await held((await lowest()) - 4);
			expect([before.rests, rests, stays]).toEqual([false, true, true]);
			expect(Math.abs(done - before.done)).toBeLessThanOrEqual(1);
		},
	);
});
