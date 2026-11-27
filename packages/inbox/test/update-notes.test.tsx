import type { Ask, Entry, Reply, UpdateAsk } from "@loopbacktools/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { draftKey } from "../src/drafts.ts";
import { Host, READER, stamped } from "./host.tsx";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** An update its agent follows: a title, its words, and a part of code. */
const retries: UpdateAsk = {
	id: "u-notes",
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
		body: "Failed Stripe events now retry with backoff, capped at 30 seconds.",
		content: [{ type: "code", code: "export const MAX_ATTEMPTS = 6;", filename: "retry.ts" }],
	},
};

/** The same update, its agent gone. */
const alone: UpdateAsk = { ...retries, waiting: false };

/** The person's question back with a note on the update's words: note n1. */
const askedOnWords: Entry = {
	author: "human",
	by: { id: "person-1" },
	at: minutesAgo(6),
	reply: {
		outcome: "follow_up",
		version: 1,
		notes: [{ on: { block: "body", quote: "capped at 30 seconds" }, text: "Why 30?" }],
	},
};

/** The agent's answer to it, replying on n1. */
const repliedOnWords: Entry = {
	author: "agent",
	at: minutesAgo(3),
	message: "It matches the queue's own retries.",
	notes: [{ id: "n1", reply: "Stripe gives up after three days; we never wait that long." }],
};

/** The start of an MP4's first box: enough of a video for the inbox to take it as one. */
const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

let sent: Array<Reply> = [];

beforeEach(() => {
	sent = [];
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (/\/files\/u-clip/.test(url)) {
			return new Response(MP4, { headers: { "content-type": "video/mp4" } });
		}

		if (!/asks\/[^/?]+\/reply/.test(url)) {
			return new Response(null, { status: 404 });
		}

		sent.push(JSON.parse(String(init?.body)));

		return Response.json({ ...retries, status: "closed", closedAt: new Date().toISOString() });
	});
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	document.getSelection()?.removeAllRanges();
	vi.unstubAllGlobals();
});

const show = (ask: Ask) =>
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

/** The comment being written: its card, where its box and its own Comment are. */
const composer = (): HTMLElement => {
	const box = screen.getByRole("textbox", { name: "Comment" });
	const card = box.closest<HTMLElement>("[data-note]");

	if (card === null) {
		throw new Error("No comment is being written.");
	}

	return card;
};

/** Writes `text` in the open composer, and keeps it with the composer's own Comment. */
const writeComment = async (user: ReturnType<typeof userEvent.setup>, text: string) => {
	await user.type(within(composer()).getByRole("textbox", { name: "Comment" }), text);
	await user.click(within(composer()).getByRole("button", { name: "Comment" }));
};

/** Comments `text` on `words` the person selects. */
const commentOn = async (user: ReturnType<typeof userEvent.setup>, words: string, text: string) => {
	selectText(words);
	await user.click(screen.getByRole("button", { name: "Comment" }));
	await writeComment(user, text);
};

/** The dock's box, which takes a comment for Got it, or a question back. */
const box = () => screen.getByPlaceholderText("Add a comment, or ask a question back");

/** The Side | Inline switch, where it is drawn. */
const layoutSwitch = () => screen.queryByRole("group", { name: "Comments" });

const ON_WORDS = { block: "body", quote: "capped at 30 seconds" } as const;

/** The turn of the thread `words` are in. */
const turnWith = (words: string): HTMLElement => {
	const turn = screen.getByText(words).closest<HTMLElement>("[data-turn]");

	if (turn === null) {
		throw new Error(`"${words}" is in no turn of the thread.`);
	}

	return turn;
};

/** The first of the buttons named `name`. */
const firstButton = (name: string): HTMLElement => {
	const [button] = screen.getAllByRole("button", { name });

	if (button === undefined) {
		throw new Error(`No button is named "${name}".`);
	}

	return button;
};

const nothingOffered = () => {
	expect(screen.queryByRole("button", { name: /^Comment on / })).toBeNull();
	expect(document.querySelectorAll("[data-quotable]")).toHaveLength(0);
	selectText("capped at 30 seconds");
	expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
};

/** A comment written while the agent followed, kept in the draft. */
const keptComment = () =>
	localStorage.setItem(
		draftKey("person-1", retries, "reviewParts"),
		JSON.stringify({
			version: 1,
			comment: "",
			notes: [{ key: "p1", on: ON_WORDS, text: "Why 30?" }],
			replies: [],
		}),
	);

