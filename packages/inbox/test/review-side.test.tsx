import { RegistryProvider } from "@effect/atom-react";
import type {
	Actor,
	Ask,
	AskRef,
	Entry,
	InboxState,
	QuestionAsk,
	ReviewAsk,
} from "@loopbacktools/client";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, Stream } from "effect";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskRoom } from "../src/context.tsx";
import { AskDetail } from "../src/detail.tsx";
import { FoldButton, Inbox, InboxProvider } from "../src/index.ts";
import type { InboxClient } from "../src/index.ts";
import { Host, noAudience, READER, stamped } from "./host.tsx";

/** When this file's asks are from. Each test starts there, however long the ones before it took. */
const LOADED = Date.now();

beforeEach(() => {
	vi.setSystemTime(LOADED);
});

const minutesAgo = (minutes: number) => new Date(LOADED - minutes * 60_000).toISOString();

const SAM: Actor = { id: "person-sam", name: "Sam Okafor" };

/** The plan's steps, as round 1 sent them. */
const ROUND_1 = [
	"## Steps",
	"",
	"1. Add a **RETRIES** queue and a **retrier** consumer Worker.",
	"2. When applying an event fails, the handler sends it to **RETRIES** and still returns 200, so Stripe stops retrying on its side.",
	"3. Retry with exponential backoff, waiting 2, 4, 8, 16, 32, then 64 seconds.",
	"4. After the sixth attempt, write the event to **DEAD_LETTERS** and keep it for 30 days.",
	"5. Delete the old try/catch path in the same change.",
].join("\n");

/** Round 2: the backoff is capped, so the words Sam's comment on it quoted are gone. */
const ROUND_2 = ROUND_1.replace("waiting 2, 4, 8, 16, 32, then 64 seconds", "capped at 30 seconds");

const TITLE = "Plan: move webhook retries onto a queue";

const firstRoundPrompt: ReviewAsk["prompt"] = {
	title: TITLE,
	content: [{ type: "markdown", filename: "docs/plan.md", text: ROUND_1 }],
};

/** A review waiting on the person, on round 1, with nothing on it yet. */
const review: ReviewAsk = {
	id: "r-side",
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
	createdAt: minutesAgo(40),
	updatedAt: minutesAgo(40),
	prompt: firstRoundPrompt,
};

/** Sam's request for changes on round 1, `notes` on its words. */
const samAsked = (notes: ReadonlyArray<{ quote: string; text: string }>): Entry => ({
	author: "human",
	by: SAM,
	at: minutesAgo(30),
	reply: {
		outcome: "changes_requested",
		version: 1,
		notes: notes.map(({ quote, text }) => ({ on: { block: 1, quote }, text })),
	},
});

/** Round 1 with two of Sam's comments on it, both still with the agent. */
const firstRound: ReviewAsk = {
	...review,
	thread: [
		samAsked([
			{
				quote: "and still returns 200",
				text: "Does Stripe still get its 200 if the queue is full?",
			},
			{ quote: "and keep it for 30 days", text: "Keep them for good." },
		]),
	],
};

/**
 * Round 2: the agent resolved n1 and n2, answered n3 and n4, and capped the backoff, so the words n4
 * is on are gone from the plan.
 */
const secondRound: ReviewAsk = {
	...review,
	version: 2,
	updatedAt: minutesAgo(2),
	prompt: {
		title: TITLE,
		content: [{ type: "markdown", filename: "docs/plan.md", text: ROUND_2 }],
	},
	thread: [
		samAsked([
			{
				quote: "and still returns 200",
				text: "Does Stripe still get its 200 if the queue is full?",
			},
			{ quote: "Delete the old try/catch path", text: "In the same PR, please." },
			{ quote: "and keep it for 30 days", text: "Keep them for good." },
			{ quote: "waiting 2, 4, 8, 16, 32, then 64 seconds", text: "Cap the wait at 30 seconds." },
		]),
		{
			author: "agent",
			at: minutesAgo(2),
			notes: [
				{ id: "n1", done: true },
				{ id: "n2", done: true },
				{
					id: "n3",
					reply: "I kept 30 days for now: keeping them for good costs about £40 a month.",
				},
				{ id: "n4", reply: "Capped at 30 seconds." },
			],
			replaced: { kind: "review", version: 1, prompt: firstRoundPrompt },
		},
	],
};

