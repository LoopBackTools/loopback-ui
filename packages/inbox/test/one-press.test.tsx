import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as setImmediately } from "node:timers/promises";
import { UNSHARED } from "@loopbacktools/client";
import type { Ask, Block, Reply, ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { KnownAsk } from "../src/asks.ts";
import { AskDetail } from "../src/detail.tsx";
import { loadElk } from "../src/diagram/canvas/layout.ts";
import { queued } from "../src/diagram/mermaid.ts";
import { drawOnce } from "../src/review/diagram.tsx";
import { MOVED_MS } from "../src/presses.ts";
import { LAID_OUT } from "../src/laid-out.ts";
import { DOCK, LOADING, OURS } from "../src/marks.ts";
import { Host, READER, stamped } from "./host.tsx";
import { common, KINDS } from "./kinds.ts";

/** How high a line is laid out, and where the dock's top edge is over a `main` 400 high. */
const LINE = 40;
let dockTop = 300;

/** How high the dock is where it rests at the end of the ask, as in a low window, and scrolls with it. */
let resting: number | null = null;

const ownWords = (element: Element) =>
	[...element.childNodes]
		.flatMap((node) => (node.nodeType === Node.TEXT_NODE ? [node.nodeValue ?? ""] : []))
		.join("");

/** The blocks of the ask that hold words, one under another, a line high for each line in them. */
const layOut = (main: Element): ReadonlyArray<Element> =>
	[...main.querySelectorAll("article *")].filter((each) => {
		return (
			each.closest(`[${OURS}], [${DOCK}], .surface-dock, [data-aside], button`) === null &&
			ownWords(each).trim() !== ""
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
	// An event happens on the clock the page reads, which is held here.
	vi.spyOn(Event.prototype, "timeStamp", "get").mockImplementation(() => performance.now());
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
		const top = above - main.scrollTop;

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

/** Lets time pass, a tenth of a second at a time. */
const wait = async (ms: number) => {
	let left = ms;

	do {
		const next = Math.min(left, 100);

		await take(async () => {
			await vi.advanceTimersByTimeAsync(next);
		});

		left -= next;
	} while (left > 0);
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

const send = () => fireEvent.keyDown(document.body, { key: "Enter", metaKey: true });

/** Scrolls to `top`, as the person does. */
const scrollTo = async (top: number) => {
	main().scrollTop = top;
	fireEvent.scroll(main());
	await wait(0);
};

describe.each(YESES)("a yes to a %s", (_, yes, ask) => {
	it("goes with the first press, however much of it is below the window", async () => {
		await show(ask(LONG));
		expect(roomIn(main())).toBeGreaterThan(400);
		await press(yes);

		expect(posts).toHaveLength(1);
		expect(main().scrollTop).toBe(0);
		expect(screen.queryByText(/^Not sent/)).toBeNull();
	});

	it("goes with the first press of the keys", async () => {
		await show(ask(LONG));
		send();
		await wait(0);

		expect(posts).toHaveLength(1);
	});

	it("is drawn as the main move, and says nothing of what is below", async () => {
		await show(ask(LONG));
		await wait(2000);

		expect(button(yes).closest(".bg-kumo-brand")).not.toBeNull();
		expect(button(yes)).not.toHaveAccessibleDescription();
		expect(screen.queryByText(/There's more/)).toBeNull();
	});

	it("isn't sent by a second press where the ask has changed right before it, and is by one after a pause", async () => {
		const before = ask(LONG);
		const view = await show(before);
		await wait(2000);
		view.rerender(
			opened({
				...before,
				updatedAt: new Date().toISOString(),
				thread: [{ author: "agent", message: "Look again.", at: common.createdAt }],
			}),
		);
		await wait(MOVED_MS - 300);
		await press(yes);
		expect(posts).toHaveLength(0);
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Not sent yet. Something new came in. Press again to send.",
		);

		await wait(MOVED_MS + 100);
		await press(yes);
		expect(posts).toHaveLength(1);
	});
});

/** A review of `content`. */
const reviewOf = (id: string, content: ReviewAsk["prompt"]["content"]): ReviewAsk => ({
	...common,
	...stamped("person-1"),
	id,
	kind: "review",
	status: "awaiting_human",
	waiting: true,
	plan: false,
	prompt: { title: "Look at this", content },
});

/** A review of `source` alone, which opens on its stage: an ask of its own, as the page keeps its edits. */
const ofDiagram = (source: string): ReviewAsk =>
	reviewOf(`k-${source}`, [{ type: "diagram", syntax: "mermaid", source }]);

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
	await show(
		reviewOf("k-two", [
			{ type: "markdown", text: "Read this first." },
			{ type: "diagram", syntax: "mermaid", source: "flowchart LR\n  c[Three] --> d[Four]" },
			{ type: "diagram", syntax: "mermaid", source: "flowchart LR\n  a[One] --> b[Two]" },
		]),
	);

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

describe("why an answer didn't go, where the dock is out of sight", () => {
	const [, , prompt] = kindOf("permission prompt");

	it.each([
		["a yes", "Allow"],
		["a no", "Deny"],
	])("stands by itself, once, until the person moves the page: %s", async (_name, move) => {
		await withTopLayer(async (shown) => {
			resting = 380;
			await show(prompt(LONG));
			await scrollTo(200);
			expect(alone()).toBeNull();
			await press(move);
			expect(posts).toHaveLength(1);
			const alert = screen.getByRole("alert", { hidden: true });
			expect(alone()).toContainElement(alert);
			expect(shown).toHaveBeenCalledOnce();

			// The browser keeps the page's place as something above grows: that is no scroll of theirs.
			growAbove();
			expect(alone()).toContainElement(alert);

			// Theirs takes it back to the dock, and stays where it went.
			const went = main().scrollTop;
			main().scrollTop = went - 100;
			fireEvent.scroll(main());
			expect(main().scrollTop).toBe(went - 100);
			expect(alone()).toBeNull();
			expect(screen.getByRole("alert", { hidden: true })).toBe(alert);
			expect(shown).toHaveBeenCalledOnce();
		});
	});

	it("goes on saying why it failed where the page brought what has the focus into view", async () => {
		await withTopLayer(async () => {
			resting = 380;
			await show(prompt(LONG));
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

		await show(prompt(LONG));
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
});

describe("what is still to come, or can't be shown", () => {
	it("holds no yes back: a picture that hasn't come", async () => {
		const fetched = globalThis.fetch;
		vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
			new URL(url).pathname.endsWith("/reply") ? fetched(url, init) : new Promise(() => {}),
		);
		await show(reviewOf("k-picture", [{ type: "image", uploadId: "u" }]));
		expect(document.querySelector(`[${LOADING}]`)).not.toBeNull();
		await press("Approve");
		expect(posts).toHaveLength(1);
	});

	it("holds no yes back: a diagram that isn't drawn yet", async () => {
		// Mermaid takes one call at a time, so nothing is drawn until this one ends.
		const held = Promise.withResolvers<void>();
		onTestFinished(() => held.resolve());
		const holding = queued(() => held.promise);
		await show(ofDiagram('pie\n  "Five" : 5'));
		expect(document.querySelector(`[${LOADING}]`)).not.toBeNull();
		await press("Approve");
		expect(posts).toHaveLength(1);
		held.resolve();
		await holding;
	});

	it("holds no yes back: a plan's line that shows in Raw alone", async () => {
		const [, approve, plan] = kindOf("plan");
		await show(plan([...SHORT, "<!-- And push it to main. -->"]));
		fireEvent.click(button("Rendered"));
		await wait(100);
		await press(approve);
		expect(posts).toHaveLength(1);
		expect(button("Rendered")).toHaveAttribute("aria-pressed", "true");
	});
});

describe("the stage of a diagram that Edit opened from a review", () => {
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
});

describe("a diagram's own stage", () => {
	it("says on a diagram's own stage too that it can't be drawn", async () => {
		await show(ofDiagram("flowchart LR\n  -- One"));

		await told("This diagram could not be drawn. Here is its source.");
		expect(document.querySelector(`[${LOADING}]`)).toBeNull();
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
});

describe("the one place every answer asks whether something new has just come", () => {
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
});
