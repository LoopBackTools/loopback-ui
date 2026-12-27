import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * The app's own pages are read and pressed whole on a narrow phone, and on one that is zoomed to 200%:
 * nothing stands past the window's edge, and nothing is cut off without a mark that says so. Drawn in
 * Chrome, as jsdom lays nothing out, from the playground's own app.
 *
 * A page zoomed to 200% is half as wide in its own pixels, and so is laid out as in a window that is.
 */

const WINDOWS = {
	"the narrowest phone, 320 wide": { width: 320, height: 568 },
	"a phone at 200%": { width: 195, height: 422 },
} as const;

/** A page, by its address, by words that are on it once it's drawn, and by what is drawn after them. */
interface Page {
	readonly path: string;
	readonly words: string;
	readonly last?: string;
}

const PAGES = {
	"the list": { path: "/w/playground", words: "Needs you" },
	"a workspace's settings": { path: "/w/playground/settings", words: "Members" },
	"the account page": { path: "/account", words: "Passkeys" },
	"the groups": { path: "/w/sharing/groups", words: "Backend" },
	"a question": {
		path: "/w/playground/asks/q-postgres?owner=person-1",
		words: "Which Postgres host",
	},
	"a permission": {
		path: "/w/playground/asks/q-deploy-staging?owner=person-1",
		words: "wrangler deploy --env staging",
	},
	"a review": {
		path: "/w/playground/asks/r-webhooks?owner=person-1",
		words: "Retry failed webhooks with backoff",
	},
	"a plan": { path: "/w/playground/asks/x-table?owner=person-1", words: "control planes" },
	"a diagram": {
		path: "/w/playground/asks/d-architecture?owner=person-1",
		words: "proposed architecture",
		last: ".loopback-canvas .react-flow__node",
	},
} as const satisfies Record<string, Page>;

const Laid = Schema.Struct({
	/** What stands past the window's edge, with nothing around it that scrolls sideways. */
	beyond: Schema.Array(Schema.String),
	/** What cuts its own words off, with no ellipsis to say so. */
	cut: Schema.Array(Schema.String),
	/** What scrolls sideways though it is meant to scroll down, and by how much. */
	slides: Schema.Array(Schema.String),
	sideways: Schema.Number,
});

