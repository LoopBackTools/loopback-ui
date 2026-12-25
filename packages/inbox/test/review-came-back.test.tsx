import type { Entry, ReviewAsk } from "@loopbacktools/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER, stamped } from "./host.tsx";

/** A PNG's signature: enough of an image for the inbox to take it as one. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** When this file's asks are from. Each test starts there, however long the ones before it took. */
const LOADED = Date.now();

beforeEach(() => {
	vi.setSystemTime(LOADED);
});

const minutesAgo = (minutes: number) => new Date(LOADED - minutes * 60_000).toISOString();

/** The person reading, who pinned the comments. */
const ME = { id: "person-1" };

/**
 * A review's round trip as a real one went (review kholfkhq, a review of a console's screenshots),
 * its words made neutral and its pictures cut to those the comments are on: the person pinned three
 * comments on round 1's pictures, and the agent answered with a message, resolving one and replying
 * on the other two. Then the person replied on both and pinned two more, and the agent sent round 2,
 * with all four resolved and nothing to say beside it.
 */
const ROUND_1: ReviewAsk["prompt"] = {
	title: "Console: the last square buttons are now the kit's pills",
	summary: "Every button the redesign missed now uses the kit's pill.",
	content: [
		{ type: "image", uploadId: "u-shot", caption: "Sign-in: Continue (the page you saw)" },
		{ type: "image", uploadId: "u-shot", caption: "Add address: no domain yet" },
		{ type: "image", uploadId: "u-shot", caption: "Add domain: accounts didn't load" },
		{ type: "image", uploadId: "u-shot", caption: "Settings: delete the workspace" },
		{ type: "image", uploadId: "u-shot", caption: "Billing: your data" },
	],
};

const ROUND_2: ReviewAsk["prompt"] = {
	title: "Console: the old screens replaced with the redesign",
	summary: "Round 2. Each picture shows the design on the left and the build on the right.",
	content: [
		{ type: "image", uploadId: "u-shot", caption: "Add address: no domain yet (design | build)" },
		{ type: "image", uploadId: "u-shot", caption: "Add domain: accounts didn't load" },
		{ type: "image", uploadId: "u-shot", caption: "Settings: delete the workspace" },
	],
};

const MESSAGE =
	"Both screens you flagged are live today. They're the old layout, which the redesign kept for screens no design drew; this change only swapped their buttons.\n\nShould I ship the button change now and draw those screens next, or hold it and ship it all together?";

const REPLY_N2 =
	"Yes, it's live, and has been since before this work. It shows when your accounts fail to load: rare, but reachable.";

const REPLY_N3 =
	"Yes, this one is live too, and easier to reach: Add address, for a workspace with no domain yet.";

/** The person's comments on round 1: n1 on the sign-in, n2 on the failed load, n3 on no domain. */
const pinned: Entry = {
	author: "human",
	by: ME,
	at: minutesAgo(20),
	reply: {
		outcome: "changes_requested",
		version: 1,
		notes: [
			{ on: { block: 1, point: { x: 0.47, y: 0.52 } }, text: "Looks great!" },
			{
				on: { block: 3, point: { x: 0.44, y: 0.58 } },
				text: "What is this? It should never be shown. Is this live?",
			},
			{
				on: { block: 2, point: { x: 0.58, y: 0.65 } },
				text: "This should never be shown either. This isn't live, is it?",
			},
		],
	},
};

/** The agent's answer: n1 done, a reply on n2 and on n3, and a message. */
const answeredOn: Entry = {
	author: "agent",
	at: minutesAgo(2),
	message: MESSAGE,
	notes: [
		{ id: "n1", done: true },
		{ id: "n2", reply: REPLY_N2 },
		{ id: "n3", reply: REPLY_N3 },
	],
};

const base: ReviewAsk = {
	id: "r-console",
	kind: "review",
	plan: false,
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "console",
	owner: "person-1",
	...stamped("person-1"),
	client: "claude-code 2.0.31",
	thread: [],
	createdAt: minutesAgo(40),
	updatedAt: minutesAgo(2),
	prompt: ROUND_1,
};

