import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * Each move of an ask's dock can be read and pressed whole on a phone of any width, zoomed to 200% and
 * to 400% too: it stands inside the dock, its words stand inside it, and none lies on another. Drawn
 * in Chrome, as jsdom lays nothing out, from the page `browser/docks.tsx`.
 *
 * A page zoomed to 200% is half as wide in its own pixels, and so is laid out as in a window that is.
 */

const WINDOWS = {
	"a phone 390 wide": { width: 390, height: 844 },
	"a phone 360 wide": { width: 360, height: 740 },
	"the narrowest phone, 320 wide": { width: 320, height: 568 },
	"a phone at 200%": { width: 195, height: 422 },
	"a phone at 400%": { width: 97, height: 211 },
} as const;

/** Where every move is one line, as it is drawn on a phone that isn't zoomed. */
const UNZOOMED = 320;

/** The narrowest window whose page is read without moving it sideways: a phone at 200%. */
const ZOOMED = 195;

/** The docks the page draws, held against what it says it draws. */
const DOCKS = [
	"question",
	"permission prompt",
	"action",
	"review",
	"plan",
	"update",
	"shared question",
	"review with edits",
	"update being let go",
	"review with more to see",
	"plan with more to see",
];

const Laid = Schema.Struct({
	moves: Schema.Array(
		Schema.Struct({
			words: Schema.String,
			lines: Schema.Number,
			beyond: Schema.Number,
			spilt: Schema.Number,
		}),
	),
	outside: Schema.Array(Schema.String),
	over: Schema.Array(Schema.String),
	sideways: Schema.Number,
});

const Beside = Schema.Array(
	Schema.Struct({
		lines: Schema.Number,
		level: Schema.Boolean,
		rests: Schema.Boolean,
		top: Schema.Number,
	}),
);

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
	const url = new URL("/test/browser/docks.html", server.resolvedUrls?.local[0]);
	browser = await openChrome();
	page = await browser.open();
	await page.send("Page.navigate", { url: url.href }, Schema.Unknown);

	// Vite readies the inbox on the page's first load, which can take some seconds.
	for (let tries = 0; tries < 600; tries += 1) {
		if (await page.evaluate(`typeof window.dock === "function"`, Schema.Boolean)) {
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

it("the page draws every dock looked at here", async () => {
	expect(await tab().evaluate("window.docks", Schema.Array(Schema.String))).toEqual(DOCKS);
});

describe.each(Object.entries(WINDOWS))("on %s", (_, window) => {
	it.each(DOCKS)(
		"the dock of a %s holds each of its moves whole",
		{ timeout: 60_000 },
		async (name) => {
			await tab().send(
				"Emulation.setDeviceMetricsOverride",
				{ ...window, deviceScaleFactor: 2, mobile: false },
				Schema.Unknown,
			);
			const laid = await tab().evaluate(`window.dock(${JSON.stringify(name)})`, Laid);

			expect(laid.moves.length).toBeGreaterThan(1);
			expect(laid.moves.filter((move) => move.beyond > 0.5 || move.spilt > 0.5)).toEqual([]);
			expect(laid.outside).toEqual([]);
			expect(laid.over).toEqual([]);

			if (window.width >= ZOOMED) {
				expect(laid.sideways).toBe(0);
			}

			if (window.width >= UNZOOMED) {
				expect(laid.moves.filter((move) => move.lines !== 1)).toEqual([]);
			}
		},
	);
});

// What a yes waits for is said beside it, and gets longer while somebody's pointer is on its way there: "You can
// also show it as text" comes a moment after the rest.
describe("a yes that waits stands still as what is said beside it gets longer", () => {
	it.each([
		["floats at the window's foot", 800, false],
		["rests at the end of the ask, in a low window", 260, true],
	])("in a dock that %s", { timeout: 60_000 }, async (_, height, rests) => {
		await tab().send(
			"Emulation.setDeviceMetricsOverride",
			{ width: 1100, height, deviceScaleFactor: 2, mobile: false },
			Schema.Unknown,
		);
		const said = await tab().evaluate("window.beside()", Beside);

		// What is looked at is what it says: from less than the yes is high to well over it, and beside it.
		expect(said.map(({ level }) => level)).toEqual([true, true, true, true]);
		expect(said.map((each) => each.rests)).toEqual(said.map(() => rests));
		expect(said[0]?.lines).toBe(1);
		expect(said[1]?.lines).toBe(2);
		expect(said.at(-1)?.lines).toBeGreaterThan(3);
		expect(new Set(said.map(({ top }) => Math.round(top * 10) / 10)).size).toBe(1);
	});
});
