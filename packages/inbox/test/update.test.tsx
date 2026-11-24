import type { ReactNode } from "react";
import { make } from "@loopbacktools/client";
import type { Ask, InboxState, Reply, UpdateAsk } from "@loopbacktools/client";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { markAllRead } from "../src/kinds/update.tsx";
import { AskList } from "../src/list.tsx";
import { Host, READER, stamped } from "./host.tsx";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** The start of an MP4's first box: enough of a video for the inbox to take it as one. */
const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

const FIRST_HOUR = `Failed Stripe events now retry with backoff, capped at 30 seconds. Here's the first hour.

| Outcome | Webhooks | Share |
| --- | ---: | ---: |
| Landed first time | 212 | 98.6% |
| Landed on a retry | 3 | 1.4% |
| Dead letters | 0 | 0% |
`;

/** CBS-0's update: a table, a chart and a clip, sent two minutes ago, followed by its agent. */
const retries: UpdateAsk = {
	id: "u-retries",
	kind: "update",
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	client: "claude-code 2.0.31",
	thread: [],
	createdAt: minutesAgo(2),
	updatedAt: minutesAgo(2),
	prompt: {
		title: "Webhook retries are live in production",
		body: FIRST_HOUR,
		content: [
			{
				type: "diagram",
				syntax: "mermaid",
				source:
					'xychart-beta\n  title "Webhooks every 10 minutes"\n  x-axis ["14:10", "14:20", "14:30", "14:40", "14:50", "15:00"]\n  bar [32, 37, 43, 39, 29, 35]',
				caption: "From the Workers dashboard, 15:12",
			},
			{ type: "video", uploadId: "u-clip", caption: "The queue draining on staging" },
		],
	},
};

const progressOf = (
	steps: string,
) => `Writes still go to the old table, so nothing is waiting on you.

${steps}`;

/**
 * CH3-0's kind of update: progress the agent edits as it goes, now on its third version, the last
 * edit just now. Two steps are done; the third is under way.
 */
const progress: UpdateAsk = {
	...retries,
	id: "u-progress",
	version: 3,
	createdAt: minutesAgo(14),
	updatedAt: minutesAgo(0),
	prompt: {
		title: "Moving dead letters to R2",
		body: progressOf(
			"- [x] Queue in front of the handler\n- [x] Retries with backoff · 6 attempts\n- [ ] Dead letters to R2 · 2 of 3 buckets\n- [ ] Alert on a full queue\n",
		),
	},
	thread: [
		{
			author: "agent",
			replaced: {
				kind: "update",
				version: 1,
				prompt: { title: "Moving dead letters to R2", body: progressOf("- [ ] Queue") },
			},
			at: minutesAgo(9),
		},
		{
			author: "agent",
			replaced: {
				kind: "update",
				version: 2,
				prompt: { title: "Moving dead letters to R2", body: progressOf("- [x] Queue") },
			},
			at: minutesAgo(0),
		},
	],
};

let sent: Array<{ url: string; reply: Reply }> = [];

/** The asks whose replies Loopback refuses, by id, as a changed ask is refused. */
let refused = new Set<string>();

const ASKS = new Map<string, Ask>([retries, progress].map((ask) => [ask.id, ask]));

beforeEach(() => {
	sent = [];
	refused = new Set();
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (/\/files\/u-clip/.test(url)) {
			return new Response(MP4, { headers: { "content-type": "video/mp4" } });
		}

		const id = /asks\/([^/?]+)\/reply/.exec(url)?.[1];

		if (id === undefined) {
			return new Response(null, { status: 404 });
		}

		sent.push({ url, reply: JSON.parse(String(init?.body)) });

		if (refused.has(id)) {
			return Response.json(
				{ code: "ask.changed", message: "This ask changed while you were answering." },
				{ status: 409 },
			);
		}

		const ask = ASKS.get(id) ?? { ...retries, id };

		return Response.json({ ...ask, status: "closed", closedAt: new Date().toISOString() });
	});
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

