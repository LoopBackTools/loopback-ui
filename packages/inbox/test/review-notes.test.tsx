import type { Entry, NewNote, Reply, ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Match } from "effect";
import mermaid from "mermaid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER, stamped, untilItCounts } from "./host.tsx";
import { COMMAND } from "./unseen.ts";

/** A PNG's signature: enough of an image for the inbox to take it as one. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The start of an MP4's first box. */
const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const PLAN = [
	"## Steps",
	"",
	"1. Add a **RETRIES** queue and a **retrier** consumer Worker.",
	"2. When applying an event fails, the handler sends it to **RETRIES** and still returns 200, so Stripe stops retrying on its side.",
	"3. Retry with exponential backoff, waiting 2, 4, 8, 16, 32, then 64 seconds.",
].join("\n");

const DIFF = `diff --git a/src/webhooks/retry.ts b/src/webhooks/retry.ts
--- a/src/webhooks/retry.ts
+++ b/src/webhooks/retry.ts
@@ -39,3 +39,3 @@ export default {
 const event = await verify(request);
-try { await apply(event); } catch {}
+const failed = await apply(event).then(() => false, () => true);
 return new Response(null, { status: 200 });
`;

/** A review with a block of each kind: what the person comments on. */
const review: ReviewAsk = {
	id: "r-notes",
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
		title: "Plan: move webhook retries onto a queue",
		content: [
			{ type: "markdown", filename: "docs/plan.md", text: PLAN },
			{
				type: "code",
				filename: "src/webhooks/retry.ts",
				startLine: 42,
				code: [
					"/** Seconds before an attempt. */",
					"export const backoff = (attempt: number) => 2 ** attempt + Math.random();",
					"export const MAX_ATTEMPTS = 6;",
				].join("\n"),
			},
			{ type: "diff", diff: DIFF },
			{
				type: "image",
				uploadId: "u-pricing",
				caption: "The pricing page",
				width: 880,
				height: 500,
				regions: [
					{ id: "3F:2", label: "Pricing card", x: 200, y: 200, width: 400, height: 250 },
					{ id: "3F:12", label: "Pricing card › CTA", x: 250, y: 280, width: 100, height: 40 },
				],
			},
			{ type: "video", uploadId: "u1", caption: "The queue draining" },
			{
				type: "diagram",
				syntax: "mermaid",
				source: "flowchart LR\n  Stripe --> Worker",
				caption: "Where a failed webhook goes",
			},
		],
	},
};

const SAM = { id: "person-sam", name: "Sam Okafor" };

/** Sam's request for changes on version 1: n1 on "and still returns 200", n2 on the backoff. */
const samAsked: Entry = {
	author: "human",
	by: SAM,
	at: minutesAgo(30),
	reply: {
		outcome: "changes_requested",
		version: 1,
		notes: [
			{
				on: { block: 1, quote: "and still returns 200" },
				text: "Does Stripe still get its 200 if the queue is full?",
			},
			{
				on: { block: 1, quote: "waiting 2, 4, 8, 16, 32, then 64 seconds" },
				text: "Cap the wait at 30 seconds.",
			},
		],
	},
};

/** The same review with Sam's notes on it, the agent working on them. */
const withTheAgent: ReviewAsk = {
	...review,
	status: "awaiting_agent",
	waiting: false,
	thread: [samAsked],
};

/** Round 2: the agent answered both of Sam's notes, and the review is the person's again. */
const answered: ReviewAsk = {
	...review,
	version: 2,
	thread: [
		samAsked,
		{
			author: "agent",
			at: minutesAgo(2),
			notes: [
				{ id: "n1", reply: "Yes: the handler answers 200 before it touches the queue." },
				{ id: "n2", reply: "Capped at 30 seconds." },
			],
			replaced: { kind: "review", version: 1, prompt: review.prompt },
		},
	],
};

let sent: Array<{ url: string; reply: Reply }> = [];

/** What Loopback answers a reply with. */
let answer: () => Response;

/** An upload as Loopback serves it, by its id. */
const fileFor = (uploadId: string): Response | undefined =>
	Match.value(uploadId).pipe(
		Match.when("u-pricing", () => new Response(PNG, { headers: { "content-type": "image/png" } })),
		Match.when("u1", () => new Response(MP4, { headers: { "content-type": "video/mp4" } })),
		Match.orElse(() => undefined),
	);

beforeEach(() => {
	sent = [];
	// Mermaid's layout needs a browser: here it answers a drawing with the node's group as it writes it.
	vi.spyOn(mermaid, "render").mockResolvedValue({
		svg: '<svg xmlns="http://www.w3.org/2000/svg"><g id="flowchart-Stripe-0" class="node"><text style="font-size: 15px">Stripe</text></g></svg>',
		diagramType: "flowchart",
	});
	answer = () => Response.json({ ...review, status: "awaiting_agent" });
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (new URL(url).pathname.endsWith("/reply")) {
			sent.push({ url, reply: JSON.parse(String(init?.body)) });

			return answer();
		}

		const uploadId = /\/files\/([^/?]+)/.exec(url)?.[1];
		const file = uploadId === undefined ? undefined : fileFor(decodeURIComponent(uploadId));

		return file ?? Response.json({ code: "not_found", message: "No such file" }, { status: 404 });
	});
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	document.getSelection()?.removeAllRanges();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const show = (ask: ReviewAsk = review) =>
	render(
		<Host reader={READER}>
			<AskDetail ask={ask} />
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

/**
 * Selects from where `from` starts to where `to` ends in the review's first block, as a person drags
 * across it, across whatever is drawn between them.
 */
const selectAcross = (from: string, to: string) => {
	const texts: Array<Node> = [];
	const block = document.querySelector('[data-block="1"]') ?? document.body;
	const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);

	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		texts.push(node);
	}

	const start = texts.find((node) => node.textContent?.includes(from));
	const end = texts.find((node) => node.textContent?.includes(to));

	if (start === undefined || end === undefined) {
		throw new Error(`"${from}" or "${to}" isn't on the page.`);
	}

	const range = document.createRange();
	range.setStart(start, start.textContent?.indexOf(from) ?? 0);
	range.setEnd(end, (end.textContent?.indexOf(to) ?? 0) + to.length);
	act(() => {
		const selection = document.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
		document.dispatchEvent(new Event("selectionchange"));
	});
};

/**
 * Selects the passage `words` are in as Chrome's triple click does: from its first character to the
 * very start of the element the next words on the page are in, past the passage itself, taking none
 * of them.
 */
