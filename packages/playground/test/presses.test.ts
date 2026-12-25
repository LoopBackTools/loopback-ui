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

/** The page's clock: `hold` stops it, `later` moves it on, and `go` has it run on from there. */
const CLOCK = `(() => {
	const real = performance.now.bind(performance);
	let held = null;
	let ahead = 0;
	performance.now = () => held ?? real() + ahead;
	window.clock = {
		hold: () => (held = performance.now(), true),
		later: (by) => (held += by, true),
		go: () => (ahead = held - real(), held = null, true),
	};
	return true;
})()`;

const later = (by: number) => tab().evaluate(`clock.later(${by})`, Schema.Boolean);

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
				page.scrollTo({ top, behavior: "instant" });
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
const newVersion = (id: string) =>
	tab().evaluate(
		`(loopbackPlayground.change(${JSON.stringify(id)}, (ask) => ({
			...ask,
			version: ask.version + 1,
			updatedAt: new Date().toISOString(),
			prompt: { ...ask.prompt, content: [{ type: "markdown", text: "Drop the table, and the backups with it." }] },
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

const key = async (name: "Enter" | "Tab", code: number) => {
	const pressed = { key: name, code: name, windowsVirtualKeyCode: code };

	await tab().send(
		"Input.dispatchKeyEvent",
		{ type: "keyDown", ...pressed, ...(name === "Enter" && { text: "\r" }) },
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

describe("the focus, as the agent's next version comes", () => {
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
