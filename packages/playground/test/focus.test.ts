import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Clip, Tab } from "../../inbox/test/chrome.ts";

/**
 * Whoever moves through the app by keyboard sees where they are: each control of the playground, with
 * the focus on it, changes by 3:1 or more along every side of it (WCAG 2.4.13). That is measured from
 * pictures of the control with the focus and without, as a ring can be there and not be seen: in the
 * colour of what it is drawn on, under a picture, or cut off by what holds the control.
 *
 * Left out, by kind:
 * - what is written in, a field or a text box: its caret shows the place;
 * - in the light theme, what stands on a diagram's canvas, drawn in the dark theme's colours alone, but
 *   for Save in the editor of a box, which brings its own colours and is measured by itself;
 * - a box or an arrow outside the free part of its canvas, under the tools or the dock or beyond the
 *   edge: its ring is there, out of sight with it. A canvas that brings what has the focus into view
 *   takes this line out.
 *
 * What the dock covers is brought out from under it and measured. How many that were, and how many a
 * canvas hid, is printed by page.
 *
 * A control that isn't there is not measured and would be missed by nobody. So a page is looked at once
 * nothing on it is loading, its diagrams are counted (`DRAWINGS`), and what it has in a wide window is
 * held against what it has in a narrow one: what one of them lacks has its reason in `ALONE`.
 */

/** How far round a control its picture goes, and how deep into it a ring may be, in CSS pixels. */
const AROUND = 6;
const WITHIN = 8;

/** How many pixels a CSS pixel is drawn with, so a ring's edge falls on one. */
const SCALE = 2;

/** How much of each side has to change: a pill's and a circle's sides bend away from their box. */
const ENOUGH = 0.6;

const SCREENS = {
	desk: { width: 1280, height: 900 },
	phone: { width: 390, height: 844 },
	// As wide as the desk, and so tall that the dock covers nothing of a diagram.
	tall: { width: 1280, height: 1600 },
	// A laptop's window at 200%.
	zoomed: { width: 640, height: 450 },
} as const;

type Screen = keyof typeof SCREENS;

type Theme = "dark" | "light";

/** The pages beside the asks. A phone shows the list, and the workspace's tile over it, on the first alone. */
const LIST = "/w/playground";
const PAGES = [LIST, "/w/playground/settings", "/account", "/w/sharing/groups"];

/** A box of a diagram, called as a screen reader calls it: Enter opens its editor. */
const BOX = "webhooks, Worker, 2 arrows out, 1 in";

/** What says of itself nowhere that it opens something, by the names pressed on the way there. */
const BEHIND = [["Workspace: Bison Labs", "New workspace"], [BOX]] as const;

/** How many diagrams an ask draws. One that is missing here, or that draws another number, is red. */
const DRAWINGS = {
	"d-architecture": 1,
	"d-architecture-2": 1,
	"d-branches": 1,
	"d-outcomes": 1,
	"d-queue-limit": 1,
	"d-release": 1,
	"d-rollout": 1,
	"d-sequence": 1,
	"x-diagram": 2,
};

/**
 * What a page has in a wide window or a narrow one alone, and why. Beside these, a wide window has the
 * list next to every page and the first ask next to the list, which are pages of their own in a narrow
 * one. A reason nothing needs any more is red as well.
 */