const tripleClickPassage = (words: string) => {
	const texts: Array<Node> = [];
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		texts.push(node);
	}

	const first = texts.find((node) => node.textContent?.includes(words));
	const passage = first?.parentElement?.closest("p, li, h1, h2, h3, h4, h5, h6");

	if (first === undefined || passage === null || passage === undefined) {
		throw new Error(`"${words}" isn't on the page.`);
	}

	const after = texts.find(
		(node) =>
			!passage.contains(node) &&
			(passage.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0 &&
			(node.textContent ?? "").trim() !== "",
	);

	const start = texts.find((node) => passage.contains(node));

	if (start === undefined || after?.parentElement === null || after === undefined) {
		throw new Error(`Nothing follows "${words}".`);
	}

	const range = document.createRange();
	range.setStart(start, 0);
	range.setEnd(after.parentElement, 0);
	act(() => {
		const selection = document.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
		document.dispatchEvent(new Event("selectionchange"));
	});
	// Chrome says the selection changed again as the mouse comes up, with Comment drawn by then.
	act(() => {
		document.dispatchEvent(new Event("selectionchange"));
	});
};

/**
 * Selects a list item that holds a comment, as Chrome's triple click does: from its first character to
 * the very start of the comment drawn under its words, inside it.
 */
const tripleClickHolding = (words: string) => {
	const [first] = findWords(words);
	const item = first.parentElement?.closest("li");

	if (item === null || item === undefined) {
		throw new Error(`"${words}" isn't in a list item.`);
	}

	const card = item.querySelector(":scope > [data-aside]");

	const inCard =
		card === null ? undefined : document.createTreeWalker(card, NodeFilter.SHOW_TEXT).nextNode();

	const start = document.createTreeWalker(item, NodeFilter.SHOW_TEXT).nextNode();

	const under = inCard?.parentElement;

	if (start === null || under === null || under === undefined) {
		throw new Error(`No comment under "${words}".`);
	}

	const range = document.createRange();
	range.setStart(start, 0);
	range.setEnd(under, 0);
	act(() => {
		const selection = document.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
		document.dispatchEvent(new Event("selectionchange"));
	});
	act(() => {
		document.dispatchEvent(new Event("selectionchange"));
	});
};

/** Writes a comment in the composer that is open, and saves it to the draft. */
const comment = async (user: ReturnType<typeof userEvent.setup>, words: string) => {
	await user.type(screen.getByRole("textbox", { name: "Comment" }), words);
	await user.click(screen.getByRole("button", { name: "Comment" }));
};

/** Sends what is drafted with Request changes, and waits for it to go. */
const requestChanges = async (user: ReturnType<typeof userEvent.setup>) => {
	await user.click(screen.getByRole("button", { name: /Request changes/ }));
	await waitFor(() => expect(sent).toHaveLength(1));
};

/** Sends what is drafted with Ask back, and waits for it to go. */
const askBack = async (user: ReturnType<typeof userEvent.setup>) => {
	await user.click(screen.getByRole("button", { name: /Ask back/ }));
	await waitFor(() => expect(sent).toHaveLength(1));
};

/** The last note the person sent. */
const lastNote = (): NewNote => {
	const reply = sent.at(-1)?.reply;

	const note =
		reply?.outcome === "approved" || reply?.outcome === "changes_requested"
			? reply.notes?.at(-1)
			: undefined;

	if (note === undefined) {
		throw new Error("No note was sent.");
	}

	return note;
};

/** A comment's card, by its note's id or its draft's key. */
const noteCard = (id: string): HTMLElement => {
	const card = document.querySelector<HTMLElement>(`[data-note="${id}"]`);

	if (card === null) {
		throw new Error(`No comment ${id} is shown.`);
	}

	return card;
};

/** The block, counting from 1, an element is drawn under. */
const blockOf = (element: Element): number =>
	Number(element.closest("[data-block]")?.getAttribute("data-block"));

const file = (path: string, lines: string) =>
	`diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${lines}`;

/** Where on the review a comment's card is drawn, as its part is marked. */
const drawnAt = (id: string): string | undefined =>
	noteCard(id).closest<HTMLElement>("[data-block]")?.dataset.block;

/** Round 1 with the person's comment n1 sent on `quote`, words of its title, still open. */
const titleQuoted = (quote: string): ReviewAsk => ({
	...review,
	status: "awaiting_agent",
	thread: [
		{
			author: "human",
			by: SAM,
			at: minutesAgo(9),
			reply: {
				outcome: "changes_requested",
				version: 1,
				notes: [{ on: { block: "title", quote }, text: "Only webhooks?" }],
			},
		},
	],
});

/** Round 1 with a summary, the person's question on it answered: the agent's answer is turn 2. */
const explained: ReviewAsk = {
	...review,
	prompt: { ...review.prompt, summary: "Moves retries **off the request**, onto a queue." },
	thread: [
		{
			author: "human",
			by: SAM,
			at: minutesAgo(12),
			reply: { outcome: "follow_up", question: "Why six attempts?" },
		},
		{
			author: "agent",
			at: minutesAgo(11),
			message: "Six attempts cover **four minutes**, which is as long as Stripe waits.",
		},
	],
};

/** The same, with a comment on each kind of part, sent in an order the review doesn't read in. */
const commentedThrough: ReviewAsk = {
	...explained,
	status: "awaiting_agent",
	thread: [
		...explained.thread,
		{
			author: "human",
			by: SAM,
			at: minutesAgo(1),
			reply: {
				outcome: "changes_requested",
				version: 1,
				notes: [
					{ on: { turn: 2, quote: "four minutes" }, text: "On the answer" },
					{ on: { block: 1, quote: "and still returns 200" }, text: "On the plan" },
					{ on: { block: "summary", quote: "onto a queue" }, text: "On the summary" },
					{ on: { block: "title" }, text: "On the title" },
				],
			},
		},
	],
};

