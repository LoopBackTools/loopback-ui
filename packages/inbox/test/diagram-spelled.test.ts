// @vitest-environment node
import { spawn } from "node:child_process";
import type { ChildProcessByStdio } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { Readable } from "node:stream";
import react from "@vitejs/plugin-react";
import { Schema } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createViteServer } from "vitest/node";

/**
 * What a diagram's source spells out (`#quot;`, `#34;`, `#35;`) is drawn as the character it is, in
 * a real browser: jsdom draws nothing, and Mermaid lays a diagram out by measuring it. With labels as
 * SVG text, Mermaid 12.3.0 draws a flowchart's, a class's and a state's spelled quote as the words
 * `&quot;`, where a sequence's is right. The page is `Diagram`'s own (`browser/diagram.tsx`), served
 * by Vite and drawn in headless Chrome, on a page that declares UTF-8, as the inbox's does.
 */

/** Chrome, where `CHROME` names it, or where it installs on a Mac and on Linux. */
const chrome = (): string => {
	const named = process.env["CHROME"];

	if (named !== undefined && named !== "") {
		return named;
	}

	const found = [
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
		...(process.env["PATH"] ?? "")
			.split(delimiter)
			.flatMap((folder) =>
				["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"].map((name) =>
					join(folder, name),
				),
			),
	].find((path) => existsSync(path));

	if (found === undefined) {
		throw new Error("No Chrome to draw diagrams in: name one with CHROME.");
	}

	return found;
};

const pause = (milliseconds: number) =>
	new Promise<void>((done) => {
		setTimeout(done, milliseconds);
	});

/** Chrome as it is started here: nothing to read or write but what it says on stderr. */
type Chrome = ChildProcessByStdio<null, null, Readable>;

/** How long Chrome may take to listen, in milliseconds: a loaded runner took over 10 seconds once. */
const LISTENS_WITHIN = 60_000;

/**
 * Where Chrome listens for DevTools, as `host:port`, from the line it says so in on stderr. It fails
 * at once where Chrome can't be started or quits first, and where it says nothing in time, each with
 * all Chrome said, which is why.
 */
const listening = (running: Chrome): Promise<string> =>
	new Promise((done, fail) => {
		let said = "";

		const refuse = (why: string) =>
			fail(new Error(`${why} It said:\n${said.trim() === "" ? "(nothing)" : said.trim()}`));

		const late = setTimeout(
			() => refuse(`Chrome didn't listen for DevTools within ${LISTENS_WITHIN / 1000} seconds.`),
			LISTENS_WITHIN,
		);

		// Read for as long as Chrome runs, so it never waits on a full pipe.
		running.stderr.setEncoding("utf8").on("data", (text: string) => {
			said += text;
			const host = /^DevTools listening on ws:\/\/([^/\s]+)\//m.exec(said)?.[1];

			if (host !== undefined) {
				clearTimeout(late);
				done(host);
			}
		});

		running.once("error", (error) => {
			clearTimeout(late);
			fail(error);
		});

		running.once("exit", (code, signal) => {
			clearTimeout(late);

			const quit = () =>
				refuse(`Chrome quit before it listened for DevTools (${signal ?? `exit code ${code}`}).`);

			// What it said last can still be on its way, and a process it left can hold stderr open.
			running.stderr.once("close", quit);
			setTimeout(quit, 1000);
		});
	});

/** What the DevTools protocol sends: an answer to a call, by its id, or an event, without one. */
const Reply = Schema.Struct({
	id: Schema.optional(Schema.Number),
	result: Schema.optional(Schema.Unknown),
	error: Schema.optional(Schema.Struct({ message: Schema.String })),
});

/** What the page is asked: to go to a page, or to work out an expression in it. */
interface Call {
	readonly url?: string;
	readonly expression?: string;
	readonly awaitPromise?: boolean;
	readonly returnByValue?: boolean;
}