/** The update with a video for its part, drawn, and the video. */
const withVideo = async () => {
	show({
		...retries,
		prompt: {
			...retries.prompt,
			content: [{ type: "video", uploadId: "u-clip", caption: "The queue draining" }],
		},
	});

	return screen.findByTestId("video");
};

/** Where the video is now, and whether it has played, as the browser would say. */
const atMoment = (video: HTMLElement, seconds: number, played: boolean) => {
	Object.defineProperty(video, "currentTime", { configurable: true, value: seconds });
	Object.defineProperty(video, "played", {
		configurable: true,
		value: { length: played ? 1 : 0 },
	});
};

describe("comments on an update an agent follows", () => {
	it("offers a comment on its title, its words, its parts and nothing else, from the keyboard", () => {
		show(retries);

		expect(
			screen.getAllByRole("button", { name: /^Comment on / }).map((button) => button.textContent),
		).toEqual(["Comment on the title", "Comment on the update's words", "Comment on retry.ts"]);
	});

	it("sends a comment on its words with Got it, a read naming the version", async () => {
		const user = userEvent.setup();
		show(retries);
		await commentOn(user, "capped at 30 seconds", "Why 30?");
		expect(screen.getByText("Why 30?")).toBeVisible();
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		expect(sent).toEqual([
			{ outcome: "read", version: 1, notes: [{ on: ON_WORDS, text: "Why 30?" }] },
		]);
	});

	it("sends the box's words with the comments, Got it the main move with ⌘↵ all the while", async () => {
		const user = userEvent.setup();
		show(retries);
		await commentOn(user, "capped at 30 seconds", "Why 30?");
		await user.type(box(), "Looks good.");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent).toEqual([
			{
				outcome: "read",
				version: 1,
				comment: "Looks good.",
				notes: [{ on: ON_WORDS, text: "Why 30?" }],
			},
		]);
	});

	it("takes a comment on the title and on a part from the keyboard", async () => {
		const user = userEvent.setup();
		show(retries);
		await user.click(screen.getByRole("button", { name: "Comment on the title" }));
		await writeComment(user, "Production, or staging?");
		await user.click(screen.getByRole("button", { name: "Comment on retry.ts" }));
		await writeComment(user, "Why six?");
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		expect(sent).toEqual([
			{
				outcome: "read",
				version: 1,
				// A block's comments are kept apart from a field's, and go first, as a review's do.
				notes: [
					{ on: { block: 1 }, text: "Why six?" },
					{ on: { block: "title" }, text: "Production, or staging?" },
				],
			},
		]);
	});

	it("takes a comment on the words of a live checklist, drawn under its item", async () => {
		const user = userEvent.setup();

		show({
			...retries,
			prompt: {
				title: "Moving dead letters to R2",
				body: "- [x] Queue in front of the handler\n- [ ] Dead letters to R2 · 2 of 3 buckets\n",
			},
		});

		await commentOn(user, "Dead letters to R2", "Which buckets?");
		expect(screen.getByText("Which buckets?").closest("li")).toHaveAttribute(
			"data-progress",
			"current",
		);
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		expect(sent).toEqual([
			{
				outcome: "read",
				version: 1,
				notes: [{ on: { block: "body", quote: "Dead letters to R2" }, text: "Which buckets?" }],
			},
		]);
	});

	it("offers no comment at a moment of its video before it has one, as the video loads", async () => {
		const video = await withVideo();
		atMoment(video, 0, false);
		fireEvent.timeUpdate(video);
		expect(screen.queryByRole("button", { name: /^Comment at / })).toBeNull();
	});

	it("offers a comment at its video's moment as soon as it has played, without waiting a second", async () => {
		const user = userEvent.setup();
		const video = await withVideo();
		// As it loads, at its start, then as it plays, still in its first second.
		atMoment(video, 0, false);
		fireEvent.timeUpdate(video);
		atMoment(video, 0.4, true);
		fireEvent.timeUpdate(video);
		await user.click(screen.getByRole("button", { name: "Comment at 0:00" }));
		await writeComment(user, "It stalls here.");
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		expect(sent).toEqual([
			{
				outcome: "read",
				version: 1,
				notes: [{ on: { block: 1, time: 0 }, text: "It stalls here." }],
			},
		]);
	});

	it("offers a comment at the moment the video is moved to, though it hasn't played", async () => {
		const video = await withVideo();
		atMoment(video, 12.4, false);
		fireEvent.seeked(video);
		expect(screen.getByRole("button", { name: "Comment at 0:12" })).toBeVisible();
	});

	it("asks back with the comments alone, naming their version", async () => {
		const user = userEvent.setup();
		show(retries);
		await commentOn(user, "capped at 30 seconds", "Why 30?");
		await user.click(screen.getByRole("button", { name: /Ask back/ }));
		expect(sent).toEqual([
			{ outcome: "follow_up", version: 1, notes: [{ on: ON_WORDS, text: "Why 30?" }] },
		]);
	});

	it("asks back with the box's words as its question and the comments with them", async () => {
		const user = userEvent.setup();
		show(retries);
		await commentOn(user, "capped at 30 seconds", "Why 30?");
		await user.type(box(), "Is the cap right?");
		await user.click(screen.getByRole("button", { name: /Ask back/ }));
		expect(sent).toEqual([
			{
				outcome: "follow_up",
				question: "Is the cap right?",
				version: 1,
				notes: [{ on: ON_WORDS, text: "Why 30?" }],
			},
		]);
	});

	it("lets the comments go with a dismissal", async () => {
		const user = userEvent.setup();
		const { unmount } = show(retries);
		await commentOn(user, "capped at 30 seconds", "Why 30?");
		await user.click(screen.getByRole("button", { name: /Dismiss/ }));
		expect(sent).toEqual([{ outcome: "dismissed" }]);
		await waitFor(() =>
			expect(localStorage.getItem(draftKey("person-1", retries, "review"))).toBeNull(),
		);
		unmount();
		show(retries);
		expect(screen.queryByText("Why 30?")).toBeNull();
	});

	it("keeps the box's words where they were always kept, so words written before stay", async () => {
		localStorage.setItem(
			draftKey("person-1", retries, "comment"),
			JSON.stringify("Kept from before."),
		);
		show(retries);
		expect(await screen.findByDisplayValue("Kept from before.")).toBe(box());
	});

	it("counts what goes with Got it beside the moves", async () => {
		const user = userEvent.setup();
		show(retries);
		await commentOn(user, "capped at 30 seconds", "Why 30?");
		expect(screen.getByText("1 comment")).toBeVisible();
	});

	it("puts every Comment in the update, before the dock, and leaves ⌘↵ to Got it", async () => {
		const user = userEvent.setup();
		show(retries);
		const title = screen.getByRole("button", { name: "Comment on the title" });
		const gotIt = screen.getByRole("button", { name: /Got it/ });

		expect(title.compareDocumentPosition(gotIt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

		const focusable = [...document.querySelectorAll<HTMLElement>("button, textarea")];

		expect(focusable.indexOf(title)).toBeLessThan(focusable.indexOf(box()));
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent).toEqual([{ outcome: "read", version: 1 }]);
	});
});

