import type { ActionAsk, Ask, Entry, Question, QuestionAsk, Reply } from "@loopbacktools/client";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER, stamped } from "./host.tsx";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const base = {
	waiting: true,
	thread: [],
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	client: "claude-code 2.0.31",
	status: "awaiting_human" as const,
	createdAt: minutesAgo(2),
	updatedAt: minutesAgo(2),
};

const CONTEXT = "Staging runs on Neon's free tier, with point-in-time recovery off.";

const database: Question = {
	question: "Which Postgres host should billing-api use in production?",
	header: "Database",
	options: [{ label: "Neon" }, { label: "Supabase" }],
};

const region: Question = {
	question: "Which region should it run in?",
	header: "Region",
	options: [{ label: "Frankfurt" }, { label: "London" }],
};

/** Two questions, with context. */
const several: QuestionAsk = {
	...base,
	id: "q-notes",
	kind: "question",
	version: 1,
	prompt: { questions: [database, region], context: CONTEXT },
};

/** One question, with the same context. */
const one: QuestionAsk = {
	...base,
	id: "q-one-notes",
	kind: "question",
	version: 1,
	prompt: { questions: [database], context: CONTEXT },
};

const ON_CONTEXT = { block: "context", quote: "point-in-time recovery off" } as const;

/** The person's question back with a note on the context: note n1. */
const askedOnContext: Entry = {
	author: "human",
	by: { id: "person-1" },
	at: minutesAgo(6),
	reply: {
		outcome: "follow_up",
		version: 1,
		notes: [{ on: ON_CONTEXT, text: "Off on purpose?" }],
	},
};

/** The agent's answer, replying on n1. */
const repliedOnContext: Entry = {
	author: "agent",
	at: minutesAgo(3),
	message: "The free tier has no recovery at all.",
	notes: [{ id: "n1", reply: "It isn't offered on the free tier." }],
};

let sent: Array<Reply> = [];