const ALONE: ReadonlyArray<{
	readonly on: "wide" | "narrow";
	readonly pages: RegExp;
	readonly called: RegExp;
	readonly why: string;
}> = [
	{
		on: "wide",
		pages: /./,
		called: /^(button (Collapse|Expand)|separator Resize) the inbox list$/,
		why: "the list has a width of its own only beside a page",
	},
	{
		on: "narrow",
		pages: /./,
		called: /^button Inbox$/,
		why: "the way back to the list, which isn't beside the page",
	},
	{
		on: "wide",
		pages: /\/asks\/[rx]-/,
		called: /^(button (Side|Inline)|separator Resize the comments|tab Open( \d+)?)$/,
		why: "comments have a column only where there is room beside what they are on",
	},
	{
		on: "wide",
		pages: /\/asks\/r-console/,
		called: /^button (Reply|Resolve|Resolved by .*)$/,
		why: "a comment in that column, which a narrow window opens as a sheet",
	},
	{
		on: "narrow",
		pages: /\/asks\/(r-console|d-architecture-2)/,
		called: /^button \d+ comments?$/,
		why: "opens that sheet",
	},
	{
		on: "wide",
		pages: /\/asks\/d-/,
		called: /^button (Fold|Comment on the (summary|diagram))$/,
		why: "the card over a diagram is folded in a narrow window",
	},
	{
		on: "wide",
		pages: /\/asks\/d-architecture-2/,
		called: /^button (Reply|Resolve|\d+ edits|Comment on the agent's answer)$/,
		why: "the thread in that card",
	},
	{ on: "narrow", pages: /\/asks\/d-/, called: /^button Unfold$/, why: "unfolds that card" },
	{
		on: "wide",
		pages: /\/asks\/d-branches/,
		called: /^button (Approve|Request changes|Ask back|Dismiss)$/,
		why: "a diagram drawn from its source alone opens with it, which hides a narrow window's dock",
	},
];

let server: Awaited<ReturnType<typeof createViteServer>> | undefined;
let browser: Browser | undefined;
let page: Tab | undefined;
let origin: string | undefined;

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
	origin = server.resolvedUrls?.local[0];
	browser = await openChrome();
	page = await browser.open();
	// A page behind another draws no focus: this one is drawn as the one in front.
	await page.send("Emulation.setFocusEmulationEnabled", { enabled: true }, Schema.Unknown);
	// Vite readies the playground on its first load, which can take some seconds.
	await open("/w/playground", "dark");
}, 180_000);

afterAll(async () => {
	await browser?.close();
	await server?.close();
});

const size = (screen: Screen) =>
	tab().send(
		"Emulation.setDeviceMetricsOverride",
		{ ...SCREENS[screen], deviceScaleFactor: SCALE, mobile: false },
		Schema.Unknown,
	);

/** What a page says and names its controls, or nothing while something on it is still loading. */
const CONTROLS = `document.querySelector("[data-loading]") !== null ? "" : [...document.querySelectorAll("a, button, [aria-label]")]
	.map((control) => control.getAttribute("aria-label") ?? control.textContent)
	.join("|")`;

/**
 * What a turn of the wheel says to a page. For a second and a half after it opens, an ask is held at its
 * latest message while its pictures load (`settle`), until its person moves on it, by a key too. The focus
 * put on a control by script is no such move, and the page would take the control out of the window again.
 */
const MOVED_ON = `document.querySelector("article")?.dispatchEvent(new WheelEvent("wheel", { bubbles: true })) ?? true`;

/**
 * Opens a page of the playground and waits for its controls: the same ones twice over, with nothing on
 * the page still loading. A run's first diagram comes seconds after the rest of its page.
 *
 * Whoever else is in a drawing's room comes in, and edits it, a moment after the drawing is there
 * (`ROOM_ADMITS`). A longer timer the page itself sets then is over only after that one, however busy
 * it is, so what they changed is on the page before its controls are read.
 */
const open = async (path: string, theme: Theme) => {
	const url = new URL(path, origin);
	url.searchParams.set("mode", theme);
	await tab().send("Page.navigate", { url: url.href }, Schema.Unknown);
	let last = "";
	let isRoomIn = false;

	for (let tries = 0; tries < 400; tries += 1) {
		await pause(150);
		const now = await tab().evaluate(CONTROLS, Schema.String);

		if (now !== "" && now === last) {
			if (isRoomIn) {
				await tab().evaluate(MOVED_ON, Schema.Boolean);
				await tab().evaluate(
					`import("/test/browser/controls.ts").then(() => true)`,
					Schema.Boolean,
				);

				return;
			}

			await tab().evaluate(
				"new Promise((over) => setTimeout(() => over(true), 200))",
				Schema.Boolean,
			);
			isRoomIn = true;
		}

		last = now;
	}

	throw new Error(`${path} never loaded.`);
};

const Found = Schema.Array(
	Schema.Struct({
		key: Schema.String,
		words: Schema.String,
		called: Schema.String,
		drawn: Schema.Boolean,
	}),
);

const Place = Schema.Struct({
	x: Schema.Number,
	y: Schema.Number,
	width: Schema.Number,
	height: Schema.Number,
});

const Control = Schema.Struct({
	...Place.fields,
	unboxed: Schema.Boolean,
	beyond: Schema.Boolean,
	brought: Schema.Boolean,
	boxes: Schema.Array(Place),
});

const Picture = Schema.Struct({ data: Schema.String });