/** Round 1, after the agent answered: the person's to read. */
const answered: ReviewAsk = { ...base, thread: [pinned, answeredOn] };

/** The person's reply on n2 and n3, and two more comments, n4 and n5. */
const repliedAndPinned: Entry = {
	author: "human",
	by: ME,
	at: minutesAgo(12),
	reply: {
		outcome: "changes_requested",
		version: 1,
		notes: [
			{
				on: { block: 4, point: { x: 0.4, y: 0.65 } },
				text: "This isn't in line with the design either: no square boxes.",
			},
			{
				on: { block: 5, point: { x: 0.5, y: 0.33 } },
				text: "Square here too. I thought the paywall was done.",
			},
		],
		replies: [
			{ note: "n2", text: "We need to fix this soon, in line with the designs we have." },
			{ note: "n3", text: "Same here: fix it in line with the designs we have." },
		],
	},
};

/** Round 2: a new version, n2 to n5 done, and no message. */
const roundTwo: ReviewAsk = {
	...base,
	version: 2,
	prompt: ROUND_2,
	updatedAt: minutesAgo(5),
	thread: [
		pinned,
		answeredOn,
		repliedAndPinned,
		{
			author: "agent",
			at: minutesAgo(5),
			notes: [
				{ id: "n2", done: true },
				{ id: "n3", done: true },
				{ id: "n4", done: true },
				{ id: "n5", done: true },
			],
			replaced: { kind: "review", version: 1, prompt: ROUND_1 },
		},
	],
};

