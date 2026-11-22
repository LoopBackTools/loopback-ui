import type { ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Profiler } from "react";
import type Markdown from "react-markdown";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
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