const picture = async (clip: Clip) =>
	(await tab().send("Page.captureScreenshot", { format: "png", clip }, Picture)).data;

/** Where what has the focus stands now. */
const PLACE = `(({ x, y, width, height }) => ({ x, y, width, height }))(document.activeElement.getBoundingClientRect())`;

/**
 * How much of the control with the focus shows it, from 0 to 1: of the box that shows it least. Nothing
 * where it had left its place by the time of the first picture.
 */
const shown = async (control: typeof Control.Type, screen: Screen) => {
	const x = Math.max(0, control.x - AROUND);
	const y = Math.max(0, control.y - AROUND);
	const width = Math.min(SCREENS[screen].width, control.x + control.width + AROUND) - x;
	const height = Math.min(SCREENS[screen].height, control.y + control.height + AROUND) - y;

	if (width <= 0 || height <= 0 || control.boxes.length === 0) {
		return 0;
	}

	const clip = { x, y, width, height, scale: 1 };
	const withIt = await picture(clip);
	const now = await tab().evaluate(PLACE, Place);

	if (
		now.x !== control.x ||
		now.y !== control.y ||
		now.width !== control.width ||
		now.height !== control.height
	) {
		return undefined;
	}

	await tab().evaluate("focusOff()", Schema.Boolean);
	const without = await picture(clip);

	let least = 1;

	for (const box of control.boxes) {
		const taken = {
			x: box.x - x,
			y: box.y - y,
			width: box.width,
			height: box.height,
			unboxed: control.unboxed,
			around: AROUND,
			within: WITHIN,
			scale: SCALE,
		};

		least = Math.min(
			least,
			await tab().evaluate(
				`changed(...${JSON.stringify([without, withIt, taken])})`,
				Schema.Number,
			),
		);
	}

	return least;
};

/** How often a control is measured anew where the page moves it meanwhile. */
const MOVES = 10;

const stands = ({ boxes, height, width, x, y }: typeof Control.Type) =>
	JSON.stringify([x, y, width, height, boxes]);

/**
 * Gives the nth control the focus, and says how much of it shows that. A page may still move it once it
 * stands: a chart is drawn anew at the size there is for it, a moment after its first drawing, and takes
 * the table beside it along. The pictures are then of a place it has left. So it gets the focus once more
 * after them, and what they show counts only where it stands as it did, seen or not.
 */
const focusOn = async (nth: number, screen: Screen) => {
	const take = () => tab().evaluate(`focusOn(${nth})`, Schema.NullOr(Control));
	let wasBrought = false;

	for (let tries = 0; tries < MOVES; tries += 1) {
		const control = await take();

		if (control === null) {
			return null;
		}

		wasBrought ||= control.brought;

		if (control.beyond) {
			return { isBeyond: true, wasBrought, part: 0 };
		}

		const part = await shown(control, screen);
		const again = await take();
		await tab().evaluate("focusOff()", Schema.Boolean);

		// Null is one that goes as it loses the focus: it was there for the first picture.
		if (part !== undefined && (again === null || stands(again) === stands(control))) {
			return { isBeyond: false, wasBrought, part };
		}
	}

	throw new Error("A control that the page goes on moving.");
};

/** Every ask the playground's list links to, so one added there is measured too. */
const asks = async () => {
	await open("/w/playground", "dark");

	return tab().evaluate(
		`[...new Set([...document.querySelectorAll("a[href*='/asks/']")].map((a) => a.getAttribute("href")))]`,
		Schema.Array(Schema.String),
	);
};

type Names = ReadonlySet<string>;

const namesOf = (found: typeof Found.Type): Names => new Set(found.map(({ called }) => called));

/** What each page has on a screen, by name. */
const namesOn = async (screen: Screen, paths: ReadonlyArray<string>) => {
	await size(screen);
	const names = new Map<string, Names>();

	for (const path of paths) {
		await open(path, "dark");
		names.set(path, namesOf(await tab().evaluate("controls()", Found)));
	}

	return names;
};

