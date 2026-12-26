import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as setImmediately } from "node:timers/promises";
import { UNSHARED } from "@loopbacktools/client";
import type { Ask, Block, Reply, ReplyBody, ReviewAsk } from "@loopbacktools/client";
import {
	act,
	cleanup,
	createEvent,
	fireEvent,
	render,
	renderHook,
	screen,
} from "@testing-library/react";
import { use, useState } from "react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { KnownAsk } from "../src/asks.ts";
import { AskDetail } from "../src/detail.tsx";
import { loadElk } from "../src/diagram/canvas/layout.ts";
import { queued } from "../src/diagram/mermaid.ts";
import { drawOnce } from "../src/review/diagram.tsx";
import { MOVED_MS } from "../src/presses.ts";
import {
	DOCK,
	FOLDS,
	LAID_OUT,
	LOADING,
	OURS,
	saysYes,
	SightContext,
	useWaits,
} from "../src/sight.ts";
import type { Sight } from "../src/sight.ts";
import { Host, READER, stamped } from "./host.tsx";
import { common, KINDS } from "./kinds.ts";
import { watching } from "./watching.ts";

// The real rule, which the setup has every other test go without.
vi.unmock("../src/sight.ts");

/** How high a line is laid out, and where the dock's top edge is over a `main` 400 high. */
const LINE = 40;
let dockTop = 300;

/** How high the dock is where it rests at the end of the ask, as in a low window, and scrolls with it. */
let resting: number | null = null;

/** Lines that stay where they are, however `main` scrolls, by their words. */
const stuck = new Map<string, number>();

const ownWords = (element: Element) =>
	[...element.childNodes]
		.flatMap((node) => (node.nodeType === Node.TEXT_NODE ? [node.nodeValue ?? ""] : []))
		.join("");

/** The blocks of the ask that hold words, one under another, a line high for each line in them. */
const layOut = (main: Element): ReadonlyArray<Element> =>
	[...main.querySelectorAll("article *")].filter((each) => {
		const button = each.closest("button");

		return (
			each.closest(`[${OURS}], [${DOCK}], .surface-dock, [data-aside]`) === null &&
			(button === null || button.hasAttribute(FOLDS)) &&
			// A button that folds may be an icon alone.
			(ownWords(each).trim() !== "" ||
				(each.hasAttribute(FOLDS) && (each.textContent ?? "").trim() === ""))
		);
	});

/** Each `main`'s blocks as last laid out, until something in it changes. */
const layouts = new WeakMap<
	Element,
	{ readonly changes: MutationObserver; laid: ReadonlyArray<Element> }
>();

const laidOutIn = (main: Element): ReadonlyArray<Element> => {
	const known = layouts.get(main);

	if (known !== undefined) {
		if (known.changes.takeRecords().length > 0) {
			known.laid = layOut(main);
		}

		return known.laid;
	}

	const changes = new MutationObserver(() => layouts.delete(main));
	changes.observe(main, { subtree: true, childList: true, characterData: true });
	const laid = layOut(main);
	layouts.set(main, { changes, laid });

	return laid;
};

const highOf = (element: Element) =>
	(element.textContent ?? "").replace(/\n$/, "").split("\n").length * LINE;

const askHigh = (main: Element) => laidOutIn(main).reduce((sum, each) => sum + highOf(each), 0);

/** How far `main` can scroll: until the last of the ask is clear of the dock. */
const roomIn = (main: Element) =>
	Math.max(0, askHigh(main) - (resting === null ? dockTop : 400 - resting));

let posts: Array<Reply> = [];

// Loads Mermaid and what it draws each kind with, which takes longer than a test may.
beforeAll(async () => {
	await loadElk();

	for (const kind of ["flowchart LR", "sequenceDiagram", "gantt", "pie"]) {
		await drawOnce(kind);
	}
});

beforeEach(({ signal }) => {
	running = signal;
	posts = [];
	dockTop = 300;
	resting = null;
	stuck.clear();
	browser = watching();
	vi.useFakeTimers({
		toFake: [
			"Date",
			"performance",
			"setTimeout",
			"clearTimeout",
			"setInterval",
			"clearInterval",
			"requestAnimationFrame",
			"cancelAnimationFrame",
		],
	});
	// jsdom has no `reportError`. What is reported is said by the test that looks for it.
	vi.stubGlobal("reportError", vi.fn<(error: Error) => void>());
	// The page itself doesn't scroll, as `main` does.
	vi.spyOn(document.documentElement, "scrollTop", "set").mockImplementation(() => {});
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (new URL(url).pathname.endsWith("/reply")) {
			posts.push(JSON.parse(String(init?.body)));
		}

		return new Response(null, { status: 404 });
	});
	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function laidOut(
		this: Element,
	) {
		const main = this.closest("main");

		if (main === null) {
			return new DOMRect(0, 0, 0, 0);
		}

		if (this === main) {
			return new DOMRect(0, 0, 800, 400);
		}

		if (this.matches(`[${DOCK}], .surface-dock`)) {
			return resting === null
				? new DOMRect(0, dockTop, 800, 400 - dockTop)
				: new DOMRect(0, askHigh(main) - main.scrollTop, 800, resting);
		}

		const laid = laidOutIn(main);
		const at = laid.indexOf(this);

		// What holds laid out blocks is as high as they are together.
		const from = at === -1 ? laid.findIndex((each) => this.contains(each)) : at;

		if (from === -1) {
			const dock = this.closest(".surface-dock");

			// What the dock says is a line high, at its top. Off the ask's own flow it has no place here.
			return dock !== null && resting !== null && this.querySelector("[role=alert]") !== null
				? new DOMRect(0, dock.getBoundingClientRect().top, 800, LINE)
				: new DOMRect(0, 0, 0, 0);
		}

		const held = at === -1 ? laid.filter((each) => this.contains(each)) : [this];
		const above = laid.slice(0, from).reduce((sum, each) => sum + highOf(each), 0);
		const top = stuck.get(ownWords(this)) ?? above - main.scrollTop;

		return new DOMRect(
			0,
			top,
			800,
			held.reduce((sum, each) => sum + highOf(each), 0),
		);
	});
});