beforeEach(() => {
	sent = [];
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (!new URL(url).pathname.endsWith("/reply")) {
			return new Response(null, { status: 404 });
		}

		sent.push(JSON.parse(String(init?.body)));

		return Response.json({ ...several, status: "closed" });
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

/** The comment being written: its card, which holds its box and its own Comment. */
const composer = (): HTMLElement => {
	const card = document
		.querySelector<HTMLElement>("[data-note] textarea")
		?.closest<HTMLElement>("[data-note]");

	if (card === null || card === undefined) {
		throw new Error("No comment is being written.");
	}

	return card;
};

/** Comments `text` on `words` the person selects. */
const commentOn = async (user: ReturnType<typeof userEvent.setup>, words: string, text: string) => {
	selectText(words);
	await user.click(screen.getByRole("button", { name: "Comment" }));
	await user.type(within(composer()).getByRole("textbox"), text);
	await user.click(within(composer()).getByRole("button", { name: "Comment" }));
};

/** The dock's box, a comment on the answers or a question back. */
const dockBox = () => screen.getByPlaceholderText("Add a comment, or ask a question back");

const choice = (label: string) => screen.getByRole("button", { name: new RegExp(label) });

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

const nothingOffered = (words: string) => {
	expect(screen.queryByRole("button", { name: /^Comment on / })).toBeNull();
	expect(document.querySelectorAll("[data-quotable]")).toHaveLength(0);
	selectText(words);
	expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
};

describe("comments on a question's context", () => {
	it("offers a comment on its context alone, never on a question or a choice", () => {
		show(several);
		expect(
			screen.getAllByRole("button", { name: /^Comment on / }).map((button) => button.textContent),
		).toEqual(["Comment on the context"]);
		selectText("Which Postgres host");
		expect(screen.queryByRole("button", { name: "Comment" })).toBeNull();
	});

	it("sends a comment on the context with the answers", async () => {
		const user = userEvent.setup();
		show(several);
		await commentOn(user, "point-in-time recovery off", "Off on purpose?");
		await user.click(choice("Neon"));
		await user.click(choice("Frankfurt"));
		await user.type(dockBox(), "Either works.");
		await user.click(screen.getByRole("button", { name: /^Send/ }));
		expect(sent).toEqual([
			{
				outcome: "answered",
				version: 1,
				answers: [
					{ question: "Database", selected: ["Neon"] },
					{ question: "Region", selected: ["Frankfurt"] },
				],
				comment: "Either works.",
				notes: [{ on: ON_CONTEXT, text: "Off on purpose?" }],
			},
		]);
	});

	it("sends the comments with the choice that answers one question", async () => {
		const user = userEvent.setup();
		show(one);
		await commentOn(user, "point-in-time recovery off", "Off on purpose?");
		await user.click(choice("Neon"));
		expect(sent).toEqual([
			{
				outcome: "answered",
				version: 1,
				answers: [{ question: "Database", selected: ["Neon"] }],
				notes: [{ on: ON_CONTEXT, text: "Off on purpose?" }],
			},
		]);
	});

	it("asks back with the comments alone, naming their version", async () => {
		const user = userEvent.setup();
		show(several);
		await commentOn(user, "point-in-time recovery off", "Off on purpose?");
		await user.click(screen.getByRole("button", { name: /Ask back/ }));
		expect(sent).toEqual([
			{ outcome: "follow_up", version: 1, notes: [{ on: ON_CONTEXT, text: "Off on purpose?" }] },
		]);
	});

	it("counts what goes with the answers beside them", async () => {
		const user = userEvent.setup();
		show(several);
		await commentOn(user, "point-in-time recovery off", "Off on purpose?");
		expect(screen.getByText("0 of 2 answered · 1 comment")).toBeVisible();
	});

	it("shows no switch until the question has a comment, and keeps updates' and questions' layout", async () => {
		const user = userEvent.setup();
		localStorage.setItem("loopback.review.layout", "side");
		show(several);
		expect(screen.queryByRole("group", { name: "Comments" })).toBeNull();
		await commentOn(user, "point-in-time recovery off", "Off on purpose?");
		expect(screen.getByRole("group", { name: "Comments" })).toBeVisible();
		expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
	});

	it("opens a phone's comments in their sheet, from the dock's count", async () => {
		const user = userEvent.setup();
		phone();
		show(several);
		await commentOn(user, "point-in-time recovery off", "Off on purpose?");
		await user.click(screen.getByRole("button", { name: "1 comment" }));
		expect(
			within(screen.getByRole("dialog", { name: "Comments" })).getByText("Off on purpose?"),
		).toBeVisible();
	});

	it("keeps a phone's count of the answers beside its way to the comments, as a wide screen does", async () => {
		const user = userEvent.setup();
		phone();
		show(several);
		await commentOn(user, "point-in-time recovery off", "Off on purpose?");
		const way = screen.getByRole("button", { name: "1 comment" });
		const line = way.parentElement;
		expect(line).toHaveTextContent("0 of 2 answered · 1 comment");
		expect(way).not.toHaveTextContent("answered");
		await user.click(way);
		expect(
			within(screen.getByRole("dialog", { name: "Comments" })).getByText("Off on purpose?"),
		).toBeVisible();
	});

	it("puts its Comment in the card, before the dock, and leaves ⌘↵ to Send", async () => {
		const user = userEvent.setup();
		show(one);
		const context = screen.getByRole("button", { name: "Comment on the context" });
		const focusable = [...document.querySelectorAll<HTMLElement>("button, textarea")];
		expect(focusable.indexOf(context)).toBeLessThan(
			focusable.indexOf(screen.getByRole("textbox", { name: "Your answer" })),
		);
		await user.type(screen.getByRole("textbox", { name: "Your answer" }), "Neon");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent).toEqual([
			{
				outcome: "answered",
				version: 1,
				answers: [{ question: "Database", selected: [], text: "Neon" }],
			},
		]);
	});
});

describe("a question the person may not comment on", () => {
	it("offers no comment on a permission prompt", () => {
		show({
			...one,
			...stamped("person-1", undefined, "person-1", true),
			permission: {
				tool: "Bash",
				input: JSON.stringify({ command: "wrangler deploy", description: "Deploy it." }),
				cwd: "/work",
			},
			prompt: {
				questions: [
					{ question: 'Run "wrangler deploy"?', options: [{ label: "Allow" }, { label: "Deny" }] },
				],
			},
		});
		nothingOffered("wrangler deploy");
	});

	it("offers no comment to someone it is shared with who may not decide it", () => {
		show({
			...several,
			...stamped("person-1", { workspace: true, groups: [], canDecide: false }, "person-2"),
		});
		nothingOffered("point-in-time recovery off");
	});

	it("offers no comment once closed, nor while the agent answers", () => {
		const { unmount } = show({ ...several, status: "closed", closedAt: minutesAgo(1) });
		nothingOffered("point-in-time recovery off");
		unmount();
		show({ ...several, status: "awaiting_agent", thread: [askedOnContext] });
		nothingOffered("point-in-time recovery off");
		expect(screen.getByText("Off on purpose?")).toBeVisible();
	});

	it("offers no comment on an action", () => {
		const action: ActionAsk = {
			...base,
			id: "a-notes",
			kind: "action",
			version: 1,
			prompt: {
				title: "Add the webhook secret",
				steps: "1. Run the command below in billing-api.",
			},
		};

		show(action);
		nothingOffered("Run the command below");
	});
});

describe("what came back on a question's comments", () => {
	it("shows the agent's reply under its answer, and sends the person's reply with the answers", async () => {
		const user = userEvent.setup();
		show({ ...one, thread: [askedOnContext, repliedOnContext] });
		expect(
			within(turnWith("The free tier has no recovery at all.")).getByText(
				"It isn't offered on the free tier.",
			),
		).toBeVisible();
		await user.click(firstButton("Reply"));
		await user.type(screen.getByRole("textbox", { name: "Reply" }), "Then Neon Scale.");
		await user.click(choice("Neon"));
		expect(sent).toEqual([
			{
				outcome: "answered",
				version: 1,
				answers: [{ question: "Database", selected: ["Neon"] }],
				replies: [{ note: "n1", text: "Then Neon Scale." }],
			},
		]);
	});
});

describe("a closed question with comments", () => {
	const answered: QuestionAsk = {
		...one,
		status: "closed",
		closedAt: minutesAgo(1),
		thread: [
			askedOnContext,
			repliedOnContext,
			{
				author: "human",
				by: { id: "person-1" },
				at: minutesAgo(1),
				reply: {
					outcome: "answered",
					version: 1,
					answers: [{ question: "Database", selected: ["Neon"] }],
				},
			},
		],
	};

	it("counts its comments in one line, which opens them out under the context", async () => {
		const user = userEvent.setup();
		show(answered);
		expect(screen.queryByText("Off on purpose?")).toBeNull();
		await user.click(screen.getByRole("button", { name: "1 comment, resolved" }));
		expect(screen.getByText("Off on purpose?")).toBeVisible();
	});
});