/** What a page has in one width alone without a reason, and the reasons nothing needed. */
const compared = (
	paths: ReadonlyArray<string>,
	wide: ReadonlyMap<string, Names>,
	narrow: ReadonlyMap<string, Names>,
) => {
	const first = paths.find((path) => path.includes("/asks/")) ?? LIST;
	const needed = new Set<string>();
	const alone: Array<string> = [];

	for (const path of paths) {
		const inWide = wide.get(path) ?? new Set();
		const inNarrow = narrow.get(path) ?? new Set();
		const beside = narrow.get(path === LIST ? first : LIST) ?? new Set();

		const lacking = {
			wide: [...inWide].filter((name) => !inNarrow.has(name) && !beside.has(name)),
			narrow: [...inNarrow].filter((name) => !inWide.has(name)),
		};

		for (const on of ["wide", "narrow"] as const) {
			for (const name of lacking[on]) {
				const reason = ALONE.find(
					(each) => each.on === on && each.pages.test(path) && each.called.test(name),
				);

				if (reason === undefined) {
					alone.push(`${path}: ${name}, in the ${on} window alone`);
				} else {
					needed.add(reason.why);
				}
			}
		}
	}

	return { alone, unneeded: ALONE.filter(({ why }) => !needed.has(why)) };
};

