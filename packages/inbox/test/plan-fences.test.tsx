import type { ReviewAsk } from "@loopbacktools/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CommentingLayer, useCommenting } from "../src/review/commenting.tsx";
import type { BlockDrawn } from "../src/review/commenting.tsx";
import { PLAN_LAYOUT } from "../src/review/notes.tsx";
import { Host, READER, stamped } from "./host.tsx";

const FIRST = "flowchart LR\n  Queue --> Worker";
const SECOND = "flowchart LR\n  Worker --> Store";
const EDITED = "flowchart LR\n  Worker --> Archive";

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out.
vi.spyOn(mermaid, "render").mockImplementation(async () => ({
	svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
	diagramType: "flowchart",
}));

/** A plan with a command and two Mermaid fences in its one markdown block. */
const plan: ReviewAsk = {
	id: "r-plan-fences",
	kind: "review",
	plan: true,
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	client: "claude-code 2.0.31",
	thread: [],
	createdAt: new Date().toISOString(),
	updatedAt: new Date().toISOString(),
	prompt: {
		title: "Move the worker",
		content: [
			{
				type: "markdown",
				text: `# Move the worker\n\nDeploy first:\n\n\`\`\`sh\npnpm deploy\n\`\`\`\n\nNow:\n\n\`\`\`mermaid\n${FIRST}\n\`\`\`\n\nThen:\n\n~~~mermaid\n${SECOND}\n~~~\n`,
			},
		],
	},
};

/** The plan's blocks drawn through the layer, as the plan's kind draws them. */
function Card({ drawn }: { readonly drawn: BlockDrawn }) {
	const notes = useCommenting(plan, { commenting: true, layout: PLAN_LAYOUT, closed: false });

	return (
		<CommentingLayer notes={notes}>
			{plan.prompt.content.map((block, index) => notes.block(block, index, drawn))}
		</CommentingLayer>
	);
}

const show = (fences: BlockDrawn["fences"]) =>
	render(
		<Host reader={READER}>
			<Card drawn={{ plan: { title: plan.prompt.title }, fences }} />
		</Host>,
	);

/** Each figure a diagram is drawn on, in the order the plan has them. */
const figures = async () =>
	(await screen.findAllByRole("img", { name: "A diagram" })).map((drawing) => {
		const figure = drawing.closest("figure");

		if (figure === null) {
			throw new Error("A diagram isn't on a figure.");
		}

		return figure;
	});

beforeEach(() => {
	vi.stubGlobal("fetch", async () => Response.json({}));
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

it("draws each of a plan's Mermaid fences as a diagram, its source read only behind Source", async () => {
	const user = userEvent.setup();
	show({});
	const [first, second] = await figures();

	if (first === undefined || second === undefined) {
		throw new Error("The plan's two fences aren't both drawn.");
	}

	expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
	await user.click(within(second).getByRole("button", { name: "Source" }));
	expect(within(second).getAllByText(/Store/).length).toBeGreaterThan(0);
	expect(within(first).queryByText(/Queue/)).toBeNull();
	// Any other fence is still code.
	expect(screen.getByText("pnpm deploy")).toBeVisible();
});

it("puts Edit on each fence's figure, naming the fence by its number among the Mermaid fences", async () => {
	const user = userEvent.setup();
	const onEdit = vi.fn<(fence: number) => void>();
	show({ onEdit });
	const [, second] = await figures();

	if (second === undefined) {
		throw new Error("The plan's second fence isn't drawn.");
	}

	expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(2);
	await user.click(within(second).getByRole("button", { name: "Edit" }));
	expect(onEdit).toHaveBeenCalledExactlyOnceWith(2);
});

it("draws a fence the person edited as they left it", async () => {
	const user = userEvent.setup();
	show({ sourceOf: (fence) => (fence === 2 ? EDITED : undefined) });
	const [first, second] = await figures();

	if (first === undefined || second === undefined) {
		throw new Error("The plan's two fences aren't both drawn.");
	}

	await user.click(within(second).getByRole("button", { name: "Source" }));
	await user.click(within(first).getByRole("button", { name: "Source" }));
	expect(within(second).getAllByText(/Archive/).length).toBeGreaterThan(0);
	expect(within(second).queryByText(/Store/)).toBeNull();
	expect(within(first).getAllByText(/Queue/).length).toBeGreaterThan(0);
});