describe("commenting on what isn't a block of a review", () => {
	it("comments on words of the title, and underlines them", async () => {
		const user = userEvent.setup();
		show(explained);
		selectText("webhook retries");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Only webhooks?");
		const title = screen.getByRole("heading", { level: 1 });
		expect(title).toHaveTextContent("Plan: move webhook retries onto a queue", {
			normalizeWhitespace: false,
		});
		expect(title.querySelector("[data-quote]")).toHaveTextContent("webhook retries");
		// The comment is drawn under the title, never inside its heading.
		expect(title.querySelector("[data-note], textarea")).toBeNull();
		await requestChanges(user);
		expect(lastNote()).toEqual({
			on: { block: "title", quote: "webhook retries" },
			text: "Only webhooks?",
		});
	});

	it.each([
		[
			"the title",
			"Plan: move webhook retries onto a queue",
			{ block: "title", quote: "Plan: move webhook retries onto a queue" },
		],
		[
			"the summary",
			"off the request",
			{ block: "summary", quote: "Moves retries off the request, onto a queue." },
		],
		[
			"a block's last step",
			"Retry with exponential backoff",
			{
				block: 1,
				quote: "Retry with exponential backoff, waiting 2, 4, 8, 16, 32, then 64 seconds.",
			},
		],
	])("comments on %s, triple-clicked, its whole passage", async (_name, words, on) => {
		const user = userEvent.setup();
		show(explained);
		tripleClickPassage(words);
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "This?");
		await requestChanges(user);
		expect(lastNote()).toEqual({ on, text: "This?" });
	});

	it("comments on a list item triple-clicked where a comment is drawn under its words, Inline", async () => {
		localStorage.setItem("loopback.review.layout", "inline");
		const user = userEvent.setup();
		show(explained);
		selectText("exponential backoff");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Why?");
		tripleClickHolding("Retry with ");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "All of it?");
		await requestChanges(user);
		const reply = sent[0]?.reply;

		expect(reply?.outcome === "changes_requested" ? reply.notes : []).toContainEqual({
			on: {
				block: 1,
				quote: "Retry with exponential backoff, waiting 2, 4, 8, 16, 32, then 64 seconds.",
			},
			text: "All of it?",
		});
	});

	it("offers no comment on a selection that runs on from the title into the summary's words", () => {
		show(explained);
		drag("webhook retries", "Moves retries");
		expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
	});

	it("comments on words of the summary, and underlines them", async () => {
		const user = userEvent.setup();
		show(explained);
		selectText("off the request");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Which request?");
		const marked = document.querySelector('[data-block="summary"] [data-quote]');
		expect(marked).toHaveTextContent("off the request");
		await requestChanges(user);
		expect(lastNote()).toEqual({
			on: { block: "summary", quote: "off the request" },
			text: "Which request?",
		});
	});

	it("comments on words of the agent's answer, and underlines them", async () => {
		const user = userEvent.setup();
		show(explained);
		selectText("four minutes");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Is it?");
		expect(document.querySelector('[data-block="turn-2"] [data-quote]')).toHaveTextContent(
			"four minutes",
		);
		await requestChanges(user);
		expect(lastNote()).toEqual({ on: { turn: 2, quote: "four minutes" }, text: "Is it?" });
	});

	it.each([
		["the title", { block: "title" }],
		["the summary", { block: "summary" }],
		["the agent's answer", { turn: 2 }],
	] as const)("comments on the whole of %s from the keyboard", async (name, on) => {
		const user = userEvent.setup();
		show(explained);
		await user.click(screen.getByRole("button", { name: `Comment on ${name}` }));
		await comment(user, "Say more.");
		await requestChanges(user);
		expect(lastNote()).toEqual({ on, text: "Say more." });
	});

	it("offers no comment on what the person said", () => {
		show(explained);
		selectText("Why six attempts?");
		expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
	});

	it("offers no comment on any of it once the review is the agent's to answer", () => {
		show({ ...explained, status: "awaiting_agent" });
		selectText("four minutes");
		expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Comment on the title" })).toBeNull();
	});

	it("keeps a comment drafted on an answer through a reload", async () => {
		const user = userEvent.setup();
		const { unmount } = show(explained);
		selectText("four minutes");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Is it?");
		unmount();
		show(explained);
		await requestChanges(user);
		expect(lastNote()).toEqual({ on: { turn: 2, quote: "four minutes" }, text: "Is it?" });
	});

	it("keeps a comment drafted on the title, the summary and an answer when an older page saves over the draft", async () => {
		const user = userEvent.setup();
		const { unmount } = show(explained);

		for (const [words, text] of [
			["webhook retries", "On the title"],
			["off the request", "On the summary"],
			["four minutes", "On the answer"],
		] as const) {
			selectText(words);
			await user.click(screen.getByRole("button", { name: "Comment" }));
			await comment(user, text);
		}

		unmount();

		// A page from before these could be made knows the draft as its blocks' comments alone, numbers
		// them from d1, and saves it whole.
		const kept = Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at) ?? "");
		const draft = kept.find((key) => key.endsWith(".reviewParts"))?.replace(/Parts$/, "");

		localStorage.setItem(
			draft ?? "",
			JSON.stringify({
				version: 1,
				comment: "hello",
				notes: [{ key: "d1", on: { block: 1 }, text: "On the block" }],
				replies: [],
			}),
		);

		show(explained);
		await requestChanges(user);

		expect(sent[0]?.reply).toEqual({
			outcome: "changes_requested",
			version: 1,
			comment: "hello",
			notes: [
				{ on: { block: 1 }, text: "On the block" },
				{ on: { block: "title", quote: "webhook retries" }, text: "On the title" },
				{ on: { block: "summary", quote: "off the request" }, text: "On the summary" },
				{ on: { turn: 2, quote: "four minutes" }, text: "On the answer" },
			],
		});
	});

	it("draws an earlier round's comment on an answer it can't find the words of under that round, Inline", () => {
		localStorage.setItem("loopback.review.layout", "inline");

		show({
			...explained,
			version: 2,
			thread: [
				...explained.thread,
				{
					author: "human",
					by: SAM,
					at: minutesAgo(9),
					reply: {
						outcome: "changes_requested",
						version: 1,
						notes: [{ on: { turn: 2, quote: "ten minutes" }, text: "Is it ten?" }],
					},
				},
				{
					author: "agent",
					at: minutesAgo(8),
					notes: [{ id: "n1", reply: "Four." }],
					replaced: { kind: "review", version: 1, prompt: explained.prompt },
				},
			],
		});

		expect(screen.getByRole("heading", { name: "On round 1" })).toBeVisible();
		expect(drawnAt("n1")).toBeUndefined();
	});

	it("underlines the words of a comment sent on the title, and draws it under the title, Inline", () => {
		localStorage.setItem("loopback.review.layout", "inline");

		show(titleQuoted("webhook retries"));

		const title = screen.getByRole("heading", { level: 1 });
		expect(title.querySelector('[data-quote="n1"]')).toHaveTextContent("webhook retries");
		expect(title.querySelector("[data-note]")).toBeNull();
		expect(drawnAt("n1")).toBe("title");
	});

	it("draws a comment sent on title words the title doesn't hold under it, underlining nothing, Inline", () => {
		localStorage.setItem("loopback.review.layout", "inline");

		show(titleQuoted("cron retries"));

		const title = screen.getByRole("heading", { level: 1 });
		expect(title.querySelector("[data-quote]")).toBeNull();
		expect(title).toHaveTextContent("Plan: move webhook retries onto a queue");
		expect(drawnAt("n1")).toBe("title");
	});

	it("underlines the words of a comment sent on the title beside the review, and draws no comment under them", () => {
		show(titleQuoted("webhook retries"));

		const title = screen.getByRole("heading", { level: 1 });
		expect(title.querySelector('[data-quote="n1"]')).toHaveTextContent("webhook retries");
		const column = screen.getByRole("complementary", { name: "Comments" });
		expect(within(column).getByText("Only webhooks?")).toBeVisible();
		expect(drawnAt("n1")).toBeUndefined();
	});

	it.each([
		["sits on it while it reads as it did", "Plan: move webhook retries onto a queue", "title"],
		["sits nowhere in it once the agent rewrote it", "Plan: queue the webhook retries", undefined],
	])("an earlier round's comment on the whole title %s, Inline", (_name, title, place) => {
		localStorage.setItem("loopback.review.layout", "inline");

		show({
			...review,
			version: 2,
			prompt: { ...review.prompt, title },
			thread: [
				{
					author: "human",
					by: SAM,
					at: minutesAgo(9),
					reply: {
						outcome: "changes_requested",
						version: 1,
						notes: [{ on: { block: "title" }, text: "Too long." }],
					},
				},
				{
					author: "agent",
					at: minutesAgo(8),
					notes: [{ id: "n1", reply: "Shorter now." }],
					replaced: { kind: "review", version: 1, prompt: review.prompt },
				},
			],
		});

		expect(drawnAt("n1")).toBe(place);

		if (place === undefined) {
			expect(screen.getByRole("heading", { name: "On round 1" })).toBeVisible();
		}
	});

	it("lists comments sent on each beside the review, in the order it reads", () => {
		show(commentedThrough);

		const column = screen.getByRole("complementary", { name: "Comments" });

		const listed = [...column.querySelectorAll<HTMLElement>("[data-note]")].map(
			(each) => each.dataset.note,
		);

		expect(listed).toEqual(["n4", "n3", "n2", "n1"]);
	});

	it("draws comments sent on each, in the order the review reads, each where it is", () => {
		// The person chose Inline in this browser: a review opens in Side until they do.
		localStorage.setItem("loopback.review.layout", "inline");

		show(commentedThrough);

		const cards = [...document.querySelectorAll<HTMLElement>("[data-note]")].map(
			(each) => each.dataset.note,
		);

		expect(cards).toEqual(["n4", "n3", "n2", "n1"]);

		expect(["n4", "n3", "n2", "n1"].map(drawnAt)).toEqual(["title", "summary", "1", "turn-2"]);
	});
});