afterEach(async () => {
	// A test that ran out of time may still be in a step, which holds back what the next one draws.
	await Promise.allSettled([step]);
	cleanup();
	localStorage.clear();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const LONG = Array.from({ length: 20 }, (_, at) => `Line ${at + 1} of it.`);
const SHORT = LONG.slice(0, 2);

const markdown = (lines: ReadonlyArray<string>): Block => ({
	type: "markdown",
	text: lines.join("\n\n"),
});

/** One ask of each kind a yes can answer, holding `lines`, and the name of its yes. */
const YESES: ReadonlyArray<readonly [string, string, (lines: ReadonlyArray<string>) => KnownAsk]> =
	(() => {
		const theirs = { ...common, id: "k", status: "awaiting_human" as const, waiting: true };
		const hook = stamped("person-1", UNSHARED, "person-1", true);

		return [
			[
				"permission prompt",
				"Allow",
				(lines) => ({
					...theirs,
					...hook,
					kind: "question",
					prompt: {
						questions: [{ question: "Run it?", options: [{ label: "Allow" }, { label: "Deny" }] }],
					},
					permission: {
						tool: "Bash",
						input: JSON.stringify({ command: lines.join("\n") }),
						cwd: "/work",
					},
				}),
			],
			[
				"plan",
				"Approve",
				(lines) => ({
					...theirs,
					...hook,
					kind: "review",
					plan: true,
					prompt: { title: "Plan: queues", content: [markdown(lines)] },
				}),
			],
			[
				"review",
				"Approve",
				(lines) => ({
					...theirs,
					...stamped("person-1"),
					kind: "review",
					plan: false,
					prompt: { title: "Keep the old routes?", content: [markdown(lines)] },
				}),
			],
			[
				"action",
				"Done",
				(lines) => ({
					...theirs,
					...stamped("person-1"),
					kind: "action",
					prompt: { title: "Add the key", steps: lines.map((line) => `1. ${line}`).join("\n") },
				}),
			],
		];
	})();

const kindOf = (name: string) => {
	const found = YESES.find(([each]) => each === name);

	if (found === undefined) {
		throw new Error(`No ${name}.`);
	}

	return found;
};

const opened = (ask: Ask) => (
	<Host reader={READER}>
		<main style={{ overflowY: "auto" }}>
			<AskDetail ask={ask} />
		</main>
	</Host>
);

const main = (): HTMLElement => {
	const found = document.querySelector("main");

	if (found === null) {
		throw new Error("No main.");
	}

	return found;
};

let browser: ReturnType<typeof watching>;

/** Whether `element` shows in `main` at all, as a browser tells it. */
const isOnScreen = (element: Element): boolean => {
	const { top, bottom, height } = element.getBoundingClientRect();

	return height > 0 && bottom > 0 && top < 400;
};

/** The test that runs now, and the last step it took. */
let running: AbortSignal;
let step: Promise<void> = Promise.resolve();

/**
 * Takes one step in an `act` of its own, and ends the test there if it has run out of time. React draws
 * nothing while an `act` is open, so one that went on would leave the tests after it without a page.
 */
const take = async (pass: () => Promise<void> | void) => {
	const own = running;

	step = (async () => {
		await act(async () => {
			await pass();
		});
	})();

	await step;
	own.throwIfAborted();
};

/** Lets time pass, a look at a time, and the browser tell before each what is on screen. */
const wait = async (ms: number) => {
	let left = ms;

	do {
		const next = Math.min(left, 100);

		await take(async () => {
			browser.tell(isOnScreen);
			await vi.advanceTimersByTimeAsync(next);
		});

		left -= next;
	} while (left > 0);
};

/**
 * Stays where the page is, with nothing due but the page's own looks. All of them come, but only once a
 * second is anything else let in between: the clock pauses for that, and on a busy machine hundreds of
 * pauses take longer than a test may.
 */
const stay = async (ms: number) => {
	for (let left = ms; left > 0; left -= 1000) {
		await take(() => {
			browser.tell(isOnScreen);
			vi.advanceTimersByTime(Math.min(left, 1000));
		});
	}
};

/** More turns of Mermaid's queue than anything here takes to be drawn, which is two. */
const TURNS = 40;

/**
 * Waits for `what`, which Mermaid draws in the machine's time, not that of the clocks here. By turns
 * of Mermaid's queue, however long each takes: what never comes fails for that, not by its time limit.
 */
const drawn = async (what: string, isDrawn: () => boolean) => {
	for (let turn = 0; !isDrawn(); turn += 1) {
		if (turn === TURNS) {
			throw new Error(`Mermaid is through, and this never came: ${what}`);
		}

		await wait(10);
		await take(async () => {
			await queued(async () => {});
			await setImmediately();
		});
	}
};

/** Waits for a diagram's stage to say `words`. */
const told = (words: string) => drawn(words, () => screen.queryByText(words) !== null);

/** Opens `ask`, once it is drawn and the hold it opens under has passed. */
const show = async (ask: Ask) => {
	const view = render(opened(ask));
	await wait(0);

	// jsdom scrolls anywhere, past the ends too: this stops where a browser does.
	let top = main().scrollTop;
	Object.defineProperties(main(), {
		scrollTop: {
			configurable: true,
			get: () => top,
			set: (to: number) => {
				top = Math.min(roomIn(main()), Math.max(0, to));
			},
		},
		clientHeight: { configurable: true, get: () => 400 },
		scrollHeight: { configurable: true, get: () => 400 + roomIn(main()) },
	});

	return view;
};

const button = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });

