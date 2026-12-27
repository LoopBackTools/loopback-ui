import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * Somebody zooms in to see what they are writing, or turns their phone, and writes on: the field is the
 * same one, with its words, the cursor where it was and undo as it was, and it is on screen. A page zoomed
 * goes through the same windows as one that is drawn smaller, and passes the width at which the inbox is
 * laid out as a phone's.
 *
 * In Chrome, as jsdom lays nothing out and has no undo.
 */

/** A window of 1280 by 800, zoomed in and back out again. */
const ZOOMED = [
	["125%", 1024, 640],
	["150%", 853, 533],
	["200%", 640, 400],
	["300%", 427, 267],
	["400%", 320, 200],
	["200% again", 640, 400],
	["100% again", 1280, 800],
] as const;

/** A phone lying on its side is wide enough for the list beside an ask. */
const TURNED = [
	["upright", 390, 844],
	["on its side again", 844, 390],
] as const;

const TURNED_DOWN = [
	["on its side", 844, 390],
	["upright again", 390, 844],
] as const;

interface Way {
	readonly from: readonly [width: number, height: number];
	readonly steps: ReadonlyArray<readonly [step: string, width: number, height: number]>;
}

const WAYS = {
	"zoomed in and out": { from: [1280, 800], steps: ZOOMED },
	"on a phone turned upright and back": { from: [844, 390], steps: TURNED },
	"on a phone turned on its side and back": { from: [390, 844], steps: TURNED_DOWN },
} satisfies Record<string, Way>;

/** Where a window begins wide enough for what a phone held upright doesn't have. */
const FROM_WIDE = [
	"zoomed in and out",
	"on a phone turned upright and back",
] as const satisfies ReadonlyArray<keyof typeof WAYS>;

const ask = (id: string) => `/w/playground/asks/${id}?owner=person-1`;

const WORDS = "half written";

/** Where something is written: its page, what is pressed on the way there, and the field's name. */
const WRITTEN: ReadonlyArray<{
	readonly what: string;
	readonly path: string;
	readonly press?: ReadonlyArray<string>;
	/** Where on the drawing a new box is put. */
	readonly at?: readonly [number, number];
	readonly field: string;
	readonly on?: ReadonlyArray<keyof typeof WAYS>;
}> = [
	{ what: "a reply", path: ask("q-postgres"), field: "Your answer" },
	{
		what: "a reply to the ask that opened by itself",
		path: "/w/playground",
		field: "Your answer",
		on: FROM_WIDE,
	},
	{ what: "a reason for a permission", path: ask("q-deploy-staging"), field: "Reason" },
	{ what: "a reply to a review", path: ask("r-webhooks"), field: "Comment on the review" },
	{ what: "a reply to a plan", path: ask("x-table"), field: "Comment on the plan" },
	{
		what: "a comment on a line, in the column",
		path: ask("r-webhooks"),
		press: ["Side", "Added line 17"],
		field: "Comment",
		on: FROM_WIDE,
	},
	{
		what: "a comment on a line, under it",
		path: ask("r-webhooks"),
		press: ["Inline", "Added line 17"],
		field: "Comment",
		on: FROM_WIDE,
	},
	{
		what: "a reply to a comment, in the column",
		path: ask("r-console"),
		press: ["Side", "Reply"],
		field: "Reply",
		on: FROM_WIDE,
	},
	{
		what: "a reply to a comment, under what it is on",
		path: ask("r-console"),
		press: ["Inline", "Reply"],
		field: "Reply",
		on: FROM_WIDE,
	},
	{
		what: "a comment on a line, from upright",
		path: ask("r-webhooks"),
		press: ["Added line 17"],
		field: "Comment",
		on: ["on a phone turned on its side and back"],
	},
	{
		what: "a comment on a diagram",
		path: ask("d-architecture"),
		press: ["Comment on the diagram"],
		field: "Comment",
		on: FROM_WIDE,
	},
	{
		what: "a new box's name",
		path: ask("d-architecture"),
		press: ["Add a box"],
		at: [640, 437],
		field: "Name",
		// On its side a phone has no room there to press.
		on: ["zoomed in and out"],
	},
	{ what: "a diagram's source", path: ask("d-branches"), field: "Mermaid source" },
	{ what: "a search", path: "/w/playground", press: ["Search"], field: "Search" },
	{
		what: "a search beside an open ask",
		path: ask("q-postgres"),
		press: ["Search"],
		field: "Search",
		on: FROM_WIDE,
	},
	{ what: "the account's name", path: "/account", field: "Name" },
	{ what: "a workspace's name", path: "/w/playground/settings", field: "Name" },
	{
		what: "a new group's name",
		path: "/w/sharing/groups",
		press: ["New group"],
		field: "Group name",
	},
];

const Look = Schema.Struct({
	/** Whether the focus is in the very field it was in. */
	same: Schema.Boolean,
	words: Schema.String,
	cursor: Schema.Number,
	/** Whether the field is what is drawn where it stands, inside the window. */
	shown: Schema.Boolean,
});