const show = (ask: Ask) =>
	render(
		<Host reader={READER}>
			<AskDetail ask={ask} />
		</Host>,
	);

/** The dock's box, which takes a question back. */
const box = () => screen.getByPlaceholderText("Ask a question back");

/** The row of a checklist an item is on, by its words. */
const item = (words: string) => {
	const found = screen.getByText(words).closest("li");

	if (found === null) {
		throw new Error(`No item reads "${words}".`);
	}

	return found;
};

describe("an update", () => {
	it("marks it read naming its version", async () => {
		const user = userEvent.setup();
		show(progress);
		await user.click(screen.getByRole("button", { name: /Mark as read/ }));
		expect(sent[0]?.reply).toEqual({ outcome: "read", version: 3 });
	});

	it("marks it read with ⌘↵", async () => {
		const user = userEvent.setup();
		show(retries);
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent.map((each) => each.reply)).toEqual([{ outcome: "read", version: 1 }]);
	});

	it("offers Ask back while an agent follows it, and sends the question", async () => {
		const user = userEvent.setup();
		show(retries);
		const askBack = screen.getByRole("button", { name: /Ask back/ });
		expect(askBack).toBeEnabled();
		await user.type(box(), "Any of the 3 retries from one customer?");
		await user.click(askBack);
		expect(sent[0]?.reply).toEqual({
			outcome: "follow_up",
			question: "Any of the 3 retries from one customer?",
		});
	});

	it("goes to the box to write the question when Ask back is pressed with it empty, sending nothing", async () => {
		const user = userEvent.setup();
		show(retries);
		await user.click(screen.getByRole("button", { name: /Ask back/ }));
		expect(box()).toHaveFocus();
		expect(sent).toEqual([]);
	});

	it("makes Ask back the main move, with ⌘↵, once a question is written for the agent following it", async () => {
		const user = userEvent.setup();
		show(retries);
		const askBack = screen.getByRole("button", { name: /Ask back/ });
		const read = screen.getByRole("button", { name: /Mark as read/ });
		expect(read).toHaveAttribute("aria-keyshortcuts");
		expect(askBack).not.toHaveAttribute("aria-keyshortcuts");
		await user.type(box(), "Any of the 3 retries from one customer?");
		expect(askBack).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
		expect(within(askBack).getByText("↵")).toBeInTheDocument();
		expect(read).not.toHaveAttribute("aria-keyshortcuts");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent.map((each) => each.reply)).toEqual([
			{ outcome: "follow_up", question: "Any of the 3 retries from one customer?" },
		]);
	});

	it("won't mark it read while a question for the agent following it is written, and keeps it", async () => {
		const user = userEvent.setup();
		show(retries);
		await user.type(box(), "From one customer?");
		await user.click(screen.getByRole("button", { name: /Mark as read/ }));
		expect(sent).toEqual([]);
		expect(box()).toHaveValue("From one customer?");
		expect(screen.getByRole("alert")).toHaveTextContent("Your words go with Ask back.");
	});

	it("won't mark it read while the box has words and no agent follows it, saying to clear the box", async () => {
		const user = userEvent.setup();
		show({ ...retries, waiting: false });
		await user.type(box(), "From one customer?");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent).toEqual([]);
		expect(box()).toHaveValue("From one customer?");
		expect(screen.getByRole("alert")).toHaveTextContent(
			"No agent is following this update. Clear the box to mark it read.",
		);
		await user.clear(box());
		expect(screen.queryByRole("alert")).toBeNull();
		await user.click(screen.getByRole("button", { name: /Mark as read/ }));
		expect(sent.map((each) => each.reply)).toEqual([{ outcome: "read", version: 1 }]);
	});

	it("says an Ask back after a refused Mark as read didn't go, rather than the refusal", async () => {
		const user = userEvent.setup();
		refused = new Set([retries.id]);
		show(retries);
		await user.type(box(), "From one customer?");
		await user.click(screen.getByRole("button", { name: /Mark as read/ }));
		expect(screen.getByRole("alert")).toHaveTextContent("Your words go with Ask back.");
		await user.click(screen.getByRole("button", { name: /Ask back/ }));
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent("It changed before your answer landed"),
		);
	});

	it("keeps the person in the box while the agent edits the update", async () => {
		const user = userEvent.setup();
		const { rerender } = show(progress);
		await user.type(box(), "Which bucket is left?");

		const edited: UpdateAsk = {
			...progress,
			version: 4,
			updatedAt: minutesAgo(0),
			prompt: {
				...progress.prompt,
				body: progressOf(
					"- [x] Queue in front of the handler\n- [x] Retries with backoff · 6 attempts\n- [ ] Dead letters to R2 · 3 of 3 buckets\n- [ ] Alert on a full queue\n",
				),
			},
			thread: [
				...progress.thread,
				{
					author: "agent",
					replaced: { kind: "update", version: 3, prompt: progress.prompt },
					at: minutesAgo(0),
				},
			],
		};

		rerender(
			<Host reader={READER}>
				<AskDetail ask={edited} />
			</Host>,
		);
		expect(screen.getByText("3 of 3 buckets")).toBeVisible();
		expect(box()).toHaveFocus();
		expect(box()).toHaveValue("Which bucket is left?");
	});

	it("keeps Ask back off when no agent follows it, the box still there", async () => {
		const user = userEvent.setup();
		show({ ...retries, waiting: false });
		await user.type(screen.getByPlaceholderText("Ask a question back"), "From one customer?");
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeDisabled();
	});

	it("has no Dismiss", () => {
		show(retries);
		expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull();
	});

	it("draws a table", () => {
		show(retries);
		const table = screen.getByRole("table");
		expect(table).toBeVisible();
		expect(
			within(table)
				.getAllByRole("columnheader")
				.map((cell) => cell.textContent),
		).toEqual(["Outcome", "Webhooks", "Share"]);
	});

	it("shows its chart and its clip among its parts", async () => {
		show(retries);
		expect(screen.getByText("From the Workers dashboard, 15:12")).toBeVisible();
		expect((await screen.findByTestId("video")).getAttribute("src")).toMatch(/^blob:/);
		expect(screen.getByText("The queue draining on staging")).toBeVisible();
	});
});