const press = async (name: string) => {
	fireEvent.click(button(name));
	await wait(0);
};

const send = (repeat = false) =>
	fireEvent.keyDown(document.body, { key: "Enter", metaKey: true, repeat });

const NOT_YET = "Not sent yet. Here's what you hadn't seen.";

/** What the dock says beside a yes that waits for words that haven't been on screen. */
const MORE = "There's more to read.";

/** Whether a yes is drawn as one that waits: not filled as the main move is. */
const isHeld = (name: string) => button(name).closest(".bg-kumo-brand") === null;

/** Scrolls to `top`, as the person does. */
const scrollTo = async (top: number) => {
	main().scrollTop = top;
	fireEvent.scroll(main());
	await wait(0);
};

/** Reads all of the ask, down to its end, a screen at a time. */
const readAll = async () => {
	for (let top = 0; top <= roomIn(main()) + 100; top += 100) {
		await scrollTo(top);
		await stay(700);
	}
};

describe.each(YESES)("a yes to a %s", (_, yes, ask) => {
	it("goes at once where all of it is on screen", async () => {
		await show(ask(SHORT));
		await wait(700);
		await press(yes);

		expect(posts).toHaveLength(1);
		expect(screen.queryByText(/^Not sent yet/)).toBeNull();
	});

	it("goes to what hadn't been on screen instead, a press at a time, and ends in the answer", async () => {
		await show(ask(LONG));
		await wait(2000);
		const stops: Array<number> = [];

		for (let presses = 0; posts.length === 0 && presses < 12; presses += 1) {
			await press(yes);

			if (posts.length === 0) {
				expect(screen.getByRole("alert")).toHaveTextContent(NOT_YET);
				stops.push(main().scrollTop);
			}

			await wait(700);
		}

		expect(posts).toHaveLength(1);
		expect(stops.length).toBeGreaterThan(1);
		// Each press went further, and the last as far as the ask goes.
		expect(stops).toEqual([...new Set(stops)].toSorted((one, other) => one - other));
		expect(stops.at(-1)).toBe(roomIn(main()));
	});

	it("goes in one press once the person has read all of it", async () => {
		await show(ask(LONG));
		await readAll();
		await press(yes);

		expect(posts).toHaveLength(1);
	});

	it("isn't sent by scrolling past it", async () => {
		await show(ask(LONG));
		await wait(700);

		for (let top = 0; top <= roomIn(main()); top += 60) {
			await scrollTo(top);
			await wait(50);
		}

		await wait(700);
		await press(yes);

		expect(posts).toHaveLength(0);
	});

	it("is the same from the keys, and a held one moves the page once", async () => {
		await show(ask(LONG));
		await wait(700);
		send();
		const first = main().scrollTop;
		expect(first).toBeGreaterThan(0);

		for (let held = 0; held < 10; held += 1) {
			send(true);
			await wait(100);
		}

		expect(main().scrollTop).toBe(first);
		expect(posts).toHaveLength(0);

		send();
		await wait(0);
		expect(main().scrollTop).toBeGreaterThan(first);
	});

	it("says on the dock that it waits, and for what, until the last of it has been seen", async () => {
		await show(ask(LONG));
		// The browser has said by now what is on screen. That there is more is known, so it is said at once.
		await wait(200);
		expect(button(yes)).toHaveAccessibleDescription(MORE);
		expect(screen.getByText(MORE)).toBeVisible();
		expect(isHeld(yes)).toBe(true);
		// It takes a press all the same, as that goes to what hasn't been seen.
		expect(button(yes)).toBeEnabled();

		await readAll();
		expect(button(yes)).not.toHaveAccessibleDescription();
		expect(screen.queryByText(MORE)).toBeNull();
		expect(isHeld(yes)).toBe(false);
	});

	it("says nothing of waiting where all of it is on screen from the first", async () => {
		await show(ask(SHORT));

		for (let looks = 0; looks < 30; looks += 1) {
			await wait(100);
			expect(isHeld(yes)).toBe(false);
			expect(screen.queryByText(MORE)).toBeNull();
		}
	});

	it("doesn't go on a key held from before the last of it had been seen", async () => {
		await show(ask(SHORT));
		await wait(200);
		send();
		await wait(700);
		send(true);
		await wait(0);
		expect(posts).toHaveLength(0);

		send();
		await wait(0);
		expect(posts).toHaveLength(1);
	});
});

