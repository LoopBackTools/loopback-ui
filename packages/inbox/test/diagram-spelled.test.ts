// @vitest-environment node
import { join } from "node:path";
import react from "@vitejs/plugin-react";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";
import { openChrome, pause } from "./chrome.ts";
import type { Browser, Tab } from "./chrome.ts";

/**
 * What a diagram's source spells out (`#quot;`, `#34;`, `#35;`) is drawn as the character it is, in
 * a real browser: jsdom draws nothing, and Mermaid lays a diagram out by measuring it. With labels as
 * SVG text, Mermaid 12.3.0 draws a flowchart's, a class's and a state's spelled quote as the words
 * `&quot;`, where a sequence's is right. The page is `Diagram`'s own (`browser/diagram.tsx`), served
 * by Vite and drawn in headless Chrome, on a page that declares UTF-8, as the inbox's does.
 */

let server: Awaited<ReturnType<typeof createViteServer>> | undefined;
let browser: Browser | undefined;
let page: Tab | undefined;

/** An expression's value in the page once it settles, decoded by its schema. */
const evaluate = async <S extends Schema.Decoder<unknown>>(
	expression: string,
	schema: S,
): Promise<S["Type"]> => {
	if (page === undefined) {
		throw new Error("No page to draw in.");
	}

	return page.evaluate(expression, schema);
};

beforeAll(async () => {
	server = await createViteServer({
		configFile: false,
		root: join(import.meta.dirname, ".."),
		plugins: [react()],
		logLevel: "error",
		server: { host: "127.0.0.1", port: 0 },
	});
	await server.listen();
	const origin = server.resolvedUrls?.local[0];

	if (origin === undefined) {
		throw new Error("Vite isn't listening.");
	}

	browser = await openChrome();
	page = await browser.open();
	await page.send("Page.navigate", { url: `${origin}test/browser/diagram.html` }, Schema.Unknown);

	// Vite readies Mermaid and React for the page on its first load, which can take some seconds.
	for (let tries = 0; tries < 600; tries += 1) {
		if (await evaluate(`typeof window.drawn === "function"`, Schema.Boolean)) {
			return;
		}

		await pause(100);
	}

	throw new Error("The page never loaded.");
}, 180_000);

afterAll(async () => {
	await browser?.close();
	await server?.close();
});

/** A drawn diagram as it reads: each piece of text in it, and its title and description. */
const Read = Schema.Struct({
	texts: Schema.Array(Schema.String),
	title: Schema.NullOr(Schema.String),
	desc: Schema.NullOr(Schema.String),
});

/** A source as `Diagram` draws it, read from the page. */
const drawn = (source: string) => evaluate(`window.drawn(${JSON.stringify(source)})`, Read);

const SAID = 'Say "hi"';

/** Longer than `window.drawn` waits for a drawing, 10 seconds, so its own error is what fails. */
const DRAWING = { timeout: 30_000 };

describe("a character a diagram's source spells out, drawn in Chrome", DRAWING, () => {
	it.each([
		["a flowchart", 'flowchart LR\n  A["Say #quot;hi#quot;"]'],
		["a class diagram", 'classDiagram\n  class A["Say #quot;hi#quot;"]'],
		["a state diagram", 'stateDiagram-v2\n  state "Say #quot;hi#quot;" as A'],
		["a sequence diagram", "sequenceDiagram\n  A->>B: Say #quot;hi#quot;"],
	])("draws %s's spelled quotes as quotes", async (_, source) => {
		const { texts } = await drawn(source);

		expect(texts).toContain(SAID);
		expect(texts.join("\n")).not.toMatch(/&|#quot;|[-]/);
	});

	it("draws a quote spelled by its number, and a number sign", async () => {
		const { texts } = await drawn('flowchart LR\n  A["Say #34;hi#34; #35;1"]');

		expect(texts).toContain('Say "hi" #1');
	});

	it("draws what an agent spelled to be read as it stands as it stands", async () => {
		const { texts } = await drawn('flowchart LR\n  A["#amp;#35;34;"]');

		expect(texts).toContain("&#34;");
	});

	it("draws spelled quotes in the drawing's title and description", async () => {
		const read = await drawn(
			"flowchart LR\n  accTitle: Say #quot;hi#quot;\n  accDescr: Say #quot;hi#quot;\n  A --> B",
		);

		expect(read.title).toBe(SAID);
		expect(read.desc).toBe(SAID);
	});

	it("marks a character spelled out that draws nothing, as one written as it is", async () => {
		const { texts } = await drawn('flowchart LR\n  A["Go#8203;now"]');

		expect(texts).toContain("GoU+200Bnow");
	});
});