describe("a live checklist", () => {
	it("shows a live checklist's first open item in progress", () => {
		show(progress);
		expect(screen.getByText("Dead letters to R2").closest("li")).toHaveAttribute(
			"data-progress",
			"current",
		);
		expect(
			within(item("Dead letters to R2")).getByRole("img", { name: "In progress" }),
		).toBeVisible();
		expect(item("Alert on a full queue")).toHaveAttribute("data-progress", "open");
	});

	it("draws the agent's ticked items ticked", () => {
		show(progress);
		expect(item("Queue in front of the handler")).toHaveAttribute("data-progress", "done");
		expect(within(item("Retries with backoff")).getByRole("img", { name: "Done" })).toBeVisible();
	});

	it("sets an item's detail apart from its words", () => {
		show(progress);
		const row = item("Dead letters to R2");
		expect(within(row).getByText("2 of 3 buckets")).toBeVisible();
		expect(within(item("Retries with backoff")).getByText("6 attempts")).toBeVisible();
	});

	it("marks nothing in progress once the update is read", () => {
		show({ ...progress, status: "closed", closedAt: minutesAgo(0) });
		expect(document.querySelector("[data-progress]")).toBeNull();
	});
});

const classes = (element: Element) =>
	[element, ...element.querySelectorAll("*")].map((each) => each.getAttribute("class") ?? "");