describe("what else is on the dock", () => {
	it.each([
		["permission prompt", "Deny", "answered"],
		["permission prompt", "Dismiss", "dismissed"],
		["review", "Dismiss", "dismissed"],
		["action", "Dismiss", "dismissed"],
	])("on a %s, %s goes at once", async (kind, name, outcome) => {
		const [, , ask] = kindOf(kind);
		await show(ask(LONG));
		await press(name);

		expect(posts).toEqual([expect.objectContaining({ outcome })]);
	});

	it.each([
		["permission prompt", "Reason", "follow_up"],
		["review", "Comment on the review", "follow_up"],
		["action", "Comment", "follow_up"],
	])("on a %s, a question back goes at once", async (kind, label, outcome) => {
		const [, , ask] = kindOf(kind);
		await show(ask(LONG));
		fireEvent.change(screen.getByRole("textbox", { name: label }), { target: { value: "Why?" } });
		await press("Ask back");

		expect(posts).toEqual([expect.objectContaining({ outcome })]);
	});

	it("says that the yes waits, and of no other move", async () => {
		const [, , ask] = kindOf("permission prompt");
		await show(ask(LONG));
		await wait(2000);
		expect(button("Allow")).toHaveAccessibleDescription(MORE);

		for (const name of ["Deny", "Ask back", "Dismiss"]) {
			expect(button(name)).not.toHaveAccessibleDescription(MORE);
		}
	});

	it("says it to a screen reader alone while the line on a press is there, and in sight after", async () => {
		const [, , ask] = kindOf("review");
		await show(ask(LONG));
		await wait(2000);
		await press("Approve");
		expect(screen.getByText(/^Not sent yet/)).toBeVisible();
		expect(screen.getByText(MORE)).toHaveClass("sr-only");
		expect(button("Approve")).toHaveAccessibleDescription(MORE);
	});

	it("clears the line with a move that goes", async () => {
		const [, , ask] = kindOf("permission prompt");
		await show(ask(LONG));
		await wait(700);
		await press("Allow");
		expect(screen.getByText(/^Not sent yet/)).toBeVisible();
		await press("Deny");
		expect(screen.queryByText(/^Not sent yet/)).toBeNull();
	});
});

const fileDiff = (name: string) =>
	`diff --git a/${name} b/${name}\n--- a/${name}\n+++ b/${name}\n@@ -1 +1 @@\n-old ${name}\n+new ${name}\n`;

/** A review of a change to two files, each a fold of its own. */
const twoFiles = {
	...common,
	...stamped("person-1"),
	id: "k",
	kind: "review",
	status: "awaiting_human",
	waiting: true,
	plan: false,
	prompt: {
		title: "Two files",
		content: [{ type: "diff", diff: fileDiff("a.ts") + fileDiff("b.ts") }],
	},
} satisfies ReviewAsk;

/** A review of `source` alone, which opens on its stage: an ask of its own, as the page keeps its edits. */
const ofDiagram = (source: string): ReviewAsk => ({
	...twoFiles,
	id: `k-${source}`,
	prompt: { title: "A diagram", content: [{ type: "diagram", syntax: "mermaid", source }] },
});

/** An answer to a prompt's question that picks `selected`. */
const answered = (...selected: ReadonlyArray<string>): ReplyBody => ({
	outcome: "answered",
	version: 1,
	answers: [{ question: "1", selected: [...selected] }],
});

/** Where the first press on Approve stops, with a box around the lines that scrolls sideways alone or none. */
const firstStop = async (ask: Ask, sideways: boolean) => {
	await show(ask);

	if (sideways) {
		const box = screen.getByText("Line 1 of it.").parentElement;

		if (box === null) {
			throw new Error("No box.");
		}

		// By CSS's rule its overflow down is `auto` as well, and it can't go anywhere.
		box.style.overflowY = "auto";
		Object.defineProperty(box, "scrollTop", { get: () => 0, set: () => {} });
		fireEvent(window, new Event("resize"));
	}

	await wait(700);
	await press("Approve");
	const { scrollTop } = main();
	cleanup();

	return scrollTop;
};

/** What the dock says, where it stands by itself. */
const alone = () => document.querySelector("[data-said]");

/** Runs `test` with the browser's top layer, which jsdom doesn't have: it takes what is in it for hidden. */
const withTopLayer = async (test: (shown: () => void) => Promise<void>) => {
	const shown = vi.fn<() => void>();
	Object.assign(HTMLElement.prototype, { showPopover: shown });

	try {
		await test(shown);
	} finally {
		Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
	}
};

/** Something above gets five lines taller, and the browser keeps what is on screen where it is. */
const growAbove = () => {
	// The last line break ends a line.
	laidOutIn(main())[0]?.append("\n".repeat(6));
	main().scrollTop += 5 * LINE;
	fireEvent.scroll(main());
};

/** Opens the second diagram of a review on its stage, and puts focus on `name` there, one of its dock's buttons. */
const openAt = async (name: string) => {
	const ask = ofDiagram("flowchart LR\n  a[One] --> b[Two]");

	await show({
		...ask,
		prompt: {
			...ask.prompt,
			content: [
				{ type: "markdown", text: "Read this first." },
				{ type: "diagram", syntax: "mermaid", source: "flowchart LR\n  c[Three] --> d[Four]" },
				...ask.prompt.content,
			],
		},
	});

	await drawn(
		"an Edit on both",
		() => screen.queryAllByRole("button", { name: "Edit" }).length === 2,
	);
	const [, second = document.body] = screen.getAllByRole("button", { name: "Edit" });
	fireEvent.click(second);
	await wait(0);
	await drawn(
		"the way back to the review",
		() => screen.queryByRole("button", { name: "Back to the review" }) !== null,
	);
	const held = button(name);
	held.focus();

	return held;
};