beforeEach(() => {
	vi.stubGlobal("fetch", async (url: string) =>
		/\/files\//.test(url)
			? new Response(PNG, { headers: { "content-type": "image/png" } })
			: Response.json({ code: "not_found", message: "No such file" }, { status: 404 }),
	);
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

const show = (ask: ReviewAsk) =>
	render(
		<Host reader={READER}>
			<AskDetail ask={ask} />
		</Host>,
	);

/** A screen too narrow for the list and an ask side by side, as a phone's is. */
const phone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

/** The thread's latest turn: where the ask opens. */
const latestTurn = (): HTMLElement => {
	const turn = [...document.querySelectorAll<HTMLElement>("[data-turn]")].at(-1);

	if (turn === undefined) {
		throw new Error("The thread has no turn.");
	}

	return turn;
};

/** Whether `first` comes before `second` on the page. */
const before = (first: HTMLElement, second: HTMLElement): boolean =>
	(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

/** What the latest turn says of each comment the agent moved, in order. */
const comments = () => within(within(latestTurn()).getByRole("list")).getAllByRole("listitem");

describe("what came back on a review, said in its latest turn", () => {
	it("says the agent's message under who answered and when", () => {
		show(answered);
		const turn = within(latestTurn());
		expect(turn.getByText(/^The agent answered/)).toHaveTextContent("The agent answered · 2 min");
		expect(turn.getByText(/^Both screens you flagged are live today/)).toBeVisible();
	});

	it("folds a comment the agent resolved to one line, its words after who resolved it", async () => {
		const user = userEvent.setup();
		show(answered);
		// After the comments it replied on, as B6C-0 ends its Open tab with those resolved.
		const done = comments().at(-1);

		const fold = within(done ?? latestTurn()).getByRole("button", {
			name: "Resolved by Claude Code: Looks great!",
		});

		expect(fold).toHaveAttribute("aria-expanded", "false");
		await user.click(fold);
		expect(fold).toHaveAttribute("aria-expanded", "true");
	});

	it("puts the agent's reply under each comment it replied on, as a short thread, as the review reads", () => {
		show(answered);
		// First the comments it replied on, as the review reads: n3 is on the second picture, n2 on the
		// third. n1, resolved, comes after them.
		const [n3, n2] = comments();

		for (const [item, asked, reply, on] of [
			[n2, "What is this? It should never be shown. Is this live?", REPLY_N2, "Add domain"],
			[n3, "This should never be shown either. This isn't live, is it?", REPLY_N3, "Add address"],
		] as const) {
			if (item === undefined) {
				throw new Error("A comment the agent replied on isn't said.");
			}

			const said = within(item);
			// What it is on: its pin's number and the picture's caption.
			expect(said.getByText(new RegExp(`^${on}`))).toBeVisible();
			expect(said.getByText("You")).toBeVisible();
			expect(said.getByText("Claude Code")).toBeVisible();
			expect(before(said.getByText(asked), said.getByText(reply))).toBe(true);
		}
	});

	it("says how many comments are still open", () => {
		show(answered);
		expect(within(latestTurn()).getByText("2 open comments")).toBeVisible();
	});

	it("says no new version where the agent sent none", () => {
		show(answered);
		expect(within(latestTurn()).queryByText(/sent round/)).toBeNull();
	});

	it("leaves the comments' moves on their own cards", () => {
		show(answered);
		const turn = within(latestTurn());
		expect(turn.queryByRole("button", { name: "Reply" })).toBeNull();
		expect(turn.queryByRole("button", { name: "Resolve" })).toBeNull();
		expect(turn.queryByRole("textbox")).toBeNull();
		const column = within(screen.getByRole("complementary", { name: "Comments" }));
		expect(column.getAllByRole("button", { name: "Reply" })).toHaveLength(2);
	});

	it("says a new version came, by its round, and folds every comment it resolved", () => {
		show(roundTwo);
		const turn = within(latestTurn());
		expect(turn.getByText(/^The agent sent round 2/)).toHaveTextContent(
			"The agent sent round 2 · 5 min",
		);

		expect(comments().map((each) => each.textContent)).toEqual([
			"Resolved by Claude Code: What is this? It should never be shown. Is this live?",
			"Resolved by Claude Code: This should never be shown either. This isn't live, is it?",
			"Resolved by Claude Code: This isn't in line with the design either: no square boxes.",
			"Resolved by Claude Code: Square here too. I thought the paywall was done.",
		]);

		expect(turn.queryByText(/open comment/)).toBeNull();
	});

	it("says what came back only in the latest turn, an earlier one keeping its message", () => {
		show(roundTwo);

		const earlier = screen
			.getByText(/^Both screens you flagged/)
			.closest<HTMLElement>("[data-turn]");

		expect(earlier).not.toBeNull();
		expect(earlier).not.toBe(latestTurn());
		expect(within(earlier ?? document.body).queryByRole("list")).toBeNull();
	});

	it("says each comment as it stood at that turn, not as the person's later words left it", () => {
		show({
			...answered,
			status: "awaiting_agent",
			waiting: false,
			thread: [
				pinned,
				answeredOn,
				{
					author: "human",
					by: ME,
					at: minutesAgo(1),
					reply: {
						outcome: "changes_requested",
						version: 1,
						comment: "Fix both, please.",
						notes: [{ on: { block: 4, point: { x: 0.4, y: 0.65 } }, text: "And this one." }],
						replies: [{ note: "n2", text: "We need to fix this soon." }],
					},
				},
			],
		});

		const agentTurn = screen
			.getByText(/^Both screens you flagged/)
			.closest<HTMLElement>("[data-turn]");

		expect(agentTurn).not.toBeNull();
		const said = within(agentTurn ?? document.body);
		expect(said.getByText(REPLY_N2)).toBeVisible();
		expect(said.queryByText("We need to fix this soon.")).toBeNull();
		// n4 came after: two were open as the agent left them.
		expect(said.getByText("2 open comments")).toBeVisible();
	});

	it("says it the same with the comments Inline", () => {
		localStorage.setItem("loopback.review.layout", "inline");
		show(answered);
		expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
		expect(comments()).toHaveLength(3);
		expect(within(latestTurn()).getByText(REPLY_N2)).toBeVisible();
		expect(within(latestTurn()).getByText("2 open comments")).toBeVisible();
	});

	it("says it the same on a phone, where the comments are in their sheet", () => {
		phone();
		show(answered);
		expect(comments()).toHaveLength(3);
		expect(within(latestTurn()).getByText(REPLY_N3)).toBeVisible();
		expect(within(latestTurn()).getByText("2 open comments")).toBeVisible();
	});
});