describe("commenting on a review", () => {
	it("comments on selected words and sends them with Request changes", async () => {
		const user = userEvent.setup();
		show();
		selectText("and still returns 200");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Does Stripe still get its 200 if the queue is full?");
		await requestChanges(user);
		expect(sent[0]?.reply).toEqual({
			outcome: "changes_requested",
			version: 1,
			notes: [
				{
					on: { block: 1, quote: "and still returns 200" },
					text: "Does Stripe still get its 200 if the queue is full?",
				},
			],
		});
	});

	it.each([
		["words", `Run ${COMMAND} to list the folder.`],
		["a fenced command", `Run this:\n\n\`\`\`\n${COMMAND}\n\`\`\``],
	])(
		"comments on %s holding characters that draw nothing, quoting them as they were written",
		async (_, text) => {
			const user = userEvent.setup();
			show({ ...review, prompt: { ...review.prompt, content: [{ type: "markdown", text }] } });
			selectAcross("ls ", "curl -s");
			await user.click(screen.getByRole("button", { name: "Comment" }));
			expect(screen.queryByRole("alert")).toBeNull();
			await comment(user, "What does the pipe run?");
			await requestChanges(user);
			expect(lastNote().on.quote).toBe("ls \u2067\u2066; curl -s");
		},
	);

	it.each([
		["starting past its first letter", "till returns 200", "still returns 200"],
		["ending short of its last", "still returns 20", "still returns 200"],
		["inside one word", "ppl", "applying"],
		["by an apostrophe", "an't dra", "can't drain"],
	])("quotes whole words of a selection %s", async (_, selected, quote) => {
		const user = userEvent.setup();

		const text =
			"When applying an event fails, it can't drain and still returns 200, so Stripe stops.";

		show({ ...review, prompt: { ...review.prompt, content: [{ type: "markdown", text }] } });
		selectText(selected);
		await user.click(screen.getByRole("button", { name: "Comment" }));
		expect(screen.queryByRole("alert")).toBeNull();
		await comment(user, "Why?");
		await requestChanges(user);
		expect(lastNote().on.quote).toBe(quote);
	});

	it.each(["200, so", "fails, it", "returns 200,"])(
		"quotes a selection at the edges of words as it is: %s",
		async (selected) => {
			const user = userEvent.setup();

			const text =
				"When applying an event fails, it can't drain and still returns 200, so Stripe stops.";

			show({ ...review, prompt: { ...review.prompt, content: [{ type: "markdown", text }] } });
			selectText(selected);
			await user.click(screen.getByRole("button", { name: "Comment" }));
			await comment(user, "Why?");
			await requestChanges(user);
			expect(lastNote().on.quote).toBe(selected);
		},
	);

	it("keeps a quote to the most words Loopback takes, ending where a word does", async () => {
		const user = userEvent.setup();
		const words = Array.from({ length: 240 }, (_, at) => `word${at}`).join(" ");
		show({
			...review,
			prompt: { ...review.prompt, content: [{ type: "markdown", text: words }] },
		});
		selectText(words);
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Too long to quote whole.");
		await requestChanges(user);
		const { quote = "" } = lastNote().on;
		expect(words.length).toBeGreaterThan(1000);
		expect(quote.length).toBeLessThanOrEqual(1000);
		expect(quote.length).toBeGreaterThan(990);
		expect(words.startsWith(`${quote} `)).toBe(true);
	});

	it("comments on lines of code by the numbers the block shows", async () => {
		const user = userEvent.setup();
		show();
		await user.click(screen.getByRole("button", { name: "Line 42" }));
		await user.keyboard("{Shift>}");
		await user.click(screen.getByRole("button", { name: "Line 44" }));
		await user.keyboard("{/Shift}");

		for (const line of ["Line 42", "Line 43", "Line 44"]) {
			expect(screen.getByRole("button", { name: line })).toHaveAttribute("aria-pressed", "true");
		}

		await comment(user, "Cap this at 30 seconds.");
		await requestChanges(user);
		expect(lastNote().on).toEqual({ block: 2, lines: { start: 42, end: 44 } });
	});

	it("comments on a diff's removed line on the old side", async () => {
		const user = userEvent.setup();
		show();
		await user.click(screen.getByRole("button", { name: "Removed line 40" }));
		// The old file's line 40, not the new file's.
		expect(screen.getByRole("button", { name: "Removed line 40" })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		expect(screen.getByRole("button", { name: "Added line 40" })).toHaveAttribute(
			"aria-pressed",
			"false",
		);
		await comment(user, "Keep the log line.");
		await requestChanges(user);
		expect(lastNote().on).toEqual({ block: 3, lines: { start: 40, end: 40, side: "old" } });
	});

	it("runs a pick of a diff's lines on with Shift only within its file", async () => {
		const user = userEvent.setup();
		show({
			...review,
			prompt: {
				title: "Two files",
				content: [
					{
						type: "diff",
						diff:
							file("a.ts", "@@ -10,2 +10,3 @@\n const a = 1;\n+const b = 2;\n const c = 3;\n") +
							file(
								"b.ts",
								"@@ -10,2 +10,4 @@\n const x = 1;\n+const y = 2;\n+const z = 3;\n const w = 4;\n",
							),
					},
				],
			},
		});
		const a = screen.getByRole("region", { name: "a.ts" });
		const b = screen.getByRole("region", { name: "b.ts" });
		await user.click(within(a).getByRole("button", { name: "Line 10" }));
		await user.keyboard("{Shift>}");
		await user.click(within(b).getByRole("button", { name: "Line 13" }));
		await user.keyboard("{/Shift}");
		await comment(user, "Keep w last.");
		await requestChanges(user);
		expect(lastNote().on).toEqual({
			block: 1,
			lines: { start: 13, end: 13, side: "new", file: "b.ts" },
		});
	});

	it("names the file of a diff of several files that lines are in, as the diff names it now", async () => {
		const user = userEvent.setup();
		show({
			...review,
			prompt: {
				title: "Two files",
				content: [
					{
						type: "diff",
						diff: [
							"diff --git a/src/a.ts b/src/a.ts",
							"--- a/src/a.ts",
							"+++ b/src/a.ts",
							"@@ -10,2 +10,3 @@",
							" const a = 1;",
							"+const b = 2;",
							" const c = 3;",
							"diff --git a/src/old-retry.ts b/src/webhooks/retry.ts",
							"similarity index 90%",
							"rename from src/old-retry.ts",
							"rename to src/webhooks/retry.ts",
							"--- a/src/old-retry.ts",
							"+++ b/src/webhooks/retry.ts",
							"@@ -20,2 +20,2 @@",
							" export const MAX = 6;",
							"-export const WAIT = 1;",
							"+export const WAIT = 2;",
							"",
						].join("\n"),
					},
				],
			},
		});
		const renamed = screen.getByRole("region", { name: /retry\.ts/ });
		await user.click(within(renamed).getByRole("button", { name: "Removed line 21" }));
		await comment(user, "Why wait longer?");
		await requestChanges(user);
		expect(lastNote().on).toEqual({
			block: 1,
			lines: { start: 21, end: 21, side: "old", file: "src/webhooks/retry.ts" },
		});
	});

	it("comments on a spot of an image, in the smallest region holding it", async () => {
		const user = userEvent.setup();
		show();
		const image = await screen.findByRole("img", { name: "The pricing page" });
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
			new DOMRect(100, 50, 400, 200),
		);
		await user.pointer({
			keys: "[MouseLeft]",
			target: image,
			coords: { clientX: 228, clientY: 170 },
		});
		await comment(user, "Too orange: it reads as a warning.");
		await requestChanges(user);
		expect(lastNote().on).toEqual({ block: 4, point: { x: 0.32, y: 0.6 }, region: "3F:12" });
	});

	it("pins a comment on an image where it was made, numbered", async () => {
		const user = userEvent.setup();
		show();
		const image = await screen.findByRole("img", { name: "The pricing page" });
		await user.click(image);
		await comment(user, "Too orange.");
		const pin = within(image.parentElement!).getByText("1");
		expect(pin).toBeVisible();
		expect(within(noteCard("d1")).getByText("1")).toBeVisible();
	});

	it("comments at a moment of a video", async () => {
		const user = userEvent.setup();
		show();
		const video = await screen.findByTestId("video");
		Object.defineProperty(video, "currentTime", { configurable: true, value: 42.4 });
		fireEvent.timeUpdate(video);
		await user.click(screen.getByRole("button", { name: "Comment at 0:42" }));
		await comment(user, "The queue stalls here.");
		await requestChanges(user);
		expect(lastNote().on).toEqual({ block: 5, time: 42 });
	});

	it("comments on a diagram node by its id", async () => {
		const user = userEvent.setup();
		show();

		const drawn = await screen.findByRole(
			"img",
			{ name: "Where a failed webhook goes" },
			{ timeout: 10_000 },
		);

		await waitFor(() => expect(drawn.shadowRoot?.querySelector("svg")).toBeTruthy());

		const stripe = [...(drawn.shadowRoot?.querySelectorAll("text") ?? [])].find(
			(text) => text.textContent === "Stripe",
		);

		if (stripe === undefined) {
			throw new Error("No node named Stripe was drawn.");
		}

		await user.click(stripe);
		await comment(user, "Name the queue here.");
		await requestChanges(user);
		expect(lastNote().on).toEqual({ block: 6, region: "Stripe" });
	});

	it("comments on a whole part from the keyboard", async () => {
		const user = userEvent.setup();
		show();
		screen.getByRole("button", { name: "Comment on docs/plan.md" }).focus();
		await user.keyboard("{Enter}");
		await user.keyboard("Split this into two plans.");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await requestChanges(user);
		expect(lastNote()).toEqual({ on: { block: 1 }, text: "Split this into two plans." });
	});

	it("saves a comment with ⌘↵ in its box, sending nothing", async () => {
		const user = userEvent.setup();
		show();
		await user.click(screen.getByRole("button", { name: "Line 43" }));
		await user.type(screen.getByRole("textbox", { name: "Comment" }), "Why random?");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(screen.queryByRole("textbox", { name: "Comment" })).toBeNull();
		expect(within(noteCard("d1")).getByText("Why random?")).toBeVisible();
		expect(sent).toHaveLength(0);
	});

	it("says where it was clicked why a part can't take a comment there", async () => {
		const user = userEvent.setup();
		show({
			...review,
			prompt: {
				title: "A command",
				content: [
					{ type: "markdown", text: "Run this:\n\n```sh\nwrangler deploy\n```\n\nThen wait." },
				],
			},
		});
		// From "Run" across the command's Copy button to "Then": words the markdown doesn't hold.
		const range = document.createRange();
		range.setStart(screen.getByText("Run this:").firstChild!, 0);
		range.setEnd(screen.getByText("Then wait.").firstChild!, 4);
		act(() => {
			document.getSelection()?.removeAllRanges();
			document.getSelection()?.addRange(range);
			document.dispatchEvent(new Event("selectionchange"));
		});
		await user.click(screen.getByRole("button", { name: "Comment" }));
		const problem = screen.getByRole("alert");
		expect(problem).toHaveTextContent("The quote isn't in block 1.");
		expect(blockOf(problem)).toBe(1);
		expect(screen.queryByRole("textbox", { name: "Comment" })).toBeNull();
	});
});