describe("the keyboard's focus, on every control of the playground", { timeout: 600_000 }, () => {
	it.each([
		["desk", "dark"],
		["desk", "light"],
		["phone", "dark"],
		["zoomed", "dark"],
	] as const)("is seen on the %s, in the %s theme", async (screen, theme) => {
		await size(screen);
		const met = new Set<string>();
		const pressed = new Set<string>();
		const unseen: Array<string> = [];
		/** How many controls were out of sight with the focus on them, by page: under the dock, or off a canvas. */
		const hidden = new Map<string, number>();
		const names = new Map<string, Names>();
		const drawings: Record<string, number> = {};

		const measure = async (found: typeof Found.Type, where: string) => {
			for (const [nth, { key, words, drawn }] of found.entries()) {
				if (met.has(key) || (theme === "light" && drawn)) {
					continue;
				}

				met.add(key);
				const control = await focusOn(nth, screen);

				if (control === null) {
					unseen.push(`${where}: ${words}, doesn't keep the focus`);
					continue;
				}

				if (control.isBeyond || control.wasBrought) {
					hidden.set(where, (hidden.get(where) ?? 0) + 1);
				}

				if (!control.isBeyond && control.part < ENOUGH) {
					unseen.push(`${where}: ${words}, ${Math.round(control.part * 100)}%`);
				}
			}
		};

		const paths = [...PAGES, ...(await asks())];

		for (const path of paths) {
			await open(path, theme);
			const drawn = await tab().evaluate("drawings()", Schema.Number);

			if (drawn > 0) {
				drawings[/[^/?]+(?=\?|$)/.exec(path)?.[0] ?? path] = drawn;
			}

			const onPage = await tab().evaluate("controls()", Found);
			names.set(path, namesOf(onPage));
			await measure(onPage, path);
			const openers = await tab().evaluate("openers()", Schema.Array(Schema.String));

			const ways: Array<ReadonlyArray<string>> = openers.map((opener) => [opener]);

			for (const way of BEHIND) {
				if (await tab().evaluate(`has(${JSON.stringify(way[0])})`, Schema.Boolean)) {
					ways.push(way);
				}
			}

			// A menu or a dialog is measured once, on the first page that has it, opened afresh.
			for (const way of ways) {
				const name = way.join(", ");

				if (pressed.has(name)) {
					continue;
				}

				pressed.add(name);
				await open(path, theme);
				await tab().evaluate("controls()", Found);
				const found = await tab().evaluate(`opened(${JSON.stringify(way)})`, Found);
				const where = `${path}, ${name}`;

				if (found.length === 0) {
					unseen.push(`${where}: opened nothing`);
				}

				await measure(found, where);
			}
		}

		process.stdout.write(
			`Out of sight with the focus, ${screen}, ${theme}: ${JSON.stringify(Object.fromEntries(hidden))}\n`,
		);

		const others = await namesOn(screen === "desk" ? "phone" : "desk", paths);

		expect(drawings).toEqual(DRAWINGS);
		expect(
			screen === "desk" ? compared(paths, names, others) : compared(paths, others, names),
		).toEqual({ alone: [], unneeded: [] });
		// Many more than one page's, so pages that didn't load aren't taken for ones with nothing wrong.
		expect(met.size).toBeGreaterThan(100);
		// A way in whose name has changed is found nowhere, and what's behind it isn't measured.
		expect(BEHIND.filter((way) => !pressed.has(way.join(", ")))).toEqual([]);
		expect(unseen).toEqual([]);
	});

	// A scroll bar takes room on Windows, on Linux, and on a Mac with a mouse: the page is given one that does,
	// so that this looks at it on every machine. A diagram's tools scroll in a low window, in two columns that
	// just fill their box: beside a bar the right-hand one would be cut.
	it.each([
		["phone", "d-architecture"],
		["zoomed", "d-architecture"],
		["zoomed", "d-sequence"],
	] as const)(
		"is seen on a diagram's tools where a scroll bar takes room, %s, %s",
		async (screen, ask) => {
			await size(screen);
			await open(`/w/playground/asks/${ask}?owner=person-1`, "dark");

			const [tools, beyond, bar] = await tab().evaluate(
				`(async () => {
				document.head.append(Object.assign(document.createElement("style"), { textContent: "::-webkit-scrollbar { width: 15px; height: 15px; }" }));
				await new Promise((over) => setTimeout(over, 300));
				const rail = document.querySelector('[aria-label="Diagram tools"]');
				const other = document.createElement("div");
				other.style.cssText = "position: fixed; width: 100px; height: 100px; overflow: scroll";
				document.body.append(other);
				const bar = other.offsetWidth - other.clientWidth;
				other.remove();
				return [[...rail.querySelectorAll("button")].map((each) => \`button \${each.getAttribute("aria-label")}\`), rail.scrollHeight - rail.clientHeight, bar];
			})()`,
				Schema.Tuple([Schema.Array(Schema.String), Schema.Number, Schema.Number]),
			);

			expect(bar).toBe(15);
			expect(beyond).toBeGreaterThan(0);
			expect(tools.length).toBeGreaterThan(10);
			const found = await tab().evaluate("controls()", Found);
			const unseen: Array<string> = [];

			for (const tool of tools) {
				const nth = found.findIndex(({ called }) => called === tool);
				const part = (await focusOn(nth, screen))?.part ?? 0;

				if (part < ENOUGH) {
					unseen.push(`${tool}, ${Math.round(part * 100)}%`);
				}
			}

			expect(unseen).toEqual([]);
		},
	);

	// It stands on a dark card in both themes, and in a sheet of the theme's own colour on a phone: a
	// ring in the theme's colour is lost on one of them.
	it.each([
		["tall", "dark"],
		["tall", "light"],
		["phone", "dark"],
		["phone", "light"],
	] as const)("is seen on Save in a box's editor, %s, in the %s theme", async (screen, theme) => {
		await size(screen);
		await open("/w/playground/asks/d-architecture?owner=person-1", theme);
		await tab().evaluate("controls()", Found);
		const found = await tab().evaluate(`opened(${JSON.stringify([BOX])})`, Found);
		const save = found.findIndex(({ words }) => words === 'button "Save"');
		const control = await focusOn(save, screen);

		expect(control).toMatchObject({ isBeyond: false });
		expect(control?.part).toBeGreaterThanOrEqual(ENOUGH);
	});

	// The page is laid out anew meanwhile, as one with a chart is, and takes the control along.
	it.each([
		["as it was measured, its ring is found at its new place", "focusOn", true],
		["as it was measured, one without a ring is missed there", "focusOn", false],
		["as the focus goes, one without a ring is missed", "focusOff", false],
		["never, one without a ring is missed", null, false],
	] as const)("is looked for where the page moves a control %s", async (_, during, hasRing) => {
		await size("desk");
		await open("/w/playground/asks/q-postgres?owner=person-1", "light");
		const found = await tab().evaluate("controls()", Found);
		const nth = found.findIndex(({ words }) => words === 'button "Snooze"');

		if (!hasRing) {
			await tab().evaluate(
				`(document.head.append(Object.assign(document.createElement("style"), { textContent: "*, *:focus-visible { outline: none !important; box-shadow: none !important; border-color: gray !important; }" })), true)`,
				Schema.Boolean,
			);
		}

		if (during !== null) {
			await tab().evaluate(
				`((name, first) => {
					window[name] = async (nth) => {
						const answer = await first(nth);
						document.querySelector("article").style.paddingTop = "120px";
						window[name] = first;
						return answer;
					};
					return true;
				})("${during}", window.${during})`,
				Schema.Boolean,
			);
		}

		const control = await focusOn(nth, "desk");

		expect(control).toMatchObject({ isBeyond: false });
		expect((control?.part ?? 0) >= ENOUGH, String(control?.part)).toBe(hasRing);
	});
});