const question: QuestionAsk = {
	id: "q-v1",
	kind: "question",
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	thread: [],
	createdAt: minutesAgo(9),
	updatedAt: minutesAgo(9),
	prompt: {
		questions: [
			{
				question: "Keep the old /v1 routes for one more release?",
				options: [{ label: "Keep them" }, { label: "Remove them" }],
			},
		],
	},
};

afterEach(() => {
	cleanup();
	localStorage.clear();
	document.getSelection()?.removeAllRanges();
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

/** The dock docked over the review. */
const dockOf = (): HTMLElement => {
	const dock = document.querySelector<HTMLElement>(".surface-dock");

	if (dock === null) {
		throw new Error("The review has no dock.");
	}

	return dock;
};

/** A comment's card, by its note's id or its draft's key. */
const noteCard = (id: string): HTMLElement => {
	const card = document.querySelector<HTMLElement>(`[data-note="${id}"]`);

	if (card === null) {
		throw new Error(`No comment ${id} is shown.`);
	}

	return card;
};

/** Selects `words` where they are written on the page, as a person's drag would. */
const selectText = (words: string) => {
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		const at = node.textContent?.indexOf(words) ?? -1;

		if (at === -1) {
			continue;
		}

		const range = document.createRange();
		range.setStart(node, at);
		range.setEnd(node, at + words.length);
		act(() => {
			const selection = document.getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
			document.dispatchEvent(new Event("selectionchange"));
		});

		return;
	}

	throw new Error(`"${words}" isn't on the page.`);
};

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
		whoami: Effect.succeed({
			space: "acme",
			actor: { id: "person-1", name: "Ada" },
			credential: "person",
		}),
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
function Routed({ first }: { readonly first: string }) {
	const [selected, select] = useState<AskRef | null>({ id: first, owner: "person-1" });

	return (
		<div style={{ height: 600 }}>
			<Inbox
				header={<FoldButton />}
				selected={selected}
				onSelect={select}
				hrefFor={(ask) => `/asks/${ask.id}`}
			/>
		</div>
	);
}

/** The comments column's width, as it is drawn: by its style, which jsdom keeps though it lays nothing out. */
const columnWidth = (): number =>
	Number.parseFloat(screen.getByRole("complementary", { name: "Comments" }).style.width);

/**
 * What a window `width` CSS pixels wide lends the card beside the comments: less the canvas's 12 at the
 * left and 16 at the right, the 16 from the rail to the card and the 12 from the card to the column
 * (56), the rail (72), and the column.
 */
const cardBeside = (width: number): number => width - 56 - 72 - columnWidth();

/** The review open with `room` beside the list, as the inbox lays it out (`AskRoom`). */
const showIn = (ask: ReviewAsk, room: number) =>
	render(
		<Host reader={READER}>
			<AskRoom value={room}>
				<AskDetail ask={ask} />
			</AskRoom>
		</Host>,
	);

/** The comments column's edge, to drag or to move with the arrow keys. */
const commentsEdge = () => screen.getByRole("separator", { name: "Resize the comments" });

describe("a review's comments beside it", () => {
	// A 1280 window at 150% zoom is 853 CSS pixels wide. Chrome measured a plan's moves there (the
	// UX-7 report): its second row, Keep planning, Ask back and Dismiss with their two gaps, is 366
	// wide, and a dock takes 26 of its width for its padding and edge. Beside a 360 column the card
	// had 373, and the moves wrapped onto three lines.
	it("gives the card room for a plan's moves on two lines in a 1280 window at 150% zoom", () => {
		vi.stubGlobal("innerWidth", 853);
		show(secondRound);
		expect(columnWidth()).toBe(307);
		expect(cardBeside(853) - 26).toBeGreaterThanOrEqual(366);
	});

	// jsdom lays nothing out: a headless Chrome drew the tabs under "Comments" in a column 280 wide,
	// past whose edge Resolved was cut off before (the UX-9 report).
	it("puts the Open and Resolved tabs under the column's heading where it is too narrow for both", () => {
		show(secondRound);
		const header = screen.getByRole("heading", { name: "Comments" }).parentElement;
		expect(header).toHaveClass("flex-wrap");
	});

	it("resizes the comments from their left edge with the arrow keys, from 280 to half the window, and remembers the width", async () => {
		const user = userEvent.setup();
		show(secondRound);
		const edge = commentsEdge();
		expect(edge).toHaveAttribute("aria-valuenow", "360");
		expect(edge).toHaveAttribute("aria-valuemin", "280");
		// jsdom's window is 1024 wide: half of it is 512.
		expect(edge).toHaveAttribute("aria-valuemax", "512");
		expect(edge).toHaveClass("cursor-col-resize");
		act(() => edge.focus());
		// The edge moves as the key points: right narrows the column, left widens it again.
		await user.keyboard("{ArrowRight}{ArrowRight}");
		expect(edge).toHaveAttribute("aria-valuenow", "328");
		expect(columnWidth()).toBe(328);
		expect(localStorage.getItem("loopback.comments")).toBe("328");
		await user.keyboard("{ArrowLeft}");
		expect(edge).toHaveAttribute("aria-valuenow", "344");

		for (let step = 0; step < 10; step++) {
			await user.keyboard("{ArrowRight}");
		}

		expect(edge).toHaveAttribute("aria-valuenow", "280");
		cleanup();

		show(secondRound);
		expect(commentsEdge()).toHaveAttribute("aria-valuenow", "280");
	});

	it("drags the comments wider and narrower by their edge", () => {
		localStorage.setItem("loopback.comments", "300");
		show(secondRound);
		const edge = commentsEdge();
		fireEvent.pointerDown(edge, { clientX: 900, pointerId: 1 });
		fireEvent.pointerMove(edge, { clientX: 870, pointerId: 1 });
		expect(columnWidth()).toBe(330);
		fireEvent.pointerMove(edge, { clientX: 940, pointerId: 1 });
		expect(columnWidth()).toBe(280);
		fireEvent.pointerUp(edge, { clientX: 940, pointerId: 1 });
		expect(localStorage.getItem("loopback.comments")).toBe("280");
	});

	it("sets the comments back to follow the window on a double click", async () => {
		const user = userEvent.setup();
		localStorage.setItem("loopback.comments", "300");
		vi.stubGlobal("innerWidth", 853);
		show(secondRound);
		expect(columnWidth()).toBe(300);
		await user.dblClick(commentsEdge());
		expect(columnWidth()).toBe(307);
		expect(localStorage.getItem("loopback.comments")).toBeNull();
	});

	// As the list widens, the comments widen past A48-0's 360: in a 1280 window, the list on its rail,
	// 1172 beside it, as far as half the window, 640, which leaves the card 520.
	it("widens the comments past 360 by their edge, as far as half the window", () => {
		vi.stubGlobal("innerWidth", 1280);
		showIn(secondRound, 1172);
		const edge = commentsEdge();
		expect(edge).toHaveAttribute("aria-valuemax", "640");
		fireEvent.pointerDown(edge, { clientX: 900, pointerId: 1 });
		fireEvent.pointerMove(edge, { clientX: 700, pointerId: 1 });
		expect(columnWidth()).toBe(560);
		fireEvent.pointerMove(edge, { clientX: 400, pointerId: 1 });
		expect(columnWidth()).toBe(640);
		fireEvent.pointerUp(edge, { clientX: 400, pointerId: 1 });
		expect(localStorage.getItem("loopback.comments")).toBe("640");
		expect(1172 - 12 - columnWidth()).toBe(520);
	});

	// A 1600 window, 1492 beside the rail: half of it is 800, which leaves the card 680.
	it("lets the comments reach half of a wider window", async () => {
		const user = userEvent.setup();
		vi.stubGlobal("innerWidth", 1600);
		showIn(secondRound, 1492);
		const edge = commentsEdge();
		expect(edge).toHaveAttribute("aria-valuenow", "360");
		expect(edge).toHaveAttribute("aria-valuemax", "800");
		act(() => edge.focus());

		for (let step = 0; step < 40; step++) {
			await user.keyboard("{ArrowLeft}");
		}

		expect(columnWidth()).toBe(800);
		expect(localStorage.getItem("loopback.comments")).toBe("800");
	});

	// Set to 640 in a 1280 window, then zoomed to 150%: 853 wide, 745 beside the rail. The column is
	// drawn at 373, which leaves the card its 360, and the 640 is kept for the wider window.
	it("draws a widened column no wider than leaves the card its narrowest, and keeps its width", () => {
		localStorage.setItem("loopback.comments", "640");
		vi.stubGlobal("innerWidth", 853);
		showIn(secondRound, 745);
		expect(commentsEdge()).toHaveAttribute("aria-valuemax", "373");
		expect(columnWidth()).toBe(373);
		expect(745 - 12 - columnWidth()).toBe(360);
		expect(localStorage.getItem("loopback.comments")).toBe("640");
		cleanup();
		vi.stubGlobal("innerWidth", 1280);
		showIn(secondRound, 1172);
		expect(columnWidth()).toBe(640);
	});

	// A 1152 window at 150% zoom, the list on its rail: 660 beside it.
	it("never widens the comments past where the card would be narrower than its narrowest", async () => {
		const user = userEvent.setup();
		showIn(secondRound, 660);
		const edge = commentsEdge();
		expect(edge).toHaveAttribute("aria-valuenow", "288");
		expect(edge).toHaveAttribute("aria-valuemax", "288");
		act(() => edge.focus());
		await user.keyboard("{ArrowLeft}");
		expect(columnWidth()).toBe(288);
		// 660 less the gap and the column: the card keeps 360, for its dock's moves on two rows at most.
		expect(660 - 12 - columnWidth()).toBe(360);
	});

	// The list opened out over the review in a 1280 window at 150% zoom: 417 beside it.
	it("draws the comments Inline, with no Side to switch to, where there is no room for the column beside the card", () => {
		showIn(secondRound, 417);
		expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Side" })).toBeNull();
		// Each open comment under the words it is on, as Inline draws them.
		expect(within(noteCard("n3")).getByText("Keep them for good.")).toBeVisible();
	});

	it("opens a review in Side by default", () => {
		show(secondRound);
		expect(localStorage.getItem("loopback.review.layout")).toBeNull();
		expect(screen.getByRole("complementary", { name: "Comments" })).toBeVisible();
		expect(screen.getByRole("button", { name: "Side" })).toHaveAttribute("aria-pressed", "true");
	});

	it("folds the list to its rail while a review is open in Side, and gives it back after", async () => {
		const user = userEvent.setup();
		render(
			<RegistryProvider>
				<InboxProvider client={space([{ ...secondRound }, question])}>
					<Routed first="r-side" />
				</InboxProvider>
			</RegistryProvider>,
		);
		await user.click(await screen.findByRole("button", { name: "Side" }));
		expect(screen.getByRole("button", { name: "Expand the inbox list" })).toBeVisible();
		await user.click(
			screen.getByRole("link", { name: "Keep the old /v1 routes for one more release?" }),
		);
		expect(await screen.findByRole("button", { name: "Collapse the inbox list" })).toBeVisible();
		// The fold was asked for, not chosen: the person's own choice is as they left it.
		expect(localStorage.getItem("loopback.sidebar.collapsed")).toBeNull();
	});

	it("lets the person open the list out while a review in Side folds it, and back to its rail", async () => {
		const user = userEvent.setup();
		render(
			<RegistryProvider>
				<InboxProvider client={space([{ ...secondRound }, question])}>
					<Routed first="r-side" />
				</InboxProvider>
			</RegistryProvider>,
		);
		await user.click(await screen.findByRole("button", { name: "Expand the inbox list" }));
		expect(screen.getByRole("button", { name: "Collapse the inbox list" })).toBeVisible();
		expect(screen.getByRole("complementary", { name: "Comments" })).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Collapse the inbox list" }));
		expect(screen.getByRole("button", { name: "Expand the inbox list" })).toBeVisible();
		expect(localStorage.getItem("loopback.sidebar.collapsed")).toBeNull();
	});

	it("says which round the agent sent, and when", () => {
		show(secondRound);
		expect(screen.getByText(/^Claude Code in/)).toHaveTextContent(
			"Claude Code in billing-api sent round 2, 2 min ago",
		);
	});

	it("leaves no space in the card for the agent's turn that only moved the comments", () => {
		show(secondRound);

		const empty = [...screen.getByRole("article").children].filter(
			(child) => child.textContent === "" && child.querySelector("img, svg, video") === null,
		);

		expect(empty).toEqual([]);
	});

	it("counts the open comments in the dock while nothing is drafted, as B6C-0 does", async () => {
		const user = userEvent.setup();
		show(secondRound);
		const dock = within(dockOf());
		expect(dock.getByText("2 open comments")).toBeVisible();
		await user.click(within(noteCard("n3")).getByRole("button", { name: "Reply" }));
		await user.type(screen.getByRole("textbox", { name: "Reply" }), "How long, then?");
		expect(dock.getByText("1 comment")).toBeVisible();
		expect(dock.queryByText("2 open comments")).toBeNull();
	});

	it("keeps the card 960 wide beside a 360 Comments column with Open and Resolved", () => {
		show(secondRound);
		expect(screen.getByRole("article")).toHaveClass("max-w-[960px]");
		vi.stubGlobal("innerWidth", 1440);
		expect(columnWidth()).toBe(360);
		expect(screen.getByRole("tab", { name: /Open 2/ })).toBeVisible();
		expect(screen.getByRole("tab", { name: /Resolved 2/ })).toBeVisible();
	});

	it("lists open comments under Open, each done one folded after them, and done ones in full under Resolved", async () => {
		const user = userEvent.setup();
		show(secondRound);
		const column = screen.getByRole("complementary", { name: "Comments" });
		expect(within(column).getByRole("tab", { name: /Open 2/ })).toHaveAttribute(
			"aria-selected",
			"true",
		);
		const open = within(column).getByRole("tabpanel");
		expect(within(open).getByText("Keep them for good.")).toBeVisible();
		expect(within(open).getByText("Cap the wait at 30 seconds.")).toBeVisible();

		const folded = within(open).getByRole("button", {
			name: "Resolved by Claude Code: Does Stripe still get its 200 if the queue is full?",
		});

		expect(folded).toHaveAttribute("aria-expanded", "false");
		expect(document.querySelector('[data-note="n1"]')).toBeNull();

		await user.click(within(column).getByRole("tab", { name: /Resolved 2/ }));
		const resolved = within(column).getByRole("tabpanel");
		expect(
			within(resolved).getByText("Does Stripe still get its 200 if the queue is full?"),
		).toBeVisible();
		expect(within(resolved).getByText("In the same PR, please.")).toBeVisible();
		expect(within(resolved).queryByText("Keep them for good.")).toBeNull();
	});

	it("underlines the words of each open comment in the review, and draws no comment under them", () => {
		show(secondRound);
		const article = screen.getByRole("article");

		// n3 is open; n1 and n2 are done, and n4's words are gone.
		const underlined = [...article.querySelectorAll("[data-quote]")].map(
			(each) => each.textContent,
		);

		expect(underlined).toEqual(["and keep it for 30 days"]);

		// What the review reads, its blocks: the thread's latest turn says what came back on n3.
		for (const block of article.querySelectorAll<HTMLElement>("[data-block]")) {
			expect(within(block).queryByText("Keep them for good.")).toBeNull();
		}

		// Nor an empty space where a comment would be drawn under the step.
		expect(article.querySelectorAll("li > [data-aside]")).toHaveLength(0);
	});

	it("writes a new comment in the column, with the open ones", async () => {
		const user = userEvent.setup();
		show(firstRound);
		selectText("Delete the old try/catch path");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		const column = screen.getByRole("complementary", { name: "Comments" });
		await user.type(within(column).getByRole("textbox", { name: "Comment" }), "Do it first.");
		// A comment being written isn't one yet.
		expect(within(column).getByRole("tab", { name: /Open 2/ })).toBeVisible();
		await user.click(within(column).getByRole("button", { name: "Comment" }));
		expect(within(column).getByText("Do it first.")).toBeVisible();
		expect(within(column).getByRole("tab", { name: /Open 3/ })).toBeVisible();
		expect(within(screen.getByRole("article")).queryByText("Do it first.")).toBeNull();
	});
});

describe("a review's rounds, inline", () => {
	it("shows round 2 in Inline with round 1's done comments folded and where each open one stands", async () => {
		const user = userEvent.setup();
		show(secondRound);
		await user.click(screen.getByRole("button", { name: "Inline" })); // in Side, done comments sit under the Resolved tab
		const resolved = screen.getByRole("button", { name: "2 resolved" });
		expect(resolved).toHaveAttribute("aria-expanded", "false");
		expect(within(noteCard("n3")).getByText("With you")).toBeVisible();
		expect(document.querySelector('[data-note="n1"]')).toBeNull();

		await user.click(resolved);
		expect(resolved).toHaveAttribute("aria-expanded", "true");
		expect(within(noteCard("n1")).getByText("Done")).toBeVisible();
		expect(within(noteCard("n2")).getByText("Done")).toBeVisible();
	});

	it("names an earlier round's comment, and lists one whose words are gone at the end, under its round", async () => {
		const user = userEvent.setup();
		show(secondRound);
		await user.click(screen.getByRole("button", { name: "Inline" }));
		expect(within(noteCard("n3")).getByText("Round 1")).toBeVisible();
		// n3's words are still in the plan: its card sits in the step that holds them.
		expect(noteCard("n3").closest("li")).toHaveTextContent("and keep it for 30 days");
		// n4's are gone: it goes at the end, under the round it was made on.
		const gone = noteCard("n4");
		expect(gone.closest("li")).toBeNull();
		const round = screen.getByRole("heading", { name: "On round 1" });
		expect(round.compareDocumentPosition(gone) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(within(gone).getByText("waiting 2, 4, 8, 16, 32, then 64 seconds")).toBeVisible();
	});
});

describe("a review on a phone", () => {
	it("opens the comments in a bottom sheet on a phone", async () => {
		const user = userEvent.setup();
		phone();
		show(firstRound);
		expect(screen.queryByRole("button", { name: "Side" })).toBeNull();
		expect(document.querySelector('[data-note="n1"]')).toBeNull();
		await user.click(screen.getByRole("button", { name: "2 comments" }));
		const sheet = screen.getByRole("dialog", { name: "Comments" });
		expect(sheet).toBeVisible();
		expect(within(sheet).getByRole("tab", { name: /Open 2/ })).toBeVisible();
		expect(within(sheet).getByText("Keep them for good.")).toBeVisible();
	});
});