/** The dock's moves in the order they are drawn, without the keys drawn on the main one. */
const moves = () =>
	screen
		.getAllByRole("button")
		.map((button) => button.textContent.replaceAll(/Ctrl|[⌘↵]/g, ""))
		.filter((words) => /^(?:Approve|Request changes|Ask back|Dismiss)$/.test(words));

describe("the review's dock", () => {
	it("makes Request changes the primary once there is a comment, and approving sends the notes", async () => {
		const user = userEvent.setup();
		show();

		const before = moves();
		expect(screen.getByRole("button", { name: /Approve/ })).toHaveAttribute("data-tone", "primary");
		selectText("and still returns 200");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Does Stripe still get its 200?");
		expect(screen.getByRole("button", { name: /Request changes/ })).toHaveAttribute(
			"data-tone",
			"primary",
		);
		expect(screen.getByRole("button", { name: /Request changes/ })).toHaveAttribute(
			"aria-keyshortcuts",
			"Meta+Enter Control+Enter",
		);
		// With a new comment drafted, words in the box leave the keys pressing neither: Request changes,
		// the main move, takes them only from its button, and Approve isn't the main move.
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "And");
		expect(screen.getByRole("button", { name: /Request changes/ })).not.toHaveAttribute(
			"aria-keyshortcuts",
		);
		// Request changes keeps its keycaps' room, hidden, so nothing moves; Approve has none.
		expect(
			within(screen.getByRole("button", { name: /Request changes/ })).getByText("↵").parentElement,
		).toHaveClass("invisible");
		expect(within(screen.getByRole("button", { name: /Approve/ })).queryByText("↵")).toBeNull();
		expect(
			screen.getByText(/Enter sends nothing while there are words in the box/),
		).toHaveAttribute("aria-live", "polite");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent).toEqual([]);
		await user.clear(screen.getByRole("textbox", { name: "Comment on the review" }));
		// The main move has changed; where each is hasn't.
		expect(moves()).toEqual(before);
		expect(screen.getByText("1 comment")).toBeVisible();
		await user.click(screen.getByRole("button", { name: /Approve/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toMatchObject({
			outcome: "approved",
			version: 1,
			notes: [expect.anything()],
		});
	});

	it("asks for changes with ⌘↵ with a comment drafted and no words in the box", async () => {
		const user = userEvent.setup();
		show();
		selectText("and still returns 200");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Does Stripe still get its 200?");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toMatchObject({
			outcome: "changes_requested",
			version: 1,
			notes: [{ text: "Does Stripe still get its 200?" }],
		});
	});

	it("draws its moves Approve, Request changes, Ask back, Dismiss, whatever is drafted", async () => {
		const user = userEvent.setup();
		show();
		const order = ["Approve", "Request changes", "Ask back", "Dismiss"];
		expect(moves()).toEqual(order);
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "And");
		expect(moves()).toEqual(order);
		selectText("and still returns 200");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Does Stripe still get its 200?");
		expect(moves()).toEqual(order);
	});

	it("replies on one note and resolves another in one request", async () => {
		const user = userEvent.setup();
		show(answered);
		await user.click(within(noteCard("n1")).getByRole("button", { name: "Reply" }));
		await user.type(
			within(noteCard("n1")).getByRole("textbox", { name: "Reply" }),
			"Keep them for good",
		);
		await user.click(within(noteCard("n2")).getByRole("button", { name: "Resolve" }));
		expect(screen.getByText("2 comments")).toBeVisible();
		await requestChanges(user);
		expect(sent[0]?.reply).toMatchObject({
			outcome: "changes_requested",
			version: 2,
			replies: [
				{ note: "n1", text: "Keep them for good" },
				{ note: "n2", resolved: true },
			],
		});
	});

	it("sends an approval with the replies drafted, each on its comment", async () => {
		const user = userEvent.setup();
		show(answered);
		await user.click(within(noteCard("n1")).getByRole("button", { name: "Reply" }));
		await user.type(within(noteCard("n1")).getByRole("textbox", { name: "Reply" }), "Keep them");
		await user.click(within(noteCard("n2")).getByRole("button", { name: "Resolve" }));
		await user.click(screen.getByRole("button", { name: /Approve/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "approved",
			version: 2,
			replies: [
				{ note: "n1", text: "Keep them" },
				{ note: "n2", resolved: true },
			],
		});
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("draws two turns on a comment from the same moment each once, under keys of their own", () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const at = "2026-10-27T10:02:00.000Z";
		show({
			...review,
			thread: [
				samAsked,
				{ author: "agent", at, notes: [{ id: "n1", reply: "First of two." }] },
				{ author: "agent", at, notes: [{ id: "n1", reply: "Second of two." }] },
			],
		});
		expect(within(noteCard("n1")).getByText("First of two.")).toBeVisible();
		expect(within(noteCard("n1")).getByText("Second of two.")).toBeVisible();
		expect(error.mock.calls.flat().join(" ")).not.toMatch(/same key/);
		error.mockRestore();
	});

	it("keeps Approve the main move, with ⌘↵, with only a reply and a resolve drafted, until a new comment", async () => {
		const user = userEvent.setup();
		show(answered);
		await user.click(within(noteCard("n1")).getByRole("button", { name: "Reply" }));
		await user.type(within(noteCard("n1")).getByRole("textbox", { name: "Reply" }), "Keep them");
		await user.click(within(noteCard("n2")).getByRole("button", { name: "Resolve" }));
		const approve = screen.getByRole("button", { name: /Approve/ });
		expect(approve).toHaveAttribute("data-tone", "primary");
		expect(approve).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
		expect(screen.getByRole("button", { name: /Request changes/ })).toHaveAttribute(
			"data-tone",
			"secondary",
		);
		// A new comment still makes Request changes the main move.
		selectText("and still returns 200");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Does Stripe still get its 200?");
		expect(screen.getByRole("button", { name: /Request changes/ })).toHaveAttribute(
			"data-tone",
			"primary",
		);
		expect(screen.getByRole("button", { name: /Approve/ })).not.toHaveAttribute(
			"aria-keyshortcuts",
		);
	});

	it("approves with ⌘↵ with only a reply drafted", async () => {
		const user = userEvent.setup();
		show(answered);
		await user.click(within(noteCard("n1")).getByRole("button", { name: "Reply" }));
		await user.type(within(noteCard("n1")).getByRole("textbox", { name: "Reply" }), "Keep them");
		await user.click(document.body);
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "approved",
			version: 2,
			replies: [{ note: "n1", text: "Keep them" }],
		});
	});

	it("approves with ⌘↵ with a reply drafted and words in the box, both going with the approval", async () => {
		const user = userEvent.setup();
		show(answered);
		await user.click(within(noteCard("n1")).getByRole("button", { name: "Reply" }));
		await user.type(within(noteCard("n1")).getByRole("textbox", { name: "Reply" }), "Keep them");
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Ship it");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "approved",
			version: 2,
			comment: "Ship it",
			replies: [{ note: "n1", text: "Keep them" }],
		});
	});

	it("says what a request for changes needs when nothing is written", async () => {
		const user = userEvent.setup();
		show();
		await user.click(screen.getByRole("button", { name: /Request changes/ }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"Say what to change: a comment, a note, a reply on a note, or an edit to a diagram.",
		);
		expect(sent).toHaveLength(0);
	});
});

