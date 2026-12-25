// @vitest-environment node
import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * A gantt task moved by its keys, one after the other: each goes to the task that has the focus, which
 * stays on it as the chart is drawn anew. In Chrome, with its own keys and its own focus, on the page
 * `browser/gantt.tsx`.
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

const Chart = Schema.Struct({
	tasks: Schema.Array(Schema.String),
	focused: Schema.String,
	inSight: Schema.Boolean,
});

const chart = () => tab().evaluate("window.chart()", Chart);

/** The chart, once it is as `wanted` says; as it is after five seconds where it never gets there. */
const chartOnce = async (wanted: (now: typeof Chart.Type) => boolean) => {
	let now = await chart();

	for (let tries = 0; tries < 100 && !wanted(now); tries += 1) {
		await pause(50);
		now = await chart();
	}

	return now;
};

const RIGHT = { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 };
const UP = { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38, modifiers: 1 };
const ENTER = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };

const press = async (key: typeof RIGHT | typeof UP | typeof ENTER) => {
	await tab().send("Input.dispatchKeyEvent", { type: "keyDown", ...key }, Schema.Unknown);
	await tab().send("Input.dispatchKeyEvent", { type: "keyUp", ...key }, Schema.Unknown);
};

/** Opens a review of a chart, the focus on the task named. */
const open = async (tasks: ReadonlyArray<string>, name: string) => {
	const source = ["gantt", "  dateFormat YYYY-MM-DD", "  section Server", ...tasks].join("\n");
	await tab().evaluate(`window.gantt(${JSON.stringify(source)})`, Schema.Boolean);
	await tab().evaluate(
		`document.querySelector('[data-task][aria-label^="${name},"]').focus()`,
		Schema.Unknown,
	);
};

const THREE = [
	"Contract :2026-12-01, 2d",
	"Server text :2026-12-03, 2d",
	"Release :2026-12-05, 2d",
];

/** Twenty-four tasks: more rows than the window has room for. */
const MANY = Array.from(
	{ length: 24 },
	(_, at) => `Step ${at + 1} :2026-12-${String(at + 1).padStart(2, "0")}, 1d`,
);

describe.each([
	["one right after the other", 0],
	["once the chart is drawn anew", 1200],
])("keys on a gantt task, %s", (_when, between) => {
	it("moves the same task by a day each time, and keeps the focus on it", async () => {
		await open(THREE, "Contract");

		for (let day = 0; day < 4; day += 1) {
			await press(RIGHT);
			await pause(between);
		}

		const now = await chartOnce(({ focused }) => focused === "Contract, 5 to 7 December, 2 days");
		expect(now.tasks).toEqual(["Contract :2026-12-05, 2d", ...THREE.slice(1)]);
		expect(now.focused).toBe("Contract, 5 to 7 December, 2 days");
	}, 60_000);

	it("goes on with a task whose name was changed", async () => {
		await open(THREE, "Server text");
		await press(ENTER);
		await tab().send("Input.insertText", { text: "Words" }, Schema.Unknown);
		await press(ENTER);
		await chartOnce(({ focused }) => focused.startsWith("Words,"));

		for (let day = 0; day < 4; day += 1) {
			await press(RIGHT);
			await pause(between);
		}

		const now = await chartOnce(({ focused }) => focused.startsWith("Words, 7 "));
		expect(now.tasks).toEqual([THREE[0], "Words :2026-12-07, 2d", THREE[2]]);
		expect(now.focused).toBe("Words, 7 to 9 December, 2 days");
	}, 60_000);

	it("moves the same row up each time, and keeps the focus on it", async () => {
		await open(THREE, "Release");
		await press(UP);
		await pause(between);
		await press(UP);

		const now = await chartOnce(({ tasks }) => tasks[0]?.startsWith("Release") === true);
		expect(now.tasks).toEqual([THREE[2], THREE[0], THREE[1]]);
		await pause(1200);
		expect((await chart()).focused).toBe("Release, 5 to 7 December, 2 days");
	}, 60_000);

	it("keeps a row it moves out of the window in sight, with the focus", async () => {
		await open(MANY, "Step 24");

		for (let row = 0; row < 23; row += 1) {
			await press(UP);
			await pause(between === 0 ? 0 : 250);
		}

		await chartOnce(({ tasks }) => tasks[0]?.startsWith("Step 24") === true);
		await pause(1200);
		const now = await chart();
		expect(now.tasks[0]).toBe(MANY[23]);
		expect(now.focused).toMatch(/^Step 24,/);
		expect(now.inSight).toBe(true);
	}, 60_000);
});

it("keeps a sequence diagram as it is drawn while a message's words are edited in it", async () => {
	const source = "sequenceDiagram\n  Webhooks->>Ledger: retried\n  Ledger-->>Webhooks: noted";
	await tab().evaluate(`window.gantt(${JSON.stringify(source)})`, Schema.Boolean);
	await tab().evaluate(`document.querySelector("[data-row][role=group]").focus()`, Schema.Unknown);
	await press(ENTER);
	await pause(1500);

	expect(
		await tab().evaluate(
			`[document.querySelectorAll("[data-row][role=group]").length, document.activeElement.nodeName].join(" ")`,
			Schema.String,
		),
	).toBe("2 INPUT");
}, 60_000);
