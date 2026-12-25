import type { Actor, UpdateAsk, Whoami } from "@loopbacktools/client";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { useWorkings } from "../src/diagram/working.ts";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { Host, readBy, stamped } from "./host.tsx";

/**
 * An update's diagrams work as a review's do: while the update is the person's, each Mermaid diagram
 * has Edit on its figure, which opens diagram mode on it, and what is edited goes to the agent with
 * the person's reply on the update, as a review's verdict carries it.
 */

vi.spyOn(mermaid, "render").mockImplementation(async () => ({
	svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
	diagramType: "flowchart",
}));

const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

/** Who reads every ask here. */
const READING: Whoami = { space: "acme", actor: ADA, credential: "person" };

const at = new Date(Date.now() - 5 * 60_000).toISOString();

const FLOW = [
	"flowchart TD",
	'  stripe["Stripe"] -->|POST| webhooks["webhooks"]',
	'  webhooks -->|on failure| retries["RETRIES"]',
].join("\n");

/** The box the person adds, as a line typed at the end. */
const ADDED = "\n  retries --> alert[Alert on-call]";

/** An update of one flowchart, Ada's, its agent following it, under an id of its own. */
const update = (id: string): UpdateAsk => ({
	id,
	kind: "update",
	version: 1,
	status: "awaiting_human",
	waiting: true,
	waitingUntil: new Date(Date.now() + 60 * 60_000).toISOString(),
	project: "billing-api",
	client: "claude-code 2.0.31",
	owner: ADA.id,
	...stamped(ADA.id),
	raisedBy: ADA,
	thread: [],
	createdAt: at,
	updatedAt: at,
	prompt: {
		title: "Webhook retries: where they go now",
		content: [{ type: "diagram", syntax: "mermaid", source: FLOW }],
	},
});

/** Long enough for Mermaid to load and say what type the diagram is. */
const PARSED = { timeout: 15_000 };

/** Every reply the inbox sent, as its body. */
let sent: Array<unknown> = [];

beforeEach(() => {
	sent = [];
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (new URL(url).pathname.endsWith("/reply")) {
			sent.push(JSON.parse(String(init?.body)));

			return Response.json({ ...update("answered"), status: "closed" });
		}

		return new Response(null, { status: 404 });
	});
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

/** The working document diagram mode types in: the one the tab holds for the update's diagram. */
const workingOf = async (ask: UpdateAsk): Promise<WorkingDocument> => {
	const { result } = renderHook(() => useWorkings(ask), { wrapper: readBy(READING) });
	await waitFor(() => expect(result.current.get(1)).toBeDefined(), PARSED);
	const working = result.current.get(1);

	if (working === undefined) {
		throw new Error("No working document for the diagram.");
	}

	return working;
};

it("gives an open update's flowchart Edit, and sends the edited source with Got it", async () => {
	const user = userEvent.setup();
	const ask = update("u-edit");
	const working = await workingOf(ask);

	render(
		<Host reader={READING}>
			<AskDetail ask={ask} />
		</Host>,
	);

	expect(await screen.findByRole("button", { name: /^Edit/ }, PARSED)).toBeInTheDocument();

	act(() => {
		working.edit({
			changes: [{ from: FLOW.length, to: FLOW.length, insert: ADDED }],
			says: "added box Alert on-call",
		});
	});

	expect(await screen.findByText(/Your diagram edits go with your reply/)).toBeInTheDocument();

	await user.click(screen.getByRole("button", { name: /^Got it/ }));

	await waitFor(() => expect(sent).toHaveLength(1), { timeout: 5000 });
	expect(sent[0]).toMatchObject({
		outcome: "read",
		version: 1,
		diagrams: [{ block: 1, source: `${FLOW}${ADDED}` }],
	});
}, 30_000);

/** Every word on the page, those drawn in a diagram's own tree among them. */
const words = (): string =>
	[
		document.body.textContent ?? "",
		...[...document.querySelectorAll("*")].map((each) => each.shadowRoot?.textContent ?? ""),
	].join(" ");

const shown = (ask: UpdateAsk) =>
	render(
		<Host reader={READING}>
			<AskDetail ask={ask} />
		</Host>,
	);

it("draws an open update's diagram as it was edited", async () => {
	const ask = update("u-drawn");
	const working = await workingOf(ask);
	shown(ask);
	await screen.findByRole("button", { name: /^Edit/ }, PARSED);

	act(() => {
		working.edit({
			changes: [{ from: FLOW.length, to: FLOW.length, insert: ADDED }],
			says: "added box Alert on-call",
		});
	});

	await waitFor(() => expect(words()).toContain("Alert on-call"), PARSED);
}, 30_000);

it.each([
	["asked back with it", "awaiting_agent", "follow_up"],
	["read it", "closed", "read"],
] as const)(
	"draws the source the person sent once they %s",
	async (_what, status, outcome) => {
		const ask = update(`u-${outcome}`);

		shown({
			...ask,
			status,
			waiting: false,
			thread: [
				{
					author: "human",
					by: ADA,
					at,
					reply: {
						outcome,
						version: 1,
						diagrams: [{ block: 1, source: `${FLOW}${ADDED}` }],
					},
				},
			],
		});

		await waitFor(() => expect(words()).toContain("Alert on-call"), PARSED);
	},
	30_000,
);