describe("the layout of an update's comments", () => {
	it("shows no switch until the update has a comment, and the switch once the person starts one", async () => {
		const user = userEvent.setup();
		show(retries);
		expect(layoutSwitch()).toBeNull();
		await user.click(screen.getByRole("button", { name: "Comment on the title" }));
		expect(layoutSwitch()).not.toBeNull();
	});

	it("keeps its own layout, Inline until chosen, whatever was chosen on a review", async () => {
		const user = userEvent.setup();
		localStorage.setItem("loopback.review.layout", "side");
		show(retries);
		await commentOn(user, "capped at 30 seconds", "Why 30?");
		expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
		expect(screen.getByRole("button", { name: "Inline" })).toHaveAttribute("aria-pressed", "true");
	});

	it("keeps Side chosen on an update for updates, leaving a review's choice as it was", async () => {
		const user = userEvent.setup();
		show(retries);
		await commentOn(user, "capped at 30 seconds", "Why 30?");
		await user.click(screen.getByRole("button", { name: "Side" }));
		expect(screen.getByRole("complementary", { name: "Comments" })).toBeVisible();
		expect(localStorage.getItem("loopback.review.layout")).toBeNull();
	});

	it("opens a phone's comments in their sheet, from the dock's count", async () => {
		const user = userEvent.setup();
		phone();
		show(retries);
		await commentOn(user, "capped at 30 seconds", "Why 30?");
		await user.click(screen.getByRole("button", { name: "1 comment" }));
		const sheet = screen.getByRole("dialog", { name: "Comments" });
		expect(within(sheet).getByText("Why 30?")).toBeVisible();
	});
});