describe("a progress update", () => {
	it("marks a progress update Live, edited just now", () => {
		show(progress);
		expect(screen.getByText("Live")).toBeVisible();
		expect(screen.getByText("edited just now")).toBeVisible();
	});

	it("isn't Live as first sent, nor once it is read", () => {
		show(retries);
		expect(screen.queryByText("Live")).toBeNull();
		expect(screen.queryByText(/edited/)).toBeNull();
		cleanup();
		show({ ...progress, status: "closed", closedAt: minutesAgo(0) });
		expect(screen.queryByText("Live")).toBeNull();
		expect(screen.queryByText(/edited/)).toBeNull();
	});

	it("draws Live and the step in progress in the boards' greys, falling back to no orange", () => {
		show(progress);
		const chip = screen.getByText("Live");
		const mark = within(item("Dead letters to R2")).getByRole("img", { name: "In progress" });
		expect(classes(chip).join(" ")).toContain("bg-(--loopback-chip,#ffffff14)");
		expect(classes(chip).join(" ")).toContain("text-(--loopback-body,#d4d4d8)");
		expect(classes(mark).join(" ")).toContain("stroke-(--loopback-progress,#f5f5f5)");
		expect(classes(mark).join(" ")).toContain("stroke-(--loopback-progress-rest,#ffffff33)");

		for (const each of [...classes(chip), ...classes(mark)]) {
			expect(each).not.toMatch(/brand|waiting|orange|kumo-warning/);
		}
	});
});

const unread = (id: string, version: number): UpdateAsk => ({
	...retries,
	id,
	version,
	prompt: { title: `Update ${id}` },
});

const inbox = (open: Array<Ask>): InboxState => ({
	status: "live",
	open,
	recent: [],
	heard: new Map(),
});

/** A host whose reader is person-1, whose updates these are. */
const ReadByOwner = ({ children }: { readonly children: ReactNode }) => (
	<Host reader={READER}>{children}</Host>
);

describe("the Updates section", () => {
	const question: Ask = {
		id: "q-region",
		kind: "question",
		version: 1,
		status: "awaiting_human",
		waiting: true,
		project: "billing-api",
		owner: "person-1",
		...stamped("person-1"),
		thread: [],
		createdAt: minutesAgo(5),
		updatedAt: minutesAgo(5),
		prompt: { questions: [{ question: "Which region first?" }] },
	};

	it("marks every unread update read from its section", async () => {
		const user = userEvent.setup();
		render(
			<AskList inbox={inbox([unread("u1", 1), question, unread("u2", 4)])} selected={null} />,
			{
				wrapper: ReadByOwner,
			},
		);
		await user.click(screen.getByRole("button", { name: "Mark all read" }));
		expect(sent.map((s) => [s.url.match(/asks\/([^/]+)\/reply/)?.[1], s.reply])).toEqual([
			["u1", { outcome: "read", version: 1 }],
			["u2", { outcome: "read", version: 4 }],
		]);
	});

	it("lists an update the agent is editing by when it last did", () => {
		render(<AskList inbox={inbox([retries, progress])} selected={null} />, {
			wrapper: ReadByOwner,
		});
		expect(document.body).toHaveTextContent("billing-api · edited just now");
		expect(document.body).toHaveTextContent("billing-api · 2 min");
	});

	it("says how many it couldn't mark read", async () => {
		const user = userEvent.setup();
		refused.add("u2");
		render(<AskList inbox={inbox([unread("u1", 1), unread("u2", 4)])} selected={null} />, {
			wrapper: ReadByOwner,
		});
		await user.click(screen.getByRole("button", { name: "Mark all read" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"1 update wasn't marked read. Try again.",
		);
		expect(sent).toHaveLength(2);
	});

	it("sends every read, and hands back the ones refused", async () => {
		refused.add("u1");
		const client = make({ baseUrl: "http://loopback.test", token: "token" });
		const failures = await markAllRead(client, [unread("u1", 1), unread("u2", 4)]);
		expect(sent.map((s) => s.reply)).toEqual([
			{ outcome: "read", version: 1 },
			{ outcome: "read", version: 4 },
		]);
		expect(failures.map((failure) => [failure.status, failure.code])).toEqual([
			[409, "ask.changed"],
		]);
	});
});
