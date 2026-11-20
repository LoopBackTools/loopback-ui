import type {
	ActionAsk,
	Actor,
	Ask,
	InboxState,
	QuestionAsk,
	ReviewAsk,
	UpdateAsk,
} from "@loopbacktools/client";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, SubscriptionRef } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Inbox } from "../src/index.ts";
import { dayLabel } from "../src/time.ts";
import { Host } from "./host.tsx";

const ME: Actor = { id: "person-zane", name: "Zane Brooks" };

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const daysAgo = (days: number) => minutesAgo(days * 24 * 60);

const HOST_QUESTION = "Which Postgres host should billing-api use in production?";
const PICKED = "Neon, on the Scale plan";
const COMMENT = "The Scale plan is fine for now. Look again when the database passes 10 GB.";

/** EJ6-0's ask: one question, answered with a comment eight days ago. */
const answered: QuestionAsk = {
	id: "q9",
	kind: "question",
	status: "closed",
	version: 1,
	waiting: false,
	project: "billing-api",
	client: "claude-code 2.0.31",
	createdAt: daysAgo(8),
	updatedAt: daysAgo(8),
	closedAt: daysAgo(8),
	prompt: {
		questions: [
			{
				question: HOST_QUESTION,
				header: "Host",
				options: [{ label: PICKED }, { label: "Supabase, on Pro" }, { label: "Crunchy Bridge" }],
			},
		],
		context:
			"Staging runs on Neon's free tier. Production needs point-in-time recovery and a region in the EU.",
	},
	thread: [
		{
			author: "human",
			by: ME,
			at: daysAgo(8),
			reply: {
				outcome: "answered",
				version: 1,
				answers: [{ question: "Host", selected: [PICKED] }],
				comment: COMMENT,
			},
		},
	],
};

const PLAN = [
	"## Sweep failed webhooks every 5 minutes",
	"",
	"A cron trigger reads the dead letters table every 5 minutes and replays anything younger than a day.",
].join("\n");

/** E40-0's review: round 2, two comments resolved, then closed by the agent. */
const sweep: ReviewAsk = {
	id: "r-sweep",
	kind: "review",
	plan: false,
	status: "closed",
	version: 2,
	waiting: false,
	project: "billing-api",
	client: "claude-code 2.0.31",
	createdAt: daysAgo(1),
	updatedAt: minutesAgo(30),
	closedAt: minutesAgo(30),
	prompt: {
		title: "Retry webhooks with a cron sweep",
		content: [{ type: "markdown", text: PLAN }],
	},
	thread: [
		{
			author: "human",
			by: ME,
			at: daysAgo(1),
			reply: {
				outcome: "changes_requested",
				version: 1,
				notes: [
					{ on: { block: 1, quote: "every 5 minutes" }, text: "Every minute, not every five." },
					{ on: { block: 1, quote: "younger than a day" }, text: "Keep a week of them." },
				],
			},
		},
		{
			author: "agent",
			at: minutesAgo(60),
			notes: [
				{ id: "n1", done: true },
				{ id: "n2", done: true },
			],
			replaced: {
				kind: "review",
				version: 1,
				prompt: {
					title: "Retry webhooks with a cron sweep",
					content: [{ type: "markdown", text: PLAN }],
				},
			},
		},
		{
			author: "agent",
			at: minutesAgo(30),
			closed:
				'Replaced by a queue-based retry, which copes better with bursts. The new review is in your turn as "Retry failed webhooks with backoff".',
		},
	],
};

const CAP = "Cap the wait at 30 seconds.";

/** A review the person approved with a comment on its words, which the approval leaves done. */
const approvedReview: ReviewAsk = {
	id: "r-approved",
	kind: "review",
	plan: false,
	status: "closed",
	version: 1,
	waiting: false,
	project: "billing-api",
	client: "claude-code 2.0.31",
	createdAt: minutesAgo(40),
	updatedAt: minutesAgo(5),
	closedAt: minutesAgo(5),
	prompt: {
		title: "Plan: move webhook retries onto a queue",
		content: [
			{
				type: "markdown",
				text: "Retry with exponential backoff, waiting 2, 4, 8, 16, 32, then 64 seconds.",
			},
		],
	},
	thread: [
		{
			author: "human",
			by: ME,
			at: minutesAgo(5),
			reply: {
				outcome: "approved",
				version: 1,
				notes: [{ on: { block: 1, quote: "then 64 seconds" }, text: CAP }],
			},
		},
	],
};