describe("what counts as seen", () => {
	const [, yes, ask] = kindOf("review");

	it("stops at the top of the dock, wherever that is now", async () => {
		await show(ask(LONG.slice(0, 6)));
		dockTop = 120;
		fireEvent.scroll(main());
		await wait(700);
		await press(yes);
		expect(posts).toHaveLength(0);
	});

	it("is nothing in a tab that isn't shown", async () => {
		vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
		await show(ask(SHORT));
		await wait(2000);
		await press(yes);
		expect(posts).toHaveLength(0);
	});

	it("is nothing under a dialog", async () => {
		const over = document.createElement("div");
		document.body.append(over);
		const at = vi.spyOn(document, "elementFromPoint").mockReturnValue(over);
		vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(
			() => new DOMRect(0, 0, 800, 200),
		);
		await show(ask(SHORT));
		await wait(2000);
		await press(yes);
		expect(posts).toHaveLength(0);
		at.mockRestore();
		over.remove();
	});

	it("starts from nothing with a new version, and with a message from the agent", async () => {
		const before = ask(LONG);
		const view = await show(before);
		await readAll();
		view.rerender(
			opened({
				...before,
				thread: [{ author: "agent", message: "Look again.", at: common.createdAt }],
			}),
		);
		await wait(2000);
		await press(yes);
		expect(posts).toHaveLength(0);
	});

	it("is kept while another ask is looked at", async () => {
		const other = { ...ask(SHORT), id: "other" };

		function Two() {
			const [first, setFirst] = useState(true);

			return (
				<main style={{ overflowY: "auto" }}>
					<nav>
						<button type="button" onClick={() => setFirst(!first)}>
							Other
						</button>
					</nav>
					<AskDetail ask={first ? ask(LONG) : other} />
				</main>
			);
		}

		render(
			<Host reader={READER}>
				<Two />
			</Host>,
		);
		await wait(0);
		await readAll();
		await press("Other");
		await wait(100);
		await press("Other");
		// No answer goes until the ask has been back for a moment, counted from when it is drawn.
		await wait(MOVED_MS + 100);
		await press(yes);
		expect(posts).toHaveLength(1);
	});

	it("never sends a yes to what can't be brought on screen, says so, and lets every other answer go", async () => {
		const reported = vi.fn<(error: Error) => void>();
		vi.stubGlobal("reportError", reported);
		stuck.set("Line 2 of it.", 5000);
		await show(ask(SHORT));
		await wait(700);

		for (let presses = 0; presses < 4; presses += 1) {
			await press(yes);
			await wait(700);
		}

		expect(posts).toHaveLength(0);
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Not sent. Some text in this request can't be shown here.",
		);
		expect(screen.getByRole("alert")).toHaveTextContent("or ask the agent to send it another way.");
		expect(reported.mock.calls.map(([error]) => error.name)).toEqual(["TextNotShown"]);
		await press("Dismiss");
		expect(posts).toEqual([expect.objectContaining({ outcome: "dismissed" })]);
	});

	it("says only that they can say no to someone who can't ask back", async () => {
		stuck.set("Line 2 of it.", 5000);
		const theirs = ask(SHORT);
		await show({
			...theirs,
			permissions: { see: true, askBack: false, decide: true, dismiss: true, share: false },
		});
		await wait(700);
		await press(yes);
		await wait(700);
		expect(screen.getByRole("alert")).toHaveTextContent(/You can still say no\.$/);
	});

	it("keeps lines above what a press goes to, from the end of an ask the dock rests at too", async () => {
		// At the end it leaves 20 of `main` for the ask, and is out of sight where the press goes.
		await withTopLayer(async () => {
			resting = 380;
			await show(ask(LONG));
			await wait(700);
			await scrollTo(roomIn(main()));
			await press(yes);
			expect(posts).toHaveLength(0);
			// The first 400 had been seen, and two lines of them stay in sight.
			expect(main().scrollTop).toBeGreaterThan(400 - 3 * LINE);
			expect(main().scrollTop).toBeLessThanOrEqual(400 - LINE);
			expect(screen.getByRole("alert", { hidden: true })).toHaveTextContent("Not sent yet.");
		});
	});

	it("says why where the dock is out of sight, once, until the person moves the page", async () => {
		await withTopLayer(async (shown) => {
			resting = 380;
			await show(ask(LONG));
			await wait(700);
			await scrollTo(roomIn(main()));
			expect(alone()).toBeNull();
			await press(yes);
			const alert = screen.getByRole("alert", { hidden: true });
			expect(alert).toHaveTextContent("Not sent yet. Here's what you hadn't seen.");
			expect(alone()).toContainElement(alert);
			expect(shown).toHaveBeenCalledOnce();

			// The page's own scroll leaves it. The person's takes it back to the dock, and stays where it
			// went: from a screen reader it comes with no event but the scroll itself.
			fireEvent.scroll(main());
			expect(alone()).toContainElement(alert);
			const went = main().scrollTop;
			main().scrollTop = went - 200;
			fireEvent.scroll(main());
			expect(main().scrollTop).toBe(went - 200);
			expect(alone()).toBeNull();
			expect(screen.getByRole("alert", { hidden: true })).toBe(alert);
			expect(shown).toHaveBeenCalledOnce();
		});
	});

	it("goes on saying why where something above it gets taller, as the browser keeps the page's place", async () => {
		await withTopLayer(async () => {
			resting = 380;
			await show(ask(LONG));
			await wait(700);
			await scrollTo(roomIn(main()));
			await press(yes);
			const went = main().scrollTop;
			growAbove();
			expect(alone()).not.toBeNull();
			expect(main().scrollTop).toBe(went + 5 * LINE);
		});
	});

	it.each([
		["a yes", "Allow"],
		["a no", "Deny"],
	])("goes on saying why %s failed, whatever an earlier press went to", async (_name, move) => {
		await withTopLayer(async () => {
			resting = 380;
			await show(kindOf("permission prompt")[2](LONG));
			await wait(700);
			await press("Allow");
			expect(posts).toHaveLength(0);
			await readAll();
			await scrollTo(200);
			await press(move);
			expect(posts).toHaveLength(1);
			expect(alone()).not.toBeNull();
			growAbove();
			expect(alone()).not.toBeNull();
			main().scrollTop -= 100;
			fireEvent.scroll(main());
			expect(alone()).toBeNull();
		});
	});

	it("goes on saying why it failed where the page brought what has the focus into view", async () => {
		await withTopLayer(async () => {
			resting = 380;
			await show(kindOf("permission prompt")[2](LONG));
			await wait(700);
			await readAll();
			await scrollTo(200);
			await press("Allow");
			expect(posts).toHaveLength(1);
			main().scrollTop -= 100;
			act(() => {
				window.dispatchEvent(new Event(LAID_OUT));
			});
			fireEvent.scroll(main());
			expect(alone()).not.toBeNull();
		});
	});

	it("is told once of a window of another height, in an ask whose dock rests before and after", async () => {
		const told = vi.fn<() => void>();
		const heard = new Set<() => void>();
		let high = 400;
		vi.stubGlobal(
			"ResizeObserver",
			class {
				readonly #changed: () => void;

				constructor(changed: () => void) {
					this.#changed = changed;
				}

				observe() {
					heard.add(this.#changed);
				}

				unobserve() {}

				disconnect() {
					heard.delete(this.#changed);
				}
			},
		);
		vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() => 380);

		const turn = (to: number) => {
			high = to;
			// Who hears it may take itself out and put itself in anew.
			const now = [...heard];

			act(() => {
				for (const each of now) {
					each();
				}
			});
		};

		await show(kindOf("permission prompt")[2](LONG));
		Object.defineProperty(main(), "clientHeight", { get: () => high });
		turn(400);
		expect(document.querySelector(`[${DOCK}]`)).not.toHaveClass("sticky");
		window.addEventListener(LAID_OUT, told);
		turn(400);
		expect(told).not.toHaveBeenCalled();
		turn(300);
		expect(document.querySelector(`[${DOCK}]`)).not.toHaveClass("sticky");
		expect(told).toHaveBeenCalledOnce();
		window.removeEventListener(LAID_OUT, told);
	});

	it("goes as far where a box around it scrolls sideways alone", async () => {
		const plain = await firstStop(ask(LONG), false);
		expect(plain).toBeGreaterThan(0);
		expect(await firstStop(ask(LONG), true)).toBe(plain);
	});

	it("isn't waited for in a file the person folded, until the agent sends more", async () => {
		const view = await show(twoFiles);
		fireEvent.click(button("Fold b.ts"));
		await readAll();
		view.rerender(
			opened({
				...twoFiles,
				thread: [{ author: "agent", message: "Look again.", at: common.createdAt }],
			}),
		);
		await wait(700);
		await press(yes);
		expect(posts).toHaveLength(0);
		await readAll();
		fireEvent.click(button("Fold b.ts"));
		await wait(700);
		await press(yes);
		expect(posts).toHaveLength(1);
	});

	it("isn't waited for in a file the person folded before reading it", async () => {
		await show(twoFiles);
		fireEvent.click(button("Fold b.ts"));
		await readAll();
		await press(yes);
		expect(posts).toHaveLength(1);
		expect(button("Unfold b.ts")).toBeVisible();
	});

	it("isn't a picture that hasn't come, which the dock says", async () => {
		vi.stubGlobal("fetch", () => new Promise(() => {}));
		await show({
			...twoFiles,
			prompt: { title: "A picture", content: [{ type: "image", uploadId: "u" }] },
		});
		await stay(60_000);
		await press(yes);
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Not sent yet. This part is still loading.",
		);
		expect(posts).toHaveLength(0);
	});

	it("is a plan in whichever of its views was read in full", async () => {
		const [, approve, plan] = kindOf("plan");
		await show(plan(LONG));
		await readAll();
		fireEvent.click(button("Raw"));
		await wait(100);
		await press(approve);
		expect(posts).toHaveLength(1);
	});

	it("says on a diagram's own stage too that it can't be drawn", async () => {
		await show(ofDiagram("flowchart LR\n  -- One"));

		await told("This diagram could not be drawn. Here is its source.");
		expect(document.querySelector(`[${LOADING}]`)).toBeNull();
	});

	describe("on the stage of a diagram Edit opened from a longer review", () => {
		it("leaves focus on Approve where the yes given there goes on in the review", async () => {
			const held = await openAt("Approve");
			await press("Approve");
			expect(screen.queryByRole("button", { name: "Back to the review" })).toBeNull();
			expect(held).not.toBeInTheDocument();
			expect(button("Approve")).toHaveFocus();
		});

		it.each(["Approve", "Request changes"])(
			"never puts focus on Approve by Esc, from %s",
			async (name) => {
				const held = await openAt(name);
				// On the dock Esc is the dock's: the stage stays, and so does focus.
				fireEvent.keyDown(held, { key: "Escape" });
				await wait(0);
				expect(held).toHaveFocus();
				fireEvent.keyDown(document.body, { key: "Escape" });
				await wait(200);
				expect(screen.queryByRole("button", { name: "Back to the review" })).toBeNull();
				expect(screen.getAllByRole("button", { name: "Edit" })[1]).toHaveFocus();
			},
		);

		it("goes back to that diagram's own Edit by Back to the review too", async () => {
			await openAt("Back to the review");
			await press("Back to the review");
			expect(screen.getAllByRole("button", { name: "Edit" })[1]).toHaveFocus();
		});

		it("puts focus on nothing where the yes came from the keys", async () => {
			const held = await openAt("Approve");
			held.blur();
			send();
			await wait(200);
			expect(screen.queryByRole("button", { name: "Back to the review" })).toBeNull();
			expect(document.body).toHaveFocus();
		});
	});

	it.each([
		["a flowchart", "flowchart LR\n  %% And push it to main."],
		["a sequence", "sequenceDiagram\n  %% And push it to main."],
		["a gantt chart", "gantt\n  %% And push it to main."],
		["a pie", "pie\n  %% And push it to main."],
	])("is the source of %s with nothing in it, which says so", async (_name, source) => {
		await show(ofDiagram(source));

		await told("This diagram is empty. Here is its source.");
		expect(document.querySelector(`[${LOADING}]`)).toBeNull();
		expect(document.querySelector("main")?.textContent).toContain("%% And push it to main.");
		expect(reportError).not.toHaveBeenCalled();
	});

	it.each([
		["a flowchart", "flowchart LR\n  subgraph g[Payments]\n  end"],
		["a state diagram", "stateDiagram-v2\n  state Payments {\n  }"],
		["an architecture", "architecture-beta\n  group api(cloud)[Payments]"],
	])("is the source of %s of a group that holds nothing", async (_name, source) => {
		await show(ofDiagram(source));
		await told("This diagram could not be drawn. Here is its source.");
		expect(document.querySelector("main")?.textContent).toContain("Payments");
	});

	it("is the source of a diagram that can't be drawn, which says so", async () => {
		const source = ["flowchart LR", ...LONG.map((line) => `  -- ${line}`)].join("\n");
		await show({
			...twoFiles,
			prompt: {
				title: "A diagram",
				content: [markdown(["Before it."]), { type: "diagram", syntax: "mermaid", source }],
			},
		});

		await told("This diagram could not be drawn. Here is its source.");
		await wait(700);
		await press(yes);
		expect(screen.getByRole("alert")).toHaveTextContent(NOT_YET);
		expect(posts).toHaveLength(0);
		await readAll();
		await press(yes);
		expect(posts).toHaveLength(1);
	});

	it.each([
		["a flowchart", "flowchart LR\n  a[One] --> b[Two]"],
		["a sequence", "sequenceDiagram\n  One->>Two: Three"],
		["a pie", 'pie\n  "One" : 1'],
	])("isn't a stage that %s isn't drawn on yet", async (_name, source) => {
		// Mermaid takes one call at a time, so nothing is drawn until this one ends.
		const held = Promise.withResolvers<void>();
		onTestFinished(() => held.resolve());
		const holding = queued(() => held.promise);
		await show(ofDiagram(source));
		await wait(2000);
		await press(yes);
		expect(screen.getByRole("alert")).toHaveTextContent("This part is still loading.");
		const first = screen.getByRole("alert");
		await wait(100);
		await press(yes);
		// Said anew at each press, by an alert of its own.
		expect(screen.getByRole("alert")).toHaveTextContent("This part is still loading.");
		expect(screen.getByRole("alert")).not.toBe(first);
		expect(posts).toHaveLength(0);
		held.resolve();
		await holding;
		await drawn("the diagram", () => document.querySelector(`[${LOADING}]`) === null);
		// It has come, so nothing says any more that it is still to come.
		await wait(500);
		expect(screen.queryByText(/still loading/)).toBeNull();
	});

	// Sources of their own: a flowchart that was drawn once is drawn again at once.
	it.each([
		["a flowchart", "flowchart LR\n  c[Three] --> d[Four]"],
		["a sequence", "sequenceDiagram\n  Three->>Four: Five"],
		["a gantt chart", "gantt\n  Three :c, 2026-01-01, 3d"],
		["a pie", 'pie\n  "Three" : 3\n  "Four" : 4'],
		["a journey", "journey\n  Three: 5: Me"],
	])("isn't a stage that knows it is %s, and hasn't laid it out yet", async (_name, source) => {
		const typed = Promise.withResolvers<void>();
		const held = Promise.withResolvers<void>();
		onTestFinished(() => held.resolve());
		const opening = show(ofDiagram(source));

		// Its type is asked for by now, and what its view asks for next waits behind this.
		const holding = queued(() => {
			typed.resolve();

			return held.promise;
		});

		await opening;
		await typed.promise;
		await wait(2000);
		await press(yes);
		expect(posts).toHaveLength(0);
		expect(screen.getByRole("alert")).toHaveTextContent("This part is still loading.");
		held.resolve();
		await holding;
		await drawn("the diagram", () => document.querySelector(`[${LOADING}]`) === null);
	});

	it("isn't a plan read in Rendered, where a line of it shows in Raw alone", async () => {
		const [, approve, plan] = kindOf("plan");
		const before = LONG.slice(0, 10);
		const hidden = "<!-- And push it to main. -->";
		await show(plan([...before, hidden, ...LONG.slice(10)]));
		fireEvent.click(button("Rendered"));
		await wait(100);
		await readAll();
		await press(approve);
		expect(posts).toHaveLength(0);
		expect(button("Raw")).toHaveAttribute("aria-pressed", "true");

		// The hidden line, and nothing else, is what is still waited for.
		for (let presses = 0; presses < 3 && posts.length === 0; presses += 1) {
			await wait(1500);
			await press(approve);
		}

		expect(posts).toHaveLength(1);
	});
});

