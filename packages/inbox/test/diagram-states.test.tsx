import { RegistryProvider } from "@effect/atom-react";
import type { Actor, Ask, AskRef, Audience, InboxState, ReviewAsk } from "@loopbacktools/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import { Effect, Stream } from "effect";
import mermaid from "mermaid";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WallsContext } from "../src/context.tsx";
import type { Walled } from "../src/context.tsx";
import { AskDetail } from "../src/detail.tsx";
import { Inbox, InboxProvider } from "../src/index.ts";
import type { InboxClient } from "../src/index.ts";
import { Host, noAudience, stamped } from "./host.tsx";

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out.
vi.spyOn(mermaid, "render").mockImplementation(async () => ({
	svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
	diagramType: "flowchart",
}));

/** Priya raised the shared review; Ada reads every review here. */
const PRIYA: Actor = { id: "priya", name: "Priya" };
const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

/** Shared with the workspace, and saying nobody it is shared with may decide. */
const SEEING: Audience = { workspace: true, groups: [], canDecide: false };

const at = new Date(Date.now() - 5 * 60_000).toISOString();

const FLOW = [
	"flowchart TD",
	'  stripe["Stripe<br>Outside"] -->|POST| webhooks["webhooks<br>Worker"]',
	'  webhooks -->|on failure| retries["RETRIES<br>Queue"]',
].join("\n");

/** Board 1's review, Ada's own, waiting on her. */
const mine: ReviewAsk = {
	id: "r-flow",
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
		title: "Webhook retries: proposed architecture",
		summary: "Failed webhooks go to a queue and retry with backoff.",
		content: [{ type: "diagram", syntax: "mermaid", source: FLOW }],
	},
};

/** The same review, Priya's, shared with Ada to see and ask back on. */
const shared: ReviewAsk = {
	...mine,
	id: "r-shared",
	owner: PRIYA.id,
	...stamped(PRIYA.id, SEEING, ADA.id),
	raisedBy: PRIYA,
};

/** Hosted's words for a workspace past its plan's limit. */
const LINE = "Your agents can't reach you until Monday, when this week's limit resets.";

/** Long enough for Mermaid to load and say what type the diagram is, which picks the tools. */
const PARSED = { timeout: 15_000 };

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

const show = (ask: Ask, wall: Walled | null = null) =>
	render(
		<Host reader={{ space: "acme", actor: ADA, credential: "person" }}>
			<WallsContext value={() => wall}>
				<AskDetail ask={ask} />
			</WallsContext>
		</Host>,
	);

/** A tool of the rail, once the diagram's type has named the family's tools. */
const tool = (name: string) => screen.findByRole("button", { name }, PARSED);

/** That the editing tools are greyed, each saying why. */
const greyed = async (why: string) => {
	for (const name of ["Add a box", "Connect", "Text", "Group", "Undo", "Redo"]) {
		const button = await tool(name);
		expect(button).toHaveAttribute("aria-disabled", "true");
		expect(button).toHaveAccessibleDescription(why);
	}

	// The view tools stay: what can't be changed can still be looked at.
	for (const name of ["Select", "Zoom in", "Zoom out", "Fit"]) {
		expect(await tool(name)).not.toHaveAttribute("aria-disabled");
	}
};

