import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * A wide button holds its words whatever they are, an address in full too, on a phone and on one zoomed to
 * 200%, which is half as wide in the page's own pixels. So does a card its words, its two buttons, and what
 * there is to pick from. Drawn in Chrome, as jsdom lays nothing out, from the page `browser/buttons.tsx`.
 */

const Laid = Schema.Array(
	Schema.Struct({
		words: Schema.String,
		height: Schema.Number,
		/** How far its words run past its edges, or 0. */
		spilt: Schema.Number,
		/** The fewest letters on a line of them. */
		narrowest: Schema.Number,
	}),
);

/** Each button's words, letter by letter, as only those say on which line they stand. */
const MEASURE = `[...document.querySelectorAll("button, a")].map((button) => {
	const own = button.getBoundingClientRect();
	const lines = new Map();
	let spilt = 0;
	const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
	while (walker.nextNode()) {
		const text = walker.currentNode;
		for (let at = 0; at < text.length; at += 1) {
			const range = document.createRange();
			range.setStart(text, at);
			range.setEnd(text, at + 1);
			const letter = range.getBoundingClientRect();
			if (letter.width === 0) continue;
			lines.set(Math.round(letter.top), (lines.get(Math.round(letter.top)) ?? 0) + 1);
			spilt = Math.max(spilt, own.left - letter.left, letter.right - own.right, own.top - letter.top, letter.bottom - own.bottom);
		}
	}
	const counts = [...lines.values()];
	return { words: button.textContent, height: own.height, spilt, narrowest: Math.min(...counts.slice(0, -1), counts.length === 1 ? counts[0] : Infinity) };
})`;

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

/** Opens what the page draws at `hash`, once its buttons are there. */
const open = async (hash: string, buttons: number) => {
	const url = new URL(`/test/browser/buttons.html${hash}`, server?.resolvedUrls?.local[0]);
	await tab().send("Page.navigate", { url: "about:blank" }, Schema.Unknown);
	await tab().send("Page.navigate", { url: url.href }, Schema.Unknown);

	// Vite readies the app on the page's first load, which can take some seconds.
	for (let tries = 0; tries < 600; tries += 1) {
		if (
			await tab().evaluate(
				`document.querySelectorAll("button, a").length === ${buttons}`,
				Schema.Boolean,
			)
		) {
			return;
		}

		await pause(100);
	}

	throw new Error("The page never loaded.");
};

const sized = (width: number) =>
	tab().send(
		"Emulation.setDeviceMetricsOverride",
		{ width, height: 844, deviceScaleFactor: 2, mobile: false },
		Schema.Unknown,
	);

const laidAt = async (width: number) => {
	await sized(width);

	return tab().evaluate(MEASURE, Laid);
};

it.each([390, 320, 195])(
	"holds its words in a window %d wide",
	async (width) => {
		await open("", 4);
		const laid = await laidAt(width);

		expect(laid).toHaveLength(4);
		expect(laid.filter((button) => button.spilt > 0.5)).toEqual([]);
		// An address is read by its parts, so a line of it holds more than a few letters.
		expect(laid.filter((button) => button.narrowest < 8)).toEqual([]);
		// Words that fit take one line, as tall as ever.
		expect(laid[0]).toMatchObject({ words: "Continue", height: 48 });
	},
	90_000,
);

const Choices = Schema.Struct({
	/** Words of the card's title, its line and its buttons that stand past the card's own padding. */
	beyond: Schema.Array(Schema.String),
	/** Whether the two buttons cover each other anywhere. */
	overlap: Schema.Boolean,
	/** Buttons whose words stand past their own edges. */
	spilt: Schema.Array(Schema.String),
	/** How tall each stands. */
	heights: Schema.Array(Schema.Number),
	sideways: Schema.Number,
});

const CHOICES = `(() => {
	const card = document.querySelector(".surface-card");
	const { paddingLeft, paddingRight } = getComputedStyle(card);
	const { left, right } = card.getBoundingClientRect();
	const wordsOf = (part) => {
		const range = document.createRange();
		range.selectNodeContents(part);
		return [...range.getClientRects()];
	};
	const buttons = [...card.querySelectorAll("button")];
	const [one, other] = buttons.map((each) => each.getBoundingClientRect());
	return {
		beyond: [card.querySelector("h1"), card.querySelector("p"), ...buttons]
			.filter((part) => [...wordsOf(part), part.getBoundingClientRect()].some((each) => each.left < left + parseFloat(paddingLeft) - 1 || each.right > right - parseFloat(paddingRight) + 1))
			.map((part) => part.textContent),
		overlap: one.right > other.left + 0.5 && one.left < other.right - 0.5 && one.bottom > other.top + 0.5 && one.top < other.bottom - 0.5,
		spilt: buttons
			.filter((button) => {
				const own = button.getBoundingClientRect();
				return wordsOf(button).some((each) => each.left < own.left - 0.5 || each.right > own.right + 0.5 || each.top < own.top - 0.5 || each.bottom > own.bottom + 0.5);
			})
			.map((button) => button.textContent),
		heights: [one.height, other.height],
		sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
	};
})()`;

it.each([1280, 390, 320, 195])(
	"keeps a card's words and its two buttons inside it in a window %d wide",
	async (width) => {
		await open("#choices", 2);
		await sized(width);

		const { heights, ...laid } = await tab().evaluate(CHOICES, Choices);

		expect(laid).toEqual({ beyond: [], overlap: false, spilt: [], sideways: 0 });
		// Each on one line, but where a phone is so narrow that a button grows with its words.
		expect(heights.filter((height) => (width < 256 ? height < 40 : height !== 48))).toEqual([]);
	},
	90_000,
);

const Picks = Schema.Struct({
	/** What stands past the edge of the box it is in: a choice's words, a select. */
	beyond: Schema.Array(Schema.String),
	sideways: Schema.Number,
});

const PICKS = `(() => {
	const past = (part, box) => {
		const { left, right } = box.getBoundingClientRect();
		const range = document.createRange();
		range.selectNodeContents(part);
		return [part.getBoundingClientRect(), ...(part.matches("select") ? [] : range.getClientRects())].some((each) => each.left < left - 0.5 || each.right > right + 0.5);
	};
	const card = document.querySelector(".surface-card");
	return {
		beyond: [
			...[...card.querySelectorAll("label")].flatMap((label) => [[label, card], ...[...label.querySelectorAll("span")].map((words) => [words, label])]),
			...[...card.querySelectorAll("li")].flatMap((row) => [[row, card], ...[...row.querySelectorAll("span, select")].map((part) => [part, row])]),
		]
			.filter(([part, box]) => past(part, box))
			.map(([part]) => part.textContent),
		sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
	};
})()`;

it.each([1280, 390, 320, 195])(
	"keeps what there is to pick from inside a card in a window %d wide",
	async (width) => {
		await open("#picks", 1);
		await sized(width);

		expect(await tab().evaluate(PICKS, Picks)).toEqual({ beyond: [], sideways: 0 });
	},
	90_000,
);