/** The same, as a plan Claude Code finished and the person approved. */
const approvedPlan: ReviewAsk = {
	...approvedReview,
	id: "p-approved",
	plan: true,
	prompt: {
		title: "Plan: move webhook retries onto a queue",
		content: [
			{
				type: "markdown",
				filename: "~/.claude/plans/webhook-retries.md",
				text: "# Plan: move webhook retries onto a queue\n\nRetry with exponential backoff, waiting 2, 4, 8, 16, 32, then 64 seconds.",
			},
		],
	},
};

const done: ActionAsk = {
	id: "a-done",
	kind: "action",
	status: "closed",
	version: 1,
	waiting: false,
	project: "billing-api",
	client: "claude-code 2.0.31",
	createdAt: minutesAgo(30),
	updatedAt: minutesAgo(10),
	closedAt: minutesAgo(10),
	prompt: { title: "Rotate the Stripe webhook secret", steps: "1. Open Stripe." },
	thread: [
		{
			author: "human",
			by: ME,
			at: minutesAgo(10),
			reply: { outcome: "done", version: 1, note: "Rotated, and the old one revoked." },
		},
	],
};

const read: UpdateAsk = {
	id: "u-read",
	kind: "update",
	status: "closed",
	version: 1,
	waiting: false,
	project: "billing-api",
	client: "claude-code 2.0.31",
	createdAt: minutesAgo(30),
	updatedAt: minutesAgo(10),
	closedAt: minutesAgo(10),
	prompt: { title: "Staging is on the new schema", body: "Every row copied and checked." },
	thread: [{ author: "human", by: ME, at: minutesAgo(10), reply: { outcome: "read", version: 1 } }],
};

/** What the person sent that changes something: every request but a read. */
let sent: { url: string; method: string }[] = [];
/** How Loopback answers each request but `whoami`, by its method and path: else a 404. */
let answers = new Map<string, () => Response | Promise<Response>>();

const notFound = () =>
	Response.json({ code: "ask.not_found", message: "No such ask." }, { status: 404 });

const stubFetch = () =>
	vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input instanceof Request ? input.url : input);
		const method = init?.method ?? "GET";
		const path = new URL(url).pathname.replace(/^\/api\/v1/, "");
		if (method !== "GET") sent.push({ url, method });
		if (path === "/whoami") return Response.json({ space: "acme", actor: ME });
		return await (answers.get(`${method} ${path}`) ?? notFound)();
	});

/** A screen too narrow for the list and an ask side by side, as a phone's is. */
const phone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

beforeEach(() => {
	sent = [];
	answers = new Map();
	stubFetch();
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	localStorage.clear();
});

const show = (ask: Ask) =>
	render(
		<Host>
			<AskDetail ask={ask} />
		</Host>,
	);

/** An inbox the test moves on, as the feed would: its asks, then each change. */
const feed = (recent: readonly Ask[]) =>
	Effect.runSync(
		SubscriptionRef.make<InboxState>({ status: "live", open: [], recent: [...recent] }),
	);

const showInbox = (inbox: SubscriptionRef.SubscriptionRef<InboxState>, selectedId: string | null) =>
	render(
		<Host inbox={SubscriptionRef.changes(inbox)}>
			<div style={{ height: 600 }}>
				<Inbox
					selectedId={selectedId}
					onSelect={() => {}}
					hrefFor={(askId) => `/w/acme/asks/${askId}`}
				/>
			</div>
		</Host>,
	);

