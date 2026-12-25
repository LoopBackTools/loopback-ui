import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * What the inbox says over the list or over a thread, with the one move that may help. On a phone, and
 * on one zoomed to 200%, which is half as wide in the page's own pixels, the move is under the words,
 * as wide as they and as large as a finger needs. At a desk it is beside them. Drawn in Chrome, as
 * jsdom lays nothing out, from the page `browser/notices.tsx`.
 */

const KINDS = [
	["update", "Reload"],
	["stopped", "Try again"],
	["signed-out", "Reload"],
	["whoami", "Try again"],
	["again", "Try again"],
] as const;

const Box = Schema.Struct({
	left: Schema.Number,
	right: Schema.Number,
	top: Schema.Number,
	bottom: Schema.Number,
});

const Laid = Schema.Struct({
	notice: Box,
	/** The notice's padding, which the move keeps to. */
	inset: Schema.Number,
	words: Box,
	move: Box,
	/** What the move says, as it stands in its button. */
	label: Box,
	/** Whether the move looks as the dock's quiet ones do, and not in the notice's colour. */
	quiet: Schema.Boolean,
	sideways: Schema.Number,
});

const measure = (move: string) => `(() => {
	const boxOf = (what) => {
		const { left, right, top, bottom } = what.getBoundingClientRect();
		return { left, right, top, bottom };
	};
	const button = [...document.querySelectorAll("button")].find((each) => each.textContent === ${JSON.stringify(move)} && each.offsetHeight > 0);
	if (button === undefined) return null;
	const notice = button.closest(".w-full.flex, [class*='bg-kumo-'][class*='-tint']");
	const words = document.createRange();
	words.selectNodeContents(button.parentElement.previousElementSibling);
	const label = document.createRange();
	label.selectNode(document.createTreeWalker(button, NodeFilter.SHOW_TEXT).nextNode());
	const plain = document.createElement("i");
	plain.className = "text-kumo-default";
	plain.style = "position: absolute; background: var(--loopback-button); border: 1px solid var(--loopback-button-edge)";
	document.body.append(plain);
	const [worn, wanted] = [button, plain].map((each) => {
		const { color, backgroundColor, borderTopColor, borderTopWidth } = getComputedStyle(each);
		return [color, backgroundColor, borderTopColor, borderTopWidth].join();
	});
	plain.remove();
	return {
		quiet: worn === wanted,
		notice: boxOf(notice),
		inset: parseFloat(getComputedStyle(notice).paddingLeft),
		words: boxOf(words),
		move: boxOf(button),
		label: boxOf(label),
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

const laidAt = async (kind: string, move: string, width: number, height: number) => {
	await tab().send(
		"Emulation.setDeviceMetricsOverride",
		{ width, height, deviceScaleFactor: 2, mobile: width < 768 },
		Schema.Unknown,
	);
	const url = new URL("/test/browser/notices.html", server?.resolvedUrls?.local[0]);
	await tab().send("Page.navigate", { url: "about:blank" }, Schema.Unknown);
	await tab().send("Page.navigate", { url: `${url.href}#${kind}` }, Schema.Unknown);

	// Vite readies the app on the page's first load, which can take some seconds.
	for (let tries = 0; tries < 600; tries += 1) {
		const laid = await tab().evaluate(measure(move), Schema.NullOr(Laid));

		if (laid !== null) {
			return laid;
		}

		await pause(100);
	}

	throw new Error(`The page never said "${move}".`);
};

describe.each(KINDS)("%s", (kind, move) => {
	it.each([
		["a phone", 390, 844],
		["a phone zoomed to 200%", 195, 422],
	])(
		"has its move under its words on %s",
		async (_, width, height) => {
			const laid = await laidAt(kind, move, width, height);
			expect(laid.move.top).toBeGreaterThanOrEqual(laid.words.bottom);
			expect(laid.move.bottom - laid.move.top).toBeGreaterThanOrEqual(44);
			expect(laid.move.left).toBeCloseTo(laid.notice.left + laid.inset, 0);
			expect(laid.move.right).toBeCloseTo(laid.notice.right - laid.inset, 0);
			expect(laid.label.left - laid.move.left).toBeCloseTo(laid.move.right - laid.label.right, 0);
			expect(laid.quiet).toBe(true);
			expect(laid.sideways).toBe(0);
		},
		90_000,
	);

	it("has its move beside its words at a desk", async () => {
		const laid = await laidAt(kind, move, 1280, 800);
		expect(laid.move.left).toBeGreaterThanOrEqual(laid.words.right);
		expect(laid.move.top).toBeLessThan(laid.words.bottom);
		expect(laid.move.bottom - laid.move.top).toBeLessThan(44);
		expect(laid.quiet).toBe(true);
	}, 90_000);
});
