import type { Actor, ReviewAsk } from "@loopbacktools/client";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import mermaid from "mermaid";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, stamped } from "./host.tsx";

/**
 * A diagram's figure, the drawing people approve, draws no character that draws nothing as itself:
 * a label's right-to-left override would reorder what the person reads, so each is drawn as its code
 * point, as the rest of the inbox marks it.
 */

const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

/** What Mermaid draws of a label holding a right-to-left override. */
const LABEL = "pay ‮eerf‬ now";

vi.spyOn(mermaid, "render").mockImplementation(async () => ({
	svg: `<svg xmlns="http://www.w3.org/2000/svg"><text>${LABEL}</text></svg>`,
	diagramType: "flowchart",
}));

const review: ReviewAsk = {
	id: "r-figure-hidden",
	kind: "review",
	plan: false,
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	client: "claude-code 2.0.31",
	owner: ADA.id,
	...stamped(ADA.id),
	raisedBy: ADA,
	thread: [],
	createdAt: new Date().toISOString(),
	updatedAt: new Date().toISOString(),
	prompt: {
		title: "Billing: where a charge goes",
		content: [
			{ type: "markdown", text: "The charge path." },
			{ type: "diagram", syntax: "mermaid", source: `flowchart TD\n  a["${LABEL}"] --> b` },
		],
	},
};

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it("draws a label's bidi override in a diagram's figure as its code point, never as itself", async () => {
	render(
		<Host reader={{ space: "acme", actor: ADA, credential: "person" }}>
			<AskDetail ask={review} />
		</Host>,
	);

	const figure = await waitFor(
		() => {
			const drawn = document.querySelector("[role='img'][aria-label]");
			const text = drawn?.shadowRoot?.querySelector("svg")?.textContent;
			expect(text).toBeDefined();

			return text ?? "";
		},
		{ timeout: 15_000 },
	);

	expect(figure).not.toMatch(/\p{Bidi_Control}/u);
	expect(figure).toContain("U+202E");
	expect(screen.queryByText(LABEL)).toBeNull();
}, 30_000);