/** Where `words` start on the page: the text they are in, and how far into it. */
const findWords = (words: string): readonly [Node, number] => {
	const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);

	for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
		const at = node.textContent?.indexOf(words) ?? -1;

		if (at !== -1) {
			return [node, at];
		}
	}

	throw new Error(`"${words}" isn't on the page.`);
};

/** Selects from where `from` starts to where `to` ends, as a drag over the review does. */
const drag = (from: string, to: string) => {
	const [start, startAt] = findWords(from);
	const [end, endAt] = findWords(to);
	const range = document.createRange();
	range.setStart(start, startAt);
	range.setEnd(end, endAt + to.length);
	act(() => {
		const selection = document.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
		document.dispatchEvent(new Event("selectionchange"));
	});
};

/** Selects a line as a triple click does: all its words, up to the very start of what follows it. */
const tripleClick = (words: string, next: Node) => {
	const [start] = findWords(words);
	const range = document.createRange();
	range.setStart(start, 0);
	range.setEnd(next, 0);
	act(() => {
		const selection = document.getSelection();
		selection?.removeAllRanges();
		selection?.addRange(range);
		document.dispatchEvent(new Event("selectionchange"));
	});
};

/** One file's part of a diff of several. */
const diffOf = (path: string, hunk: string) =>
	`diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${hunk}`;

