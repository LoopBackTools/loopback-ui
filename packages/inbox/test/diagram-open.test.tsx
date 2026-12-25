import type { ReviewAsk } from "@loopbacktools/client";
import { cleanup, render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { stamped } from "./host.tsx";

afterEach(() => {
	cleanup();
	vi.doUnmock("mermaid");
	vi.resetModules();
});

const FLOW = "flowchart LR\n  webhooks --> handler";

const drawing: ReviewAsk = {
	id: "r-open",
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
		title: "Webhook retries: proposed architecture",
		content: [{ type: "diagram", syntax: "mermaid", source: FLOW }],
	},
};

it("makes a diagram's working document once Mermaid loads, after its first load failed", async () => {
	let tries = 0;

	vi.resetModules();
	// oxlint-disable-next-line anti-slop/no-module-mocking -- the failure to stand in for is the dynamic `import("mermaid")` rejecting, which loadMermaid makes itself, so the only other way is a seam in the loader, a change to what production runs
	vi.doMock("mermaid", async (importOriginal) => {
		tries += 1;

		if (tries === 1) {
			throw new Error("Failed to fetch dynamically imported module");
		}

		return importOriginal();
	});

	const { useWorkings } = await import("../src/diagram/working.ts");
	// Loaded anew with it, as the page it reads its reader from is.
	const { READER, readBy } = await import("./host.tsx");
	let workings: ReadonlyMap<number, WorkingDocument> = new Map();

	function Workings({ ask }: { readonly ask: ReviewAsk }) {
		const held = useWorkings(ask);
		useEffect(() => {
			workings = held;
		}, [held]);

		return null;
	}

	// The ask opened while the chunk can't load: no document, and the failure is handled.
	const first = render(<Workings ask={drawing} />, { wrapper: readBy(READER) });
	await waitFor(() => expect(tries).toBe(1));
	await new Promise((settled) => {
		setTimeout(settled, 50);
	});
	expect(workings.get(1)).toBeUndefined();
	first.unmount();

	// The person moves away and back: the chunk loads now, and the diagram is made editable.
	render(<Workings ask={drawing} />, { wrapper: readBy(READER) });
	await waitFor(() => expect(workings.get(1)).toBeDefined(), { timeout: 10_000 });
	expect(tries).toBe(2);
}, 20_000);
