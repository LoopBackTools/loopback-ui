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

/** A desk's Chrome, with a mouse, and a phone's, with a finger, each with its page. */
let desk: Browser | undefined;
let phone: Browser | undefined;
let pages: { readonly desk: Tab; readonly phone: Tab } | undefined;

/** The page for a window of this size: the phones looked at here stand upright, and no desk does. */
const tabOf = (width: number, height: number): Tab => {
	if (pages === undefined) {
		throw new Error("No page to look at.");
	}

	return height > width ? pages.phone : pages.desk;
};

beforeAll(async () => {
	server = await createViteServer({
		root: join(import.meta.dirname, ".."),
		logLevel: "error",
		server: { host: "127.0.0.1", port: 0 },
	});
	await server.listen();
	desk = await openChrome();
	phone = await openChrome({ pointer: "finger" });
	pages = { desk: await desk.open(), phone: await phone.open() };
}, 180_000);

afterAll(async () => {
	await desk?.close();
	await phone?.close();
	await server?.close();
});

const Reach = Schema.Struct({
	/** What the notice asks for, in its own words. */
	says: Schema.String,
	/** Whether the words, and then the move, are in the window, whole, with nothing over them. */
	words: Schema.Boolean,
	move: Schema.Boolean,
	/** Whether the page or anything in it stands scrolled away from where it opened. */
	scrolled: Schema.Boolean,
});

/** Whether the words of a notice and its move can be read and pressed as the page stands, or `null` before it is drawn. */
const reach = (move: string) => `(() => {
	const button = [...document.querySelectorAll("button")].find((each) => each.textContent === ${JSON.stringify(move)} && each.offsetHeight > 0);
	if (button === undefined || button.getAnimations({ subtree: true }).length > 0) return null;
	const dialog = button.closest("[role=alertdialog]");
	if (dialog !== null && getComputedStyle(dialog).opacity !== "1") return null;
	const words = dialog === null ? button.parentElement.previousElementSibling : dialog.querySelector("h1, h2");
	const isIn = (what) => {
		const lines = document.createRange();
		lines.selectNodeContents(what);
		// Each line's two ends and its middle.
		const drawn = [...lines.getClientRects(), ...(what === button ? [button.getBoundingClientRect()] : [])]
			.filter(({ width, height }) => width > 2 && height > 2);
		// Words cut off by a box around them have that box, or the page, at their place.
		return drawn.length > 0 && drawn.every(({ left, right, top, bottom }) =>
			left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight &&
			[left + 1, (left + right) / 2, right - 1].every((x) =>
				what.contains(document.elementFromPoint(x, (top + bottom) / 2)),
			),
		);
	};
	return {
		says: words.textContent.trim(),
		words: isIn(words),
		move: isIn(button),
		scrolled: scrollY > 0 || [...document.querySelectorAll("main, article")].some((each) => each.scrollTop > 0),
	};
})()`;

/** What `read` tells of the notice `kind`, in a window of this size, once it is drawn. */
const seenAt = async <S extends Schema.Decoder<unknown>>(
	kind: string,
	read: string,
	as: S,
	width: number,
	height: number,
): Promise<S["Type"]> => {
	const tab = tabOf(width, height);
	await tab.send(
		"Emulation.setDeviceMetricsOverride",
		{ width, height, deviceScaleFactor: 2, mobile: width < 768 },
		Schema.Unknown,
	);
	const url = new URL("/test/browser/notices.html", server?.resolvedUrls?.local[0]);
	await tab.send("Page.navigate", { url: "about:blank" }, Schema.Unknown);
	await tab.send("Page.navigate", { url: `${url.href}#${kind}` }, Schema.Unknown);

	// Vite readies the app on the page's first load, which can take some seconds.
	for (let tries = 0; tries < 600; tries += 1) {
		const seen = await tab.evaluate(read, Schema.NullOr(as));

		if (seen !== null) {
			return seen;
		}

		await pause(100);
	}

	throw new Error(`The page never drew its notice: ${kind}.`);
};

const laidAt = (kind: string, move: string, width: number, height: number) =>
	seenAt(kind, measure(move), Laid, width, height);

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

/** Every notice that asks for something, with what it asks and the button that does it. */
const ASKING = [
	["update", "Reload", /./],
	["stopped", "Try again", /./],
	["signed-out", "Reload", /./],
	["whoami", "Try again", /./],
	["again", "Try again", /./],
	["sign-in", "Sign in", /^Sign in again to do this$/],
] as const;

describe.each([
	["a phone", 390, 844],
	["a phone zoomed to 200%", 195, 422],
	["a desk zoomed to 400%", 320, 200],
])("a notice that asks for something, on %s", (_, width, height) => {
	it.each(ASKING)(
		"has its words and its button in view at once: %s",
		async (kind, move, asks) => {
			const seen = await seenAt(kind, reach(move), Reach, width, height);
			expect(seen).toEqual({
				says: expect.stringMatching(asks),
				words: true,
				move: true,
				scrolled: false,
			});
		},
		90_000,
	);
});
