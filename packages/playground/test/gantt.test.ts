// @vitest-environment node
import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from "vitest";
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

		const now = await chartOnce(({ focused }) => focused === "Contract, 5 to 6 December, 2 days");
		expect(now.tasks).toEqual(["Contract :2026-12-05, 2d", ...THREE.slice(1)]);
		expect(now.focused).toBe("Contract, 5 to 6 December, 2 days");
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
		expect(now.focused).toBe("Words, 7 to 8 December, 2 days");
	}, 60_000);

	it("moves the same row up each time, and keeps the focus on it", async () => {
		await open(THREE, "Release");
		await press(UP);
		await pause(between);
		await press(UP);

		const now = await chartOnce(({ tasks }) => tasks[0]?.startsWith("Release") === true);
		expect(now.tasks).toEqual([THREE[2], THREE[0], THREE[1]]);
		await pause(1200);
		expect((await chart()).focused).toBe("Release, 5 to 6 December, 2 days");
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

/**
 * The chart, the line that says why an edit wasn't made, and whether that lies on a task's name that
 * scrolls with the days, as it does where the window is too narrow to keep the names at its left.
 */
const REFUSED = `(() => {
	const line = document.querySelector('[role=status][aria-label="Chart edits"]');
	const { left, right, top, bottom } = line.getBoundingClientRect();
	const range = document.createRange();

	const words = document.createTreeWalker(document.querySelector("[role=figure]"), NodeFilter.SHOW_TEXT);
	let lies = false;

	while (words.nextNode() !== null) {
		const { parentElement } = words.currentNode;

		if (parentElement.closest("[data-task]") !== null && parentElement.closest(".sticky") === null) {
			range.selectNodeContents(words.currentNode);

			lies ||= [...range.getClientRects()].some(
				(each) => each.left < right && each.right > left && each.top < bottom && each.bottom > top,
			);
		}
	}

	return {
		tasks: document.querySelectorAll("[data-task]").length,
		words: line.textContent,
		shows: right - left > 10,
		lies,
	};
})()`;

const Refused = Schema.Struct({
	tasks: Schema.Number,
	words: Schema.String,
	shows: Schema.Boolean,
	lies: Schema.Boolean,
});

/** Scrolls the chart back to its first days, and with them to the names, as somebody does who looks for one. */
const TO_NAMES = `(() => {
	for (let around = document.querySelector("[data-task]"); around !== null; around = around.parentElement) {
		around.scrollLeft = 0;
	}
})()`;

/** How many tasks of a chart too high for its room are whole in it. */
const FIT = `(() => {
	const { bottom } = document.querySelector("[role=figure]").getBoundingClientRect();

	return [...document.querySelectorAll("[data-task]")].filter(
		(task) => task.getBoundingClientRect().bottom < bottom,
	).length;
})()`;

/** Scrolls the chart until the task's line is `under` the axis by so much: what covers its tools then. */
const covered = (under: number, choose: boolean) =>
	tab().evaluate(
		`(async () => {
			const row = document.querySelector('[data-task][aria-label^="Step 12,"]');
			const chart = row.closest('[role="figure"]');
			const axis = chart.querySelector(".sticky");
			const drawn = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
			chart.scrollTop += row.getBoundingClientRect().top - axis.getBoundingClientRect().bottom - ${under};
			await drawn();
			if (${choose}) {
				row.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
				await drawn();
			}
			const buttons = [...row.querySelectorAll('[role="toolbar"] button')];
			return {
				under: Math.round(row.getBoundingClientRect().top - axis.getBoundingClientRect().bottom),
				tools: buttons.length,
				covered: buttons.filter((button) => {
					const { left, right, top, bottom } = button.getBoundingClientRect();
					return [top + 2, bottom - 2].some(
						(y) => !button.contains(document.elementFromPoint((left + right) / 2, y)),
					);
				}).length,
			};
		})()`,
		Schema.Struct({ under: Schema.Number, tools: Schema.Number, covered: Schema.Number }),
	);

/** A task `under` the axis by so much, with all of its tools to be pressed. */
const clear = (under: number) => ({ under, tools: 4, covered: 0 });

it.each([
	["chosen under the axis", 0],
	["chosen in the middle, and then scrolled there", 200],
])("keeps a task's tools clear of the axis: %s", async (_when, first) => {
	await open(MANY, "Step 12");
	expect(await covered(first, true)).toEqual(clear(first));
	expect(await covered(0, false)).toEqual(clear(0));
	expect(await covered(120, false)).toEqual(clear(120));
});

it("keeps the chart under the line that says why an edit wasn't made, and the yes goes once that has", async () => {
	onTestFinished(async () => {
		await sized(1280, 800);
	});

	const first = "First of all :first, 2026-12-01, 1d";
	const rest = Array.from({ length: 39 }, (_, at) => `Another step ${at + 1} :after first, 1d`);
	await sized(300, 700);
	await open([first, ...rest], "Another step 1");
	await pause(500);
	// As high as its room, so that no scrolling takes the last names out from under the line.
	const tasks = await tab().evaluate(FIT, Schema.Number);
	expect(tasks).toBeGreaterThan(1);
	expect(tasks).toBeLessThan(40);

	await open([first, ...rest].slice(0, tasks), "Another step 1");
	await press(RIGHT);
	let now = await tab().evaluate(REFUSED, Refused);

	// The tools leave so narrow a chart no room for the names beside the task that has the focus.
	for (let tries = 0; tries < 100 && !(now.shows && now.lies); tries += 1) {
		await tab().evaluate(TO_NAMES, Schema.Unknown);
		await pause(20);
		now = await tab().evaluate(REFUSED, Refused);
	}

	const words = "Starts after First of all";
	expect(now).toMatchObject({ tasks, shows: true, lies: true });
	expect(now.words).toContain(words);

	await pause(1500);
	expect(await tab().evaluate(REFUSED, Refused)).toMatchObject({ tasks, shows: true });

	await pause(6000);
	now = await tab().evaluate(REFUSED, Refused);
	expect(now).toMatchObject({ tasks, shows: false });
	// A screen reader still finds what it said.
	expect(now.words).toContain(words);

	await tab().evaluate(`document.querySelector("[data-yes]").click()`, Schema.Unknown);
	await pause(1200);
	expect(await tab().evaluate("window.sent()", Schema.Array(Schema.String))).toEqual(["approved"]);
}, 90_000);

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