/** A page in Chrome, driven over the DevTools protocol, each answer decoded by its schema. */
interface Page {
	readonly send: <S extends Schema.Decoder<unknown>>(
		method: string,
		call: Call,
		schema: S,
	) => Promise<S["Type"]>;
	readonly close: () => void;
}

const connect = async (url: string): Promise<Page> => {
	const socket = new WebSocket(url);
	await new Promise((open, fail) => {
		socket.addEventListener("open", open, { once: true });
		socket.addEventListener("error", fail, { once: true });
	});
	const waiting = new Map<number, (reply: typeof Reply.Type) => void>();
	let next = 0;

	socket.addEventListener("message", (event: MessageEvent<string>) => {
		const reply = Schema.decodeUnknownSync(Reply)(JSON.parse(event.data));

		if (reply.id !== undefined) {
			waiting.get(reply.id)?.(reply);
			waiting.delete(reply.id);
		}
	});

	return {
		send: (method, call, schema) =>
			new Promise((done, fail) => {
				next += 1;
				waiting.set(next, (reply) => {
					if (reply.error === undefined) {
						done(Schema.decodeUnknownSync(schema)(reply.result));
					} else {
						fail(new Error(reply.error.message));
					}
				});
				socket.send(JSON.stringify({ id: next, method, params: call }));
			}),
		close: () => socket.close(),
	};
};

let server: Awaited<ReturnType<typeof createViteServer>> | undefined;
let browser: Chrome | undefined;

/** The folder Chrome's profile is made in, which goes once the tests are done, however they end. */
let home: string | undefined;

let page: Page | undefined;

/** What `Runtime.evaluate` answers: the value, or what was thrown. */
const Evaluated = Schema.Struct({
	result: Schema.Struct({ value: Schema.optional(Schema.Unknown) }),
	exceptionDetails: Schema.optional(Schema.Struct({ text: Schema.String })),
});

/** An expression's value in the page once it settles, decoded by its schema. */
const evaluate = async <S extends Schema.Decoder<unknown>>(
	expression: string,
	schema: S,
): Promise<S["Type"]> => {
	if (page === undefined) {
		throw new Error("No page to draw in.");
	}

	const { result, exceptionDetails } = await page.send(
		"Runtime.evaluate",
		{ expression, awaitPromise: true, returnByValue: true },
		Evaluated,
	);

	if (exceptionDetails !== undefined) {
		throw new Error(exceptionDetails.text);
	}

	return Schema.decodeUnknownSync(schema)(result.value);
};

const Targets = Schema.Array(
	Schema.Struct({ type: Schema.String, webSocketDebuggerUrl: Schema.String }),
);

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

	home = await mkdtemp(join(tmpdir(), "loopback-chrome-"));
	const profile = join(home, "profile");
	browser = spawn(
		chrome(),
		[
			"--headless=new",
			`--user-data-dir=${profile}`,
			"--remote-debugging-port=0",
			"--no-first-run",
			"--no-default-browser-check",
			"about:blank",
		],
		{ stdio: ["ignore", "ignore", "pipe"] },
	);

	const host = await listening(browser);

	const targets = Schema.decodeUnknownSync(Targets)(
		await (await fetch(`http://${host}/json/list`)).json(),
	);

	const tab = targets.find((target) => target.type === "page");

	if (tab === undefined) {
		throw new Error("Chrome opened no page.");
	}

	page = await connect(tab.webSocketDebuggerUrl);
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
	try {
		page?.close();

		// Chrome writes to its profile until it has quit, so the profile goes once it has. One that
		// never started, or has quit or been killed by a signal already, is not waited on.
		if (
			browser !== undefined &&
			browser.pid !== undefined &&
			browser.exitCode === null &&
			browser.signalCode === null
		) {
			const running = browser;

			const quit = new Promise((done) => {
				running.once("exit", done);
				running.once("error", done);
			});

			running.kill();
			await quit;
		}

		await server?.close();
	} finally {
		if (home !== undefined) {
			await rm(home, { recursive: true, force: true, maxRetries: 5 });
		}
	}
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