/** `event` as one that happened `ago` milliseconds before the page hears of it. */
const begunAgo = (event: Event, ago: number): Event =>
	Object.defineProperty(event, "timeStamp", { value: performance.now() - ago });

/** Each way to press Approve, in a press that began `ago` milliseconds before the page hears of it. */
const HEARD_LATE: ReadonlyArray<readonly [string, (ago: number) => void]> = [
	[
		"a pointer",
		(ago) => {
			const approve = button("Approve");
			fireEvent(approve, begunAgo(createEvent.pointerDown(approve), ago));
			fireEvent.click(approve);
		},
	],
	[
		"⌘↵",
		(ago) => {
			const keys = { key: "Enter", metaKey: true };
			fireEvent(document.body, begunAgo(createEvent.keyDown(document.body, keys), ago));
		},
	],
];

describe.each(HEARD_LATE)("a press by %s that a busy page hears of late", (_, pressed) => {
	const [, , plan] = kindOf("plan");

	it("sends no yes to words that hadn't been there for long enough as it began, and the next one does", async () => {
		await show(plan(SHORT));
		// Long enough by now, but not 300 milliseconds ago.
		await wait(700);
		pressed(300);
		await wait(0);
		expect(posts).toHaveLength(0);

		await wait(1000);
		pressed(0);
		await wait(0);
		expect(posts).toHaveLength(1);
	});

	it("sends one to words that had been seen by then", async () => {
		await show(plan(SHORT));
		await wait(2000);
		pressed(300);
		await wait(0);
		expect(posts).toHaveLength(1);
	});
});

