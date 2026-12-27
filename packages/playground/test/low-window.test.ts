import { join } from "node:path";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "../../inbox/test/chrome.ts";
import type { Browser, Tab } from "../../inbox/test/chrome.ts";

/**
 * A low window is laid out by what it is pointed with. With a mouse it's a desktop browser zoomed far in,
 * and the reply rests at the end of the ask, off the words that are read. With a finger it's a phone or a
 * tablet held sideways, and the reply stays at the window's foot. Drawn in Chrome, which says which it is.
 */

const LOW = { width: 667, height: 375 };
const ASK = "/w/playground/asks/r-webhooks?owner=person-1";
const WORDS = "Retry failed webhooks with backoff";

const Seen = Schema.Struct({
	/** What the page hears that it's pointed with. A browser that no longer knew the setting would say nothing. */
	fine: Schema.Boolean,
	coarse: Schema.Boolean,
	hovers: Schema.Boolean,
	/** Whether the ask is longer than the window, or the reply would be in view either way. */
	long: Schema.Boolean,
	/** Whether the reply is in view as the ask opens, before anything is scrolled. */
	reply: Schema.Boolean,
});

const SEEN = `(() => {
	const main = document.querySelector("main");
	const { top, bottom } = document.querySelector("[data-dock]").getBoundingClientRect();
	return {
		fine: matchMedia("(pointer: fine)").matches,
		coarse: matchMedia("(pointer: coarse)").matches,
		hovers: matchMedia("(hover: hover)").matches,
		long: main.scrollHeight > 2 * main.clientHeight,
		reply: top < innerHeight && bottom <= innerHeight + 0.5,
	};
})()`;

let server: Awaited<ReturnType<typeof createViteServer>> | undefined;

beforeAll(async () => {
	server = await createViteServer({
		root: join(import.meta.dirname, ".."),
		logLevel: "error",
		server: { host: "127.0.0.1", port: 0 },
	});
	await server.listen();
}, 180_000);

afterAll(async () => {
	await server?.close();
});

describe.each([
	["with a mouse, rests at the end of the ask", "mouse"],
	["with a finger, stays at the window's foot", "finger"],
] as const)("the reply in a low window, %s", (_, pointer) => {
	let browser: Browser | undefined;
	let page: Tab | undefined;

	beforeAll(async () => {
		browser = await openChrome({ pointer });
		page = await browser.open();
	}, 90_000);

	afterAll(async () => {
		await browser?.close();
	});

	it("as the ask opens", { timeout: 120_000 }, async () => {
		if (page === undefined) {
			throw new Error("No page to look at.");
		}

		await page.send(
			"Emulation.setDeviceMetricsOverride",
			{ ...LOW, deviceScaleFactor: 2, mobile: false },
			Schema.Unknown,
		);
		await page.send(
			"Page.navigate",
			{ url: new URL(ASK, server?.resolvedUrls?.local[0]).href },
			Schema.Unknown,
		);

		// Vite readies the app on its first load, which can take some seconds.
		for (let tries = 0; tries < 600; tries += 1) {
			const isDrawn = await page.evaluate(
				`document.body?.innerText.includes(${JSON.stringify(WORDS)}) === true && document.querySelector("[data-dock]") !== null`,
				Schema.Boolean,
			);

			if (isDrawn) {
				break;
			}

			await pause(100);
		}

		const mouse = pointer === "mouse";

		expect(await page.evaluate(SEEN, Seen)).toEqual({
			fine: mouse,
			coarse: !mouse,
			hovers: mouse,
			long: true,
			reply: !mouse,
		});
	});
});
