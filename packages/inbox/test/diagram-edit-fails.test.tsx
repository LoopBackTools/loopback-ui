import type { Actor, ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import mermaid from "mermaid";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import type { read } from "../src/diagram/mermaid.ts";
import type { patch } from "../src/diagram/patch.ts";
import { useWorkings } from "../src/diagram/working.ts";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { Host, stamped } from "./host.tsx";

// What fails while a test says so: Mermaid, as when its code can't be fetched, or the patch, as with
// a bug of ours. Neither can be made to happen from outside, so the two are handed over through here.
const failing = vi.hoisted(() => new Map<"read" | "patch", Error>());

// oxlint-disable-next-line anti-slop/no-module-mocking -- a failed fetch of Mermaid can't be made once it is loaded
vi.mock("../src/diagram/mermaid.ts", async (original) => {
	const real = await original<{ readonly read: typeof read }>();

	return {
		...real,
		read: async (source: string) => {
			const failure = failing.get("read");

			if (failure !== undefined) {
				throw failure;
			}

			return real.read(source);
		},
	};
});

// oxlint-disable-next-line anti-slop/no-module-mocking -- no known edit makes the patch fail: that is the bug stood in for
vi.mock("../src/diagram/patch.ts", async (original) => {
	const real = await original<{ readonly patch: typeof patch }>();

	return {
		...real,
		patch: (...given: Parameters<typeof patch>) => {
			const failure = failing.get("patch");

			if (failure !== undefined) {
				throw failure;
			}

			return real.patch(...given);
		},
	};
});

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out.
vi.spyOn(mermaid, "render").mockImplementation(async () => ({
	svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
	diagramType: "pie",
}));

const FAILED = "That edit failed. Try it again.";
const UNFETCHED = new TypeError("Failed to fetch dynamically imported module");
const BUG = new TypeError("Cannot read properties of undefined (reading 'line')");

const ADA: Actor = { id: "ada", name: "Ada Lovelace" };
const at = new Date(Date.now() - 5 * 60_000).toISOString();

/** Long enough for Mermaid to load and read a source. */
const PARSED = { timeout: 15_000 };

const review = (id: string, source: string): ReviewAsk => ({
	id,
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
	createdAt: at,
	updatedAt: at,
	prompt: {
		title: "Webhook retries",
		content: [{ type: "diagram", syntax: "mermaid", source }],
	},
});

/** The working document diagram mode edits. */
let working: WorkingDocument | undefined;

function Peek({ ask }: { readonly ask: ReviewAsk }) {
	const held = useWorkings(ask).get(1);

	useEffect(() => {
		working = held;
	}, [held]);

	return null;
}

const sourceNow = (): string => working?.source() ?? "";

/** Diagram mode on a source, once its working document is made. */
const open = async (id: string, source: string) => {
	const ask = review(id, source);

	render(
		<Host reader={{ space: "acme", actor: ADA, credential: "person" }}>
			<AskDetail ask={ask} />
			<Peek ask={ask} />
		</Host>,
	);

	await waitFor(() => expect(working).toBeDefined(), PARSED);
};

const reported = vi.fn<(...said: ReadonlyArray<unknown>) => void>();

beforeEach(() => {
	working = undefined;
	reported.mockClear();
	vi.spyOn(console, "error").mockImplementation(reported);
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});

afterEach(() => {
	failing.clear();
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

/** That the failed edit was said, was reported once as what failed, and left the source alone. */
const saysSo = async (was: string, error: Error) => {
	await waitFor(() => expect(screen.getAllByText(FAILED)).not.toHaveLength(0), PARSED);
	expect(reported.mock.calls).toEqual([["A diagram's edit failed:", error]]);
	expect(sourceNow()).toBe(was);
};

describe("an edit of a diagram that fails is said, and can be made again", () => {
	it("on the canvas, not as a source to fix", async () => {
		const flow = 'flowchart TD\n  stripe["Stripe"]\n  webhooks["webhooks"]\n  stripe --> webhooks';
		await open("fails-canvas", flow);
		const canvas = await screen.findByRole("application", { name: "A diagram" }, PARSED);
		fireEvent.click(await within(canvas).findByRole("group", { name: /^webhooks(,|$)/ }, PARSED));
		const tools = await screen.findByRole("toolbar", { name: "Box tools" }, PARSED);
		fireEvent.click(within(tools).getByRole("button", { name: "Edit" }));
		const dialog = await screen.findByRole("dialog", { name: "Edit box" }, PARSED);

		fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), {
			target: { value: "hooks" },
		});

		failing.set("read", UNFETCHED);
		fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
		await saysSo(flow, UNFETCHED);
		expect(within(dialog).getByText(FAILED)).toBeVisible();
		expect(screen.queryByText("Fix the source to edit the drawing")).toBeNull();

		failing.clear();
		fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
		await waitFor(() => expect(sourceNow()).toContain("hooks"), PARSED);
	}, 45_000);

	it("in a gantt chart, where it went without a word", async () => {
		const chart = [
			"gantt",
			"  dateFormat YYYY-MM-DD",
			"  section Server",
			"  Contract :s1, 2026-12-01, 2d",
			"  Editing :s2, after s1, 2d",
		].join("\n");

		await open("fails-gantt", chart);
		const contract = await screen.findByRole("group", { name: /^Contract,/ }, PARSED);
		failing.set("patch", BUG);
		act(() => contract.focus());
		fireEvent.keyDown(contract, { key: "ArrowRight" });
		await saysSo(chart, BUG);

		failing.clear();
		fireEvent.keyDown(contract, { key: "ArrowRight" });
		await waitFor(() => expect(sourceNow()).toContain("Contract :s1, 2026-12-02, 2d"), PARSED);
	}, 45_000);

	it("in a gantt chart whose source no longer parses, as something to fix there", async () => {
		const chart = "gantt\n  dateFormat YYYY-MM-DD\n  Contract :s1, 2026-12-01, 2d";
		const broken = "gantt\n  dateFormat YYYY-MM-DD\n  Contract :s1, 2026-12-01, 2d\n  Editing";
		await open("broken-gantt", chart);
		const contract = await screen.findByRole("group", { name: /^Contract,/ }, PARSED);

		act(() => {
			working?.edit({
				changes: [{ from: chart.length, to: chart.length, insert: "\n  Editing" }],
				says: "typed in the source",
			});
		});

		act(() => contract.focus());
		fireEvent.keyDown(contract, { key: "ArrowRight" });

		// The chart's own words, beside the page's, which stand for as long as the source doesn't parse.
		await waitFor(
			() =>
				expect(screen.getByRole("status", { name: "Chart edits" })).toHaveTextContent(
					"Fix the source to edit the drawing",
				),
			PARSED,
		);

		expect(sourceNow()).toBe(broken);
		expect(reported).not.toHaveBeenCalled();
	}, 45_000);

	it("in a chart's table, whose cell stays as typed", async () => {
		const pie = 'pie title Retries\n  "Applied" : 86\n  "Retrying" : 10';
		await open("fails-chart", pie);
		const name = await screen.findByLabelText("Name, Retrying", {}, PARSED);

		const enter = () => {
			act(() => name.focus());
			fireEvent.keyDown(name, { key: "Enter" });
		};

		failing.set("patch", BUG);
		fireEvent.change(name, { target: { value: "Waiting" } });
		enter();
		await saysSo(pie, BUG);
		expect(name).toHaveValue("Waiting");

		failing.clear();
		enter();
		await waitFor(() => expect(sourceNow()).toContain('"Waiting" : 10'), PARSED);
	}, 45_000);

	it("in a sequence", async () => {
		const sequence = [
			"sequenceDiagram",
			"  participant Stripe",
			"  participant webhooks",
			"  Stripe->>webhooks: POST /webhook",
			"  webhooks-->>Stripe: 200",
		].join("\n");

		await open("fails-sequence", sequence);
		const reply = "webhooks to Stripe, 200, row 2";
		fireEvent.click(await screen.findByRole("group", { name: reply }, PARSED));
		const tools = await screen.findByRole("toolbar", { name: "Row 2" }, PARSED);
		failing.set("patch", BUG);
		fireEvent.click(within(tools).getByRole("button", { name: "Delete" }));
		await saysSo(sequence, BUG);

		failing.clear();
		fireEvent.click(within(tools).getByRole("button", { name: "Delete" }));
		await waitFor(() => expect(sourceNow()).not.toContain("200"), PARSED);
	}, 45_000);
});
