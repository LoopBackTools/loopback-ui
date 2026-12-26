import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * An ask opens at its latest message, and stays there while what is above it loads, however long that
 * takes. Once the person has gone elsewhere in it, nothing that comes later takes that out of sight, with
 * the page zoomed too. In Chrome, from the page `browser/held.tsx`, as jsdom lays nothing out.
 */

const WINDOWS = [
	["100%", 1280, 800],
	["200%", 640, 400],
	["400%", 320, 200],
] as const;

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
	for (let tries = 0; tries < 600; tries += 1) {
		if (await tab().evaluate(`Boolean(${expression})`, Schema.Boolean)) {
			return;
		}

		await pause(100);
	}

	throw new Error(`It never came to this: ${expression}`);
};

/** The deepest element that says `words`. */
const saying = (words: string) =>
	`[...document.querySelectorAll("main *")].filter((each) => each.textContent.includes(${JSON.stringify(words)})).at(-1)`;

/** Whether any of an element can be seen: it is in the window, and nothing lies over it. */
const isSeen = async (element: string) =>
	tab().evaluate(
		`(() => {
			const { left, right, top, bottom } = (${element}).getBoundingClientRect();
			const over = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
			return over !== null && ((${element}).contains(over) || over.contains(${element}));
		})()`,
		Schema.Boolean,
	);

/** What scrolls the ask: the page, or beside the comments of a review in a wide window its own column. */
const SCROLLER = `(() => {
	let at = ${saying("The latest word.")};
	while (!/auto|scroll/.test(getComputedStyle(at).overflowY)) at = at.parentElement;
	return at;
})()`;

const top = () => tab().evaluate(`${SCROLLER}.scrollTop`, Schema.Number);

/** The ask opened in a window of this size, its picture still to come. */
const opened = async (width: number, height: number, isLong: boolean) => {
	await tab().send(
		"Emulation.setDeviceMetricsOverride",
		{ width, height, deviceScaleFactor: 1, mobile: false },
		Schema.Unknown,
	);
	await tab().evaluate(`(openAsk(${isLong}), true)`, Schema.Boolean);
	await until(`document.querySelector("main [data-loading]") !== null`);
	await pause(300);
};

const comes = async () => {
	await tab().evaluate("(come(), true)", Schema.Boolean);
	await until(
		`document.querySelector("main img")?.complete && !document.querySelector("main [data-loading]")`,
	);
	await pause(300);
};

beforeAll(async () => {
	server = await createViteServer({
		root: join(import.meta.dirname, ".."),
		logLevel: "error",
		server: { host: "127.0.0.1", port: 0 },
	});
	await server.listen();
	const url = new URL("/test/browser/held.html", server.resolvedUrls?.local[0]);
	browser = await openChrome();
	page = await browser.open();
	await page.send("Emulation.setFocusEmulationEnabled", { enabled: true }, Schema.Unknown);
	await page.send("Page.navigate", { url: url.href }, Schema.Unknown);
	await until(`typeof window.openAsk === "function"`);
}, 180_000);

afterAll(async () => {
	await browser?.close();
	await server?.close();
});

describe.each(WINDOWS)("at %s", (_, width, height) => {
	// In the two small windows the latest message stays in sight without the hold too: only the wide one,
	// where the ask fits until the picture comes, tells the two apart.
	it(
		"still shows the latest message once a picture that took three seconds is in",
		{ timeout: 60_000 },
		async () => {
			await opened(width, height, false);
			expect(await isSeen(saying("The latest word."))).toBe(true);
			await pause(3000);
			const before = await top();
			await comes();
			expect(await top()).toBeGreaterThan(before);
			expect(await isSeen(saying("The latest word."))).toBe(true);
		},
	);

	it(
		"leaves what the focus went to in sight, moved there with no key, as the picture comes",
		{ timeout: 60_000 },
		async () => {
			await opened(width, height, true);
			expect(await top()).toBeGreaterThan(0);
			await tab().evaluate(
				`((button) => (button.focus(), true))(document.querySelector('main button[aria-label^="Comment on part 1"], main article button'))`,
				Schema.Boolean,
			);
			await pause(100);
			expect(await isSeen("document.activeElement")).toBe(true);
			await comes();
			expect(await isSeen("document.activeElement")).toBe(true);
		},
	);

	it(
		"stays where a search in the page has scrolled it, as the picture comes",
		{ timeout: 60_000 },
		async () => {
			await opened(width, height, true);
			expect(await top()).toBeGreaterThan(0);
			await tab().evaluate(`(${SCROLLER}.scrollTop = 0, true)`, Schema.Boolean);
			await pause(100);
			await comes();
			expect(await top()).toBe(0);
		},
	);
});
