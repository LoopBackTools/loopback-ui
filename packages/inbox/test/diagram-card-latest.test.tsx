import type { Actor, ReviewAsk } from "@loopbacktools/client";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, stamped } from "./host.tsx";

const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

const at = new Date(Date.now() - 5 * 60_000).toISOString();

/** Long enough for Mermaid to load and say what type the diagram is. */
const PARSED = { timeout: 15_000 };

const prompt: ReviewAsk["prompt"] = {
	title: "Webhook retries",
	summary: "A queue, then a retry with backoff.",
	content: [{ type: "diagram", syntax: "mermaid", source: "flowchart TD\n  a --> b" }],
};

/** A review of one diagram, at the round its agent sent with an answer. */
const review: ReviewAsk = {
	id: "r-latest",
	kind: "review",
	plan: false,
	version: 2,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	client: "claude-code 2.0.31",
	owner: ADA.id,
	...stamped(ADA.id),
	raisedBy: ADA,
	createdAt: at,
	updatedAt: at,
	prompt,
	thread: [
		{ author: "human", by: ADA, at, reply: { outcome: "follow_up", question: "Why twice?" } },
		{
			author: "agent",
			at,
			message: "Round 2, with the retry once.",
			replaced: { kind: "review", version: 1, prompt },
		},
	],
};

/** The card's foot over the stage, and where the latest message starts and ends before it scrolls. */
const CARD = new DOMRect(0, 100, 600, 344);
const LATEST = { top: 900, height: 100 };

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
	// The one rule of the page's styles that says what scrolls.
	const style = document.createElement("style");
	style.textContent = ".overflow-y-auto { overflow-y: auto }";
	document.head.append(style);

	vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function rect(
		this: Element,
	) {
		if (this.matches("article")) {
			return CARD;
		}

		// The dock is at the stage's foot, well under the card.
		if (this.matches(".surface-dock")) {
			return new DOMRect(0, 760, 800, 80);
		}

		const turns = [...document.querySelectorAll("[data-turn]")];

		return this === turns.at(-1)
			? new DOMRect(0, LATEST.top - (this.closest("article")?.scrollTop ?? 0), 560, LATEST.height)
			: new DOMRect(0, 0, 0, 0);
	});
});

afterEach(() => {
	cleanup();
	document.head.querySelectorAll("style").forEach((style) => style.remove());
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("opens a diagram's card, which scrolls itself, at the latest message", async () => {
	render(
		<Host reader={{ space: "acme", actor: ADA, credential: "person" }}>
			<AskDetail ask={review} />
		</Host>,
	);

	const said = await screen.findByText("Round 2, with the retry once.", {}, PARSED);
	// The message's foot 16 above the card's.
	await waitFor(() =>
		expect(said.closest("article")?.scrollTop).toBe(
			LATEST.top + LATEST.height - (CARD.bottom - 16),
		),
	);
}, 30_000);
