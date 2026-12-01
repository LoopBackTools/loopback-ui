import type { Entry, ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { QuotedLine } from "../src/content.tsx";
import { CardHeader, Frame } from "../src/frame.tsx";
import { CommentingLayer, useCommenting } from "../src/review/commenting.tsx";
import type { BlockDrawn } from "../src/review/commenting.tsx";
import { PLAN_LAYOUT, THREAD_LAYOUT } from "../src/review/notes.tsx";
import { Thread } from "../src/thread.tsx";
import { Host, READER, stamped } from "./host.tsx";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** An ask the person may comment on, with nothing on it yet. */
const fresh: ReviewAsk = {
	id: "r-layer",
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
	createdAt: minutesAgo(20),
	updatedAt: minutesAgo(20),
	prompt: {
		title: "Retry failed webhooks",
		content: [{ type: "markdown", text: "Retry with backoff, capped at 30 seconds." }],
	},
};

/** Sam's question back on the ask's words: a comment sent. */
const asked: Entry = {
	author: "human",
	by: { id: "person-sam", name: "Sam Okafor" },
	at: minutesAgo(10),
	reply: {
		outcome: "follow_up",
		version: 1,
		notes: [{ on: { block: 1, quote: "capped at 30 seconds" }, text: "Why 30?" }],
	},
};

/**
 * A card drawn through the layer as a kind draws its own: its header with the layer's switch, its
 * title and its blocks each wrapped by it, and the thread.
 */
function Card({
	ask,
	commenting,
	sideOnceCommented,
	drawn,
}: {
	readonly ask: ReviewAsk;
	readonly commenting: boolean;
	readonly sideOnceCommented: boolean;
	readonly drawn?: BlockDrawn;
}) {
	const notes = useCommenting(ask, {
		commenting,
		layout: sideOnceCommented ? THREAD_LAYOUT : PLAN_LAYOUT,
		closed: false,
	});

	return (
		<CommentingLayer notes={notes}>
			<Frame {...notes.frame}>
				<header>
					<CardHeader
						ask={ask}
						{...(notes.layoutSwitch === undefined ? {} : { actions: notes.layoutSwitch })}
					/>
					{notes.part({ block: "title" }, "the title", (hooks) => (
						<QuotedLine text={ask.prompt.title} {...hooks} line={(words) => <h1>{words}</h1>} />
					))}
				</header>
				{ask.prompt.content.map((block, index) => notes.block(block, index, drawn))}
				<Thread ask={ask} {...notes.thread} />
			</Frame>
		</CommentingLayer>
	);
}

const show = (
	ask: ReviewAsk,
	{
		commenting = true,
		sideOnceCommented = false,
		drawn,
	}: { commenting?: boolean; sideOnceCommented?: boolean; drawn?: BlockDrawn } = {},
) =>
	render(
		<Host reader={READER}>
			<Card
				ask={ask}
				commenting={commenting}
				sideOnceCommented={sideOnceCommented}
				{...(drawn === undefined ? {} : { drawn })}
			/>
		</Host>,
	);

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

/** The Side | Inline switch, where it is drawn. */
const layoutSwitch = () => screen.queryByRole("group", { name: "Comments" });

afterEach(() => {
	cleanup();
	localStorage.clear();
	document.getSelection()?.removeAllRanges();
});

describe("Side and its switch, on an ask that waits for a comment", () => {
	it("offers a review's switch from the first, while it is open", async () => {
		show(fresh);

		expect(await screen.findByRole("heading", { name: "Retry failed webhooks" })).toBeVisible();
		expect(layoutSwitch()).not.toBeNull();
	});

	it("shows no switch and no column until the ask has a comment, though the person chose Side", async () => {
		localStorage.setItem(THREAD_LAYOUT.key, "side");
		show(fresh, { sideOnceCommented: true });

		expect(await screen.findByRole("heading", { name: "Retry failed webhooks" })).toBeVisible();
		expect(layoutSwitch()).toBeNull();
		expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
	});

	it("takes a comment on a part from the keyboard, written under it", async () => {
		show(fresh, { sideOnceCommented: true });

		await userEvent.click(await screen.findByRole("button", { name: "Comment on the title" }));

		const box = screen.getByRole("textbox", { name: "Comment" });

		expect(box).toHaveFocus();
		expect(box.closest("[data-block='title']")).not.toBeNull();
	});

	it("offers the switch once the person starts a comment, and Side as they chose it", async () => {
		localStorage.setItem(THREAD_LAYOUT.key, "side");
		show(fresh, { sideOnceCommented: true });

		await userEvent.click(await screen.findByRole("button", { name: "Comment on the title" }));

		expect(layoutSwitch()).not.toBeNull();
		expect(screen.getByRole("complementary", { name: "Comments" })).toBeVisible();
	});

	it("offers the switch from the first where a comment was sent", async () => {
		show({ ...fresh, thread: [asked] }, { sideOnceCommented: true });

		expect(await screen.findByRole("heading", { name: "Retry failed webhooks" })).toBeVisible();
		expect(layoutSwitch()).not.toBeNull();
	});
});

describe("the keyboard's Comment on each part", () => {
	// jsdom lays nothing out, so this is the rule a browser's layout follows: a button taken out of the
	// flow is placed from its nearest positioned box, and one placed where it fell, below what the ask
	// shows in view, would reach past the ask's own scroller and let the whole page scroll under it.
	// Each is pinned to the corner of that box instead (checked in a browser: the page never scrolls).
	it("pins each to its box's corner, on an ask that waits for a comment as on a review", async () => {
		for (const sideOnceCommented of [true, false]) {
			const { unmount } = show({ ...fresh, thread: [asked] }, { sideOnceCommented });

			expect(
				await screen.findByRole("button", { name: "Comment on the title" }),
			).toBeInTheDocument();

			for (const button of screen.getAllByRole("button", { name: /^Comment on / })) {
				expect(button).toHaveClass("sr-only", "top-0", "left-0");
			}

			unmount();
		}
	});
});

describe("an ask the person may not comment on now", () => {
	it("marks every part to select in, and offers a comment on each, where they may", async () => {
		show(fresh);

		expect(await screen.findByRole("button", { name: "Comment on the title" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Comment on part 1" })).toBeInTheDocument();
		expect(document.querySelectorAll("[data-quotable]")).toHaveLength(2);

		selectText("capped at 30 seconds");

		expect(screen.getByRole("button", { name: "Comment" })).toBeVisible();
	});

	it("draws none of the layer's moves: no part to select in, no Comment, no keyboard's way", async () => {
		show(fresh, { commenting: false });

		expect(await screen.findByRole("heading", { name: "Retry failed webhooks" })).toBeVisible();
		expect(screen.queryByRole("button", { name: /^Comment on / })).toBeNull();
		expect(document.querySelectorAll("[data-quotable]")).toHaveLength(0);

		selectText("capped at 30 seconds");

		expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
	});

	it.each([
		[true, "offers", 1],
		[false, "offers no", 0],
	] as const)(
		"where commenting is %s, %s Comment on lines of code selected",
		async (commenting, _, offered) => {
			show(
				{
					...fresh,
					prompt: { ...fresh.prompt, content: [{ type: "code", code: "const first = 1;" }] },
				},
				{ commenting },
			);

			expect(await screen.findByText("first = 1", { exact: false })).toBeVisible();

			selectText("first = 1");

			expect(screen.queryAllByRole("button", { name: "Comment" })).toHaveLength(offered);
		},
	);

	it("still draws each part in its place, marked, and the comments sent on it", async () => {
		show({ ...fresh, thread: [asked] }, { commenting: false });

		expect(await screen.findByText("Why 30?")).toBeVisible();
		expect(document.querySelector("[data-block='title']")).not.toBeNull();
		expect(document.querySelector("[data-block='1']")).not.toBeNull();
	});
});

describe("a checklist in a part", () => {
	const listed: ReviewAsk = {
		...fresh,
		prompt: {
			title: "Moving dead letters",
			content: [{ type: "markdown", text: "- [x] Queue\n- [ ] Retries\n- [ ] Alerts\n" }],
		},
	};

	it("is live where the kind draws its parts live, the first open item in progress", async () => {
		show(listed, { drawn: { live: true } });

		expect((await screen.findByText("Retries")).closest("li")).toHaveAttribute(
			"data-progress",
			"current",
		);
		expect(screen.getByText("Queue").closest("li")).toHaveAttribute("data-progress", "done");
	});

	it("stays static where it doesn't", async () => {
		show(listed);

		expect(await screen.findByText("Retries")).toBeVisible();
		expect(document.querySelector("[data-progress]")).toBeNull();
	});
});