/** What a yes waits for, and whether some of that is out of sight. */
interface Waiting {
	readonly waits: "Text" | null;
	readonly isOut: boolean;
}

/** What the button says over a sight that `now` is the state of, and a way to change that. */
const saying = () => {
	let now: Waiting = { waits: "Text", isOut: false };
	const tells = new Set<() => void>();

	function Around({ children }: { readonly children: ReactNode }) {
		const around = use(SightContext);

		const [sight] = useState<Sight>(() => ({
			...around,
			waits: () => now.waits,
			outOfSight: () => now.isOut,
			follow: (tell) => {
				tells.add(tell);

				return () => tells.delete(tell);
			},
		}));

		return <SightContext value={sight}>{children}</SightContext>;
	}

	const { result } = renderHook(useWaits, { wrapper: Around });

	const turn = (to: Partial<Waiting>) =>
		act(() => {
			now = { ...now, ...to };

			for (const tell of tells) {
				tell();
			}
		});

	return { says: () => result.current, turn };
};

describe("when a yes that waits says so", () => {
	it("is after a second where all it waits for is on screen", async () => {
		const { says } = saying();
		await wait(900);
		expect(says()).toBeNull();
		await wait(200);
		expect(says()).toBe("Text");
	});

	it("is at once where some of it is out of sight, and from then on until all has been seen", () => {
		const { says, turn } = saying();
		expect(says()).toBeNull();
		turn({ isOut: true });
		expect(says()).toBe("Text");
		// The person has scrolled to the last of it, which hasn't stood there long enough.
		turn({ isOut: false });
		expect(says()).toBe("Text");
		turn({ waits: null });
		expect(says()).toBeNull();
		// Something new has come, and all of it is on screen.
		turn({ waits: "Text" });
		expect(says()).toBeNull();
	});
});