/** The page's own helpers: `named` finds what a screen reader calls by a name; `fieldNamed`, the field among those; `look`, as `Look` says. */
const HELPERS = `(() => {
	const nameOf = (element) => (element.getAttribute("aria-label") ?? element.labels?.[0]?.innerText ?? element.innerText).replace(/\\s+/g, " ").trim();
	const wordsOf = (element) => String(element.value ?? element.innerText);
	window.named = (name) => [...document.querySelectorAll("a, button, input, textarea, [contenteditable=true]")]
		.filter((element) => element.getClientRects().length > 0)
		.find((element) => nameOf(element) === name);
	window.fieldNamed = (name) => [...document.querySelectorAll("input, textarea, [contenteditable=true]")]
		.filter((element) => element.getClientRects().length > 0)
		.find((element) => nameOf(element) === name);
	window.look = () => {
		const field = document.activeElement;
		// The line the cursor is on, where the page can say, or else all of the field.
		const line = field.isContentEditable ? getSelection().getRangeAt(0).getBoundingClientRect() : null;
		const { left, right, top, bottom } = line !== null && line.height > 0 ? line : field.getBoundingClientRect();
		const at = document.elementFromPoint(Math.min(left + 20, (left + right) / 2), Math.min(top + 14, (top + bottom) / 2));
		return {
			same: field === window.field,
			words: wordsOf(field),
			cursor: field.selectionStart ?? getSelection().anchorOffset,
			shown: at !== null && field.contains(at),
		};
	};
	return true;
})()`;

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

/** Undo, by the keys of this computer: a diagram's source reads the keys itself. */
const UNDO = {
	code: "KeyZ",
	windowsVirtualKeyCode: 90,
	modifiers: process.platform === "darwin" ? 4 : 2,
};

interface Held {
	readonly code?: string;
	readonly windowsVirtualKeyCode?: number;
	readonly modifiers?: number;
	readonly text?: string;
}

const key = async (name: string, command: string, held: Held = {}) => {
	const pressed = { key: name, ...held };
	await tab().send(
		"Input.dispatchKeyEvent",
		{ type: "keyDown", ...pressed, commands: command === "" ? [] : [command] },
		Schema.Unknown,
	);
	await tab().send("Input.dispatchKeyEvent", { type: "keyUp", ...pressed }, Schema.Unknown);
};

/** Enter, which presses a button in focus. */
const ENTER = { code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };

/** A mouse that goes down on one place and is let go on another. */
const drag = async (from: readonly [number, number], to: readonly [number, number]) => {
	for (const [type, [x, y]] of [
		["mousePressed", from],
		["mouseMoved", to],
		["mouseReleased", to],
	] as const) {
		await tab().send(
			"Input.dispatchMouseEvent",
			{ type, x, y, button: "left", clickCount: 1 },
			Schema.Unknown,
		);
	}
};

const clickAt = async (x: number, y: number) => {
	await drag([x, y], [x, y]);
};

