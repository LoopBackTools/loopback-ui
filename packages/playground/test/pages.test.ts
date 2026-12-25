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

/** Each page, by its address and by words that are on it once it's drawn. */
const PAGES = {
	"the list": { path: "/w/playground", words: "Your turn" },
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
	},
} as const;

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
	const beyond = seen.filter((element) => {
		const { left, right } = element.getBoundingClientRect();
		return (right > wide + 0.5 || left < -0.5) && !scrolls(element);
	});
	const cut = seen.filter((element) => {
		const { overflowX, textOverflow } = styleOf(element);
		// A field shows the end of what's too long for it as somebody moves through it.
		return !element.matches("input, textarea") && ["hidden", "clip"].includes(overflowX) && textOverflow !== "ellipsis" && element.scrollWidth > element.clientWidth + 1;
	});
	return {
		beyond: beyond.map(named),
		cut: cut.map(named),
		slides: slides.map((element) => element.tagName.toLowerCase() + " by " + (element.scrollWidth - element.clientWidth)),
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

const open = async ({ path, words }: { readonly path: string; readonly words: string }) => {
	const url = new URL(path, server?.resolvedUrls?.local[0]);
	await tab().send("Page.navigate", { url: url.href }, Schema.Unknown);

	// Vite readies the app on its first load, which can take some seconds.
	for (let tries = 0; tries < 600; tries += 1) {
		const isDrawn = await tab().evaluate(
			`location.href === ${JSON.stringify(url.href)} && document.body.innerText.includes(${JSON.stringify(words)})`,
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