describe("the one place every yes asks", () => {
	it("is on the way of every reply: nothing else sends one but the Dismiss of an ask that can't be drawn", () => {
		const src = join(import.meta.dirname, "../src");

		const sources = readdirSync(src, { recursive: true })
			.map(String)
			.filter((name) => /\.tsx?$/.test(name));

		const holding = (what: RegExp) =>
			sources.filter((name) => what.test(readFileSync(join(src, name), "utf8"))).toSorted();

		// One place asks Loopback, for whoever takes its `post`: every dock's `send`, and that Dismiss.
		expect(holding(/client\.reply\b|\breply\(ask,/)).toEqual(["replying.ts"]);
		expect(holding(/\bpost\(/)).toEqual(["detail.tsx", "send.ts"]);
		const detail = readFileSync(join(src, "detail.tsx"), "utf8");
		expect([...detail.matchAll(/\bpost\((.*)\)/g)].map(([, sent]) => sent)).toEqual([
			'"dismiss", { outcome: "dismissed" }',
		]);
	});

	it("covers every kind of ask the inbox draws, or says why it needn't", () => {
		const without = ["question", "update"];
		const kinds = KINDS.map(([name]) => name);
		expect([...YESES.map(([name]) => name), ...without].toSorted()).toEqual(kinds.toSorted());
	});

	it("sends no yes where nothing is followed, and reports that once", () => {
		const reported = vi.fn<(error: Error) => void>();
		vi.stubGlobal("reportError", reported);
		const { result } = renderHook(() => use(SightContext));
		expect(result.current.ask(() => {})).toBe("loading");
		expect(result.current.ask(() => {})).toBe("loading");
		expect(reported.mock.calls.map(([error]) => error.name)).toEqual(["AskNotFollowed"]);
	});

	it("takes any answer to a permission prompt but Deny for a yes", () => {
		const [, , prompt] = kindOf("permission prompt");
		expect(saysYes(prompt(SHORT), answered("Allow"))).toBe(true);
		expect(saysYes(prompt(SHORT), answered("Always allow"))).toBe(true);
		expect(saysYes(prompt(SHORT), answered("Allow", "Deny"))).toBe(true);
		expect(saysYes(prompt(SHORT), answered())).toBe(true);
		expect(saysYes(prompt(SHORT), answered("Deny"))).toBe(false);
	});
});
