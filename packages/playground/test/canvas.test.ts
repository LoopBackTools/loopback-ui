// @vitest-environment node
import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * A diagram with a whole file for a label, or a size no one gave, is drawn like any other, and the page
 * goes on answering while it is. In Chrome, as jsdom lays nothing out, on
 * the page `browser/canvas.tsx`: the canvas itself, as an ask shows it.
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
	await page.send("Page.navigate", { url: `${origin}test/browser/canvas.html` }, Schema.Unknown);

	// Vite readies Mermaid, React and the styles for the page on its first load.
	for (let tries = 0; tries < 900; tries += 1) {
		if (await page.evaluate(`typeof window.canvas === "function"`, Schema.Boolean)) {
			// The first drawing loads what every later one has.
			await page.evaluate(
				`window.canvas("flowchart LR\\n  a --> b").then(() => true)`,
				Schema.Boolean,
			);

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

const Drew = Schema.Struct({
	stood: Schema.Number,
	parts: Schema.Array(
		Schema.Struct({
			id: Schema.String,
			x: Schema.Number,
			y: Schema.Number,
			width: Schema.Number,
			height: Schema.Number,
		}),
	),
});

const drawn = (source: string) => tab().evaluate(`window.canvas(${JSON.stringify(source)})`, Drew);

/** Two boxes joined, the first with `label`. */
const labelled = (label: string): string => `flowchart LR\n  a["${label}"] --> b[Two]\n`;

/** Two boxes joined, with `lines` in the layout block, and `more` joined to the first. */
const stored = (lines: ReadonlyArray<string>, more = 0): string =>
	[
		"---",
		"positions:",
		...lines.map((line) => `  ${line}`),
		"---",
		"flowchart LR",
		"  a[One] --> b[Two]",
		...Array.from({ length: more }, (_, index) => `  a --> n${index}`),
		"",
	].join("\n");

/** How long the page may stand still, on a busy machine. */
const STILL = 1500;

const DRAWING = { timeout: 60_000 };

describe("a diagram with a mistake in it, drawn in Chrome", DRAWING, () => {
	it.each([
		["20 KB of words", "word ".repeat(4000)],
		["200 KB of words", "word ".repeat(40_000)],
		["200 KB without a space", "x".repeat(200_000)],
	])("draws a label of %s without the page standing still", async (_, label) => {
		const { stood, parts } = await drawn(labelled(label.trim()));

		expect(parts.map(({ id }) => id)).toEqual(["box:a", "box:b"]);
		expect(stood).toBeLessThan(STILL);
	});

	it.each([
		["a size of nothing", ["a: [0, 0, 0, 0]"], 0],
		["a size with no end", [`a: [0, 0, ${"9".repeat(400)}, 64]`], 0],
		["a place past any screen", ["a: [9007199254740991, 0]", "b: [300, 0]"], 0],
		[
			"a size of a thousand million, 300 boxes to go beside it",
			["a: [0, 0, 1000000000, 1000000000]"],
			300,
		],
	])("draws a box stored with %s as one with none", async (_, lines, more) => {
		const { stood, parts } = await drawn(stored(lines, more));
		const box = parts.find(({ id }) => id === "box:a");
		const other = parts.find(({ id }) => id === "box:b");

		// 200 by 64, and 260 from the box it is joined to, at the zoom the diagram opens at.
		const zoom = (box?.height ?? 0) / 64;

		expect(parts).toHaveLength(more + 2);
		expect((box?.width ?? 0) / zoom).toBeCloseTo(200, 0);
		expect(Math.abs((other?.x ?? 0) - (box?.x ?? 0)) / zoom).toBeCloseTo(260, 0);
		expect(stood).toBeLessThan(STILL);
	});
});
