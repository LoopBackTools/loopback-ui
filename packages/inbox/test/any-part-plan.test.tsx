import type { Actor, ReviewAsk } from "@loopbacktools/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, stamped } from "./host.tsx";

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out.
vi.spyOn(mermaid, "render").mockImplementation(async () => ({
	svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
	diagramType: "flowchart",
}));

const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

const at = new Date(Date.now() - 5 * 60_000).toISOString();

const FLOW = "flowchart LR\n  stripe --> webhooks";

const CAPTION = "Where a webhook goes";

/** A plan of its steps and a diagram, Ada's, under an id of its own. */
const planOf = (id: string, parts: Partial<ReviewAsk> = {}): ReviewAsk => ({
	id,
	kind: "review",
	plan: true,
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	client: "claude-code 2.0.31",
	owner: ADA.id,
	...stamped(ADA.id, undefined, ADA.id, true),
	raisedBy: ADA,
	thread: [],
	createdAt: at,
	updatedAt: at,
	prompt: {
		title: "Plan: move webhook retries onto a queue",
		content: [
			{
				type: "markdown",
				filename: "~/.claude/plans/webhook-retries.md",
				text: "# Plan: move webhook retries onto a queue\n\nRetry with backoff.",
			},
			{ type: "diagram", syntax: "mermaid", source: FLOW, caption: CAPTION },
		],
	},
	...parts,
});

/** Long enough for Mermaid to load and say what type the diagram is. */
const PARSED = { timeout: 15_000 };

afterEach(() => {
	cleanup();
	localStorage.clear();
});

const READ = { space: "acme", actor: ADA, credential: "person" } as const;

/** The diagram's figure, by its caption. */
const figureOf = async (): Promise<HTMLElement> => {
	const figure = (await screen.findByRole("img", { name: CAPTION }, PARSED)).closest("figure");

	if (figure === null) {
		throw new Error(`No figure for ${CAPTION}.`);
	}

	return figure;
};

describe("a Mermaid diagram in a closed plan", () => {
	it("has Source, opening its source read only, and no Edit", async () => {
		const user = userEvent.setup();
		render(
			<Host reader={READ}>
				<AskDetail ask={planOf("p-closed", { status: "closed", waiting: false, closedAt: at })} />
			</Host>,
		);
		const figure = await figureOf();
		expect(within(figure).queryByRole("button", { name: "Edit" })).toBeNull();
		await user.click(within(figure).getByRole("button", { name: "Source" }));
		const content = await screen.findByRole("textbox", { name: "Mermaid source" }, PARSED);
		expect(content).toHaveAttribute("contenteditable", "false");
	}, 20_000);
});