describe("a closed ask", () => {
	it("shows the chosen answers and the comment, with no dock", () => {
		show(answered);
		expect(screen.getByText(PICKED)).toBeVisible();
		expect(screen.getByText(COMMENT)).toBeVisible();
		expect(screen.getByText("Zane Brooks")).toBeVisible();
		expect(screen.queryByRole("textbox")).toBeNull();
	});

	it("says in its header how it ended and when", async () => {
		show(answered);
		expect(
			await screen.findByText(`You answered on ${dayLabel(answered.closedAt ?? "", new Date())}`),
		).toBeVisible();
		cleanup();
		show({
			...answered,
			closedAt: minutesAgo(1),
			thread: [{ ...answered.thread[0]!, at: minutesAgo(1) }],
		});
		expect(await screen.findByText(/^You answered at \d\d:\d\d$/)).toBeVisible();
	});

	it("says it is archived beside how it ended", async () => {
		show({ ...answered, archivedAt: daysAgo(2) });
		expect(await screen.findByText("Archived")).toBeVisible();
		expect(screen.getByRole("button", { name: "Unarchive" })).toBeVisible();
	});

	it("puts Claude Code's reason first when the agent closed it", () => {
		show(sweep);
		expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"))[0]).toBe(
			"Claude Code's reason",
		);
		expect(
			within(screen.getByRole("region", { name: "Claude Code's reason" })).getByText(
				/Replaced by a queue-based retry/,
			),
		).toBeVisible();
		expect(screen.getByText("Closed by Claude Code at", { exact: false })).toBeVisible();
		expect(
			screen.getByRole("button", { name: "2 comments, both resolved" }).closest("p"),
		).toHaveTextContent("Round 2 · 2 comments, both resolved");
	});

	it("folds a closed review's comments into the line that counts them, and opens them from it", async () => {
		const user = userEvent.setup();
		show(sweep);
		const line = screen.getByRole("button", { name: "2 comments, both resolved" });
		expect(line).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByText("Every minute, not every five.")).toBeNull();
		expect(screen.queryByText("Keep a week of them.")).toBeNull();
		await user.click(line);
		expect(line).toHaveAttribute("aria-expanded", "true");
		expect(screen.getByText("Every minute, not every five.")).toBeVisible();
		expect(screen.getByText("Keep a week of them.")).toBeVisible();
		await user.click(line);
		expect(line).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByText("Every minute, not every five.")).toBeNull();
	});

	it("keeps an approval's comments in view, though they are done", async () => {
		const user = userEvent.setup();
		show(approvedReview);
		await user.click(screen.getByRole("button", { name: "1 comment, resolved" }));
		expect(screen.getByText(CAP)).toBeVisible();
		expect(screen.queryByRole("textbox")).toBeNull();
	});

	it("keeps a closed plan's comments in view, though they are done", async () => {
		const user = userEvent.setup();
		show(approvedPlan);
		await user.click(screen.getByRole("button", { name: "1 comment, resolved" }));
		expect(screen.getByText(CAP)).toBeVisible();
		expect(screen.queryByRole("textbox")).toBeNull();
	});

	it("opens a closed review's comments, the done ones included, from its button on a phone", async () => {
		phone();
		const user = userEvent.setup();
		show(sweep);
		expect(screen.queryByText("Every minute, not every five.")).toBeNull();
		await user.click(screen.getByRole("button", { name: "2 comments" }));
		const sheet = await screen.findByRole("dialog", { name: "Comments" });
		expect(within(sheet).getByText("Every minute, not every five.")).toBeVisible();
		expect(within(sheet).getByText("Keep a week of them.")).toBeVisible();
	});

	it("opens a closed plan's comments from its button on a phone", async () => {
		phone();
		const user = userEvent.setup();
		show(approvedPlan);
		await user.click(screen.getByRole("button", { name: "1 comment" }));
		const sheet = await screen.findByRole("dialog", { name: "Comments" });
		expect(within(sheet).getByText(CAP)).toBeVisible();
	});

	it("shows an action's done note, and an update read, with no dock", async () => {
		show(done);
		expect(screen.getByText("Rotated, and the old one revoked.")).toBeVisible();
		expect(await screen.findByText(/^You marked this done at \d\d:\d\d$/)).toBeVisible();
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(screen.queryByRole("checkbox")).toBeNull();
		cleanup();
		show(read);
		expect(screen.getByText("Every row copied and checked.")).toBeVisible();
		expect(await screen.findByText(/^You read this at \d\d:\d\d$/)).toBeVisible();
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(screen.queryByRole("button", { name: /Mark as read/ })).toBeNull();
	});
});

