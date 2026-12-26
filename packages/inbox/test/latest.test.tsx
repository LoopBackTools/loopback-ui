import type { ActionAsk, Ask, Entry, QuestionAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER, stamped } from "./host.tsx";

/**
 * jsdom lays nothing out, so this is a browser's layout as far as the latest message goes: every
 * innermost block of words and every turn of the thread 40 high, one under another in the order they
 * are read, then what the ask is answered with (`data-answer`) as one block, from the top of the `main`
 * that scrolls them, 400 high, with the dock over its foot from 320 down.
 */
const LAID_OUT =
	"p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, dt, dd, figcaption, [data-turn]";

const LINE = 40;
const DOCK_TOP = 320;

/** A phone's bar at the top of what scrolls, which stays over it: 44 high, as `PhoneBar` is drawn. */
const BAR = 44;

/** How high the thread's latest turn is laid out: a line, unless a test says. */
let latestHigh = LINE;

/** How high what the ask is answered with is laid out: two lines, unless a test says. */
let answerHigh = 2 * LINE;

const laidOutIn = (main: Element) =>
	[...main.querySelectorAll(LAID_OUT)].filter(
		(each) =>
			each.matches("[data-turn]") ||
			(each.closest("[data-turn], [data-answer]") === null &&
				each.querySelector(LAID_OUT) === null &&
				(each.textContent ?? "").trim() !== ""),
	);

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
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

		if (this.matches(".surface-dock")) {
			return new DOMRect(0, DOCK_TOP, 800, 400 - DOCK_TOP);
		}

		if (this.matches("[data-phone-bar]")) {
			return new DOMRect(0, 0, 800, BAR);
		}

		const laid = laidOutIn(main);

		if (this.matches("[data-answer]")) {
			const above =
				(laid.length - 1) * LINE + (laid.at(-1)?.matches("[data-turn]") ? latestHigh : LINE);

			return new DOMRect(0, above - main.scrollTop, 800, answerHigh);
		}

		const at = laid.indexOf(this);
		const high = this.matches("[data-turn]") && at === laid.length - 1 ? latestHigh : LINE;

		return at < 0 ? new DOMRect(0, 0, 0, 0) : new DOMRect(0, at * LINE - main.scrollTop, 800, high);
	});
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	latestHigh = LINE;
	answerHigh = 2 * LINE;
});

/** A moment `count` minutes after the ask was sent, twenty minutes ago. */
const minutes = (count: number) => new Date(Date.now() - (20 - count) * 60_000).toISOString();

const context = Array.from({ length: 20 }, (_, at) => `Context line ${at + 1}.`).join("\n\n");

const base = {
	waiting: true,
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	client: "claude-code 2.0.31",
	status: "awaiting_human" as const,
	createdAt: minutes(0),
	updatedAt: minutes(10),
};

const asked: Entry = {
	author: "human",
	reply: { outcome: "follow_up", question: "Does R2 charge to read them back?" },
	at: minutes(5),
};

const RETENTION = { question: "How long should dead letters be kept?", context };

/** Asked back, and answered with a change: the agent added a choice as it answered. */
const retention: QuestionAsk = {
	...base,
	id: "q-retention",
	kind: "question",
	version: 2,
	prompt: {
		questions: [
			{ question: RETENTION.question, options: [{ label: "30 days" }, { label: "90 days" }] },
		],
		context: RETENTION.context,
	},
	thread: [
		asked,
		{
			author: "agent",
			message: "No: R2 has no egress fees. I've added 90 days.",
			replaced: {
				kind: "question",
				version: 1,
				prompt: {
					questions: [{ question: RETENTION.question, options: [{ label: "30 days" }] }],
					context: RETENTION.context,
				},
			},
			at: minutes(10),
		},
	],
};

/** Another ask, with nothing said on it yet. */
const fresh: QuestionAsk = {
	...base,
	id: "q-fresh",
	kind: "question",
	version: 1,
	thread: [],
	prompt: { questions: [{ question: "Ship it?", options: [{ label: "Yes" }] }], context },
};

const opened = (ask: Ask) => (
	<Host reader={READER}>
		<main style={{ overflowY: "auto" }}>
			<AskDetail ask={ask} />
		</main>
	</Host>
);

