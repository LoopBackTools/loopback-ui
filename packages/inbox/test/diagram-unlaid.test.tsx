import type { Block, ReviewAsk } from "@loopbacktools/client";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { LOADING } from "../src/sight.ts";
import { Host, READER, stamped } from "./host.tsx";
import { common } from "./kinds.ts";
import { watching } from "./watching.ts";

/** Whether Mermaid's own file loads. */
const mermaid = vi.hoisted(() => ({ loads: false }));

const GONE = "Failed to fetch dynamically imported module";

// oxlint-disable-next-line anti-slop/no-module-mocking -- the failure to stand in for is the dynamic `import("mermaid")` rejecting, which loadMermaid makes itself, so the only other way is a seam in the loader, a change to what production runs
vi.mock("mermaid", async (original) => {
	if (!mermaid.loads) {
		throw new Error(GONE);
	}

	return original();
});

// oxlint-disable-next-line anti-slop/no-module-mocking -- as above, for the `import` loadElk makes
vi.mock("elkjs/lib/elk.bundled.js", () => {
	throw new Error(GONE);
});

// The rule that reports it, which the setup has other tests go without.
vi.unmock("../src/sight.ts");

beforeEach(() => {
	watching();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const review = (content: ReviewAsk["prompt"]["content"]): ReviewAsk => ({
	...common,
	...stamped("person-1"),
	id: "k",
	kind: "review",
	status: "awaiting_human",
	waiting: true,
	plan: false,
	prompt: { title: "What moves", content },
});

const diagram = (source: string): Block => ({ type: "diagram", syntax: "mermaid", source });

/** Opens a review of `content`, and waits for it to say that its diagram can't be drawn. */
const says = async (content: ReviewAsk["prompt"]["content"], source: string) => {
	render(
		<Host reader={READER}>
			<AskDetail ask={review(content)} />
		</Host>,
	);

	expect(document.querySelector(`[${LOADING}]`)).not.toBeNull();
	await screen.findByText(
		"This diagram could not be drawn. Here is its source.",
		{},
		{ timeout: 4000 },
	);
	expect(document.querySelector(`[${LOADING}]`)).toBeNull();
	await waitFor(() => expect(document.body.textContent).toContain(source));
};

describe("a diagram whose program doesn't load", () => {
	// Before any test it loads for: once loaded, it stays.
	it.each([
		["a flowchart", "flowchart LR\n  one --> two", "one --> two"],
		["a sequence", "sequenceDiagram\n  one->>two: Hello", "one->>two: Hello"],
		["a gantt chart", "gantt\n  One :a, 2026-01-01, 3d", "One :a, 2026-01-01, 3d"],
	])("says so on %s's own stage, over its source", async (_name, source, line) => {
		await says([diagram(source)], line);
	});

	it("says so in a review of more than the diagram", async () => {
		const text: Block = { type: "markdown", text: "Before it." };
		await says([text, diagram("flowchart LR\n  three --> four")], "three --> four");
	});

	it("says so where Mermaid loads and what lays a flowchart out doesn't", async () => {
		mermaid.loads = true;
		const reported = vi.fn<(error: Error) => void>();
		vi.stubGlobal("reportError", reported);
		await says([diagram("flowchart LR\n  five --> six")], "five --> six");
		expect(reported.mock.calls.map(([error]) => error.name)).toEqual(["DiagramNotDrawn"]);
	}, 20_000);
});
