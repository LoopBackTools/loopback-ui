import type { ReactNode } from "react";
import type { Ask, InboxState, Reply, UpdateAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { draftKey } from "../src/drafts.ts";
import { Host, List, READER, stamped } from "./host.tsx";

/** When this file's asks are from. Each test starts there, however long the ones before it took. */
const LOADED = Date.now();

beforeEach(() => {
	vi.setSystemTime(LOADED);
});

const minutesAgo = (minutes: number) => new Date(LOADED - minutes * 60_000).toISOString();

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

/** The dock's box, which takes a comment for Got it, or a question back. */
const box = () => screen.getByPlaceholderText("Add a comment, or ask a question back");

/** The row of a checklist an item is on, by its words. */
const item = (words: string) => {
	const found = screen.getByText(words).closest("li");

	if (found === null) {
		throw new Error(`No item reads "${words}".`);
	}

	return found;
};

/** The names of the dock's moves, in the order it draws them. */
const moves = () =>
	screen.getAllByRole("button").flatMap((button) => {
		const name = /^(Got it|Ask back|Dismiss|Discard your note|Cancel)/.exec(
			button.textContent ?? "",
		)?.[1];

		return name === undefined ? [] : [name];
	});

describe("an update", () => {
	it("sends Got it as a read naming its version", async () => {
		const user = userEvent.setup();
		show(progress);
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		expect(sent[0]?.reply).toEqual({ outcome: "read", version: 3 });
	});

	it("presses Got it with ⌘↵", async () => {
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

	it("keeps Got it the main move once words are written, and sends them with the read", async () => {
		const user = userEvent.setup();
		show(retries);
		await user.type(box(), "  Good. Keep the old queue a week.  ");
		expect(moves()).toEqual(["Got it", "Ask back", "Dismiss"]);
		const read = screen.getByRole("button", { name: /Got it/ });
		expect(read).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
		expect(within(read).getByText("↵")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: /Ask back/ })).not.toHaveAttribute(
			"aria-keyshortcuts",
		);
		await user.click(read);
		expect(sent.map((each) => each.reply)).toEqual([
			{ outcome: "read", version: 1, comment: "Good. Keep the old queue a week." },
		]);
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("sends the words with the read on ⌘↵ in the box", async () => {
		const user = userEvent.setup();
		show(retries);
		await user.type(box(), "Good.");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent.map((each) => each.reply)).toEqual([
			{ outcome: "read", version: 1, comment: "Good." },
		]);
	});

	it("keeps the words when the read doesn't go, and lets them go once it has", async () => {
		const user = userEvent.setup();
		refused = new Set([retries.id]);
		show(retries);
		await user.type(box(), "Good.");
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent("It changed before your answer landed"),
		);
		expect(box()).toHaveValue("Good.");
		refused = new Set();
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		await waitFor(() => expect(box()).toHaveValue(""));
	});

	it("has Ask back alone, the main move, for someone it's shared with who may not decide", async () => {
		const user = userEvent.setup();
		show({ ...retries, permissions: { ...retries.permissions, decide: false, dismiss: false } });
		// Their box asks the owner's agent, as every shared ask's does (`useSharee`).
		const asking = screen.getByPlaceholderText("Ask the owner's agent a question");
		expect(moves()).toEqual(["Ask back"]);
		await user.type(asking, "Whose?");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent.map((each) => each.reply)).toEqual([{ outcome: "follow_up", question: "Whose?" }]);
	});

	it("offers only Got it and Dismiss when no agent follows it, with no box to write in", async () => {
		const user = userEvent.setup();
		show({ ...retries, waiting: false });
		expect(moves()).toEqual(["Got it", "Dismiss"]);
		expect(screen.queryByRole("textbox")).toBeNull();
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent.map((each) => each.reply)).toEqual([{ outcome: "read", version: 1 }]);
	});

	it("lets the box go at the moment the update says its agent stops following, as the page's clock reaches it", () => {
		vi.useFakeTimers({ now: Date.now(), toFake: ["Date", "setTimeout", "clearTimeout"] });
		onTestFinished(() => {
			vi.useRealTimers();
		});

		show({ ...retries, waitingUntil: new Date(Date.now() + 60_000).toISOString() });
		expect(moves()).toEqual(["Got it", "Ask back", "Dismiss"]);
		act(() => {
			vi.advanceTimersByTime(61_000);
		});
		expect(moves()).toEqual(["Got it", "Dismiss"]);
		expect(screen.queryByRole("textbox")).toBeNull();
	});

	it("offers only Got it and Dismiss on an update no agent hears, as an auto-mode block's, whatever call reads it", () => {
		// A call reading it, as read_ask can, still hears no question back on it.
		show({ ...retries, waiting: true, permissions: { ...retries.permissions, askBack: false } });
		expect(moves()).toEqual(["Got it", "Dismiss"]);
		expect(screen.queryByRole("textbox")).toBeNull();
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

	it("offers Got it, Ask back and Dismiss in that order while an agent follows it", () => {
		show(retries);
		expect(moves()).toEqual(["Got it", "Ask back", "Dismiss"]);
	});

	it("offers Dismiss to its owner, which sends a dismissal", async () => {
		const user = userEvent.setup();
		show(retries);
		await user.click(screen.getByRole("button", { name: /Dismiss/ }));
		expect(sent.map((each) => each.reply)).toEqual([{ outcome: "dismissed" }]);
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

/** What its owner wrote in an update's box on an earlier visit, kept in this browser. */
const keep = (ask: UpdateAsk, words: string) =>
	localStorage.setItem(draftKey(READER.actor.id, ask, "comment"), JSON.stringify(words));

/** The note kept for an update, as this browser holds it. */
const kept = (ask: UpdateAsk) => localStorage.getItem(draftKey(READER.actor.id, ask, "comment"));

/** A screen too narrow for the list and an ask side by side, as a phone's is. */
const phone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

/** The reason Ask back is greyed out on an update no agent follows. */
const NO_AGENT = "No agent is following this update now.";

describe("an update with a note kept for an agent that no longer follows it", () => {
	/** CBS-0's update, its agent gone. */
	const alone: UpdateAsk = { ...retries, waiting: false };

	it("keeps the box with the note, and Ask back greyed out, saying why", async () => {
		keep(alone, "From one customer?");
		show(alone);
		expect(await screen.findByDisplayValue("From one customer?")).toBe(box());
		expect(moves()).toEqual(["Got it", "Ask back", "Dismiss"]);
		const askBack = screen.getByRole("button", { name: /Ask back/ });
		expect(askBack).toBeDisabled();
		expect(askBack).toHaveAccessibleDescription(NO_AGENT);
		expect(screen.getByText(NO_AGENT)).toBeVisible();
	});

	it("asks before Got it drops the note, and sends the read only on Discard your note, letting the note go", async () => {
		const user = userEvent.setup();
		keep(alone, "From one customer?");
		show(alone);
		await screen.findByDisplayValue("From one customer?");
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		expect(sent).toEqual([]);
		expect(moves()).toEqual(["Discard your note", "Cancel"]);
		expect(screen.getByRole("button", { name: "Discard your note" })).toHaveAttribute(
			"data-tone",
			"danger",
		);
		expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
		expect(box()).toHaveValue("From one customer?");
		await user.click(screen.getByRole("button", { name: "Discard your note" }));
		expect(sent.map((each) => each.reply)).toEqual([{ outcome: "read", version: 1 }]);
		await waitFor(() => expect(kept(alone)).toBeNull());
	});

	it("takes the same step on ⌘↵, which then sends nothing until Discard your note is pressed", async () => {
		const user = userEvent.setup();
		keep(alone, "From one customer?");
		show(alone);
		await screen.findByDisplayValue("From one customer?");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent).toEqual([]);
		expect(moves()).toEqual(["Discard your note", "Cancel"]);
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent).toEqual([]);
	});

	it("steps back to its moves on Cancel or Escape, keeping the note, Got it focused again", async () => {
		const user = userEvent.setup();
		keep(alone, "From one customer?");
		show(alone);
		await screen.findByDisplayValue("From one customer?");
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		await user.click(screen.getByRole("button", { name: "Cancel" }));
		expect(moves()).toEqual(["Got it", "Ask back", "Dismiss"]);
		expect(screen.getByRole("button", { name: /Got it/ })).toHaveFocus();
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		await user.keyboard("{Escape}");
		expect(moves()).toEqual(["Got it", "Ask back", "Dismiss"]);
		expect(box()).toHaveValue("From one customer?");
		expect(sent).toEqual([]);
		expect(kept(alone)).toBe(JSON.stringify("From one customer?"));
	});

	it("keeps the box for the visit once emptied, and Got it then closes it at once", async () => {
		const user = userEvent.setup();
		keep(alone, "From one customer?");
		show(alone);
		await screen.findByDisplayValue("From one customer?");
		await user.clear(box());
		expect(box()).toHaveValue("");
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeDisabled();
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		expect(sent.map((each) => each.reply)).toEqual([{ outcome: "read", version: 1 }]);
	});

	it("dismisses at once, the note with it", async () => {
		const user = userEvent.setup();
		keep(alone, "From one customer?");
		show(alone);
		await screen.findByDisplayValue("From one customer?");
		await user.click(screen.getByRole("button", { name: /Dismiss/ }));
		expect(sent.map((each) => each.reply)).toEqual([{ outcome: "dismissed" }]);
	});

	it("keeps the box and its words when the agent stops following as they are written", async () => {
		const user = userEvent.setup();
		const { rerender } = show(retries);
		await user.type(box(), "From one customer?");
		rerender(
			<Host reader={READER}>
				<AskDetail ask={alone} />
			</Host>,
		);
		expect(box()).toHaveValue("From one customer?");
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeDisabled();
		expect(screen.getByText(NO_AGENT)).toBeVisible();
	});

	it("lets the box go when the agent stops following before anything is written", () => {
		const { rerender } = show(retries);
		rerender(
			<Host reader={READER}>
				<AskDetail ask={alone} />
			</Host>,
		);
		expect(moves()).toEqual(["Got it", "Dismiss"]);
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(screen.queryByText(NO_AGENT)).toBeNull();
	});

	it("offers a phone the same moves and the same step, at a thumb's size", async () => {
		const user = userEvent.setup();
		phone();
		keep(alone, "From one customer?");
		show(alone);
		await screen.findByDisplayValue("From one customer?");
		expect(moves()).toEqual(["Got it", "Ask back", "Dismiss"]);
		expect(screen.getByText(NO_AGENT)).toBeVisible();
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		expect(moves()).toEqual(["Discard your note", "Cancel"]);

		for (const name of ["Discard your note", "Cancel"]) {
			expect(screen.getByRole("button", { name })).toHaveClass("min-h-11");
		}

		await user.click(screen.getByRole("button", { name: "Discard your note" }));
		expect(sent.map((each) => each.reply)).toEqual([{ outcome: "read", version: 1 }]);
	});
});

describe("an update on the agent's move", () => {
	/** The update after the person asked back, before its agent answers. */
	const asked: UpdateAsk = {
		...retries,
		status: "awaiting_agent",
		waiting: false,
		thread: [
			{
				author: "human",
				reply: { outcome: "follow_up", question: "From one customer?" },
				at: minutesAgo(1),
			},
		],
	};

	it("sends Got it as a read naming its version", async () => {
		const user = userEvent.setup();
		show(asked);
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		expect(sent.map((each) => each.reply)).toEqual([{ outcome: "read", version: 1 }]);
	});

	it("presses Got it with ⌘↵", async () => {
		const user = userEvent.setup();
		show(asked);
		expect(screen.getByRole("button", { name: /Got it/ })).toHaveAttribute(
			"aria-keyshortcuts",
			"Meta+Enter Control+Enter",
		);
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent.map((each) => each.reply)).toEqual([{ outcome: "read", version: 1 }]);
	});

	it("sends Dismiss as a dismissal", async () => {
		const user = userEvent.setup();
		show(asked);
		await user.click(screen.getByRole("button", { name: /Dismiss/ }));
		expect(sent.map((each) => each.reply)).toEqual([{ outcome: "dismissed" }]);
	});

	it("offers Got it and Dismiss alone, with no Ask back and no box", () => {
		show(asked);
		expect(moves()).toEqual(["Got it", "Dismiss"]);
		expect(screen.queryByRole("textbox")).toBeNull();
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

	// jsdom lays nothing out, so this holds the row to the rules that lay it out. In Chrome at a zoomed
	// width, a detail kept whole on one line (`shrink-0`) ran off the card and squeezed the item's
	// words to a letter a line.
	it("lets a long detail wrap, under the item's words where they need the room, never squeezing them or running off the card", () => {
		const words = '"Thread" on the site';

		const detail =
			'by your rule the heading becomes "Every thread comes with the right way to answer it", in Paper first';

		show({
			...progress,
			prompt: {
				title: "Batch 5",
				body: progressOf(`- [ ] ${words} · ${detail}\n- [ ] Then the rest\n`),
			},
		});

		const said = within(item(words)).getByText(detail);
		expect(said).not.toHaveClass("shrink-0");
		expect(said).toHaveClass("min-w-0");
		expect(said.parentElement).toHaveClass("flex-wrap", "min-w-0", "flex-1");
		const own = screen.getByText(words);
		expect(own).toHaveClass("min-w-0", "flex-[1_1_10rem]");
		expect(own.parentElement).toBe(said.parentElement);
	});

	it("draws a checklist in one of the update's parts live, as in its body", () => {
		show({
			...progress,
			prompt: {
				title: "Moving dead letters to R2",
				content: [
					{ type: "markdown", text: "- [x] Copy the queue\n- [ ] Point the worker at R2\n" },
				],
			},
		});

		expect(item("Copy the queue")).toHaveAttribute("data-progress", "done");
		expect(item("Point the worker at R2")).toHaveAttribute("data-progress", "current");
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

const inbox = (open: Array<Ask>): InboxState => ({
	status: "live",
	open,
	recent: [],
	heard: new Map(),
	paused: new Map(),
});

/** A host whose reader is person-1, whose updates these are. */
const ReadByOwner = ({ children }: { readonly children: ReactNode }) => (
	<Host reader={READER}>{children}</Host>
);

describe("an update in Your turn", () => {
	it("lists an update the agent is editing by when it last did", () => {
		render(<List inbox={inbox([retries, progress])} selected={null} />, {
			wrapper: ReadByOwner,
		});
		expect(document.body).toHaveTextContent("billing-api · edited just now");
		expect(document.body).toHaveTextContent("billing-api · 2 min");
	});
});
