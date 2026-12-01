import type { Ask } from "@loopbacktools/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER, stamped } from "./host.tsx";
import { common } from "./kinds.ts";

/** A diagram in a question's context, as a fenced block naming Mermaid. */
const SOURCE = "flowchart LR\n  Queue --> Worker";

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out.
vi.spyOn(mermaid, "render").mockImplementation(async () => ({
	svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
	diagramType: "flowchart",
}));

const asked: Ask = {
	...common,
	waiting: true,
	status: "awaiting_human",
	...stamped("person-1"),
	id: "q-diagram",
	kind: "question",
	prompt: {
		questions: [{ question: "Put the worker after the queue?" }],
		context: `Where it would sit:\n\n\`\`\`mermaid\n${SOURCE}\n\`\`\`\n\nAnd a command:\n\n\`\`\`sh\npnpm deploy\n\`\`\`\n`,
	},
};

beforeEach(() => {
	vi.stubGlobal("fetch", async () => Response.json({}));
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it("draws a Mermaid fence in a question's context as a diagram, its source read only behind Source", async () => {
	const user = userEvent.setup();

	const { container } = render(
		<Host reader={READER}>
			<AskDetail ask={asked} />
		</Host>,
	);

	const source = await screen.findByRole("button", { name: "Source" });
	expect(await screen.findByRole("img", { name: "A diagram" })).toBeInTheDocument();
	expect(container.querySelector("[data-drawn]")).not.toBeNull();
	expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
	const figure = source.closest("figure");

	if (figure === null) {
		throw new Error("Source isn't on a figure.");
	}

	expect(within(figure).queryByText(/Queue/)).toBeNull();
	await user.click(source);
	expect(within(figure).getAllByText(/Queue/).length).toBeGreaterThan(0);
	// Any other fence is still code.
	expect(screen.getByText("pnpm deploy")).toBeVisible();
});