describe("archiving", () => {
	it("archives a closed ask, keeps it open, and offers Unarchive", async () => {
		const user = userEvent.setup();
		const archivedAt = new Date().toISOString();
		answers.set("POST /asks/q9/archive", () => Response.json({ ...answered, archivedAt }));
		const inbox = feed([answered]);
		showInbox(inbox, "q9");
		await user.click(await screen.findByRole("button", { name: "Archive" }));
		expect(sent[0]?.url).toMatch(/\/asks\/q9\/archive$/);
		expect(sent[0]?.method).toBe("POST");
		expect(await screen.findByRole("button", { name: "Unarchive" })).toBeVisible();
		// The feed hears of it, and the ask leaves Recent; it stays open all the same.
		act(() => Effect.runSync(SubscriptionRef.set(inbox, { status: "live", open: [], recent: [] })));
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Which Postgres host");
		expect(screen.getByRole("button", { name: "Unarchive" })).toBeVisible();
		expect(screen.getByText("Archived")).toBeVisible();
	});

	it("follows the inbox once it hears the ask change again, as after an unarchive elsewhere", async () => {
		const user = userEvent.setup();
		const archivedAt = new Date().toISOString();
		answers.set("POST /asks/q9/archive", () => Response.json({ ...answered, archivedAt }));
		const inbox = feed([answered]);
		showInbox(inbox, "q9");
		await user.click(await screen.findByRole("button", { name: "Archive" }));
		expect(await screen.findByRole("button", { name: "Unarchive" })).toBeVisible();
		act(() => Effect.runSync(SubscriptionRef.set(inbox, { status: "live", open: [], recent: [] })));
		// Unarchived on another device: back in Recent, a copy that last changed when this one did.
		act(() =>
			Effect.runSync(
				SubscriptionRef.set(inbox, { status: "live", open: [], recent: [{ ...answered }] }),
			),
		);
		expect(await screen.findByRole("button", { name: "Archive" })).toBeVisible();
		expect(screen.queryByText("Archived")).toBeNull();
	});

	it("unarchives it, and the button says Archive again", async () => {
		const user = userEvent.setup();
		answers.set("GET /asks/q9", () => Response.json({ ...answered, archivedAt: daysAgo(2) }));
		answers.set("DELETE /asks/q9/archive", () => Response.json(answered));
		showInbox(feed([]), "q9");
		await user.click(await screen.findByRole("button", { name: "Unarchive" }));
		expect(sent[0]?.url).toMatch(/\/asks\/q9\/archive$/);
		expect(sent[0]?.method).toBe("DELETE");
		expect(await screen.findByRole("button", { name: "Archive" })).toBeVisible();
		expect(screen.queryByText("Archived")).toBeNull();
	});
});

describe("an ask the inbox doesn't hold", () => {
	it("opens an archived ask found by search, loading it by its id", async () => {
		answers.set("GET /asks/q9", () => Response.json({ ...answered, archivedAt: daysAgo(2) }));
		showInbox(feed([]), "q9");
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
			"Which Postgres host",
		);
		expect(screen.getByText(COMMENT)).toBeVisible();
		expect(screen.queryByText("Not in the inbox")).toBeNull();
	});

	it("says an ask is gone when it can't be found", async () => {
		showInbox(feed([]), "q-gone");
		expect(await screen.findByText("This ask is gone")).toBeVisible();
		expect(screen.queryByText("Not in the inbox")).toBeNull();
	});

	it("says why an ask didn't load where Loopback failed rather than found none", async () => {
		answers.set("GET /asks/q9", () =>
			Response.json({ code: "internal", message: "The store didn't answer." }, { status: 500 }),
		);
		showInbox(feed([]), "q9");
		expect(await screen.findByText("This ask didn't load")).toBeVisible();
		expect(screen.getByText("The store didn't answer.")).toBeVisible();
		expect(screen.queryByText("This ask is gone")).toBeNull();
	});

	it("says an ask open when it is removed from the inbox is gone, once Loopback can't find it", async () => {
		let answer = (_response: Response) => {};
		answers.set("GET /asks/q9", () => new Promise<Response>((resolve) => (answer = resolve)));
		const inbox = feed([answered]);
		showInbox(inbox, "q9");
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
			"Which Postgres host",
		);
		// Its owner left the space: the feed takes it out of the inbox, as `ask.removed` does.
		act(() => Effect.runSync(SubscriptionRef.set(inbox, { status: "live", open: [], recent: [] })));
		// It stays as it was while Loopback is asked for it.
		await act(async () => {});
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Which Postgres host");
		act(() => answer(notFound()));
		expect(await screen.findByText("This ask is gone")).toBeVisible();
		expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
	});
});
