import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * A wide button holds its words whatever they are, an address in full too, on a phone and
 * on one zoomed to 200%, which is half as wide in the page's own pixels. Drawn in Chrome, as jsdom
 * lays nothing out, from the page `browser/buttons.tsx`.
 */

const Laid = Schema.Array(
	Schema.Struct({
		words: Schema.String,
		height: Schema.Number,
		/** How far its words run past its edges, or 0. */
		spilt: Schema.Number,
		/** The fewest letters on a line of them. */
		narrowest: Schema.Number,
	}),
);

/** Each button's words, letter by letter, as only those say on which line they stand. */
const MEASURE = `[...document.querySelectorAll("button, a")].map((button) => {
	const own = button.getBoundingClientRect();
	const lines = new Map();
	let spilt = 0;
	const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
	while (walker.nextNode()) {
		const text = walker.currentNode;
		for (let at = 0; at < text.length; at += 1) {
			const range = document.createRange();
			range.setStart(text, at);
			range.setEnd(text, at + 1);
			const letter = range.getBoundingClientRect();
			if (letter.width === 0) continue;
			lines.set(Math.round(letter.top), (lines.get(Math.round(letter.top)) ?? 0) + 1);
			spilt = Math.max(spilt, own.left - letter.left, letter.right - own.right, own.top - letter.top, letter.bottom - own.bottom);
		}
	}
	const counts = [...lines.values()];
	return { words: button.textContent, height: own.height, spilt, narrowest: Math.min(...counts.slice(0, -1), counts.length === 1 ? counts[0] : Infinity) };
})`;

let server: Awaited<ReturnType<typeof createViteServer>> | undefined;
let browser: Browser | undefined;
let page: Tab | undefined;

const tab = (): Tab => {
	if (page === undefined) {
		throw new Error("No page to look at.");
	}

	return page;
};

beforeAll(async () => {
	server = await createViteServer({
		root: join(import.meta.dirname, ".."),
		logLevel: "error",
		server: { host: "127.0.0.1", port: 0 },
	});
	await server.listen();
	const url = new URL("/test/browser/buttons.html", server.resolvedUrls?.local[0]);
	browser = await openChrome();
	page = await browser.open();
	await page.send("Page.navigate", { url: url.href }, Schema.Unknown);

	// Vite readies the app on the page's first load, which can take some seconds.
	for (let tries = 0; tries < 600; tries += 1) {
		if (
			await page.evaluate(`document.querySelectorAll("button, a").length === 4`, Schema.Boolean)
		) {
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

const laidAt = async (width: number) => {
	await tab().send(
		"Emulation.setDeviceMetricsOverride",
		{ width, height: 844, deviceScaleFactor: 2, mobile: false },
		Schema.Unknown,
	);

	return tab().evaluate(MEASURE, Laid);
};

it.each([390, 320, 195])("holds its words in a window %d wide", async (width) => {
	const laid = await laidAt(width);

	expect(laid).toHaveLength(4);
	expect(laid.filter((button) => button.spilt > 0.5)).toEqual([]);
	// An address is read by its parts, so a line of it holds more than a few letters.
	expect(laid.filter((button) => button.narrowest < 8)).toEqual([]);
	// Words that fit take one line, as tall as ever.
	expect(laid[0]).toMatchObject({ words: "Continue", height: 48 });
});
