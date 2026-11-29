import type { ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { Profiler, useEffect } from "react";
import type Markdown from "react-markdown";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { useWorkings } from "../src/diagram/working.ts";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { Host, READER, stamped } from "./host.tsx";

/** How many times markdown has been drawn: each is a parse of its whole text. */
const parses = vi.hoisted(() => ({ count: 0 }));

// oxlint-disable-next-line anti-slop/no-module-mocking -- it counts the inbox's react-markdown renders, which the inbox calls as a module's default export; unified's parses would count the inbox's own parsers too, so the only other way is a seam in the inbox, a change to what production runs
vi.mock("react-markdown", async (importOriginal) => {
	const actual = await importOriginal<{ default: typeof Markdown }>();

	const Counted = (options: Parameters<typeof actual.default>[0]) => {
		parses.count += 1;

		return actual.default(options);
	};

	return { ...actual, default: Counted };
});

const review: ReviewAsk = {
	id: "r-renders",
	kind: "review",
	plan: false,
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
		title: "Plan: move webhook retries onto a queue",
		content: [
			{
				type: "markdown",
				filename: "docs/plan.md",
				text: "1. When applying an event fails, the handler sends it to **RETRIES** and still returns 200.",
			},
			{
				type: "code",
				filename: "src/webhooks/retry.ts",
				startLine: 42,
				code: "export const MAX_ATTEMPTS = 6;\nexport const backoff = 2;",
			},
		],
	},
};

beforeEach(() => {
	parses.count = 0;
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	document.getSelection()?.removeAllRanges();
	vi.unstubAllGlobals();
});

it("doesn't draw a block's markdown again while the person writes a comment or in the dock", async () => {
	const user = userEvent.setup();
	render(
		<Host reader={READER}>
			<AskDetail ask={review} />
		</Host>,
	);
	await user.click(screen.getByRole("button", { name: "Line 42" }));
	const before = parses.count;
	await user.type(screen.getByRole("textbox", { name: "Comment" }), "Cap it at 30");
	await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Looks right");
	expect(parses.count).toBe(before);
});

const selectionChanged = () =>
	act(() => {
		document.dispatchEvent(new Event("selectionchange"));
	});

it("doesn't draw the review again for a selection that hasn't changed", () => {
	let commits = 0;
	render(
		<Profiler id="review" onRender={() => (commits += 1)}>
			<Host reader={READER}>
				<AskDetail ask={review} />
			</Host>
		</Profiler>,
	);
	const words = screen.getByText(/and still returns 200/).firstChild!;
	const range = document.createRange();
	range.setStart(words, 1);
	range.setEnd(words, 21);
	act(() => {
		document.getSelection()?.removeAllRanges();
		document.getSelection()?.addRange(range);
	});
	selectionChanged();
	expect(screen.getByRole("button", { name: "Comment" })).toBeInTheDocument();
	const offered = commits;
	selectionChanged();
	selectionChanged();
	selectionChanged();
	expect(commits).toBe(offered);
});

/** The sources Mermaid is asked to draw. */
const drawn: Array<string> = [];

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out: an SVG for each source.
vi.spyOn(mermaid, "render").mockImplementation(async (_id, source) => {
	drawn.push(source);

	return {
		svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
		diagramType: "flowchart",
	};
});

const FLOW = "flowchart LR\n  stripe --> webhooks";

/** A review of one diagram, which opens in diagram mode. */
const drawing: ReviewAsk = {
	...review,
	id: "r-drawing",
	prompt: {
		title: "Webhook retries: proposed architecture",
		content: [{ type: "diagram", syntax: "mermaid", source: FLOW }],
	},
};

/** The working documents of the ask, as the view holds them: the same, for the tab's life. */
let workings: ReadonlyMap<number, WorkingDocument> = new Map();

function Workings({ ask }: { readonly ask: ReviewAsk }) {
	const held = useWorkings(ask);
	useEffect(() => {
		workings = held;
	}, [held]);

	return null;
}

/** The ask open, beside what reads its working documents. */
const tree = (ask: ReviewAsk) => (
	<Host reader={READER}>
		<AskDetail ask={ask} />
		<Workings ask={ask} />
	</Host>
);

it("draws diagram mode afresh for a new turn, and not for a change to the working source", async () => {
	const view = render(tree(drawing));
	const rail = screen.getByRole("toolbar", { name: "Diagram tools" });
	await waitFor(() => expect(workings.get(1)).toBeDefined(), { timeout: 10_000 });
	const working = workings.get(1)!;

	act(() => {
		working.edit({
			changes: [{ from: FLOW.length, to: FLOW.length, insert: "\n  webhooks --> retries" }],
			says: "added retries",
		});
	});

	// The stage draws the edited source, in the same view.
	await waitFor(() => expect(drawn).toContain(`${FLOW}\n  webhooks --> retries`), {
		timeout: 15_000,
	});
	expect(screen.getByRole("toolbar", { name: "Diagram tools" })).toBe(rail);

	// The agent's next round is a turn: the view is drawn afresh.
	view.rerender(
		tree({
			...drawing,
			version: 2,
			thread: [
				{
					author: "agent",
					at: new Date().toISOString(),
					replaced: { kind: "review", version: 1, prompt: drawing.prompt },
				},
			],
		}),
	);
	expect(screen.getByRole("toolbar", { name: "Diagram tools" })).not.toBe(rail);
}, 20_000);