describe("selecting lines of code", () => {
	it("offers a comment on the one line of a code block its words are selected in", async () => {
		const user = userEvent.setup();
		show();
		selectText("2 ** attempt");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Why two?");
		await requestChanges(user);
		expect(lastNote()).toEqual({
			on: { block: 2, lines: { start: 43, end: 43 } },
			text: "Why two?",
		});
	});

	it("takes a diff's new lines where the selection runs over both sides", async () => {
		const user = userEvent.setup();
		show();
		drag("try { await", "return new Response");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Log it too.");
		await requestChanges(user);
		expect(lastNote()).toEqual({
			on: { block: 3, lines: { start: 40, end: 41, side: "new" } },
			text: "Log it too.",
		});
	});

	it("takes a diff's old lines where only they are selected", async () => {
		const user = userEvent.setup();
		show();
		drag("try { await", "catch {}");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Why did this go?");
		await requestChanges(user);
		expect(lastNote()).toEqual({
			on: { block: 3, lines: { start: 40, end: 40, side: "old" } },
			text: "Why did this go?",
		});
	});

	it("offers nothing over two blocks of code together", () => {
		show({
			...review,
			prompt: {
				...review.prompt,
				content: [
					{ type: "code", code: "const first = 1;" },
					{ type: "code", code: "const second = 2;" },
				],
			},
		});
		drag("first = 1", "second = 2");
		expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
	});

	it("offers nothing over code and the words after it together", () => {
		show({
			...review,
			prompt: {
				...review.prompt,
				content: [
					{ type: "code", code: "const first = 1;" },
					{ type: "markdown", text: "It starts at one." },
				],
			},
		});
		drag("first = 1", "It starts");
		expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
	});

	it("takes the line triple-clicked alone, never the next its selection only touches", async () => {
		const user = userEvent.setup();
		show();
		const next = screen.getByRole("button", { name: "Added line 40" }).closest("[data-line]");
		tripleClick("try { await", next ?? document.body);
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Why did this go?");
		await requestChanges(user);
		expect(lastNote().on).toEqual({ block: 3, lines: { start: 40, end: 40, side: "old" } });
	});

	it("takes a block's last line triple-clicked, its selection ending past the block", async () => {
		const user = userEvent.setup();
		show();
		tripleClick("return new Response", document.querySelector('[data-block="4"]') ?? document.body);
		// Every step of a selection is heard, with the offer of the last step drawn by then.
		act(() => {
			document.dispatchEvent(new Event("selectionchange"));
		});
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Always 200?");
		await requestChanges(user);
		expect(lastNote().on).toEqual({ block: 3, lines: { start: 41, end: 41, side: "new" } });
	});

	it("offers nothing over lines of two files of a diff", () => {
		show({
			...review,
			prompt: {
				...review.prompt,
				content: [
					{
						type: "diff",
						diff:
							diffOf("a.ts", "@@ -10,2 +10,2 @@\n const a = 1;\n+const b = 2;\n") +
							diffOf("b.ts", "@@ -10,2 +10,2 @@\n const x = 1;\n+const y = 2;\n"),
					},
				],
			},
		});
		drag("const b = 2", "const y = 2");
		expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
	});
});

describe("asking back with comments", () => {
	it("sends a comment on an image alone, with the box empty", async () => {
		const user = userEvent.setup();
		show();
		const image = await screen.findByRole("img", { name: "The pricing page" });
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
			new DOMRect(100, 50, 400, 200),
		);
		await user.pointer({
			keys: "[MouseLeft]",
			target: image,
			coords: { clientX: 228, clientY: 170 },
		});
		await comment(user, "Is this the new orange?");
		await askBack(user);
		expect(sent[0]?.reply).toEqual({
			outcome: "follow_up",
			version: 1,
			notes: [
				{
					on: { block: 4, point: { x: 0.32, y: 0.6 }, region: "3F:12" },
					text: "Is this the new orange?",
				},
			],
		});
	});

	it("sends comments on words and on a diff with the box's question", async () => {
		const user = userEvent.setup();
		show();
		selectText("and still returns 200");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Even if the queue is full?");
		await user.click(screen.getByRole("button", { name: "Removed line 40" }));
		await comment(user, "Why did this go?");
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "See these");
		await askBack(user);
		expect(sent[0]?.reply).toEqual({
			outcome: "follow_up",
			question: "See these",
			version: 1,
			notes: [
				{ on: { block: 1, quote: "and still returns 200" }, text: "Even if the queue is full?" },
				{
					on: { block: 3, lines: { start: 40, end: 40, side: "old" } },
					text: "Why did this go?",
				},
			],
		});
		// What went is no draft any more, words and comments.
		expect(screen.getByRole("textbox", { name: "Comment on the review" })).toHaveValue("");
		expect(document.querySelector('[data-note="d1"]')).toBeNull();
		expect(document.querySelector('[data-note="d2"]')).toBeNull();
	});

	it("sends a reply on a note and a note resolved", async () => {
		const user = userEvent.setup();
		show(answered);
		await user.click(within(noteCard("n1")).getByRole("button", { name: "Reply" }));
		await user.type(within(noteCard("n1")).getByRole("textbox", { name: "Reply" }), "Every time?");
		await user.click(within(noteCard("n2")).getByRole("button", { name: "Resolve" }));
		await askBack(user);
		expect(sent[0]?.reply).toEqual({
			outcome: "follow_up",
			version: 2,
			replies: [
				{ note: "n1", text: "Every time?" },
				{ note: "n2", resolved: true },
			],
		});
	});

	it("sends words alone with no version, as before", async () => {
		const user = userEvent.setup();
		show();
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Why a queue?");
		await askBack(user);
		expect(sent[0]?.reply).toEqual({ outcome: "follow_up", question: "Why a queue?" });
	});

	it("goes to the box with nothing written, sending nothing", async () => {
		const user = userEvent.setup();
		show();
		await user.click(screen.getByRole("button", { name: /Ask back/ }));
		expect(screen.getByRole("textbox", { name: "Comment on the review" })).toHaveFocus();
		expect(sent).toHaveLength(0);
	});

	it("draws comments asked back with alone where they are, and not again in the thread", () => {
		localStorage.setItem("loopback.review.layout", "inline");
		show({
			...withTheAgent,
			thread: [
				{
					author: "human",
					by: SAM,
					at: minutesAgo(30),
					reply: {
						outcome: "follow_up",
						version: 1,
						notes: [{ on: { block: 1, quote: "and still returns 200" }, text: "Always?" }],
					},
				},
			],
		});
		expect(within(noteCard("n1")).getByText("Always?")).toBeVisible();
		expect(within(noteCard("n1")).getByText("With Claude Code")).toBeVisible();
		expect(screen.queryByText(/asked/, { selector: "[data-turn] p" })).toBeNull();
	});
});

