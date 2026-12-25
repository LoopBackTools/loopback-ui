import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * Choices keep to the card or the box they stand in, whatever their names are, on a phone and on one zoomed to 200%,
 * which is half as wide in the page's own pixels. Drawn in Chrome, as jsdom lays nothing out, from the
 * page `browser/choices.tsx`.
 */

const Laid = Schema.Struct({
	/** What of the card's stands past its padding, to either side. */
	beyond: Schema.Array(Schema.String),
	/** The narrowest that the words of a choice are given. */
	narrowest: Schema.Number,
	/** How far the page can be moved sideways. */
	sideways: Schema.Number,
});

const MEASURE = `(() => {
	const card = document.querySelector("[role=dialog], main > *");
	const { paddingLeft, paddingRight } = getComputedStyle(card);
	const box = card.getBoundingClientRect();
	const left = box.left + parseFloat(paddingLeft);
	const right = box.right - parseFloat(paddingRight);
	const shown = [...card.querySelectorAll("h1, p, fieldset, legend, label, label *")].filter((element) => element.getBoundingClientRect().width > 1);
	return {
		beyond: shown.filter((element) => {
			const own = element.getBoundingClientRect();
			// Its words too: a box can be narrower than what it says.
			return own.left < left - 0.5 || own.right > right + 1.5 || element.scrollWidth > Math.ceil(own.width) + 1;
		}).map((element) => element.tagName.toLowerCase() + " " + element.textContent.trim().slice(0, 40)),
		narrowest: Math.min(...[...card.querySelectorAll("label > span:last-child")].filter((words) => words.textContent.length > 20).map((words) => words.getBoundingClientRect().width)),
		sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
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

beforeAll(async () => {
	server = await createViteServer({
		root: join(import.meta.dirname, ".."),
		logLevel: "error",
		server: { host: "127.0.0.1", port: 0 },
	});
	await server.listen();
	browser = await openChrome();
	page = await browser.open();
}, 180_000);

afterAll(async () => {
	await browser?.close();
	await server?.close();
});

const open = async (search: string) => {
	const url = new URL(`/test/browser/choices.html${search}`, server?.resolvedUrls?.local[0]);
	await tab().send("Page.navigate", { url: url.href }, Schema.Unknown);

	// Vite readies the app on the page's first load, which can take some seconds.
	for (let tries = 0; tries < 600; tries += 1) {
		const isDrawn = await tab().evaluate(
			`location.href === ${JSON.stringify(url.href)} && document.querySelectorAll("fieldset label").length > 1`,
			Schema.Boolean,
		);

		if (isDrawn) {
			return;
		}

		await pause(100);
	}

	throw new Error("The page never loaded.");
};

describe.each([
	["a page's card", ""],
	["the box a workspace is made in", "?dialog"],
])("the choices in %s", (_, search) => {
	beforeAll(() => open(search), 180_000);

	it.each([1280, 390, 320, 195])("keep to it in a window %d wide", async (width) => {
		await tab().send(
			"Emulation.setDeviceMetricsOverride",
			{ width, height: 844, deviceScaleFactor: 2, mobile: false },
			Schema.Unknown,
		);
		const laid = await tab().evaluate(MEASURE, Laid);

		expect(laid).toMatchObject({ beyond: [], sideways: 0 });
		// Room for a word of some length, as a name broken after every few letters can't be read.
		expect(laid.narrowest).toBeGreaterThan(90);
	});
});
