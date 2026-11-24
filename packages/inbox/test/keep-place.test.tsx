import type { ActionAsk, Ask, QuestionAsk, ReviewAsk } from "@loopbacktools/client";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { forgetDrafts } from "../src/drafts.ts";
import { Host, READER, stamped } from "./host.tsx";

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});

afterEach(() => {
	cleanup();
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

/** Scrolls `main` to `top`, as the person scrolling it does: the browser says so as it scrolls. */
const scrollTo = (main: HTMLElement, top: number) => {
	main.scrollTop = top;
	main.dispatchEvent(new Event("scroll"));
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
