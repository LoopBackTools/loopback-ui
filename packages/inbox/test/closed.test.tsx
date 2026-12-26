import type {
	ActionAsk,
	Actor,
	Ask,
	AskRef,
	InboxState,
	QuestionAsk,
	ReviewAsk,
	UpdateAsk,
} from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, SubscriptionRef } from "effect";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Inbox } from "../src/index.ts";
import { dayLabel } from "../src/time.ts";
import { FeedSocket, ticketFor } from "./feed.ts";
import { Host, stamped } from "./host.tsx";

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
	owner: "person-zane",
	...stamped("person-zane"),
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
	owner: "person-zane",
	...stamped("person-zane"),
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
	owner: "person-zane",
	...stamped("person-zane"),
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
	owner: "person-zane",
	...stamped("person-zane"),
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
	owner: "person-zane",
	...stamped("person-zane"),
	client: "claude-code 2.0.31",
	createdAt: minutesAgo(30),
	updatedAt: minutesAgo(10),
	closedAt: minutesAgo(10),
	prompt: { title: "Staging is on the new schema", body: "Every row copied and checked." },
	thread: [{ author: "human", by: ME, at: minutesAgo(10), reply: { outcome: "read", version: 1 } }],
};

/** What the person sent that changes something: every request but a read. */
let sent: Array<{ url: string; method: string }> = [];

/** Every read but `whoami` and a feed's ticket. */
let asked: Array<{ url: string; method: string }> = [];

/** How Loopback answers each request but `whoami`, by its method and path: else a 404. */
let answers = new Map<string, () => Response | Promise<Response>>();

const notFound = () =>
	Response.json({ code: "ask.not_found", message: "No such ask." }, { status: 404 });

const stubFetch = () =>
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		const method = init?.method ?? "GET";
		const path = new URL(url).pathname.replace(/^\/api\/v1/, "");

		if (path === "/whoami") {
			return Response.json({ space: "acme", actor: ME, credential: "person" });
		}

		// A ticket for a feed's socket, named by the feed, so the socket says which it follows.
		if (path === "/events/tickets") {
			return ticketFor(url);
		}

		if (method !== "GET") {
			sent.push({ url, method });
		} else {
			asked.push({ url, method });
		}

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
	asked = [];
	answers = new Map();
	FeedSocket.opened = [];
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
const feed = (recent: ReadonlyArray<Ask>) =>
	Effect.runSync(
		SubscriptionRef.make<InboxState>({
			status: "live",
			open: [],
			recent: [...recent],
			heard: new Map(),
			paused: new Map(),
		}),
	);

const showInbox = (inbox: SubscriptionRef.SubscriptionRef<InboxState>, selected: string | null) =>
	render(
		<Host inbox={SubscriptionRef.changes(inbox)}>
			<div style={{ height: 600 }}>
				<Inbox
					selected={selected === null ? null : { id: selected, owner: ME.id }}
					onSelect={() => {}}
					hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
				/>
			</div>
		</Host>,
	);

/** How a server that was taken back answers for a thread that a later release wrote on. */
const KEPT = {
	code: "ask.unavailable",
	message:
		"This thread can't be shown right now: it holds something from a later release of Loopback. It is kept as it is, and comes back with that release.",
};

/** An inbox that holds `asks`, each still open. */
const holding = (asks: ReadonlyArray<Ask>): InboxState => ({
	status: "live",
	open: asks,
	recent: [],
	heard: new Map(),
	paused: new Map(),
});

/** Puts `state` in the inbox, as its feeds would. */
const goes = (inbox: SubscriptionRef.SubscriptionRef<InboxState>, state: InboxState) =>
	act(() => Effect.runSync(SubscriptionRef.set(inbox, state)));

/** Lets `milliseconds` pass, with whatever the page does in them. */
const passes = (milliseconds: number) =>
	act(async () => {
		await Effect.runPromise(Effect.sleep(milliseconds));
	});

/** The person comes back to the page, and the moment it waits for passes. */
const comesBack = async () => {
	act(() => {
		window.dispatchEvent(new Event("focus"));
	});
	await passes(400);
};