/** `ask` opened under React's StrictMode, as the playground draws the inbox. */
const strictly = (ask: Ask) => <StrictMode>{opened(ask)}</StrictMode>;

const mainOf = (container: HTMLElement): HTMLElement => {
	const main = container.querySelector("main");

	if (main === null) {
		throw new Error("No main.");
	}

	return main;
};

/** Where the foot of the thread's latest turn sits in `main`, or of what it is answered with. */
const latestFoot = (main: HTMLElement) =>
	(
		main.querySelector("[data-answer]") ?? [...main.querySelectorAll("[data-turn]")].at(-1)
	)?.getBoundingClientRect().bottom;

/** The words of each turn of the thread, in the order they are drawn. */
const turns = (main: HTMLElement) =>
	[...main.querySelectorAll("[data-turn]")].map((turn) => turn.textContent ?? "");

/**
 * Scrolls `main` to `top`, as the person scrolling it does: their wheel turns, and the browser says
 * so as it scrolls.
 */
const scrollTo = (main: HTMLElement, top: number) => {
	main.dispatchEvent(new Event("wheel"));
	main.scrollTop = top;
	main.dispatchEvent(new Event("scroll"));
};

describe("the thread", () => {
	it("reads oldest first: a question asked back, then the agent's answer that came with a change", () => {
		const { container } = render(opened(retention));
		const main = mainOf(container);
		expect(turns(main)).toEqual([
			expect.stringContaining("Does R2 charge to read them back?"),
			expect.stringContaining("No: R2 has no egress fees."),
		]);
		// Nothing of either is pulled up over the question: the change says only that it changed.
		const heading = screen.getByRole("heading", { level: 1 });
		const changed = screen.getByText(/^Changed .* ago\.$/);
		expect(changed.textContent).not.toContain("egress");

		for (const turn of main.querySelectorAll("[data-turn]")) {
			expect(heading.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		}

		expect(screen.getAllByText(/No: R2 has no egress fees/)).toHaveLength(1);
	});

	it("keeps an action's can't in its place, before the other way the agent answered it with", () => {
		const steps = "1. Open the vault.\n";

		const action: ActionAsk = {
			...base,
			id: "a-vault",
			kind: "action",
			version: 2,
			prompt: { title: "Ask Priya to add the key", steps },
			thread: [
				{
					author: "human",
					reply: { outcome: "cant_do", version: 1, reason: "I have no access to the vault." },
					at: minutes(5),
				},
				{
					author: "agent",
					message: "Then Priya can add it.",
					replaced: { kind: "action", version: 1, prompt: { title: "Add the key", steps } },
					at: minutes(10),
				},
			],
		};

		const { container } = render(opened(action));
		expect(turns(mainOf(container))).toEqual([
			expect.stringContaining("I have no access to the vault."),
			expect.stringContaining("Then Priya can add it."),
		]);
		expect(screen.queryByText(/said: I have no access/)).toBeNull();
	});
});

describe("where an ask opens", () => {
	it("opens at the latest message, the foot of what it is answered with just above the dock", () => {
		const { container } = render(opened(retention));
		const main = mainOf(container);
		expect(latestFoot(main)).toBe(DOCK_TOP - 16);
		// The message itself is in view above it.
		const latest = [...main.querySelectorAll("[data-turn]")].at(-1);
		expect(latest?.getBoundingClientRect().top).toBe(DOCK_TOP - 16 - answerHigh - LINE);
	});

	it("opens at the head of the latest message where what it is answered with doesn't fit under it", () => {
		answerHigh = 600;
		const { container } = render(opened(retention));
		const latest = [...mainOf(container).querySelectorAll("[data-turn]")].at(-1);
		expect(latest?.getBoundingClientRect().top).toBe(16);
	});

	it("opens an ask nothing has been said on at its top", () => {
		const { container, rerender } = render(opened(retention));
		const main = mainOf(container);
		expect(main.scrollTop).toBeGreaterThan(0);
		rerender(opened(fresh));
		expect(main.scrollTop).toBe(0);
	});

	it("comes back to where the person left it, on the same turn", () => {
		const { container, rerender } = render(opened(retention));
		const main = mainOf(container);
		scrollTo(main, 80);
		rerender(opened(fresh));
		rerender(opened(retention));
		expect(main.scrollTop).toBe(80);
	});

	it("comes back at the latest message where a new turn arrived since", () => {
		const { container, rerender } = render(opened(retention));
		const main = mainOf(container);
		scrollTo(main, 80);
		rerender(opened(fresh));

		rerender(
			opened({
				...retention,
				thread: [...retention.thread, { ...asked, at: minutes(12) }],
				status: "awaiting_agent",
			}),
		);

		expect(latestFoot(main)).toBe(DOCK_TOP - 16);
	});

	it("holds a new turn's latest message in view as late content lays out under StrictMode, drawn again on the same turn", () => {
		const heard = new Set<ResizeObserverCallback>();
		vi.stubGlobal(
			"ResizeObserver",
			class {
				readonly #heard: ResizeObserverCallback;
				constructor(callback: ResizeObserverCallback) {
					this.#heard = callback;
				}
				observe() {
					heard.add(this.#heard);
				}
				unobserve() {}
				disconnect() {
					heard.delete(this.#heard);
				}
			},
		);

		const { container, rerender } = render(strictly(retention));
		const main = mainOf(container);

		const next: QuestionAsk = {
			...retention,
			version: 3,
			thread: [
				...retention.thread,
				{ author: "agent", message: "One more thing: 90 days is the default.", at: minutes(11) },
			],
		};

		rerender(strictly(next));
		rerender(strictly({ ...next, updatedAt: minutes(12) }));
		// Something above it laid out late and moved it; the hold puts it back.
		main.scrollTop = 0;

		for (const each of heard) {
			// SAFETY: what a browser passes is not read by the inbox.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the observer is never read back
			each([], {} as ResizeObserver);
		}

		expect(latestFoot(main)).toBe(DOCK_TOP - 16);
	});

	it("holds a new turn's latest message in view where the focus was in the dock, and is put back there", () => {
		const heard = new Set<ResizeObserverCallback>();
		vi.stubGlobal(
			"ResizeObserver",
			class {
				readonly #heard: ResizeObserverCallback;
				constructor(callback: ResizeObserverCallback) {
					this.#heard = callback;
				}
				observe() {
					heard.add(this.#heard);
				}
				unobserve() {}
				disconnect() {
					heard.delete(this.#heard);
				}
			},
		);

		const { container, rerender } = render(opened(retention));
		const main = mainOf(container);
		act(() => screen.getByRole("textbox").focus());
		rerender(
			opened({
				...retention,
				version: 3,
				thread: [
					...retention.thread,
					{ author: "agent", message: "One more thing: 90 days is the default.", at: minutes(11) },
				],
			}),
		);
		expect(screen.getByRole("textbox")).toHaveFocus();
		main.scrollTop = 0;

		for (const each of heard) {
			// SAFETY: what a browser passes is not read by the inbox.
			// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the observer is never read back
			each([], {} as ResizeObserver);
		}

		expect(latestFoot(main)).toBe(DOCK_TOP - 16);
	});

	// A turn that says what came back on a review's comments is often taller than the room above the
	// dock: its head is brought to the top, under a phone's bar, which stays over what scrolls.
	it("opens at the head of a latest turn taller than the room, at the top", () => {
		latestHigh = 600;
		const { container } = render(opened(retention));
		const latest = [...mainOf(container).querySelectorAll("[data-turn]")].at(-1);
		expect(latest?.getBoundingClientRect().top).toBe(16);
	});

	it("opens a phone at the head of a latest turn taller than the room, under its bar", () => {
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: false,
			media: query,
			addEventListener: () => {},
			removeEventListener: () => {},
		}));
		latestHigh = 600;
		const { container } = render(opened(retention));
		const latest = [...mainOf(container).querySelectorAll("[data-turn]")].at(-1);
		expect(latest?.getBoundingClientRect().top).toBe(BAR + 16);
	});

	it("brings a new turn into view as it arrives", () => {
		const { container, rerender } = render(opened(retention));
		const main = mainOf(container);
		main.scrollTop = 0;

		rerender(
			opened({
				...retention,
				version: 3,
				thread: [
					...retention.thread,
					{ author: "agent", message: "One more thing: 90 days is the default.", at: minutes(11) },
				],
			}),
		);

		expect(turns(main).at(-1)).toContain("One more thing");
		expect(latestFoot(main)).toBe(DOCK_TOP - 16);
	});
});