const open = async (path: string) => {
	await tab().send(
		"Page.navigate",
		{ url: new URL(path, server?.resolvedUrls?.local[0]).href },
		Schema.Unknown,
	);
	await until(
		`document.querySelector("main") !== null && document.querySelector("[data-loading]") === null`,
	);
	await tab().evaluate(HELPERS, Schema.Boolean);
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

describe.each<[string, Way]>(Object.entries(WAYS))("%s", (way, { from, steps }) => {
	it.each(WRITTEN.filter(({ on }) => on === undefined || on.some((each) => each === way)))(
		"$what is written on",
		{ timeout: 90_000 },
		async ({ path, press = [], at, field }) => {
			await size(...from);
			// Nothing is left of what the case before wrote.
			await tab().evaluate("(localStorage.clear(), true)", Schema.Boolean);
			await open(path);

			for (const name of press) {
				await until(
					`named(${JSON.stringify(name)}) ?? [...document.querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === ${JSON.stringify(name)})`,
				);
				await tab().evaluate(
					`((button) => (button.focus(), button.click(), true))(named(${JSON.stringify(name)}) ?? [...document.querySelectorAll("button")].find((each) => each.getAttribute("aria-label") === ${JSON.stringify(name)}))`,
					Schema.Boolean,
				);
				await pause(200);
			}

			if (at !== undefined) {
				await clickAt(...at);
			}

			await until(`fieldNamed(${JSON.stringify(field)})`);
			await tab().evaluate(
				`((field) => (field.focus(), window.field = field, true))(fieldNamed(${JSON.stringify(field)}))`,
				Schema.Boolean,
			);
			const before = await tab().evaluate("look()", Look);
			await tab().send("Input.insertText", { text: WORDS }, Schema.Unknown);
			await key("ArrowLeft", "moveLeft");
			await key("ArrowLeft", "moveLeft");
			const written = await tab().evaluate("look()", Look);

			const seen: Record<string, typeof Look.Type> = {};

			for (const [step, width, height] of steps) {
				await size(width, height);
				seen[step] = await tab().evaluate("look()", Look);
			}

			expect(written.words).toContain(WORDS);
			expect(seen).toEqual(
				Object.fromEntries(steps.map(([step]) => [step, { ...written, same: true, shown: true }])),
			);

			await key("z", "undo", UNDO);
			expect((await tab().evaluate("look()", Look)).words).toBe(before.words);
		},
	);
});

const pressed = async (name: string) => {
	await until(`named(${JSON.stringify(name)})`);
	await tab().evaluate(
		`((button) => (button.focus(), button.click(), true))(named(${JSON.stringify(name)}))`,
		Schema.Boolean,
	);
	await pause(300);
};

/** The column of comments, where it is drawn: its box, and whether what is behind it is out of reach. */
const COLUMN = `(() => {
	const column = document.querySelector("[data-comments] aside");
	return column === null ? null : {
		width: column.getBoundingClientRect().width,
		over: document.querySelector("main [inert]") !== null,
	};
})()`;

const Column = Schema.NullOr(Schema.Struct({ width: Schema.Number, over: Schema.Boolean }));

describe("the column of comments, zoomed in while one is written", () => {
	it("is over the ask, and closes onto the dock", { timeout: 90_000 }, async () => {
		await size(1280, 800);
		await tab().evaluate("(localStorage.clear(), true)", Schema.Boolean);
		await open(ask("r-console"));
		await pressed("Side");
		await pressed("Reply");
		await size(640, 400);
		expect(await tab().evaluate(COLUMN, Column)).toEqual({ width: 640, over: true });

		await pressed("Close the comments");
		expect(await tab().evaluate(COLUMN, Column)).toBeNull();
		expect(
			await tab().evaluate(
				`document.activeElement.closest("[data-dock]") !== null`,
				Schema.Boolean,
			),
		).toBe(true);
	});

	it(
		"isn't, in a wide window, once the only comment is cancelled",
		{ timeout: 90_000 },
		async () => {
			await size(1280, 800);
			await tab().evaluate("(localStorage.clear(), true)", Schema.Boolean);
			await open(ask("q-postgres"));
			await tab().evaluate(
				`((button) => (button.focus(), button.click(), true))([...document.querySelectorAll("button")].find((each) => each.innerText === "Comment on the context"))`,
				Schema.Boolean,
			);
			// A question's comments are under what they are on until somebody chooses the column.
			await until(`document.querySelector("[data-note]")`);
			await pressed("Side");
			await until(`document.querySelector("[data-comments] [data-note]")`);
			await pressed("Cancel");
			expect(await tab().evaluate(COLUMN, Column)).toBeNull();
		},
	);
});

describe("a search beside an open ask, zoomed in", () => {
	it("gives way to the ask as its result is pressed", { timeout: 90_000 }, async () => {
		const main = `getComputedStyle(document.querySelector("main")).display !== "none"`;

		await size(1280, 800);
		await open(ask("q-postgres"));
		await pressed("Search");
		await tab().send("Input.insertText", { text: "Postgres" }, Schema.Unknown);
		await until(`document.querySelector('[aria-label="Results"] a[href*="q-postgres"]')`);
		await size(640, 400);
		expect(await tab().evaluate(main, Schema.Boolean)).toBe(false);

		await tab().evaluate(
			`(document.querySelector('[aria-label="Results"] a[href*="q-postgres"]').click(), true)`,
			Schema.Boolean,
		);
		await until(main);
	});
});

/** What is open over the ask: its role, whether the focus is in it, and whether that is on screen. */
const OPEN = `(() => {
	const open = [...document.querySelectorAll('[role="menu"], [role="dialog"]')].at(-1);
	const at = document.activeElement;
	const { left, right, top, bottom } = at.getBoundingClientRect();
	const there = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
	return {
		role: open?.getAttribute("role") ?? null,
		same: open !== undefined && open === (window.opened ??= open),
		on: at.innerText.split("\\n")[0],
		shown: there !== null && at.contains(there),
	};
})()`;

const Open = Schema.Struct({
	role: Schema.NullOr(Schema.String),
	same: Schema.Boolean,
	on: Schema.String,
	shown: Schema.Boolean,
});

describe.each<[string, Way, string]>([
	["a menu", WAYS["zoomed in and out"], "menu"],
	["a phone's sheet", { from: [640, 400], steps: [["100%", 1280, 800], ...ZOOMED] }, "dialog"],
])("%s", (_, { from, steps }, role) => {
	it.each(["Snooze", "Share"])("%s stays open, where it was", { timeout: 90_000 }, async (name) => {
		await size(...from);
		await tab().evaluate("(localStorage.clear(), true)", Schema.Boolean);
		await open(ask("q-postgres"));
		await until(`named(${JSON.stringify(name)})`);
		await tab().evaluate(`(named(${JSON.stringify(name)}).focus(), true)`, Schema.Boolean);
		await key("Enter", "", ENTER);
		await until(`document.querySelector('[role="menu"], [role="dialog"]')`);
		await pause(300);
		await key("ArrowDown", "", { code: "ArrowDown", windowsVirtualKeyCode: 40 });
		await pause(100);
		const was = await tab().evaluate(OPEN, Open);
		expect(was.role).toBe(role);

		const seen: Record<string, typeof Open.Type> = {};

		for (const [step, width, height] of steps) {
			await size(width, height);
			seen[step] = await tab().evaluate(OPEN, Open);
		}

		expect(seen).toEqual(
			Object.fromEntries(steps.map(([step]) => [step, { ...was, same: true, shown: true }])),
		);

		// Closed, in the other layout than it was opened in, it leaves the focus on its button.
		await size(role === "menu" ? 640 : 1280, role === "menu" ? 400 : 800);
		await key("Escape", "", { code: "Escape", windowsVirtualKeyCode: 27 });
		await until(`document.querySelector('[role="menu"], [role="dialog"]') === null`);
		await until(`document.activeElement === named(${JSON.stringify(name)})`);
	});
});

describe("the bar's button in focus", () => {
	it("keeps the focus as the window becomes a phone's, and back", { timeout: 90_000 }, async () => {
		await size(1280, 800);
		await open(ask("q-postgres"));
		await until(`named("Share")`);
		await tab().evaluate(`(named("Share").focus(), true)`, Schema.Boolean);

		for (const [width, height] of [
			[640, 400],
			[1280, 800],
		] as const) {
			await size(width, height);
			expect(
				await tab().evaluate(`document.activeElement === named("Share")`, Schema.Boolean),
			).toBe(true);
		}
	});
});

describe("a press on the button of an open menu, dragged off it", () => {
	it.each(["Snooze", "Share"])(
		"leaves %s to be opened by the next key",
		{ timeout: 90_000 },
		async (name) => {
			await size(1280, 800);
			await open(ask("q-postgres"));
			await pressed(name);
			await until(`document.querySelector('[role="menu"], [role="dialog"]')`);
			await size(640, 400);

			const [x = 0, y = 0] = await tab().evaluate(
				`(({ left, right, top, bottom }) => [(left + right) / 2, (top + bottom) / 2])(named(${JSON.stringify(name)}).getBoundingClientRect())`,
				Schema.Array(Schema.Number),
			);

			await drag([x, y], [200, 300]);
			await until(`document.querySelector('[role="menu"], [role="dialog"]') === null`);
			await tab().evaluate(`(named(${JSON.stringify(name)}).focus(), true)`, Schema.Boolean);
			await key("Enter", "", ENTER);
			await pause(500);
			expect((await tab().evaluate(OPEN, Open)).role).not.toBeNull();
		},
	);
});

/** Puts words of the agent's where `at` says, as when it sends more while somebody writes. */
const arrive = async (at: string) => {
	await tab().evaluate(
		`((made) => (made.id = "arrived", made.textContent = "And push it to production.", ${at}, true))(document.createElement("p"))`,
		Schema.Boolean,
	);
	await pause(1500);
};

const approve = async () => {
	await tab().evaluate(
		`([...document.querySelectorAll("[data-dock] button")].find((each) => each.innerText.trim().startsWith("Approve")).click(), true)`,
		Schema.Boolean,
	);
	await pause(800);
};

/**
 * Whether the review still waits for its answer, as Loopback holds it. What the dock says of a yes that
 * hasn't gone changes as soon as the words it went to have been read.
 */
const WAITS = `(() => {
	let waits = false;
	loopbackPlayground.change("r-webhooks", (ask) => ((waits = ask.status !== "closed"), ask));
	return waits;
})()`;

/** Goes through all of the ask as somebody reads it, so that a yes to it would go. */
const readThrough = async () => {
	for (let isMore = true; isMore;) {
		await pause(800);
		isMore = await tab().evaluate(
			`((main) => { const was = main.scrollTop; main.scrollBy(0, main.clientHeight / 3); return main.scrollTop > was; })(document.querySelector("main"))`,
			Schema.Boolean,
		);
	}
};

describe.each([
	["200%", 640, 400],
	["400%", 320, 200],
] as const)("words that come behind the column of comments, at %s", (_, width, height) => {
	it.each([true, false])("hold the yes back: %s", { timeout: 170_000 }, async (comes) => {
		await size(1280, 800);
		await tab().evaluate("(localStorage.clear(), true)", Schema.Boolean);
		await open(ask("r-webhooks"));
		await pressed("Side");
		// In a window this narrow the page itself is what scrolls.
		await size(640, 800);
		await readThrough();
		await size(1280, 800);
		await pressed("Added line 17");
		await size(width, height);
		expect((await tab().evaluate(COLUMN, Column))?.over).toBe(true);

		if (comes) {
			const behind = `[...document.querySelectorAll("main article p")].find((each) => each.getBoundingClientRect().bottom > innerHeight / 2)`;
			await arrive(`(${behind} ?? document.querySelector("main article p")).after(made)`);
			await tab().evaluate(
				`(document.querySelector("#arrived").scrollIntoView({ block: "center" }), true)`,
				Schema.Boolean,
			);
			await pause(1500);
		}

		await pressed("Close the comments");
		await approve();
		expect(await tab().evaluate(WAITS, Schema.Boolean)).toBe(comes);
	});
});

describe("a search zoomed in and out", () => {
	it.each([
		["an ask that opened by itself and was gone into", "/w/playground", "Your answer"],
		["a workspace's settings", "/w/playground/settings", undefined],
		["the account", "/account", undefined],
	])("beside %s keeps its field", { timeout: 90_000 }, async (_, path, before) => {
		await size(1280, 800);
		await open(path);

		if (before !== undefined) {
			await until(`fieldNamed(${JSON.stringify(before)})`);
			await tab().evaluate(`(fieldNamed(${JSON.stringify(before)}).focus(), true)`, Schema.Boolean);
		}

		await pressed("Search");
		await tab().evaluate("(window.field = document.activeElement, true)", Schema.Boolean);
		await tab().send("Input.insertText", { text: WORDS }, Schema.Unknown);
		const written = await tab().evaluate("look()", Look);
		expect(written.words).toBe(WORDS);

		for (const [step, width, height] of ZOOMED) {
			await size(width, height);
			expect({ step, ...(await tab().evaluate("look()", Look)) }).toEqual({ step, ...written });
		}
	});
});

/** Where the cursor's line stands in a field of eight short lines, `line` counted from 0. */
const lineShown = (line: number) => `((field) => {
	const look = getComputedStyle(field);
	const top = field.getBoundingClientRect().top + parseFloat(look.paddingTop) + parseFloat(look.borderTopWidth) - field.scrollTop + ${line} * parseFloat(look.lineHeight);
	const { left } = field.getBoundingClientRect();
	const isThere = (y) => field === document.elementFromPoint(left + 20, y);
	return isThere(top + 2) && isThere(top + parseFloat(look.lineHeight) - 2);
})(document.activeElement)`;

describe("eight lines written, zoomed in and out, and written on", () => {
	it.each([
		["a reply", ask("q-postgres"), [], "Your answer"],
		["a reason", ask("q-deploy-staging"), [], "Reason"],
		["a comment on a line", ask("r-webhooks"), ["Side", "Added line 17"], "Comment"],
		["a comment on a diagram", ask("d-architecture"), ["Comment on the diagram"], "Comment"],
	] as const)(
		"%s keeps the cursor's line on screen",
		{ timeout: 90_000 },
		async (_, path, press, field) => {
			for (const line of [7, 0, 4]) {
				await size(1280, 800);
				await tab().evaluate("(localStorage.clear(), true)", Schema.Boolean);
				await open(path);

				for (const name of press) {
					await pressed(name);
				}

				await until(`fieldNamed(${JSON.stringify(field)})`);
				await tab().evaluate(
					`(fieldNamed(${JSON.stringify(field)}).focus(), true)`,
					Schema.Boolean,
				);
				await tab().send(
					"Input.insertText",
					{ text: [1, 2, 3, 4, 5, 6, 7, 8].map((each) => `line ${each}`).join("\n") },
					Schema.Unknown,
				);
				await tab().evaluate(
					`((field) => (field.setSelectionRange(${line * 7 + 3}, ${line * 7 + 3}), true))(document.activeElement)`,
					Schema.Boolean,
				);

				for (const [step, width, height] of ZOOMED) {
					await size(width, height);
					const shown = await tab().evaluate(lineShown(line), Schema.Boolean);
					// The field is measured anew with each key, and grows with what is written.
					await tab().send("Input.insertText", { text: "x" }, Schema.Unknown);
					await pause(200);
					const written = await tab().evaluate(lineShown(line), Schema.Boolean);
					expect({ line, step, shown, written }).toEqual({
						line,
						step,
						shown: true,
						written: true,
					});
				}
			}
		},
	);
});

/**
 * Lays words into what `selector` finds, wholly under where `lid` is, and says what kept them from it:
 * nothing, or what lay on top at each place that was tried. Where a lid opens hangs on how wide the
 * letters are, so part of it can lie under the dock, the card or an axis: a place under the lid alone is
 * looked for all over it.
 */
const wordsUnder = (selector: string, lid: string) => `(() => {
	const over = document.querySelector(${JSON.stringify(lid)});
	const words = document.createElement("p");
	words.textContent = "Drop it.";
	words.style.cssText = "position:absolute;top:0;left:0;font-size:16px;line-height:20px;white-space:nowrap";
	document.querySelector(${JSON.stringify(selector)}).prepend(words);
	const at = words.getBoundingClientRect();
	const { top, bottom, left, right } = over.getBoundingClientRect();
	const kept = new Set();
	for (let y = top + 2; y + at.height <= bottom - 2; y += 6) {
		for (let x = left + 2; x + at.width <= right - 2; x += 6) {
			words.style.transform = \`translate(\${x - at.left}px, \${y - at.top}px)\`;
			const now = words.getBoundingClientRect();
			const points = [[now.left, now.top], [now.right, now.top], [now.left, now.bottom], [now.right, now.bottom], [(now.left + now.right) / 2, (now.top + now.bottom) / 2]];
			const found = points.map(([across, down]) => document.elementFromPoint(across, down)).filter((each) => each === null || !over.contains(each));
			if (found.length === 0) return [];
			for (const each of found) kept.add(each === null ? "past the window" : each.tagName.toLowerCase() + " " + (each.getAttribute("class") ?? "").slice(0, 60) + " " + each.textContent.trim().slice(0, 30));
		}
	}
	words.remove();
	return [\`no place in \${Math.round(right - left)} by \${Math.round(bottom - top)} at \${Math.round(left)}, \${Math.round(top)}\`, ...kept];
})()`;

const Kept = Schema.Array(Schema.String);

/** What the dock says of a yes that waits, as not all of the ask has been in sight. */
const HOLDS =
	/Not sent.*(Here's what you hadn't seen|words in the diagram are covered|can't be shown here)/s;

/** The dock's buttons on screen whose words begin with one of `names`. */
const dockButtons = (names: string) =>
	`[...document.querySelectorAll("[data-dock] button, .surface-dock button")].filter((each) => each.getClientRects().length > 0 && /^(${names})/.test(each.innerText.trim()))`;

/** Where the dock says that a yes hasn't gone. */
const SAYS_NOT = `[...document.querySelectorAll("[data-dock] *, .surface-dock *")].filter((each) => each.textContent.includes("Not sent"))`;

const Pressed = Schema.Struct({
	/** Whether there was an Approve to press. */
	yes: Schema.Boolean,
	/** What the dock says anew of that very press: the same words may stand there from the one before. */
	says: Schema.String,
});

/**
 * Presses Approve itself, and says whether the yes went: the page goes on to the next ask then. What is
 * over the words is taken away first, by `close`, and Approve pressed as soon as that has gone: words
 * that lie open for long enough have been seen.
 */
const yesGoes = async (
	path: string,
	lid?: { readonly is: string; readonly close: () => Promise<void> },
) => {
	const isOver = lid === undefined ? "false" : isThere(lid.is);
	await tab().evaluate(
		`(window.pressed = (async () => {
			const later = (time) => new Promise((done) => setTimeout(done, time));
			while (${isOver}) await later(10);
			const before = new Set(${SAYS_NOT});
			const [yes] = ${dockButtons("Approve")};
			yes?.click();
			await later(0);
			return { yes: yes !== undefined, says: ${SAYS_NOT}.findLast((each) => !before.has(each))?.textContent ?? "" };
		})(), true)`,
		Schema.Boolean,
	);
	await lid?.close();
	const { yes, says } = await tab().evaluate("window.pressed", Pressed);
	expect(yes, "an Approve to press").toBe(true);

	const went = `!${JSON.stringify(path)}.startsWith(location.pathname + "?")`;

	if (says !== "") {
		expect(says).toMatch(HOLDS);
		// Nor does it go a little later.
		await pause(900);

		return await tab().evaluate(went, Schema.Boolean);
	}

	for (let looks = 0; looks < 100; looks += 1) {
		if (await tab().evaluate(went, Schema.Boolean)) {
			return true;
		}

		await pause(100);
	}

	throw new Error("The yes neither went nor was held back.");
};

/**
 * Presses what leads on through an ask, and says whether anything did. In a wide window that is Approve,
 * for as long as the dock says that there is more. A busy page may say so for a while after all of it has
 * been seen, and Approve would send the yes then. So the press begins, the page looks again, as it does
 * every tenth of a second, and only if there is still more does the press end in a click: what was seen
 * after a press began never lets that press send the yes.
 */
const LEADS_ON = `(async () => {
	const isMore = () => document.querySelector("main").innerText.includes("There's more");
	const [onward] = ${dockButtons("Next part|Back to Approve")};
	const [yes] = ${dockButtons("Approve")};
	if (onward !== undefined) return (onward.click(), true);
	if (yes === undefined || !isMore()) return false;
	const point = (type) => yes.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, pointerType: "mouse" }));
	point("pointerdown");
	await new Promise((done) => setTimeout(done, 250));
	const goes = yes.isConnected && isMore();
	point(goes ? "pointerup" : "pointercancel");
	if (goes) yes.click();
	return goes;
})()`;

/**
 * Reads all of a diagram's ask on a wide window: for as long as its dock says that there is more, or
 * leads on to the next part or back to the yes.
 */
const readAllOf = async (path: string) => {
	await size(1280, 800);
	// Nothing is left of what the case before wrote.
	await tab().evaluate("(localStorage.clear(), true)", Schema.Boolean);
	await open(path);
	await pause(1500);

	for (let presses = 0, looks = 0; presses < 30; presses += 1) {
		const isRead = !(await tab().evaluate(LEADS_ON, Schema.Boolean));

		looks = isRead ? looks + 1 : 0;

		// The dock leads back to the yes only some time after all of it has been seen.
		if (looks === 3) {
			return;
		}

		await pause(900);
		expect(
			await tab().evaluate(
				`${JSON.stringify(path)}.startsWith(location.pathname + "?")`,
				Schema.Boolean,
			),
		).toBe(true);
	}

	throw new Error("There was always more.");
};

const cancel = async () => {
	await tab().evaluate(
		`([...document.querySelectorAll("[data-canvas-editor] button")].find((each) => each.innerText.trim() === "Cancel").click(), true)`,
		Schema.Boolean,
	);
};

const escape = () => key("Escape", "", { code: "Escape", windowsVirtualKeyCode: 27 });

const isThere = (selector: string) =>
	`document.querySelector(${JSON.stringify(selector)}) !== null`;

describe.each([
	["100%", 1280, 800],
	["200%", 640, 400],
	["400%", 320, 200],
] as const)("words that come under a box's editor, at %s", (_, width, height) => {
	const path = ask("d-architecture");

	it.each([
		["on the card", "main article", true],
		["on the drawing", "[data-staged]", true],
		["nowhere", null, false],
	] as const)("hold the yes back: %s", { timeout: 120_000 }, async (_where, selector, holds) => {
		await readAllOf(path);
		await tab().evaluate(
			`([...document.querySelectorAll(".react-flow__node")].find((each) => each.innerText.includes("DEAD_LETTERS")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true)`,
			Schema.Boolean,
		);
		await until(`document.querySelector("[data-canvas-editor]")`);
		await size(width, height);

		if (selector !== null) {
			expect(await tab().evaluate(wordsUnder(selector, "[data-canvas-editor]"), Kept)).toEqual([]);
		}

		await pause(1500);
		expect(await yesGoes(path, { is: "[data-canvas-editor]", close: cancel })).toBe(!holds);
	});
});

describe.each([
	[
		"a flowchart",
		ask("d-architecture"),
		["Stripe", "RETRIES", "DEAD_LETTERS", "retrier"],
		"[data-canvas-editor]",
	],
	[
		"a sequence",
		ask("d-sequence"),
		["POST /webhook", "200", "send event"],
		'[data-staged] [role="group"]:has(> input)',
	],
	[
		"a Gantt chart",
		ask("d-rollout"),
		["Alert on-call", "On for everyone", "DEAD_LETTERS bucket"],
		"[data-task] div:has(> input)",
	],
] as const)("in %s, what is selected and edited", (_, path, parts, editor) => {
	const tools = '[data-staged] [role="toolbar"]';

	it.each([
		["words come under its tools", tools, true],
		["words come under its editor", editor, true],
		["nothing comes", null, false],
	] as const)(
		"%s: the yes is held back, or goes",
		{ timeout: 90_000 },
		async (_what, lid, holds) => {
			await readAllOf(path);

			// Whichever of them the card, the dock and the tools leave free where the drawing stands now.
			const at = await tab().evaluate(
				`${JSON.stringify(parts)}.flatMap((words) => [...document.querySelectorAll("[data-staged] *")].filter((each) => each.childElementCount === 0 && each.textContent.trim() === words)).map((each) => [each, each.getBoundingClientRect()]).map(([each, { left, right, top, bottom }]) => [each, (left + right) / 2, (top + bottom) / 2]).filter(([each, x, y]) => each === document.elementFromPoint(x, y)).map(([, x, y]) => [x, y])`,
				Schema.Array(Schema.Array(Schema.Number)),
			);

			expect(at.length).toBeGreaterThan(0);
			const kept: Array<ReadonlyArray<string>> = [];

			// The first of them whose tools, or editor, have a place for the words under them.
			for (const [x = 0, y = 0] of at) {
				await clickAt(x, y);
				await until(isThere(tools));

				if (lid !== tools) {
					await tab().evaluate(
						`(document.querySelector(${JSON.stringify(`${tools} button`)}).click(), true)`,
						Schema.Boolean,
					);
					await until(isThere(editor));
				}

				kept.push(lid === null ? [] : await tab().evaluate(wordsUnder("[data-staged]", lid), Kept));

				if (kept.at(-1)?.length === 0) {
					break;
				}

				// Nothing of this one is left for the next: its editor closes first, then its tools.
				for (const each of [editor, tools]) {
					if (await tab().evaluate(isThere(each), Schema.Boolean)) {
						await escape();
						await until(`!(${isThere(each)})`);
					}
				}
			}

			expect(kept.at(-1), JSON.stringify(kept)).toEqual([]);

			await pause(1500);

			expect(await yesGoes(path, lid === tools ? undefined : { is: editor, close: escape })).toBe(
				!holds,
			);
		},
	);
});

/** What has the focus, and whether it is hidden: under the dock or the bar, or past the window's edge. */
const FOCUSED = `(() => {
	const focused = document.activeElement;
	if (focused === null || focused === document.body) return { name: "", place: "none", hidden: false };
	const place = focused.closest("[data-dock]") !== null ? "dock" : focused.closest("article") !== null ? "ask" : "around";
	const { left, right, top, bottom, height } = focused.getBoundingClientRect();
	const x = Math.max(1, Math.min(innerWidth - 1, (left + right) / 2));
	const dock = Math.min(innerHeight, document.querySelector("[data-dock]")?.getBoundingClientRect().top ?? innerHeight);
	const bar = document.querySelector("[data-phone-bar]")?.getBoundingClientRect().bottom ?? 0;
	// One taller than what is free shows its beginning.
	const ends = height > dock - bar - 24 ? [top + 2] : [top + 2, bottom - 2];
	const isClear = (y) => {
		const over = document.elementFromPoint(x, y);
		return over !== null && over.closest("[data-dock], [data-phone-bar]") === null;
	};
	return { name: (focused.getAttribute("aria-label") ?? focused.innerText ?? "").trim().slice(0, 40), place, hidden: place === "ask" && !ends.every(isClear) };
})()`;

const Focused = Schema.Struct({
	name: Schema.String,
	place: Schema.String,
	hidden: Schema.Boolean,
});

describe.each([
	["on a wide window", 1280, 800],
	["on a phone", 390, 844],
	["at 200%", 640, 400],
	["at 400%", 320, 200],
] as const)("the keyboard through a long ask, %s", (_, width, height) => {
	it.each([
		["a plan", ask("x-table")],
		["comments", ask("r-console")],
	] as const)(
		"never goes under the dock or the bar: %s",
		{ timeout: 90_000 },
		async (_what, path) => {
			await size(width, height);
			await open(path);
			await pause(800);
			await tab().evaluate(
				`((first) => (first.setAttribute("tabindex", "-1"), first.focus(), true))(document.querySelector("article"))`,
				Schema.Boolean,
			);

			const walk = async (modifiers: number) => {
				const gone: Array<string> = [];
				let steps = 0;

				for (; steps < 120; steps += 1) {
					await key("Tab", "", { code: "Tab", windowsVirtualKeyCode: 9, modifiers });
					await pause(40);
					const at = await tab().evaluate(FOCUSED, Focused);

					if (at.place !== "ask") {
						break;
					}

					if (at.hidden) {
						gone.push(at.name);
					}
				}

				return { gone, steps };
			};

			const down = await walk(0);
			const up = await walk(8);
			expect({ down: down.gone, up: up.gone }).toEqual({ down: [], up: [] });
			expect(down.steps).toBeGreaterThan(3);
			expect(up.steps).toBeGreaterThan(3);
		},
	);
});

/** How far the page has gone, and whether the line of the cursor, `line` counted from 0, is free. */
const written = (line: number) => `(() => {
	const field = document.activeElement;
	let page = 0;
	for (let around = field.parentElement; around !== null; around = around.parentElement) page += around.scrollTop;
	return { page: Math.round(page), shown: ${lineShown(line)} };
})()`;

const Written = Schema.Struct({ page: Schema.Number, shown: Schema.Boolean });

describe.each([
	["100%", 1280, 800],
	// Its menu keeps the release of the button to itself, as on a Mac.
	["100% after a right click", 1280, 800],
	["200%", 640, 400],
	["400%", 320, 200],
] as const)("a reply under the line it is on, growing at %s", (at, width, height) => {
	it("stays in sight at each line, and moves the page only then", { timeout: 90_000 }, async () => {
		await size(1280, 800);
		await tab().evaluate("(localStorage.clear(), true)", Schema.Boolean);
		await open(ask("r-console"));
		await pressed("Inline");
		await pressed("Reply");
		await until(`fieldNamed("Reply")`);
		await size(width, height);
		await tab().evaluate(`(fieldNamed("Reply").focus(), true)`, Schema.Boolean);
		await pause(300);

		if (at.endsWith("right click")) {
			const [x, y] = await tab().evaluate(
				`(({ left, top, height }) => [left + 30, top + height / 2])(document.activeElement.getBoundingClientRect())`,
				Schema.Tuple([Schema.Number, Schema.Number]),
			);

			await tab().send(
				"Input.dispatchMouseEvent",
				{ type: "mousePressed", x, y, button: "right", clickCount: 1 },
				Schema.Unknown,
			);
			await pause(200);
		}

		const seen: Array<boolean> = [];
		const went: Array<number> = [];

		for (let line = 0; line < 12; line += 1) {
			await tab().send(
				"Input.insertText",
				{ text: line === 0 ? "a" : "\n" + String(line) },
				Schema.Unknown,
			);
			await pause(120);
			const after = await tab().evaluate(written(line), Written);
			seen.push(after.shown);
			went.push(after.page);
		}

		const { page: stood } = await tab().evaluate(written(11), Written);
		await tab().send("Input.insertText", { text: " more" }, Schema.Unknown);
		await key("ArrowUp", "moveUp");
		await pause(120);
		const { page: stands } = await tab().evaluate(written(10), Written);

		expect(seen).toEqual(Array.from({ length: 12 }, () => true));
		expect(stands).toBe(stood);
		// At most a line at a time, with what stays clear around it, once the field stands in sight.
		const steps = went.slice(1).map((place, before) => place - (went[before] ?? 0));
		expect(Math.max(...steps)).toBeLessThanOrEqual(40);
		expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
	});
});

describe("a page left where the person was reading", () => {
	it(
		"stays there as its heading, or a field with its cursor, gets the focus back",
		{ timeout: 60_000 },
		async () => {
			await size(1280, 800);
			await open(ask("r-console"));
			await pressed("Inline");
			await pressed("Reply");
			await until(`fieldNamed("Reply")`);

			const places = await tab().evaluate(
				`(async () => {
					const field = fieldNamed("Reply");
					const heading = document.querySelector("article h1, article h2, article [role=heading]");
					const page = [...document.querySelectorAll("*")].filter((each) => each.contains(field) && each.scrollHeight > each.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(each).overflowY)).at(-1);
					const later = () => new Promise((resolve) => setTimeout(resolve, 200));
					document.activeElement.blur();
					page.scrollTop = page.scrollHeight;
					await later();
					const places = [page.scrollTop];
					heading.tabIndex = -1;
					heading.focus({ preventScroll: true });
					await later();
					places.push(page.scrollTop);
					field.focus({ preventScroll: true });
					await later();
					field.setSelectionRange(0, 0);
					await later();
					places.push(page.scrollTop);
					const isAway = (each) => each.getBoundingClientRect().bottom < 0;
					return { places, away: isAway(field) && isAway(heading) };
				})()`,
				Schema.Struct({ places: Schema.Array(Schema.Number), away: Schema.Boolean }),
			);

			expect(places.away).toBe(true);
			expect(new Set(places.places).size).toBe(1);
		},
	);
});

/** The answer that says yes, which a press may find out of reach once the dock has said something above it. */
const YES_BUTTON = `[...document.querySelectorAll(".surface-dock button")].find((each) => each.getClientRects().length > 0 && /^(Approve|Done)/.test(each.innerText.trim()))`;

/**
 * What the person has before them once a yes waits: the line that says so, and a way on or to the yes. At 400%
 * the line would cover what it leads to, so there it stays in the dock (see the last tests here).
 */
const REACH = `(() => {
	const isIn = (element) => {
		if (element === undefined || element === null || element.getClientRects().length === 0) return false;
		const { left, right, top, bottom } = element.getBoundingClientRect();
		const over = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
		return top >= -1 && bottom <= innerHeight + 1 && over !== null && (element.contains(over) || over.contains(element));
	};
	// By itself at the window's foot, or in the dock.
	const line = document.querySelector("[data-said]") ?? [...document.querySelectorAll(".surface-dock *")].filter((each) => /Not sent/.test(each.textContent)).at(-1);
	const ways = [...document.querySelectorAll("[data-said] button")];
	return { line: isIn(line), way: isIn(${YES_BUTTON}) || ways.some(isIn) };
})()`;

const Reach = Schema.Struct({ line: Schema.Boolean, way: Schema.Boolean });

describe.each([
	["in a window 480 high", 1280, 480],
	["at 200%", 640, 400],
] as const)("a yes that waits, pressed at the window's foot %s", (_, width, height) => {
	it.each([
		["a plan", ask("x-table")],
		["a diagram", ask("d-rollout")],
		["a review", ask("r-webhooks")],
	] as const)(
		"leaves the line that says so and the way on in sight: %s",
		{ timeout: 60_000 },
		async (_what, path) => {
			await size(width, height);
			await open(path);
			await until(YES_BUTTON);
			await pause(700);

			const at = await tab().evaluate(
				`(async () => {
					const yes = ${YES_BUTTON};
					yes.scrollIntoView({ block: "end", behavior: "instant" });
					await new Promise((resolve) => setTimeout(resolve, 100));
					const { left, right, top, bottom } = yes.getBoundingClientRect();
					return [(left + right) / 2, (top + bottom) / 2];
				})()`,
				Schema.Array(Schema.Number),
			);

			await clickAt(at[0] ?? 0, at[1] ?? 0);
			await pause(900);
			expect(await tab().evaluate(REACH, Reach)).toEqual({ line: true, way: true });
		},
	);
});

// A browser at 400% leaves a page this wide, and as high as its own bars leave of a laptop's screen.
// The review takes about 40 presses there, a few more or fewer by the letters. Where each press shows only one line more,
// it takes hundreds.
describe.each([
	["320 by 200", 200],
	["320 by 170", 170],
] as const)("a request opened at 400%, %s", (_, height) => {
	it.each([
		["a flowchart", ask("d-architecture")],
		["a sequence", ask("d-sequence")],
		["a Gantt chart", ask("d-rollout")],
		["a review", ask("r-webhooks")],
	] as const)(
		"is read and approved with the dock's button alone: %s",
		{ timeout: 120_000 },
		async (_what, path) => {
			await size(320, height);
			await tab().evaluate("(localStorage.clear(), true)", Schema.Boolean);
			await open(path);
			await pause(1500);

			const went = `!${JSON.stringify(path)}.startsWith(location.pathname + "?")`;
			const said: Array<string> = [];

			for (let presses = 1; presses <= 60; presses += 1) {
				expect(
					await tab().evaluate(
						`((button) => (button?.click(), button !== undefined))(${dockButtons("Next part|Back to Approve")}[0] ?? ${dockButtons("Approve")}[0])`,
						Schema.Boolean,
					),
					"a button to press",
				).toBe(true);
				await pause(1200);

				if (await tab().evaluate(went, Schema.Boolean)) {
					return;
				}

				said.push(await tab().evaluate(`${SAYS_NOT}.at(-1)?.textContent ?? ""`, Schema.String));
				expect(said.at(-1)).not.toContain("can't be shown");
			}

			throw new Error(`Not approved in 60 presses: ${JSON.stringify(said)}`);
		},
	);
});