describe("diagram mode, in each state", () => {
	it("gives the editing tools to the person whose move it is, where they may decide", async () => {
		show(mine);

		for (const name of ["Add a box", "Connect", "Text", "Group"]) {
			const button = await tool(name);
			expect(button).not.toHaveAttribute("aria-disabled");
			expect(button).not.toHaveAccessibleDescription();
		}

		expect(screen.getByRole("button", { name: /^Approve/ })).toBeVisible();
		expect(screen.getByRole("button", { name: /^Request changes/ })).toBeVisible();
	}, 20_000);

	it("greys them for someone who can only ask back, naming the owner, and keeps the dock's box", async () => {
		show(shared);
		await greyed("Only Priya and those they let decide can change it");
		expect(screen.getByPlaceholderText("Ask Priya's agent a question")).toBeVisible();
		expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull();
	}, 20_000);

	it("greys them while it is the agent's move", async () => {
		show({ ...mine, status: "awaiting_agent", waiting: false });
		await greyed("It's the agent's move");
		expect(screen.queryByRole("textbox")).toBeNull();
	}, 20_000);

	it("greys them while the owner's asks are paused, as the dock's pause line says", async () => {
		show(mine, { line: "Paused until 15:00." });
		await greyed("Paused until 15:00.");
		expect(within(screen.getByRole("status")).getByText("Paused until 15:00.")).toBeVisible();
		expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull();
	}, 20_000);

	it("greys them while the workspace is walled, with the wall's line, its dock the wall's", async () => {
		show(mine, { line: LINE, onSubscribe: () => {} });
		await greyed(LINE);
		expect(screen.getByRole("button", { name: "Subscribe" })).toBeVisible();
		expect(screen.queryByRole("textbox")).toBeNull();
	}, 20_000);

	it("greys them once it is closed, with no dock", async () => {
		show({
			...mine,
			status: "closed",
			waiting: false,
			closedAt: at,
			thread: [{ author: "human", by: ADA, at, reply: { outcome: "approved", version: 1 } }],
		});
		await greyed("This thread is closed");
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(screen.getByRole("button", { name: "Archive" })).toBeVisible();
	}, 20_000);
});

/** A space as a client sees it: its asks, held live, with nothing sent anywhere. */
const space = (open: Array<Ask>): InboxClient => {
	const state: InboxState = {
		status: "live",
		open,
		recent: [],
		heard: new Map(),
		paused: new Map(),
	};

	return {
		...noAudience,
		baseUrl: "http://loopback.test",
		whoami: Effect.succeed({ space: "acme", actor: ADA, credential: "person" }),
		snapshot: Effect.die("unused"),
		ask: () => Effect.die("unused"),
		list: () => Effect.die("unused"),
		reply: () => Effect.die("unused"),
		snooze: () => Effect.die("unused"),
		wake: () => Effect.die("unused"),
		archive: () => Effect.die("unused"),
		unarchive: () => Effect.die("unused"),
		file: () => Effect.die("unused"),
		agentSignIn: Effect.die("unused"),
		room: () => {
			throw new Error("Not in this test.");
		},
		events: Stream.empty,
		inbox: Stream.make(state).pipe(Stream.concat(Stream.never)),
		update: Stream.make("none" as const).pipe(Stream.concat(Stream.never)),
		recheck: Effect.void,
	};
};

/** The inbox in a host that keeps which ask is open, as an app's routes would. */
function Routed({ first }: { readonly first: AskRef }) {
	const [selected, select] = useState<AskRef | null>(first);

	return (
		<div style={{ height: 800 }}>
			<Inbox selected={selected} onSelect={select} hrefFor={(ask) => `/asks/${ask.id}`} />
		</div>
	);
}

describe("diagram mode's comments", () => {
	it("never folds the list, though Side was chosen on a review", async () => {
		localStorage.setItem("loopback.review.layout", "side");
		render(
			<RegistryProvider>
				<InboxProvider client={space([mine])}>
					<Routed first={{ id: mine.id, owner: mine.owner }} />
				</InboxProvider>
			</RegistryProvider>,
		);
		await screen.findByRole("toolbar", { name: "Diagram tools" }, PARSED);
		expect(screen.getByRole("button", { name: "Collapse the inbox list" })).toBeVisible();
		expect(screen.queryByRole("button", { name: "Expand the inbox list" })).toBeNull();
		// No Side | Inline switch, and no column of comments beside the card.
		expect(screen.queryByRole("button", { name: "Side" })).toBeNull();
		expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
	}, 20_000);
});