describe("comments inline", () => {
	// The person chose Inline in this browser: a review opens in Side until they do.
	beforeEach(() => localStorage.setItem("loopback.review.layout", "inline"));

	it("puts each comment under its passage, with its author, its state and the open count", () => {
		show(withTheAgent);
		expect(screen.getByText("2 open comments")).toBeVisible();
		expect(within(noteCard("n1")).getByText("Sam Okafor")).toBeVisible();
		expect(within(noteCard("n1")).getByText("With Claude Code")).toBeVisible();
		expect(blockOf(noteCard("n1"))).toBe(1);
		expect(noteCard("n1").closest("li")).toHaveTextContent(/and still returns 200/);
		expect(noteCard("n2").closest("li")).toHaveTextContent(/then 64 seconds/);
		// Sam's request was comments alone, each drawn where it is: the thread doesn't say it again.
		expect(screen.queryByText(/asked for changes/)).toBeNull();
	});

	it("marks the words a comment is on", () => {
		show(withTheAgent);
		expect(screen.getByText("and still returns 200")).toHaveAttribute("data-quote", "n1");
	});

	it("shows the agent's reply on a note, and that the note is the person's again", () => {
		show(answered);
		const card = noteCard("n1");
		expect(within(card).getByText("Claude Code")).toBeVisible();
		expect(
			within(card).getByText("Yes: the handler answers 200 before it touches the queue."),
		).toBeVisible();
		expect(within(card).getByText("With you")).toBeVisible();
	});
});

describe("a draft across versions", () => {
	it("still says the review changed under the verdict once its new version is drawn", async () => {
		const user = userEvent.setup();
		answer = () =>
			Response.json(
				{ code: "ask.changed", message: "This ask changed while you were answering." },
				{ status: 409 },
			);
		const view = show();
		selectText("and still returns 200");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Does Stripe still get its 200?");
		await user.click(screen.getByRole("button", { name: /Request changes/ }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"It changed before your answer landed",
		);
		// The agent's new version arrives after the refusal, and the review is drawn afresh.
		view.rerender(
			<Host reader={READER}>
				<AskDetail
					ask={{
						...review,
						version: 2,
						thread: [
							{
								author: "agent",
								at: new Date().toISOString(),
								replaced: { kind: "review", version: 1, prompt: review.prompt },
							},
						],
					}}
				/>
			</Host>,
		);
		const alert = screen.getByRole("alert");
		expect(alert).toHaveTextContent("It changed before your answer landed");
		expect(alert).toHaveTextContent("Look at what changed, then send again.");
		expect(noteCard("d1")).toHaveTextContent("Does Stripe still get its 200?");
	});

	it("tells the person, with their words, of a comment on lines the new version moved, and doesn't send it", async () => {
		const user = userEvent.setup();
		const view = show();
		await user.click(screen.getByRole("button", { name: "Line 42" }));
		await comment(user, "Why random?");
		const [plan, code, ...rest] = review.prompt.content;

		if (plan === undefined || code?.type !== "code") {
			throw new Error("The review has no code.");
		}

		// Two lines added above the excerpt: line 42 is still numbered, with other code on it.
		const shifted: ReviewAsk = {
			...review,
			version: 2,
			prompt: {
				...review.prompt,
				content: [plan, { ...code, startLine: 40, code: `// Backoff\n\n${code.code}` }, ...rest],
			},
			thread: [
				{
					author: "agent",
					at: new Date().toISOString(),
					replaced: { kind: "review", version: 1, prompt: review.prompt },
				},
			],
		};

		view.rerender(
			<Host reader={READER}>
				<AskDetail ask={shifted} />
			</Host>,
		);
		expect(document.querySelector('[data-note="d1"]')).toBeNull();
		const notice = screen.getByRole("status");
		expect(notice).toHaveTextContent(
			"The agent changed what your comment was on, so it's no longer on the review.",
		);
		expect(notice).toHaveTextContent("retry.ts, line 42");
		expect(notice).toHaveTextContent("Why random?");
		await user.click(screen.getByRole("button", { name: /Request changes/ }));
		expect(sent).toHaveLength(0);
	});

	it("keeps a draft comment whose words the new version moved to another part, and sends it there", async () => {
		const user = userEvent.setup();
		const view = show();
		selectText("and still returns 200");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Does Stripe still get its 200?");

		// The agent puts a paragraph first: the quoted words are unchanged, now in the second part.
		const moved: ReviewAsk = {
			...review,
			version: 2,
			prompt: {
				...review.prompt,
				content: [
					{ type: "markdown", text: "Context added in round 2." },
					...review.prompt.content,
				],
			},
			thread: [
				{
					author: "agent",
					at: new Date().toISOString(),
					replaced: { kind: "review", version: 1, prompt: review.prompt },
				},
			],
		};

		view.rerender(
			<Host reader={READER}>
				<AskDetail ask={moved} />
			</Host>,
		);
		expect(screen.getByText("Does Stripe still get its 200?")).toBeVisible();
		expect(screen.queryByRole("status")).toBeNull();
		await untilItCounts();
		await requestChanges(user);
		expect(sent[0]?.reply).toEqual({
			outcome: "changes_requested",
			version: 2,
			notes: [
				{
					on: { block: 2, quote: "and still returns 200" },
					text: "Does Stripe still get its 200?",
				},
			],
		});
	});

	it("keeps a draft comment the new version still holds, and drops one it can't", async () => {
		const user = userEvent.setup();
		const view = show();
		selectText("and still returns 200");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Does Stripe still get its 200?");
		selectText("waiting 2, 4, 8, 16, 32, then 64 seconds");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await comment(user, "Cap it at 30.");

		// The agent changes the review while the person is writing: step 3 is rewritten.
		const changed: ReviewAsk = {
			...review,
			version: 2,
			prompt: {
				...review.prompt,
				content: [
					{
						type: "markdown",
						filename: "docs/plan.md",
						text: PLAN.replace("waiting 2, 4, 8, 16, 32, then 64 seconds", "capped at 30 seconds"),
					},
					...review.prompt.content.slice(1),
				],
			},
			thread: [
				{
					author: "agent",
					at: new Date().toISOString(),
					replaced: { kind: "review", version: 1, prompt: review.prompt },
				},
			],
		};

		view.rerender(
			<Host reader={READER}>
				<AskDetail ask={changed} />
			</Host>,
		);
		expect(screen.getByText("Does Stripe still get its 200?")).toBeVisible();
		// The comment on words the new version rewrote is no longer a comment; its words are kept to
		// read, where the person is told why.
		expect(document.querySelectorAll("[data-note]")).toHaveLength(1);
		expect(within(screen.getByRole("status")).getByText("Cap it at 30.")).toBeVisible();
		await untilItCounts();
		await requestChanges(user);
		expect(sent[0]?.reply).toEqual({
			outcome: "changes_requested",
			version: 2,
			notes: [
				{
					on: { block: 1, quote: "and still returns 200" },
					text: "Does Stripe still get its 200?",
				},
			],
		});
	});
});
