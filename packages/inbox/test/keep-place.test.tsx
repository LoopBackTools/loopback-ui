import type { ActionAsk, Ask, Entry, QuestionAsk, ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { forgetDrafts, sweepDrafts } from "../src/drafts.ts";
import { focusHeading } from "../src/heading.ts";
import { Host, READER, stamped } from "./host.tsx";

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
	vi.stubGlobal("ResizeObserver", Observer);
	const style = document.createElement("style");
	style.textContent = CONTENTS;
	document.head.append(style);
});

afterEach(() => {
	cleanup();
	document.head.replaceChildren();
	watched.clear();
	localStorage.clear();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const at = "2026-11-23T10:00:00.000Z";

const base = {
	waiting: true,
	thread: [],
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	client: "claude-code 2.0.31",
	status: "awaiting_human" as const,
	createdAt: at,
	updatedAt: at,
	version: 1,
};

const host: QuestionAsk = {
	...base,
	id: "q-host",
	kind: "question",
	prompt: {
		questions: [{ question: "Which host?", options: [{ label: "Neon" }, { label: "Supabase" }] }],
	},
};

const several: QuestionAsk = {
	...base,
	id: "q-several",
	kind: "question",
	prompt: {
		questions: [
			{ question: "Which host?", header: "Host", options: [{ label: "Neon" }] },
			{ question: "Which region?", header: "Region", options: [{ label: "Frankfurt" }] },
			{
				question: "What runs before each deploy?",
				header: "Checks",
				multiSelect: true,
				options: [{ label: "Seed check" }],
			},
		],
	},
};

const vault: ActionAsk = {
	...base,
	id: "a-vault",
	kind: "action",
	prompt: { title: "Add the Stripe key to the vault", steps: "1. Open the vault.\n" },
};

const plan: ReviewAsk = {
	...base,
	id: "p-plan",
	kind: "review",
	plan: true,
	prompt: {
		title: "Move the dead letters to R2",
		content: [{ type: "markdown", filename: "plan.md", text: "Keep them for 30 days." }],
	},
};

const review: ReviewAsk = {
	...base,
	id: "r-copy",
	kind: "review",
	plan: false,
	prompt: {
		title: "Pricing page copy",
		content: [{ type: "markdown", text: "Start free, then pay per seat." }],
	},
};

/** `ask` at its next version: the agent changed it, keeping what it `replaced`. */
const changed = <A extends QuestionAsk | ReviewAsk>(
	ask: A,
	replaced: Extract<Entry, { readonly author: "agent" }>["replaced"],
): A => ({
	...ask,
	version: ask.version + 1,
	thread: [...ask.thread, { author: "agent", message: "Changed it.", replaced, at }],
});

/** Another ask to go to and come back from. */
const other: QuestionAsk = {
	...base,
	id: "q-other",
	kind: "question",
	prompt: { questions: [{ question: "Ship it?", options: [{ label: "Yes" }] }] },
};

/** One ask open at a time, as the inbox opens them, in one inbox for the life of the test. */
const opened = (ask: Ask) => (
	<Host reader={READER}>
		<main style={{ overflowY: "auto" }}>
			<AskDetail ask={ask} />
		</main>
	</Host>
);

/** One ask open at a time under React's StrictMode, as the playground draws the inbox. */
const strictly = (ask: Ask) => <StrictMode>{opened(ask)}</StrictMode>;

/**
 * Scrolls `main` to `top`, as the person scrolling it does: their wheel turns, and the browser says
 * so as it scrolls.
 */
const scrollTo = (main: HTMLElement, top: number) => {
	main.dispatchEvent(new Event("wheel"));
	main.scrollTop = top;
	main.dispatchEvent(new Event("scroll"));
};

/** The inbox's `main`, which scrolls an ask. */
const mainOf = (container: HTMLElement): HTMLElement => {
	const main = container.querySelector("main");

	if (main === null) {
		throw new Error("No main.");
	}

	return main;
};

/** What a browser draws no box for, as the page's own styles say. */
const CONTENTS = ".contents { display: contents; }";

/** Every element a `ResizeObserver` watches, with what it calls when one of them changes size. */
const watched = new Map<Element, Set<ResizeObserverCallback>>();

/**
 * A `ResizeObserver` as a browser has one: it hears of a box that changes size, never of an element
 * that draws no box of its own (`display: contents`).
 */
class Observer {
	readonly #heard: ResizeObserverCallback;
	readonly #watching = new Set<Element>();

	constructor(heard: ResizeObserverCallback) {
		this.#heard = heard;
	}

	observe(element: Element) {
		this.#watching.add(element);
		watched.set(element, (watched.get(element) ?? new Set()).add(this.#heard));
	}

	unobserve(element: Element) {
		this.#watching.delete(element);
		watched.get(element)?.delete(this.#heard);
	}

	disconnect() {
		for (const element of this.#watching) {
			watched.get(element)?.delete(this.#heard);
		}

		this.#watching.clear();
	}
}

/**
 * Lays `main` out as a browser would, 500 high, holding `height` of the ask, which it can't scroll
 * past; `grow` makes the ask that high as late content arrives, and tells every box around the
 * ask's card that it changed size, as a browser's `ResizeObserver` does.
 */
const laidOut = (main: HTMLElement) => {
	const page = {
		height: 2000,
		grow: (height: number) => {
			page.height = height;
			const card = main.querySelector("article");

			for (const [element, heard] of watched) {
				const box = getComputedStyle(element).display !== "contents";

				if (box && card !== null && element.contains(card)) {
					for (const each of heard) {
						// SAFETY: what a browser passes is not read by the inbox.
						// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the observer is never read back
						each([], {} as ResizeObserver);
					}
				}
			}
		},
	};

	// Never further down than what is laid out reaches: less, where the ask gets shorter.
	const within = (to: number) => Math.max(0, Math.min(to, page.height - 500));
	let top = 0;
	Object.defineProperty(main, "clientHeight", { configurable: true, get: () => 500 });
	Object.defineProperty(main, "scrollHeight", { configurable: true, get: () => page.height });
	Object.defineProperty(main, "scrollTop", {
		configurable: true,
		get: () => within(top),
		set: (to: number) => {
			top = within(to);
		},
	});

	return page;
};

/** The reply that closed `host`, the last of its thread. */
const closing = {
	author: "human" as const,
	reply: {
		outcome: "answered" as const,
		version: 1,
		answers: [{ question: "Which host?", selected: ["Neon"] }],
	},
	at,
};

/** Opens `ask`, then goes to another and comes back to it. */
const awayAndBack = (rerender: (ui: ReturnType<typeof opened>) => void, ask: Ask) => {
	rerender(opened(other));
	expect(screen.getByText("Ship it?")).toBeVisible();
	rerender(opened(ask));
};

describe("going to another ask and coming back", () => {
	it("keeps words that read as a secret, which storage never takes, for as long as the page holds the inbox", async () => {
		const user = userEvent.setup();
		const secret = "sk_live_51Hx9fKz8abcdefgh";
		const { rerender } = render(opened(host));
		await user.type(screen.getByRole("textbox", { name: "Your answer" }), `Use ${secret}`);
		awayAndBack(rerender, host);
		expect(screen.getByRole("textbox", { name: "Your answer" })).toHaveValue(`Use ${secret}`);

		const kept = Array.from({ length: localStorage.length }, (_, index) => {
			const key = localStorage.key(index);

			return key === null ? "" : `${key}=${localStorage.getItem(key)}`;
		});

		expect(kept.join("\n")).not.toContain("sk_live");
	});

	it("keeps none of it once the person has signed out", async () => {
		const user = userEvent.setup();
		const { rerender } = render(opened(host));
		await user.type(screen.getByRole("textbox", { name: "Your answer" }), "Neon for now");
		rerender(opened(other));
		forgetDrafts();
		rerender(opened(host));
		expect(screen.getByRole("textbox", { name: "Your answer" })).toHaveValue("");
	});

	it("keeps an action's dock asking why the person can't, with their reason", async () => {
		const user = userEvent.setup();
		const { rerender } = render(opened(vault));
		await user.click(screen.getByRole("button", { name: /Can't do this/ }));
		await user.type(screen.getByRole("textbox", { name: "Can't do this" }), "No access to it");
		awayAndBack(rerender, vault);
		expect(screen.getByRole("textbox", { name: "Can't do this" })).toHaveValue("No access to it");
	});

	it("keeps a plan shown as written", async () => {
		const user = userEvent.setup();
		const { rerender } = render(opened(plan));
		await user.click(screen.getByRole("button", { name: "Raw" }));
		awayAndBack(rerender, plan);
		expect(screen.getByRole("button", { name: "Raw" })).toHaveAttribute("aria-pressed", "true");
	});

	it("keeps a comment being written on a review open, with its words", async () => {
		const user = userEvent.setup();
		const { rerender } = render(opened(review));
		await user.click(screen.getByRole("button", { name: /^Comment on part 1/ }));
		await user.type(screen.getByRole("textbox", { name: "Comment" }), "Say per seat sooner");
		awayAndBack(rerender, review);
		expect(screen.getByRole("textbox", { name: "Comment" })).toHaveValue("Say per seat sooner");
	});

	it("keeps the question the person opened among several", async () => {
		const user = userEvent.setup();
		const { rerender } = render(opened(several));
		await user.click(screen.getByRole("button", { name: /^Checks/ }));
		expect(screen.getByRole("heading", { name: "What runs before each deploy?" })).toBeVisible();
		awayAndBack(rerender, several);
		expect(screen.getByRole("heading", { name: "What runs before each deploy?" })).toBeVisible();
	});

	it("opens the next turn of several questions at the first not answered, whichever was open on the last", async () => {
		const user = userEvent.setup();
		const { rerender } = render(opened(several));
		await user.click(screen.getByRole("button", { name: /^Checks/ }));
		rerender(opened(changed(several, { kind: "question", version: 1, prompt: several.prompt })));
		expect(screen.getByRole("heading", { name: "Which host?" })).toBeVisible();
		expect(screen.queryByRole("heading", { name: "What runs before each deploy?" })).toBeNull();
	});

	it("lets go of a comment being written on a review's last version, its words kept as a draft", async () => {
		const user = userEvent.setup();
		const { rerender } = render(opened(review));
		await user.click(screen.getByRole("button", { name: /^Comment on part 1/ }));
		await user.type(screen.getByRole("textbox", { name: "Comment" }), "Say per seat sooner");
		rerender(opened(changed(review, { kind: "review", version: 1, prompt: review.prompt })));
		expect(screen.queryByRole("textbox", { name: "Comment" })).toBeNull();
		expect(screen.getByText("Say per seat sooner")).toBeVisible();
	});

	it("holds the place it was left at while what is in it lays out late, as a picture arrives", () => {
		const { rerender, container } = render(opened(host));
		const main = mainOf(container);
		const page = laidOut(main);
		scrollTo(main, 250);
		rerender(opened(other));
		// Back before its pictures are in: nothing to scroll yet.
		page.height = 500;
		rerender(opened(host));
		expect(main.scrollTop).toBe(0);
		page.grow(2000);
		expect(main.scrollTop).toBe(250);
	});

	it("holds the place it was left at under StrictMode, which lets go of the view and draws it again", () => {
		const { rerender, container } = render(strictly(host));
		const main = mainOf(container);
		const page = laidOut(main);
		scrollTo(main, 250);
		rerender(strictly(other));
		page.height = 500;
		rerender(strictly(host));
		page.grow(2000);
		expect(main.scrollTop).toBe(250);
	});

	it("lets go of the place an ask was left at once it closes", () => {
		const { rerender, container } = render(opened(host));
		const main = mainOf(container);
		scrollTo(main, 250);
		rerender(opened(other));
		sweepDrafts([{ ...host, status: "closed", thread: [closing] }]);
		rerender(opened(host));
		expect(main.scrollTop).toBe(0);
	});

	it("is scrolled where the person left it, each ask its own place", () => {
		const { rerender, container } = render(opened(host));
		const main = container.querySelector("main");

		if (main === null) {
			throw new Error("No main.");
		}

		scrollTo(main, 250);
		rerender(opened(other));
		scrollTo(main, 40);
		rerender(opened(host));
		expect(main.scrollTop).toBe(250);
		rerender(opened(other));
		expect(main.scrollTop).toBe(40);
	});
});

/** A review with a picture in the agent's words, which comes when the test says so. */
const pictured: ReviewAsk = {
	...review,
	id: "r-pictured",
	prompt: {
		title: "Pricing page",
		content: [{ type: "markdown", text: "![The page](data:image/png;base64,AAAA)\n\nPer seat." }],
	},
};

describe("an ask held in place while it loads", () => {
	let isIn = false;

	beforeEach(() => {
		isIn = false;
		vi.useFakeTimers();
		vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockImplementation(() => isIn);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	/** The ask left at 250 and opened again, its picture still to come, and drawn since. */
	const held = () => {
		const { rerender, container } = render(opened(pictured));
		const main = mainOf(container);
		const page = laidOut(main);
		scrollTo(main, 250);
		rerender(opened(other));
		rerender(opened(pictured));
		act(() => {
			vi.advanceTimersByTime(3000);
		});

		/** Its picture comes, or fails to, and with it the ask is as high as this. */
		const comes = (event: "load" | "error", height: number) => {
			isIn = true;
			main.querySelector("img")?.dispatchEvent(new Event(event));
			page.grow(height);
		};

		/** Whether it still goes back to where it is held as something in it changes size. */
		const isHeld = () => {
			const at = main.scrollTop;
			main.scrollTop = 90;
			page.grow(page.height + 100);
			const is = main.scrollTop === 250;
			main.scrollTop = is ? at : 90;

			return is;
		};

		return { main, page, comes, isHeld };
	};

	it("is still held when a picture takes three seconds, and let go once it has come", () => {
		const { isHeld, comes } = held();
		expect(isHeld()).toBe(true);
		comes("load", 2600);
		expect(isHeld()).toBe(false);
	});

	it("is let go once its picture has failed to come", () => {
		const { isHeld, comes } = held();
		comes("error", 2100);
		expect(isHeld()).toBe(false);
	});

	it("is let go at once where nothing in it is still to come", () => {
		isIn = true;
		expect(held().isHeld()).toBe(false);
	});

	it("is let go as the focus moves with no key, as by a screen reader", () => {
		const { isHeld } = held();
		expect(isHeld()).toBe(true);
		act(() => screen.getByRole("button", { name: "Approve" }).focus());
		expect(isHeld()).toBe(false);
	});

	it("is held on as the inbox puts the focus on its heading", () => {
		const { main, isHeld } = held();
		act(() => {
			focusHeading(main);
		});
		expect(document.activeElement).toHaveTextContent("Pricing page");
		expect(isHeld()).toBe(true);
	});

	it("is let go as the page is scrolled some other way, as by a search in it", () => {
		const { main, isHeld } = held();
		main.scrollTop = 700;
		main.dispatchEvent(new Event("scroll"));
		expect(isHeld()).toBe(false);
	});

	it("is held on where the browser scrolls it itself, as what is in it changes size", () => {
		const { main, page, isHeld } = held();
		page.height = 600;
		main.dispatchEvent(new Event("scroll"));
		expect(main.scrollTop).toBe(100);
		page.height = 2000;
		expect(isHeld()).toBe(true);
	});
});