const LOOK = `(() => {
	const wide = document.documentElement.clientWidth;
	const styleOf = (element) => getComputedStyle(element);
	const named = (element) => element.tagName.toLowerCase() + " " + (element.getAttribute("aria-label") ?? element.innerText).trim().slice(0, 60);
	const seen = [...document.body.querySelectorAll("*")].filter((element) => {
		const { width, height } = element.getBoundingClientRect();
		return element instanceof HTMLElement && width > 1 && height > 1 && styleOf(element).visibility !== "hidden";
	});
	// Only what is meant to go sideways: code and tables. A page or a list that scrolls down can be
	// dragged sideways too, once something in it is too wide, and what is past its edge is as lost there.
	const scrolls = (element) => {
		const around = element.closest("pre, .cm-scroller, :has(> table)");
		return around !== null && around !== element && ["auto", "scroll"].includes(styleOf(around).overflowX);
	};
	const slides = seen.filter((element) => ["auto", "scroll"].includes(styleOf(element).overflowX) && element.scrollWidth > element.clientWidth + 1 && !element.matches("pre, .cm-scroller, :has(> table)"));
	// A diagram too wide to be read whole opens at its start, and is moved about on its stage.
	const isMovedAbout = (element) => element.closest(".loopback-canvas .react-flow__viewport") !== null;
	const beyond = seen.filter((element) => {
		const { left, right } = element.getBoundingClientRect();
		return (right > wide + 0.5 || left < -0.5) && !scrolls(element) && !isMovedAbout(element);
	});
	const cut = seen.filter((element) => {
		const { overflowX, textOverflow } = styleOf(element);
		// A field shows the end of what's too long for it as somebody moves through it.
		return !element.matches("input, textarea, .loopback-canvas") && ["hidden", "clip"].includes(overflowX) && textOverflow !== "ellipsis" && element.scrollWidth > element.clientWidth + 1;
	});
	// What sticks out of something that slides, past its own inner edge: a scroll bar may take room from it.
	const pastIn = (around) => {
		const edge = around.getBoundingClientRect().left + around.clientLeft + around.clientWidth;
		return seen.filter((element) => around !== element && around.contains(element) && element.getBoundingClientRect().right > edge + 0.5);
	};
	return {
		beyond: beyond.map(named),
		cut: cut.map(named),
		slides: slides.map((element) => element.tagName.toLowerCase() + " by " + (element.scrollWidth - element.clientWidth) + ": " + pastIn(element).map(named).join(", ")),
		sideways: document.documentElement.scrollWidth - wide,
	};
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

const open = async ({ path, words, last = "body" }: Page) => {
	const url = new URL(path, server?.resolvedUrls?.local[0]);
	await tab().send("Page.navigate", { url: url.href }, Schema.Unknown);

	// Vite readies the app on its first load, which can take some seconds.
	for (let tries = 0; tries < 600; tries += 1) {
		// For a moment the page has its new address, and no body yet.
		const isDrawn = await tab().evaluate(
			`location.href === ${JSON.stringify(url.href)} && document.body !== null && document.body.innerText.includes(${JSON.stringify(words)}) && document.querySelector(${JSON.stringify(last)}) !== null`,
			Schema.Boolean,
		);

		if (isDrawn) {
			return;
		}

		await pause(100);
	}

	throw new Error(`${path} never drew “${words}”.`);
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
	await open(PAGES["the list"]);
}, 180_000);

afterAll(async () => {
	await browser?.close();
	await server?.close();
});

describe.each(Object.entries(WINDOWS))("on %s", (_, window) => {
	it.each(Object.entries(PAGES))(
		"%s stands whole inside the window",
		{ timeout: 90_000 },
		async (_name, where) => {
			await tab().send(
				"Emulation.setDeviceMetricsOverride",
				{ ...window, deviceScaleFactor: 2, mobile: false },
				Schema.Unknown,
			);
			await open(where);

			expect(await tab().evaluate(LOOK, Laid)).toEqual({
				beyond: [],
				cut: [],
				slides: [],
				sideways: 0,
			});
		},
	);
});

/** Shows the list on a phone at 200%, or a desk at 400%, both lower than it takes to hold it. */
const openList = async (window: { readonly width: number; readonly height: number }) => {
	await tab().send(
		"Emulation.setDeviceMetricsOverride",
		{ ...window, deviceScaleFactor: 2, mobile: false },
		Schema.Unknown,
	);
	await open(PAGES["the list"]);
};

const pageScrollsBy = () =>
	tab().evaluate(
		"document.documentElement.scrollHeight - document.documentElement.clientHeight",
		Schema.Number,
	);

it.each([
	["a phone at 200%", WINDOWS["a phone at 200%"]],
	["a desk at 400%", { width: 320, height: 200 }],
])(
	"the list and its search scroll, and the page around them doesn't, on %s",
	{ timeout: 90_000 },
	async (_, window) => {
		await openList(window);
		expect(await pageScrollsBy()).toBe(0);

		await tab().evaluate(
			`document.querySelector('aside button[aria-label="Search"]').click()`,
			Schema.Unknown,
		);
		await expect
			.poll(
				() =>
					tab().evaluate(`document.querySelector("aside [type=radio]") !== null`, Schema.Boolean),
				{ timeout: 5000 },
			)
			.toBe(true);
		expect(await pageScrollsBy()).toBe(0);
	},
);

/** A folded heading's words, by the lines each stands on, and whether its button holds all of it. */
const HEADING = `(() => {
	const button = document.querySelector('aside h2 button[aria-expanded="false"]');
	const { right, top, bottom } = button.getBoundingClientRect();
	const texts = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
	const broken = [];
	while (texts.nextNode()) {
		const text = texts.currentNode;
		for (const { index, 0: word } of text.data.matchAll(/\\S+/g)) {
			const range = document.createRange();
			range.setStart(text, index);
			range.setEnd(text, index + word.length);
			if (range.getClientRects().length > 1) broken.push(word);
		}
	}
	const sticksOut = [...button.children].some((part) => {
		const place = part.getBoundingClientRect();
		return place.right > right || place.top < top || place.bottom > bottom;
	});
	return { words: button.innerText.replace(/\\s+/g, " "), broken, sticksOut };
})()`;

const Heading = Schema.Struct({
	words: Schema.String,
	broken: Schema.Array(Schema.String),
	sticksOut: Schema.Boolean,
});

it.each(["1", "12"])(
	"a folded heading holds its words whole beside a count of %s on a phone at 200%",
	{ timeout: 90_000 },
	async (count) => {
		await openList(WINDOWS["a phone at 200%"]);
		await tab().evaluate(
			`document.querySelector('aside h2 button[aria-expanded="false"]').children[1].textContent = "${count}"`,
			Schema.Unknown,
		);

		expect(await tab().evaluate(HEADING, Heading)).toEqual({
			words: `Waiting on the agent ${count}`,
			broken: [],
			sticksOut: false,
		});
	},
);

const Boxes = Schema.Struct({
	/** Where the stage's middle is, and each box's, from the window's left and top. */
	stage: Schema.Tuple([Schema.Number, Schema.Number]),
	middles: Schema.Array(Schema.Tuple([Schema.Number, Schema.Number])),
	/** Whether the wheel turned in the stage's middle reaches the diagram, with nothing over it there. */
	isReached: Schema.Boolean,
	/** Whether each box stands whole on the stage, in the window, with nothing over its middle. */
	whole: Schema.Array(Schema.Boolean),
});

/** The diagram's boxes, in the order they are drawn. */
const BOXES = `(() => {
	const canvas = document.querySelector(".loopback-canvas");
	const stage = canvas.getBoundingClientRect();
	const middle = ({ left, right, top, bottom }) => [(left + right) / 2, (top + bottom) / 2];
	const isInWindow = stage.left >= 0 && stage.right <= document.documentElement.clientWidth;
	const boxes = [...canvas.querySelectorAll(".react-flow__node")].map((box) => [box, box.getBoundingClientRect()]);
	return {
		stage: middle(stage),
		middles: boxes.map(([, place]) => middle(place)),
		isReached: canvas.contains(document.elementFromPoint(...middle(stage))),
		whole: boxes.map(([box, place]) =>
			isInWindow && place.left >= stage.left && place.right <= stage.right && place.top >= stage.top && place.bottom <= stage.bottom &&
			document.elementFromPoint(...middle(place))?.closest(".react-flow__node") === box),
	};
})()`;

const boxes = () => tab().evaluate(BOXES, Boxes);

const openDiagram = async (width: number, height: number) => {
	await tab().send(
		"Emulation.setDeviceMetricsOverride",
		{ width, height, deviceScaleFactor: 2, mobile: false },
		Schema.Unknown,
	);
	await open(PAGES["a diagram"]);

	// Whoever else is in the diagram's room comes in a moment later (`ROOM_ADMITS`) and edits it. A longer
	// timer the page itself sets now is over only after that one.
	await tab().evaluate("new Promise((over) => setTimeout(() => over(true), 200))", Schema.Boolean);
};

describe("a diagram's boxes", () => {
	it("all stand whole on its stage in a wide window, fitted", { timeout: 90_000 }, async () => {
		await openDiagram(1280, 800);
		// The other person's edit moved a box, and the view stays where it is as they do that.
		await tab().evaluate(
			`document.querySelector('button[aria-label="Fit"]').click()`,
			Schema.Unknown,
		);

		await expect
			.poll(async () => (await boxes()).whole, { timeout: 5000 })
			.toEqual([true, true, true, true, true, true]);
	});

	it(
		"each come whole into view as it is moved about, zoomed to 200%",
		{ timeout: 90_000 },
		async () => {
			const { width, height } = WINDOWS["a phone at 200%"];
			await openDiagram(width, height);

			// So narrow a window has the page scroll, with the diagram further down on it.
			await tab().evaluate(
				`document.querySelector(".loopback-canvas").scrollIntoView({ block: "center", behavior: "instant" })`,
				Schema.Unknown,
			);
			const first = await boxes();
			expect(first.isReached, JSON.stringify(first)).toBe(true);
			expect(first.whole).toHaveLength(6);
			expect(first.whole).toContain(false);

			for (const box of [0, 1, 2, 3, 4, 5]) {
				let now = await boxes();

				// As somebody does it: a turn of the wheel by what is still missing, until the box is there.
				for (let turns = 0; turns < 20 && now.whole[box] === false; turns += 1) {
					const [x, y] = now.stage;
					const [left, top] = now.middles[box] ?? now.stage;

					await tab().send(
						"Input.dispatchMouseEvent",
						{ type: "mouseWheel", x, y, deltaX: left - x, deltaY: top - y },
						Schema.Unknown,
					);
					await pause(100);
					now = await boxes();
				}

				expect(now.whole[box], `box ${box}: ${JSON.stringify(now)}`).toBe(true);
			}
		},
	);
});
