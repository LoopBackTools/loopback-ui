import { UNSHARED } from "@loopbacktools/client";
import type { ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { useWorkings } from "../src/diagram/working.ts";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { Host, READER, readBy, stamped } from "./host.tsx";

/**
 * A plan's Mermaid fences are diagrams the person edits as a review's: each has Edit on its figure,
 * numbered among the plan's fences as the contract numbers them, and the plan's answer carries each
 * fence edited, by its markdown block and its number.
 */

vi.spyOn(mermaid, "render").mockImplementation(async () => ({
	svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
	diagramType: "flowchart",
}));

const FIRST = "flowchart TD\n  stripe --> webhooks";

const SECOND = "flowchart TD\n  webhooks --> retries";

/** The box the person adds to the second diagram, as a line typed at its end. */
const ADDED = "\n  retries --> alert[Alert on-call]";

const TEXT = [
	"# Move webhook retries onto a queue",
	"",
	"Where events come in:",
	"",
	"```mermaid",
	FIRST,
	"```",
	"",
	"Where a failed one goes:",
	"",
	"```mermaid",
	SECOND,
	"```",
	"",
].join("\n");

const plan: ReviewAsk = {
	id: "p-diagrams",
	kind: "review",
	plan: true,
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1", UNSHARED, "person-1", true),
	client: "claude-code 2.0.31",
	thread: [],
	createdAt: new Date().toISOString(),
	updatedAt: new Date().toISOString(),
	prompt: {
		title: "Move webhook retries onto a queue",
		content: [{ type: "markdown", filename: "PLAN.md", text: TEXT }],
	},
};

/** Long enough for Mermaid to load and say what type each diagram is. */
const PARSED = { timeout: 15_000 };

let sent: Array<unknown> = [];

beforeEach(() => {
	sent = [];
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (/asks\/[^/?]+\/reply/.test(url)) {
			sent.push(JSON.parse(String(init?.body)));

			return Response.json({ ...plan, status: "closed", closedAt: new Date().toISOString() });
		}

		return new Response(null, { status: 404 });
	});
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

/** The working document the tab holds for the plan's diagram `number`. */
const workingOf = async (ask: ReviewAsk, number: number): Promise<WorkingDocument> => {
	const { result } = renderHook(() => useWorkings(ask), { wrapper: readBy(READER) });
	await waitFor(() => expect(result.current.get(number)).toBeDefined(), PARSED);
	const working = result.current.get(number);

	if (working === undefined) {
		throw new Error(`No working document for diagram ${number}.`);
	}

	return working;
};

it("gives each of a plan's Mermaid fences Edit, and sends the one edited with the approval", async () => {
	const user = userEvent.setup();
	const second = await workingOf(plan, 2);
	expect(second.block).toBe(1);
	expect(second.fence).toBe(2);
	expect(second.sent).toBe(SECOND);

	render(
		<Host reader={READER}>
			<AskDetail ask={plan} />
		</Host>,
	);

	await waitFor(
		() => expect(screen.getAllByRole("button", { name: /^Edit/ })).toHaveLength(2),
		PARSED,
	);

	act(() => {
		second.edit({
			changes: [{ from: SECOND.length, to: SECOND.length, insert: ADDED }],
			says: "added box Alert on-call",
		});
	});

	await user.click(screen.getByRole("button", { name: /^Approve/ }));

	await waitFor(() => expect(sent).toHaveLength(1), { timeout: 5000 });
	expect(sent[0]).toMatchObject({
		outcome: "approved",
		version: 1,
		diagrams: [{ block: 1, fence: 2, source: `${SECOND}${ADDED}` }],
	});
}, 30_000);
