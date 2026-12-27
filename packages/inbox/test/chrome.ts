import { spawn } from "node:child_process";
import type { ChildProcessByStdio } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import type { Readable } from "node:stream";
import { Schema } from "effect";

/**
 * A real browser, for what jsdom can't say, as it draws nothing: a headless Chrome with a profile of
 * its own, driven over the DevTools protocol.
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
		throw new Error("No Chrome to draw in: name one with CHROME.");
	}

	return found;
};

export const pause = (milliseconds: number) =>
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

/** What `Runtime.evaluate` answers: the value, or what was thrown. */
const Evaluated = Schema.Struct({
	result: Schema.Struct({ value: Schema.optional(Schema.Unknown) }),
	exceptionDetails: Schema.optional(
		Schema.Struct({
			text: Schema.String,
			exception: Schema.optional(Schema.Struct({ description: Schema.optional(Schema.String) })),
		}),
	),
});

/** What a tab is asked: each is a parameter of one of the protocol's methods used here. */
interface Call {
	readonly url?: string;
	readonly expression?: string;
	readonly awaitPromise?: boolean;
	readonly returnByValue?: boolean;
	/** The window's size, in CSS pixels, and how many pixels each is drawn with. */
	readonly width?: number;
	readonly height?: number;
	readonly deviceScaleFactor?: number;
	readonly mobile?: boolean;
	readonly enabled?: boolean;
	/** A picture's format, and the part of the page it is of. */
	readonly format?: "png";
	readonly clip?: Clip;
	/** A key pressed, what it does in a field, and the mouse. */
	readonly type?:
		| "keyDown"
		| "keyUp"
		| "mousePressed"
		| "mouseMoved"
		| "mouseReleased"
		| "mouseWheel";
	readonly key?: string;
	readonly code?: string;
	readonly windowsVirtualKeyCode?: number;
	readonly modifiers?: number;
	readonly commands?: ReadonlyArray<string>;
	/** Whether the key is still down, and only comes again. */
	readonly autoRepeat?: boolean;
	readonly x?: number;
	readonly y?: number;
	readonly button?: "left" | "right";
	readonly clickCount?: number;
	/** How far a turn of the wheel goes. */
	readonly deltaX?: number;
	readonly deltaY?: number;
	/** What is typed, all at once. */
	readonly text?: string;
}

/** A part of the page, in CSS pixels. */
export interface Clip {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
	readonly scale: number;
}

/** A tab in Chrome, driven over the DevTools protocol, each answer decoded by its schema. */
export interface Tab {
	readonly send: <S extends Schema.Decoder<unknown>>(
		method: string,
		call: Call,
		schema: S,
	) => Promise<S["Type"]>;
	/** An expression's value in the page once it settles. */
	readonly evaluate: <S extends Schema.Decoder<unknown>>(
		expression: string,
		schema: S,
	) => Promise<S["Type"]>;
	readonly close: () => void;
}

const connect = async (url: string): Promise<Tab> => {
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

	const send: Tab["send"] = (method, call, schema) =>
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
		});

	return {
		send,
		evaluate: async (expression, schema) => {
			const { result, exceptionDetails } = await send(
				"Runtime.evaluate",
				{ expression, awaitPromise: true, returnByValue: true },
				Evaluated,
			);

			if (exceptionDetails !== undefined) {
				throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
			}

			return Schema.decodeUnknownSync(schema)(result.value);
		},
		close: () => socket.close(),
	};
};

const Target = Schema.Struct({ webSocketDebuggerUrl: Schema.String });

/** Chrome, started for a test file, and gone with its profile once it's closed. */
export interface Browser {
	/** A new tab, on an empty page. */
	readonly open: () => Promise<Tab>;
	readonly close: () => Promise<void>;
}

/** What a page is pointed with: a mouse, as on a desk, or a finger, as on a phone or a tablet. */
type Pointer = "mouse" | "finger";

/**
 * What Chrome tells a page of what it is pointed with, by Blink's own numbers. Without this it asks the
 * machine, and a runner has no mouse where a Mac has one: the same window was laid out in two ways.
 */
const pointedWith = (pointer: Pointer): string => {
	const [kind, hover] = pointer === "mouse" ? [4, 2] : [2, 1];

	return `--blink-settings=primaryPointerType=${kind},availablePointerTypes=${kind},primaryHoverType=${hover},availableHoverTypes=${hover}`;
};

/**
 * Starts a headless Chrome with a profile of its own, which goes with it, however the tests end. It has
 * a mouse on every machine, unless `pointer` says that it is a finger.
 */
export const openChrome = async ({
	pointer = "mouse",
}: { readonly pointer?: Pointer } = {}): Promise<Browser> => {
	const home = await mkdtemp(join(tmpdir(), "loopback-chrome-"));

	const running = spawn(
		chrome(),
		[
			"--headless=new",
			pointedWith(pointer),
			`--user-data-dir=${join(home, "profile")}`,
			"--remote-debugging-port=0",
			"--no-first-run",
			"--no-default-browser-check",
			// Its own keys, not the Mac's keychain, which could ask whoever sits there.
			"--password-store=basic",
			"--use-mock-keychain",
			"about:blank",
		],
		{ stdio: ["ignore", "ignore", "pipe"] },
	);

	const tabs: Array<Tab> = [];

	const close = async () => {
		try {
			for (const tab of tabs) {
				tab.close();
			}

			// Chrome writes to its profile until it has quit, so the profile goes once it has. One that
			// never started, or has quit or been killed by a signal already, is not waited on.
			if (running.pid !== undefined && running.exitCode === null && running.signalCode === null) {
				const quit = new Promise((done) => {
					running.once("exit", done);
					running.once("error", done);
				});

				running.kill();
				await quit;
			}
		} finally {
			await rm(home, { recursive: true, force: true, maxRetries: 5 });
		}
	};

	try {
		const host = await listening(running);

		return {
			open: async () => {
				const made = await fetch(`http://${host}/json/new?about:blank`, { method: "PUT" });
				const target = Schema.decodeUnknownSync(Target)(await made.json());
				const tab = await connect(target.webSocketDebuggerUrl);
				tabs.push(tab);

				return tab;
			},
			close,
		};
	} catch (error) {
		await close();

		throw error;
	}
};
