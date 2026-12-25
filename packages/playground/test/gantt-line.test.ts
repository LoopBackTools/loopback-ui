// @vitest-environment node
import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * Where the line that says why an edit of a gantt chart wasn't made stands, in a window that has the tools
 * beside the chart: over the chart, and on none of them. In Chrome, on the page `browser/gantt.tsx`.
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

const sized = (width: number, height: number) =>
	tab().send(
		"Emulation.setDeviceMetricsOverride",
		{ width, height, deviceScaleFactor: 1, mobile: false },
		Schema.Unknown,
	);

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
	await sized(1280, 800);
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

const RIGHT = { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 };

const SOURCE = [
	"gantt",
	"  dateFormat YYYY-MM-DD",
	"  section Server",
	"  First of all :a, 2026-12-01, 2d",
	"  Release :b, after a, 2d",
].join("\n");

const Box = Schema.Struct({
	left: Schema.Number,
	right: Schema.Number,
	top: Schema.Number,
	bottom: Schema.Number,
});

/** The line, the chart it is about and the tools beside that, each as it stands in the window. */
const Stands = Schema.Struct({ says: Schema.String, line: Box, chart: Box, tools: Box });

const STANDS = `(() => {
	const boxOf = (element) => {
		const { left, right, top, bottom } = element.getBoundingClientRect();
		return { left, right, top, bottom };
	};
	const line = document.querySelector('[role=status][aria-label="Chart edits"]');
	return {
		says: line.classList.contains("sr-only") ? "" : line.textContent,
		line: boxOf(line),
		chart: boxOf(document.querySelector("[role=figure]")),
		tools: boxOf(document.querySelector('[role=toolbar][aria-label="Diagram tools"]')),
	};
})()`;

it.each([
	["a phone's", 360, 700],
	["a wide", 1280, 800],
])(
	"stands over the chart and on none of the tools, in %s window",
	async (_which, width, height) => {
		await sized(width, height);
		await tab().evaluate(`window.gantt(${JSON.stringify(SOURCE)})`, Schema.Boolean);
		await tab().evaluate(
			`document.querySelector('[data-task][aria-label^="Release,"]').focus()`,
			Schema.Unknown,
		);
		await tab().send("Input.dispatchKeyEvent", { type: "keyDown", ...RIGHT }, Schema.Unknown);
		await tab().send("Input.dispatchKeyEvent", { type: "keyUp", ...RIGHT }, Schema.Unknown);

		let now = await tab().evaluate(STANDS, Stands);

		for (let tries = 0; tries < 100 && now.says === ""; tries += 1) {
			await pause(50);
			now = await tab().evaluate(STANDS, Stands);
		}

		const { says, line, chart, tools } = now;
		expect(says).toContain("Starts after First of all");
		expect(line.right).toBeLessThanOrEqual(tools.left);
		// Centred over the room the chart has, which the chart is centred in too.
		expect(Math.abs((line.left + line.right) / 2 - (chart.left + chart.right) / 2)).toBeLessThan(2);
	},
	60_000,
);