/** No answer yet, until a test holds one. */
const unanswered = (_response: Response) => {};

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

	it("draws a closed review's comment on the agent's answer once its comments are opened", async () => {
		const user = userEvent.setup();

		show({
			...approvedReview,
			thread: [
				{
					author: "human",
					by: ME,
					at: minutesAgo(30),
					reply: { outcome: "follow_up", question: "Why six?" },
				},
				{ author: "agent", at: minutesAgo(29), message: "Six cover **four minutes**." },
				{
					author: "human",
					by: ME,
					at: minutesAgo(28),
					reply: {
						outcome: "approved",
						version: 1,
						notes: [{ on: { turn: 2, quote: "four minutes" }, text: "Say so in the docs." }],
					},
				},
			],
		});

		expect(screen.queryByText("Say so in the docs.")).toBeNull();
		await user.click(screen.getByRole("button", { name: "1 comment, resolved" }));

		const answers = screen.getByRole("region", { name: "Comments on the agent's answers" });
		expect(within(answers).getByText("four minutes")).toBeVisible();
		expect(within(answers).getByText("Say so in the docs.")).toBeVisible();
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

	it("gives a closed review's Mermaid diagram Source, opening it read only, and no Edit", async () => {
		const user = userEvent.setup();
		const source = "flowchart LR\n  stripe --> webhooks";
		show({
			...approvedReview,
			id: "r-approved-diagram",
			prompt: {
				...approvedReview.prompt,
				content: [
					...approvedReview.prompt.content,
					{ type: "diagram", syntax: "mermaid", source, caption: "Where a webhook goes" },
				],
			},
		});

		expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
		await user.click(screen.getByRole("button", { name: "Source" }));

		const panel = await screen.findByRole(
			"textbox",
			{ name: "Mermaid source" },
			{ timeout: 15_000 },
		);

		expect(panel).toHaveAttribute("contenteditable", "false");
	}, 20_000);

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
		expect(screen.queryByRole("button", { name: /Got it/ })).toBeNull();
	});

	it("shows what they said as they read an update", async () => {
		show({
			...read,
			thread: [
				{
					author: "human",
					by: ME,
					at: minutesAgo(10),
					reply: { outcome: "read", version: 1, comment: "Good. Keep the old one a week." },
				},
			],
		});
		expect(await screen.findByText("Good. Keep the old one a week.")).toBeVisible();
	});
});