describe("an update the person may not comment on", () => {
	it("offers no comment while no agent follows it", () => {
		show(alone);
		nothingOffered();
	});

	it("offers no comment to someone it is shared with who may not decide it", () => {
		show({
			...retries,
			...stamped("person-1", { workspace: true, groups: [], canDecide: false }, "person-2"),
		});
		nothingOffered();
	});

	it("offers no comment once closed", () => {
		show({ ...retries, status: "closed", closedAt: minutesAgo(1) });
		nothingOffered();
	});

	it("offers no comment while the agent answers a question back", () => {
		show({ ...retries, status: "awaiting_agent", thread: [askedOnWords] });
		nothingOffered();
		expect(screen.getByText("Why 30?")).toBeVisible();
	});
});

describe("comments kept for an agent that no longer follows the update", () => {
	it("asks before Got it drops them, and sends the read alone on Discard your note", async () => {
		const user = userEvent.setup();
		keptComment();
		show(alone);
		expect(await screen.findByText("Why 30?")).toBeVisible();
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeDisabled();
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		expect(sent).toEqual([]);
		await user.click(screen.getByRole("button", { name: "Discard your note" }));
		expect(sent).toEqual([{ outcome: "read", version: 1 }]);
		await waitFor(() =>
			expect(localStorage.getItem(draftKey("person-1", retries, "reviewParts"))).toBeNull(),
		);
	});
});

describe("what came back on an update's comments", () => {
	const answered: UpdateAsk = { ...retries, thread: [askedOnWords, repliedOnWords] };

	it("shows the agent's reply on a comment under its answer, and sends the person's reply with Got it", async () => {
		const user = userEvent.setup();
		show(answered);
		expect(
			within(turnWith("It matches the queue's own retries.")).getByText(
				"Stripe gives up after three days; we never wait that long.",
			),
		).toBeVisible();
		await user.click(firstButton("Reply"));
		await user.type(screen.getByRole("textbox", { name: "Reply" }), "Fair.");
		await user.click(screen.getByRole("button", { name: /Got it/ }));
		expect(sent).toEqual([
			{ outcome: "read", version: 1, replies: [{ note: "n1", text: "Fair." }] },
		]);
	});

	it("sends a resolve with Ask back as a reply on the comment", async () => {
		const user = userEvent.setup();
		show(answered);
		await user.click(firstButton("Resolve"));
		await user.click(screen.getByRole("button", { name: /Ask back/ }));
		expect(sent).toEqual([
			{ outcome: "follow_up", version: 1, replies: [{ note: "n1", resolved: true }] },
		]);
	});
});

describe("a closed update with comments", () => {
	const read: UpdateAsk = {
		...retries,
		status: "closed",
		closedAt: minutesAgo(1),
		thread: [
			askedOnWords,
			repliedOnWords,
			{
				author: "human",
				by: { id: "person-1" },
				at: minutesAgo(1),
				reply: { outcome: "read", version: 1 },
			},
		],
	};

	it("counts its comments in one line, which opens them out under what each is on", async () => {
		const user = userEvent.setup();
		show(read);
		expect(screen.queryByText("Why 30?")).toBeNull();
		await user.click(screen.getByRole("button", { name: "1 comment, resolved" }));
		expect(screen.getByText("Why 30?")).toBeVisible();
	});

	it("counts them without a round, which only a review is said to have", () => {
		show({ ...read, version: 2 });
		expect(
			screen.getByRole("button", { name: "1 comment, resolved" }).parentElement,
		).toHaveTextContent(/^1 comment, resolved$/);
	});

	it("opens them in their sheet on a phone", async () => {
		const user = userEvent.setup();
		phone();
		show(read);
		expect(screen.queryByRole("button", { name: "1 comment, resolved" })).toBeNull();
		await user.click(screen.getByRole("button", { name: "1 comment" }));
		expect(
			within(screen.getByRole("dialog", { name: "Comments" })).getByText("Why 30?"),
		).toBeVisible();
	});
});

describe("an update's next version under a draft comment", () => {
	it("says the comment it can't hold is no longer on the update", () => {
		localStorage.setItem(
			draftKey("person-1", retries, "reviewParts"),
			JSON.stringify({
				version: 1,
				comment: "",
				notes: [{ key: "p1", on: ON_WORDS, text: "Why 30?" }],
				replies: [],
			}),
		);

		show({
			...retries,
			version: 2,
			prompt: { ...retries.prompt, body: "Failed Stripe events now retry with backoff." },
			thread: [
				{
					author: "agent",
					at: minutesAgo(1),
					replaced: { kind: "update", version: 1, prompt: retries.prompt },
				},
			],
		});

		expect(
			screen.getByText(
				"The agent changed what your comment was on, so it's no longer on the update.",
			),
		).toBeVisible();
	});
});
