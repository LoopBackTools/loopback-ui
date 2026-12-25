// @vitest-environment node
import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * A change on a diagram's drawing that is undone at once, before the drawing has caught up with it: what
 * is drawn is what the source says. In Chrome, with its own mouse and keys, on the page
 * `browser/gantt.tsx`, which opens a review of any diagram.
 */

let server: Awaited<ReturnType<typeof createViteServer>> | undefined;
let browser: Browser | undefined;
let page: Tab | undefined;

const tab = (): Tab => {
	if (page === undefined) {
		throw new Error("No page to draw in.");
	}

	return page;
};

beforeAll(async () => {
	server = await createViteServer({
		root: join(import.meta.dirname, ".."),
		logLevel: "error",
		server: { host: "127.0.0.1", port: 0, headers: {} },
	});
	await server.listen();
	const origin = server.resolvedUrls?.local[0];

	if (origin === undefined) {
		throw new Error("Vite isn't listening.");
	}

	browser = await openChrome();
	page = await browser.open();
	await page.send(
		"Emulation.setDeviceMetricsOverride",
		{ width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
		Schema.Unknown,
	);
	await page.send("Page.navigate", { url: `${origin}test/browser/gantt.html` }, Schema.Unknown);

	// Vite readies Mermaid, React and the styles for the page on its first load.
	for (let tries = 0; tries < 900; tries += 1) {
		if (await page.evaluate(`typeof window.gantt === "function"`, Schema.Boolean)) {
			return;
		}

		await pause(100);
	}

	throw new Error("The page never loaded.");
}, 180_000);

afterAll(async () => {
	await browser?.close();
	await server?.close();
});

const PLACED = [
	"---",
	"positions:",
	"  stripe: [0, 0]",
	"  webhooks: [300, 0]",
	"  retries: [300, 150]",
	"---",
	"flowchart LR",
	"  stripe[Stripe] --> webhooks[Webhooks]",
	"  webhooks --> retries[Retries]",
	"",
].join("\n");

const Box = Schema.Struct({
	x: Schema.Number,
	y: Schema.Number,
	width: Schema.Number,
	height: Schema.Number,
});

const rectOf = (selector: string) =>
	`(() => { const { x, y, width, height } = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect() ?? { x: 0, y: 0, width: 0, height: 0 }; return { x, y, width, height }; })()`;

const at = (selector: string) => tab().evaluate(rectOf(selector), Box);

const STRIPE = '.react-flow__node[data-id="box:stripe"]';
const WEBHOOKS = '.react-flow__node[data-id="box:webhooks"]';
const HANDLE = `${STRIPE} .loopback-resize-handle.bottom.right`;

/** Stripe as it is drawn, from where Webhooks is, so that a drawing that has moved as a whole is the same. */
const stripe = async () => {
	const box = await at(STRIPE);
	const other = await at(WEBHOOKS);

	return [other.x - box.x, other.y - box.y, box.width, box.height].map(Math.round);
};

/** Waits in the page itself, so that no time goes by between what it waits for and what comes next. */
const until = (condition: string) =>
	tab().evaluate(
		`new Promise((done) => {
			const until = performance.now() + 20000;
			const look = () => (${condition}) ? done(true) : performance.now() > until ? done(false) : setTimeout(look, 4);
			look();
		})`,
		Schema.Boolean,
	);

const open = async () => {
	await tab().evaluate(`void window.gantt(${JSON.stringify(PLACED)})`, Schema.Unknown);
	expect(
		await until(`document.querySelector('${STRIPE}') !== null && window.source() !== ""`),
	).toBe(true);
	await pause(1000);
};

const mouse = (type: "mousePressed" | "mouseMoved" | "mouseReleased", x: number, y: number) =>
	tab().send(
		"Input.dispatchMouseEvent",
		{ type, x, y, button: "left", clickCount: 1 },
		Schema.Unknown,
	);

const drag = async (selector: string, right: number, down: number) => {
	const { x, y, width, height } = await at(selector);
	const from = { x: x + width / 2, y: y + height / 2 };
	await mouse("mouseMoved", from.x, from.y);
	await mouse("mousePressed", from.x, from.y);

	for (let step = 1; step <= 5; step += 1) {
		await mouse("mouseMoved", from.x + (right * step) / 5, from.y + (down * step) / 5);
	}

	await mouse("mouseReleased", from.x + right, from.y + down);
};

const click = async (selector: string) => {
	const { x, y, width, height } = await at(selector);
	await mouse("mouseMoved", x + width / 2, y + height / 2);
	await mouse("mousePressed", x + width / 2, y + height / 2);
	await mouse("mouseReleased", x + width / 2, y + height / 2);
};

const key = async (press: {
	readonly key: string;
	readonly code: string;
	readonly windowsVirtualKeyCode: number;
	readonly modifiers?: number;
}) => {
	await tab().send("Input.dispatchKeyEvent", { type: "keyDown", ...press }, Schema.Unknown);
	await tab().send("Input.dispatchKeyEvent", { type: "keyUp", ...press }, Schema.Unknown);
};

const UNDO = { key: "z", code: "KeyZ", windowsVirtualKeyCode: 90, modifiers: 4 };
const RIGHT = { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 };
const DELETE = { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 };

describe("a change on the drawing, undone at once, in Chrome", { timeout: 60_000 }, () => {
	it.each([
		["dragged", () => drag(STRIPE, 60, 90)],
		[
			"moved by a key",
			async () => {
				await tab().evaluate(`document.querySelector('${STRIPE}').focus()`, Schema.Unknown);
				await key(RIGHT);
			},
		],
		[
			"resized",
			async () => {
				await click(STRIPE);
				expect(await until(`document.querySelector('${HANDLE}') !== null`)).toBe(true);
				await drag(HANDLE, 50, 40);
			},
		],
		[
			"deleted",
			async () => {
				await click(STRIPE);
				await key(DELETE);
			},
		],
	])("draws a box as it was before it was %s", async (_, change) => {
		await open();
		const before = await stripe();
		const source = await tab().evaluate("window.source()", Schema.String);

		await change();
		expect(await until(`window.source() !== ${JSON.stringify(source)}`)).toBe(true);
		await key(UNDO);
		expect(await until(`window.source() === ${JSON.stringify(source)}`)).toBe(true);

		// What was drawn for the change has had time to come, and to go.
		await pause(2000);
		expect(await tab().evaluate("window.source()", Schema.String)).toBe(source);
		expect(await stripe()).toEqual(before);
	});
});