describe("archiving", () => {
	it("goes back to the inbox's home, All done with nothing else open", async () => {
		const user = userEvent.setup();
		const archivedAt = new Date().toISOString();
		answers.set("POST /asks/q9/archive", () => Response.json({ ...answered, archivedAt }));
		const moved: Array<AskRef | null> = [];

		function Navigated() {
			const [selected, setSelected] = useState<AskRef | null>({ id: "q9", owner: ME.id });

			return (
				<Inbox
					selected={selected}
					onSelect={(ask) => {
						moved.push(ask);
						setSelected(ask);
					}}
					hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
				/>
			);
		}

		render(
			<Host inbox={SubscriptionRef.changes(feed([answered]))}>
				<div style={{ height: 600 }}>
					<Navigated />
				</div>
			</Host>,
		);
		await user.click(await screen.findByRole("button", { name: "Archive" }));
		await waitFor(() => expect(moved).toEqual([null]));
		expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
		expect(screen.getByText("All done")).toBeVisible();
	});

	it("stays on the ask, saying why, where the archive didn't go", async () => {
		const user = userEvent.setup();
		answers.set("POST /asks/q9/archive", () =>
			Response.json({ code: "server.error", message: "Try again." }, { status: 500 }),
		);
		const moved = vi.fn();
		render(
			<Host inbox={SubscriptionRef.changes(feed([answered]))}>
				<div style={{ height: 600 }}>
					<Inbox
						selected={{ id: "q9", owner: ME.id }}
						onSelect={moved}
						hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
					/>
				</div>
			</Host>,
		);
		await user.click(await screen.findByRole("button", { name: "Archive" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("It was not archived");
		expect(moved).not.toHaveBeenCalled();
	});

	it("keeps the keyboard's focus while it goes, and after it didn't, and takes one press", async () => {
		const user = userEvent.setup();
		const { promise, resolve } = Promise.withResolvers<Response>();
		answers.set("POST /asks/q9/archive", () => promise);
		showInbox(feed([answered]), "q9");
		const archive = await screen.findByRole("button", { name: "Archive" });
		archive.focus();
		await user.keyboard("{Enter}");
		await waitFor(() => expect(archive).toHaveAttribute("aria-busy", "true"));
		// A browser takes the focus from a disabled button, and the page drawn here doesn't.
		expect(archive).toBeEnabled();
		expect(archive).toHaveFocus();
		await user.keyboard("{Enter}");
		await act(async () =>
			resolve(Response.json({ code: "server.error", message: "Try again." }, { status: 500 })),
		);
		expect(await screen.findByRole("alert")).toHaveTextContent("It was not archived");
		expect(archive).toHaveFocus();
		expect(archive).not.toHaveAttribute("aria-busy");
		expect(sent.filter(({ method }) => method === "POST")).toHaveLength(1);
	});

	it("shows an archived ask as archived wherever it is still open, and offers Unarchive", async () => {
		const user = userEvent.setup();
		const archivedAt = new Date().toISOString();
		answers.set("POST /asks/q9/archive", () => Response.json({ ...answered, archivedAt }));
		const inbox = feed([answered]);
		showInbox(inbox, "q9");
		await user.click(await screen.findByRole("button", { name: "Archive" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.url).toMatch(/\/asks\/q9\/archive\?owner=person-zane$/);
		expect(sent[0]?.method).toBe("POST");
		// The feed hears of it, and the ask leaves Recent and everything the feed holds; it stays open
		// all the same, as the archive answered, with nothing fetched.
		act(() =>
			Effect.runSync(
				SubscriptionRef.set(inbox, {
					status: "live",
					open: [],
					recent: [],
					heard: new Map(),
					paused: new Map(),
				}),
			),
		);
		expect(await screen.findByRole("button", { name: "Unarchive" })).toBeVisible();
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Which Postgres host");
		expect(screen.getByText("Archived")).toBeVisible();
		expect(sent).toHaveLength(1);
	});

	it("follows the inbox once it hears the ask change again, as after an unarchive elsewhere", async () => {
		const user = userEvent.setup();
		const archivedAt = new Date().toISOString();
		answers.set("POST /asks/q9/archive", () => Response.json({ ...answered, archivedAt }));
		const inbox = feed([answered]);
		showInbox(inbox, "q9");
		await user.click(await screen.findByRole("button", { name: "Archive" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		act(() =>
			Effect.runSync(
				SubscriptionRef.set(inbox, {
					status: "live",
					open: [],
					recent: [],
					heard: new Map(),
					paused: new Map(),
				}),
			),
		);
		expect(await screen.findByRole("button", { name: "Unarchive" })).toBeVisible();
		// Unarchived on another device: back in Recent, a copy that last changed when this one did.
		act(() =>
			Effect.runSync(
				SubscriptionRef.set(inbox, {
					status: "live",
					open: [],
					recent: [{ ...answered }],
					heard: new Map(),
					paused: new Map(),
				}),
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
		expect(sent[0]?.url).toMatch(/\/asks\/q9\/archive\?owner=person-zane$/);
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
		expect(await screen.findByText("This thread is gone")).toBeVisible();
		expect(screen.queryByText("Not in the inbox")).toBeNull();
	});

	it("says why an ask didn't load where Loopback failed rather than found none", async () => {
		answers.set("GET /asks/q9", () =>
			Response.json({ code: "internal", message: "The store didn't answer." }, { status: 500 }),
		);
		showInbox(feed([]), "q9");
		expect(await screen.findByText("This thread didn't load")).toBeVisible();
		expect(screen.getByText("The store didn't answer.")).toBeVisible();
		expect(screen.queryByText("This thread is gone")).toBeNull();
	});

	it("never says that a thread is gone which Loopback keeps and can't show right now", async () => {
		answers.set("GET /asks/q9", () => Response.json(KEPT, { status: 404 }));
		showInbox(feed([]), "q9");
		expect(await screen.findByText("This thread didn't load")).toBeVisible();
		expect(screen.getByText(KEPT.message)).toBeVisible();
		expect(screen.queryByText("This thread is gone")).toBeNull();
	});

	it.each([
		["a wide screen", () => {}],
		["a phone", phone],
	])("leaves such a thread open on %s, with what is being typed in it", async (_screen, setUp) => {
		setUp();
		const user = userEvent.setup();
		const moved = vi.fn();

		const asking: QuestionAsk = {
			...answered,
			status: "awaiting_human",
			waiting: true,
			thread: [],
			prompt: { questions: [{ question: HOST_QUESTION }] },
		};

		answers.set("GET /asks/q9", () => Response.json(KEPT, { status: 404 }));
		const inbox = Effect.runSync(SubscriptionRef.make(holding([asking])));

		render(
			<Host inbox={SubscriptionRef.changes(inbox)}>
				<div style={{ height: 600 }}>
					<Inbox
						selected={{ id: "q9", owner: ME.id }}
						onSelect={moved}
						hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
					/>
				</div>
			</Host>,
		);

		const box = await screen.findByRole("textbox", { name: "Your answer" });
		await user.type(box, "Neon, on the Sc");
		// The server is taken back to a release that can't read the thread, so its feed goes on without it.
		act(() => Effect.runSync(SubscriptionRef.set(inbox, holding([]))));
		expect(await screen.findByText(new RegExp(KEPT.message))).toBeVisible();
		expect(screen.queryByText("This thread is gone")).toBeNull();
		expect(moved).not.toHaveBeenCalled();
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Which Postgres host");
		await user.keyboard("ale plan");
		expect(box).toHaveValue("Neon, on the Scale plan");
		expect(box).toBeVisible();

		// The later release is back, and so is the thread, with nothing said over it any more.
		act(() => Effect.runSync(SubscriptionRef.set(inbox, holding([asking]))));
		await waitFor(() => expect(screen.queryByText(new RegExp(KEPT.message))).toBeNull());
		expect(box).toHaveValue("Neon, on the Scale plan");
	});

	describe("one that didn't load", () => {
		const asking: QuestionAsk = {
			...answered,
			status: "awaiting_human",
			waiting: true,
			thread: [],
			prompt: { questions: [{ question: HOST_QUESTION }] },
		};

		const DOWN = "The store didn't answer.";
		const AGAIN = "This thread didn't load again";
		let fetched = 0;
		let isUp = false;

		beforeEach(() => {
			fetched = 0;
			isUp = false;
			answers.set("GET /asks/q9", () => {
				fetched += 1;

				return isUp
					? Response.json(asking)
					: Response.json({ code: "internal", message: DOWN }, { status: 500 });
			});
		});

		/** The ask was open, with an answer begun in its box, as the feeds let go of it and it didn't load. */
		const begun = async (user: ReturnType<typeof userEvent.setup>) => {
			const inbox = Effect.runSync(SubscriptionRef.make(holding([asking])));
			showInbox(inbox, "q9");
			await user.type(await screen.findByRole("textbox", { name: "Your answer" }), "Neon");
			goes(inbox, holding([]));
			expect(await screen.findByText(AGAIN)).toBeVisible();

			return inbox;
		};

		it("loads on Try again, and focus goes to its heading", async () => {
			const user = userEvent.setup();
			showInbox(feed([]), "q9");
			const again = await screen.findByRole("button", { name: "Try again" });
			expect(screen.getByText("This thread didn't load")).toBeVisible();
			isUp = true;
			again.focus();
			await user.keyboard("{Enter}");
			expect(await screen.findByRole("textbox", { name: "Your answer" })).toBeVisible();
			expect(screen.queryByText("This thread didn't load")).toBeNull();
			expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
			expect(fetched).toBe(2);
		});

		it.each([
			["never loaded", "This thread didn't load"],
			["was on screen", AGAIN],
		])("says so where it %s and fails once more, focus still on Try again", async (what, title) => {
			const user = userEvent.setup();

			if (what === "never loaded") {
				showInbox(feed([]), "q9");
			} else {
				await begun(user);
			}

			const again = await screen.findByRole("button", { name: "Try again" });

			const said = within(again.closest("main")!).getByText(DOWN);
			expect(said).toHaveRole("status");

			for (const times of [2, 3]) {
				let answer = unanswered;
				answers.set("GET /asks/q9", () => {
					fetched += 1;

					return new Promise<Response>((resolve) => {
						answer = resolve;
					});
				});
				await user.click(again);
				// A second press while it is under way asks for nothing more.
				await user.click(again);
				expect(said).toHaveTextContent(`${DOWN} Trying again.`);
				await waitFor(() => expect(fetched).toBe(times));
				await act(async () =>
					answer(Response.json({ code: "internal", message: DOWN }, { status: 500 })),
				);
				await waitFor(() => expect(said).toHaveTextContent(`${DOWN} It still didn't load.`));
				expect(said).toBeVisible();
				expect(screen.getByText(title)).toBeVisible();
				expect(again).toHaveFocus();
			}
		});

		it("keeps what is being typed in it, whether Try again fails or works", async () => {
			const user = userEvent.setup();
			await begun(user);
			const box = screen.getByRole("textbox", { name: "Your answer" });
			const again = screen.getByRole("button", { name: "Try again" });
			await user.click(again);
			expect(await screen.findByText(/It still didn't load\.$/)).toBeVisible();
			expect(box).toHaveValue("Neon");
			isUp = true;
			await user.click(again);
			await waitFor(() => expect(screen.queryByText(AGAIN)).toBeNull());
			expect(screen.getByRole("textbox", { name: "Your answer" })).toBe(box);
			expect(box).toHaveValue("Neon");
		});

		it("leaves focus in the box where the person went back to it meanwhile", async () => {
			const user = userEvent.setup();
			await begun(user);
			let answer = unanswered;
			answers.set(
				"GET /asks/q9",
				() =>
					new Promise<Response>((resolve) => {
						answer = resolve;
					}),
			);
			await user.click(screen.getByRole("button", { name: "Try again" }));
			const box = screen.getByRole("textbox", { name: "Your answer" });
			await user.click(box);
			await act(async () => answer(Response.json(asking)));
			await waitFor(() => expect(screen.queryByText(AGAIN)).toBeNull());
			expect(box).toHaveFocus();
		});

		it("moves no focus where it fails once more and nothing had it, as after a click in Safari", async () => {
			const user = userEvent.setup();
			await begun(user);
			// The ask stands on screen, with a heading that focus could go to.
			expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
			let answer = unanswered;
			answers.set(
				"GET /asks/q9",
				() =>
					new Promise<Response>((resolve) => {
						answer = resolve;
					}),
			);
			const again = screen.getByRole("button", { name: "Try again" });
			await user.click(again);
			again.blur();
			await act(async () =>
				answer(Response.json({ code: "internal", message: DOWN }, { status: 500 })),
			);
			expect(await screen.findByText(/It still didn't load\.$/)).toBeVisible();
			expect(document.body).toHaveFocus();
		});

		it("is asked for once by itself as the connection is back, with nothing said", async () => {
			const inbox = await begun(userEvent.setup());
			expect(fetched).toBe(1);
			goes(inbox, { ...holding([]), status: "reconnecting" });
			expect(fetched).toBe(1);
			goes(inbox, holding([]));
			await waitFor(() => expect(fetched).toBe(2));
			// Whatever else the feeds bring asks for nothing more.
			goes(inbox, { ...holding([]), recent: [{ ...answered, id: "q1" }] });
			await passes(100);
			expect(fetched).toBe(2);
			expect(screen.getByText(AGAIN)).toBeVisible();
			expect(screen.queryByText(/It still didn't load/)).toBeNull();
			expect(screen.queryByText(/Trying again/)).toBeNull();
			isUp = true;
			goes(inbox, { ...holding([]), status: "reconnecting" });
			goes(inbox, holding([]));
			await waitFor(() => expect(screen.queryByText(AGAIN)).toBeNull());
			expect(fetched).toBe(3);
		});

		it("is asked for again where the connection is back in the very step in which a try fails", async () => {
			const user = userEvent.setup();
			const inbox = await begun(user);
			goes(inbox, { ...holding([]), status: "reconnecting" });
			let answer = unanswered;
			answers.set("GET /asks/q9", () => {
				fetched += 1;

				return new Promise<Response>((resolve) => {
					answer = resolve;
				});
			});
			await user.click(screen.getByRole("button", { name: "Try again" }));
			await waitFor(() => expect(fetched).toBe(2));
			await act(async () => {
				answers.set("GET /asks/q9", () => {
					fetched += 1;

					return Response.json(asking);
				});
				answer(Response.json({ code: "internal", message: DOWN }, { status: 500 }));
				await Effect.runPromise(Effect.sleep(50));
				Effect.runSync(SubscriptionRef.set(inbox, holding([])));
				await Effect.runPromise(Effect.sleep(50));
			});
			await waitFor(() => expect(screen.queryByText(AGAIN)).toBeNull());
			expect(fetched).toBe(3);
		});

		it("moves focus from Try again to its heading as it loads by itself", async () => {
			const user = userEvent.setup();
			await begun(user);
			const again = screen.getByRole("button", { name: "Try again" });
			again.focus();
			await user.keyboard("{Enter}");
			expect(await screen.findByText(/It still didn't load\.$/)).toBeVisible();
			expect(again).toHaveFocus();
			isUp = true;
			await comesBack();
			await waitFor(() => expect(screen.queryByText(AGAIN)).toBeNull());
			expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
		});

		it("moves focus to its heading where nothing had it as Try again worked, as after a click in Safari", async () => {
			const user = userEvent.setup();
			await begun(user);
			let answer = unanswered;
			answers.set(
				"GET /asks/q9",
				() =>
					new Promise<Response>((resolve) => {
						answer = resolve;
					}),
			);
			const again = screen.getByRole("button", { name: "Try again" });
			await user.click(again);
			again.blur();
			await act(async () => answer(Response.json(asking)));
			await waitFor(() => expect(screen.queryByText(AGAIN)).toBeNull());
			expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
		});

		it("moves no focus to another thread that the person opens while it is tried again", async () => {
			const user = userEvent.setup();
			const other = { ...asking, id: "q8" };
			const inbox = Effect.runSync(SubscriptionRef.make(holding([asking, other])));
			const changes = SubscriptionRef.changes(inbox);

			const at = (id: string) => (
				<Host inbox={changes}>
					<Inbox
						selected={{ id, owner: ME.id }}
						onSelect={() => {}}
						hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
					/>
				</Host>
			);

			const { rerender } = render(at("q9"));
			await screen.findByRole("textbox", { name: "Your answer" });
			goes(inbox, holding([other]));
			const again = await screen.findByRole("button", { name: "Try again" });
			answers.set("GET /asks/q9", () => new Promise<Response>(() => {}));
			await user.click(again);
			again.blur();
			rerender(at("q8"));
			await waitFor(() => expect(screen.queryByText(AGAIN)).toBeNull());
			expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
			expect(document.body).toHaveFocus();
		});

		it.each([
			["never loaded", ""],
			["was on screen", "You see it as it was before. "],
		])(
			"says that Loopback wasn't reached, not what the browser says, where it %s",
			async (what, before) => {
				const user = userEvent.setup();
				answers.set("GET /asks/q9", () => Promise.reject(new TypeError("Failed to fetch")));

				if (what === "never loaded") {
					showInbox(feed([]), "q9");
				} else {
					await begun(user);
				}

				const again = await screen.findByRole("button", { name: "Try again" });
				const said = within(again.closest("main")!).getByText("Loopback couldn't be reached.");
				expect(said.parentElement).toHaveTextContent(`${before}Loopback couldn't be reached.`);
				await user.click(again);
				await waitFor(() =>
					expect(said.parentElement).toHaveTextContent(
						`${before}Loopback still couldn't be reached.`,
					),
				);
				expect(screen.queryByText(/Failed to fetch/)).toBeNull();
			},
		);

		it("ends what Loopback answered as a sentence before it says more", async () => {
			const user = userEvent.setup();
			answers.set("GET /asks/q9", () =>
				Response.json({}, { status: 502, statusText: "Bad Gateway" }),
			);
			showInbox(feed([]), "q9");
			const said = await screen.findByText("Bad Gateway.");
			await user.click(screen.getByRole("button", { name: "Try again" }));
			await waitFor(() => expect(said).toHaveTextContent("Bad Gateway. It still didn't load."));
		});

		it("is asked for once by itself as the person comes back, and not again within ten seconds", async () => {
			await begun(userEvent.setup());
			await comesBack();
			await waitFor(() => expect(fetched).toBe(2));
			await comesBack();
			expect(fetched).toBe(2);
			const now = Date.now();
			vi.spyOn(Date, "now").mockReturnValue(now + 11_000);
			isUp = true;
			await comesBack();
			vi.mocked(Date.now).mockRestore();
			await waitFor(() => expect(screen.queryByText(AGAIN)).toBeNull());
			expect(fetched).toBe(3);
		});
	});

	it("offers the way back to the list on a phone while an ask loads, is gone, or didn't load", async () => {
		phone();
		const user = userEvent.setup();
		let answer = unanswered;
		answers.set(
			"GET /asks/q9",
			() =>
				new Promise<Response>((resolve) => {
					answer = resolve;
				}),
		);
		const chosen: Array<AskRef | null> = [];
		render(
			<Host inbox={SubscriptionRef.changes(feed([]))}>
				<div style={{ height: 600 }}>
					<Inbox
						selected={{ id: "q9", owner: ME.id }}
						onSelect={(ask) => chosen.push(ask)}
						hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
					/>
				</div>
			</Host>,
		);
		await user.click(await screen.findByRole("button", { name: "Inbox" }));
		expect(chosen).toEqual([null]);
		act(() => answer(notFound()));
		expect(await screen.findByText("This thread is gone")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Inbox" }));
		expect(chosen).toEqual([null, null]);
		cleanup();
		answers.set("GET /asks/q9", () =>
			Response.json({ code: "internal", message: "The store didn't answer." }, { status: 500 }),
		);
		render(
			<Host inbox={SubscriptionRef.changes(feed([]))}>
				<div style={{ height: 600 }}>
					<Inbox
						selected={{ id: "q9", owner: ME.id }}
						onSelect={(ask) => chosen.push(ask)}
						hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
					/>
				</div>
			</Host>,
		);
		expect(await screen.findByText("This thread didn't load")).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Inbox" }));
		expect(chosen).toEqual([null, null, null]);
	});

	it("moves on from an ask open when Loopback takes it out of the inbox, once it can't find it", async () => {
		vi.stubGlobal("WebSocket", FeedSocket);

		// Priya's, shared with the workspace.
		const shared: QuestionAsk = {
			...answered,
			owner: "person-priya",
			...stamped("person-priya", { workspace: true, groups: [], canDecide: false }, ME.id),
		};

		let answer = unanswered;
		answers.set(
			"GET /asks/q9",
			() =>
				new Promise<Response>((resolve) => {
					answer = resolve;
				}),
		);
		const chosen: Array<AskRef | null> = [];
		render(
			<Host>
				<div style={{ height: 600 }}>
					<Inbox
						selected={{ id: "q9", owner: "person-priya" }}
						onSelect={(ask) => chosen.push(ask)}
						hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
					/>
				</div>
			</Host>,
		);
		await waitFor(() =>
			expect(FeedSocket.opened.map((each) => each.feed).toSorted()).toEqual(["own", "workspace"]),
		);
		act(() => {
			FeedSocket.of("own").frame({ type: "snapshot", snapshot: { open: [], recent: [] } });
			FeedSocket.of("workspace").frame({
				type: "snapshot",
				snapshot: { open: [], recent: [shared] },
			});
		});
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
			"Which Postgres host",
		);
		// Priya stopped sharing it: the workspace's feed says it left the inbox.
		act(() =>
			FeedSocket.of("workspace").frame({
				type: "ask.removed",
				askId: "q9",
				owner: "person-priya",
				...stamped("person-priya"),
			}),
		);
		// It stays as it was while Loopback is asked for it, by its owner and id.
		await waitFor(() =>
			expect(sent.concat(asked)).toContainEqual({
				url: "http://loopback.test/api/v1/asks/q9?owner=person-priya",
				method: "GET",
			}),
		);
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Which Postgres host");
		expect(chosen).toEqual([]);
		// Loopback has it no more: the person moves on, as after a reply, here to the list, as nothing
		// else needs them, and the view never says it is gone.
		act(() => answer(notFound()));
		await waitFor(() => expect(chosen).toEqual([null]));
		expect(screen.queryByText("This thread is gone")).toBeNull();
		expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
	});
});

/** An open question, raised `minutes` ago: one of the open page the feed starts with. */
const openQuestion = (id: string, minutes: number, question: string): QuestionAsk => ({
	id,
	kind: "question",
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	owner: "person-zane",
	...stamped("person-zane"),
	client: "claude-code 2.0.31",
	createdAt: minutesAgo(minutes),
	updatedAt: minutesAgo(minutes),
	prompt: { questions: [{ question, options: [{ label: "Yes" }, { label: "No" }] }] },
	thread: [],
});

const showLive = () => {
	vi.stubGlobal("WebSocket", FeedSocket);
	render(
		<Host>
			<div style={{ height: 600 }}>
				<Inbox
					selected={{ id: "q-old", owner: ME.id }}
					onSelect={() => {}}
					hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
				/>
			</div>
		</Host>,
	);
};

describe("an open ask older than the inbox's first page", () => {
	/** Fifty open asks newer than it, a page's worth, and where the open list carries on from them. */
	const page = Array.from({ length: 50 }, (_, index) =>
		openQuestion(`q-new-${index}`, 10 + index, `Newer question ${index}?`),
	);

	const oldest = page.at(-1)!;
	const older = openQuestion("q-old", 600, "Which region first?");

	/** The inbox, live on the real client: the person's own feed past the page, the space's empty. */
	const goLive = async () => {
		await waitFor(() =>
			expect(FeedSocket.opened.map((each) => each.feed).toSorted()).toEqual(["own", "workspace"]),
		);
		act(() => {
			FeedSocket.of("own").frame({
				type: "snapshot",
				snapshot: {
					open: page,
					recent: [],
					nextOpen: `${Date.parse(oldest.createdAt)}_${oldest.id}`,
				},
			});
			FeedSocket.of("workspace").frame({ type: "snapshot", snapshot: { open: [], recent: [] } });
		});
	};

	it("shows the agent's new version once the feed hears of it, though the lists leave it out", async () => {
		let held: Ask = older;
		let fetched = 0;
		answers.set("GET /asks/q-old", () => {
			fetched += 1;

			return Response.json(held);
		});
		showLive();
		await goLive();
		expect(await screen.findByText("Which region first?")).toBeVisible();

		const changed: QuestionAsk = {
			...older,
			version: 2,
			updatedAt: minutesAgo(0),
			prompt: {
				questions: [
					{
						question: "Which region first, now Dublin is open?",
						options: [{ label: "Dublin" }, { label: "Frankfurt" }],
					},
				],
			},
			thread: [
				{
					author: "agent",
					message: "Neon opened Dublin.",
					replaced: { kind: "question", version: 1, prompt: older.prompt },
					at: minutesAgo(0),
				},
			],
		};

		held = changed;
		act(() => FeedSocket.of("own").frame({ type: "ask.updated", ask: changed }));
		expect(await screen.findByText("Which region first, now Dublin is open?")).toBeVisible();
		expect(screen.queryByText("Which region first?")).toBeNull();
		// Once to open it: the change is what the feed heard, past where the lists stop.
		expect(fetched).toBe(1);
	});

	it("shows it closed, with no dock, once the agent closes it, and fetches it no more", async () => {
		let held: Ask = older;
		let fetched = 0;
		answers.set("GET /asks/q-old", () => {
			fetched += 1;

			return Response.json(held);
		});
		showLive();
		await goLive();
		expect(await screen.findByText("Which region first?")).toBeVisible();
		expect(screen.getAllByRole("textbox").length).toBeGreaterThan(0);

		const closed: QuestionAsk = {
			...older,
			status: "closed",
			waiting: false,
			updatedAt: minutesAgo(0),
			closedAt: minutesAgo(0),
			thread: [
				{ author: "agent", closed: "Frankfurt it is: staging runs there.", at: minutesAgo(0) },
			],
		};

		held = closed;
		act(() => FeedSocket.of("own").frame({ type: "ask.updated", ask: closed }));
		expect(await screen.findByRole("region", { name: "Claude Code's reason" })).toHaveTextContent(
			"Frankfurt it is: staging runs there.",
		);
		expect(screen.queryByRole("textbox")).toBeNull();
		// Closed, it changes no more: another ask's change fetches nothing.
		const before = fetched;
		act(() =>
			FeedSocket.of("own").frame({
				type: "ask.updated",
				ask: { ...page[0]!, version: 2, updatedAt: minutesAgo(0) },
			}),
		);
		await act(async () => {});
		expect(fetched).toBe(before);
	});
});

/** The rail diagram mode draws its tools on, which no other view has. */
const rail = () => screen.findByRole("toolbar", { name: "Diagram tools" });

describe("a closed review of one diagram", () => {
	const ROUND = "flowchart LR\n  stripe --> webhooks";

	/** How long the canvas takes to read and lay a diagram out under jsdom, at most. */
	const DRAWN = { timeout: 15_000 };
	const EDITED = "flowchart LR\n  stripe --> webhooks\n  webhooks --> retries";

	/** Board 1's review, approved with the person's edits to its diagram. */
	const approvedAsEdited: ReviewAsk = {
		...approvedReview,
		id: "r-diagram-approved",
		prompt: {
			title: "Webhook retries: proposed architecture",
			content: [{ type: "diagram", syntax: "mermaid", source: ROUND }],
		},
		thread: [
			{
				author: "human",
				by: ME,
				at: minutesAgo(5),
				reply: { outcome: "approved", version: 1, diagrams: [{ block: 1, source: EDITED }] },
			},
		],
	};

	it("opens in diagram mode, drawing the source the approval carried, with Archive", async () => {
		show(approvedAsEdited);
		await rail();
		expect(await screen.findByRole("button", { name: "Archive" })).toBeVisible();

		// The canvas draws the edited source: its arrow to RETRIES is in no round the agent sent.
		const canvas = await screen.findByRole("application", { name: "A diagram" }, DRAWN);
		await within(canvas).findByRole("group", { name: "webhooks to retries" }, DRAWN);
		expect(screen.queryByRole("textbox")).toBeNull();
	}, 20_000);

	it("draws the last round where the agent closed it, its reason first", async () => {
		const last = "flowchart LR\n  retrier --> ledger";
		show({
			...approvedAsEdited,
			prompt: {
				...approvedAsEdited.prompt,
				content: [{ type: "diagram", syntax: "mermaid", source: last }],
			},
			thread: [sweep.thread[2]!],
		});
		await rail();
		expect(screen.getByRole("region", { name: "Claude Code's reason" })).toBeVisible();
		const canvas = await screen.findByRole("application", { name: "A diagram" }, DRAWN);
		await within(canvas).findByRole("group", { name: "retrier to ledger" }, DRAWN);
	}, 20_000);
});
