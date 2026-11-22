import type { Ask, QuestionAsk, ReviewAsk } from "@loopbacktools/client";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, stamped } from "./host.tsx";

/**
 * jsdom lays nothing out, so this is a browser's layout as far as a reading place goes: every
 * innermost block of words 40 high, one under another in the order they are read, from the top of
 * the `main` that scrolls them, 400 high. A view that draws more above a block draws it lower.
 */
const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, dt, dd, figcaption";
const LINE = 40;

const blocksIn = (main: Element) =>
	[...main.querySelectorAll(BLOCKS)].filter(
		(block) => block.querySelector(BLOCKS) === null && (block.textContent ?? "").trim() !== "",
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

		const at = blocksIn(main).indexOf(this);

		return at < 0 ? new DOMRect(0, 0, 0, 0) : new DOMRect(0, at * LINE - main.scrollTop, 800, LINE);
	});
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const lines = Array.from(
	{ length: 30 },
	(_, at) => `Context line ${String(at + 1).padStart(2, "0")}.`,
).join("\n\n");

const base = {
	waiting: true,
	thread: [],
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	status: "awaiting_human" as const,
	createdAt: "2026-11-21T10:00:00.000Z",
	updatedAt: "2026-11-21T10:00:00.000Z",
};

const question: QuestionAsk = {
	...base,
	id: "q1",
	kind: "question",
	version: 1,
	prompt: {
		questions: [
			{
				question: "Which way for this one?",
				options: [{ label: "This way" }, { label: "That way" }],
			},
		],
		context: lines,
	},
};

const plan: ReviewAsk = {
	...base,
	id: "p1",
	kind: "review",
	plan: true,
	version: 1,
	prompt: {
		title: "Move the dead letters to R2",
		content: [{ type: "markdown", text: lines, filename: "plan.md" }],
	},
};

/** The ask as its agent closed it, with its reason. */
const closedByItsAgent = <A extends QuestionAsk | ReviewAsk>(ask: A): A => ({
	...ask,
	status: "closed",
	closedAt: "2026-11-21T10:30:00.000Z",
	thread: [{ author: "agent", closed: "Shipped another way.", at: "2026-11-21T10:30:00.000Z" }],
});

const draw = (ask: Ask) => (
	<Host>
		<main style={{ overflowY: "auto" }}>
			<AskDetail ask={ask} />
		</main>
	</Host>
);

/** The words of the block at or nearest the top of `main`, and how far below its top it sits. */
const reading = (main: HTMLElement) => {
	const block = blocksIn(main).find((each) => each.getBoundingClientRect().bottom > 0);

	return { words: block?.textContent, offset: block?.getBoundingClientRect().top };
};

/** How far below the top of `main` the block with `words` sits. */
const offsetOf = (main: HTMLElement, words: string | null | undefined) =>
	blocksIn(main)
		.find((each) => each.textContent === words)
		?.getBoundingClientRect().top;

describe("the line the person is reading, when the ask is closed under them", () => {
	it.each([
		["a question", question],
		["a plan", plan],
	])("stays where it is on screen, for %s", (_, ask) => {
		const { rerender, container } = render(draw(ask));
		const main = container.querySelector("main");

		if (main === null) {
			throw new Error("No main.");
		}

		// Mid-way down, the line at the top part read.
		main.scrollTop = 14 * LINE + 15;
		const before = reading(main);
		expect(before.words).toMatch(/^Context line \d\d\.$/);
		expect(before.offset).toBe(-15);

		rerender(draw(closedByItsAgent(ask)));
		expect(container.textContent).toContain("Shipped another way.");
		expect(offsetOf(main, before.words)).toBeCloseTo(-15, 0);
	});
});
