import { UNSHARED } from "@loopbacktools/client";
import type { Ask, QuestionAsk, ReviewAsk, Whoami } from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import type { ReviewDraft } from "../src/review/draft.ts";
import { askKey } from "../src/asks.ts";
import { draftKey, forgetDrafts, sweepDrafts } from "../src/drafts.ts";
import { heldMemories } from "../src/memory.ts";
import { nothingSeen } from "../src/sight.ts";
import { Host, stamped } from "./host.tsx";

const person = (id: string): Whoami => ({ space: "acme", actor: { id }, credential: "person" });
const ADA = person("ada");
const BO = person("bo");

/** A question Ada's agent raised and shared with the workspace: both see it, and each has a box of their own. */
const shared: QuestionAsk = {
	...stamped("ada", { workspace: true, groups: [], canDecide: true }, "bo"),
	id: "q-shared",
	kind: "question",
	version: 1,
	waiting: true,
	thread: [],
	project: "billing-api",
	owner: "ada",
	client: "claude-code 2.0.31",
	status: "awaiting_human",
	createdAt: new Date().toISOString(),
	updatedAt: new Date().toISOString(),
	prompt: { questions: [{ question: "Which host?", options: [{ label: "Neon" }] }] },
};

const open = (reader: Whoami) =>
	render(
		<Host reader={reader}>
			<AskDetail ask={shared} />
		</Host>,
	);

/** The dock's box, where the one question's words go. */
const box = () => screen.findByRole("textbox", { name: "Your answer" });

/**
 * What is kept in storage of the question's words, for `reader`: the dock's box, which one question's
 * words are written in, is kept as its own words whatever the ask holds.
 */
const kept = (reader: string) => localStorage.getItem(draftKey(reader, shared, "comment"));

/** The question's words, as storage keeps them. */
const keptAs = (text: string) => JSON.stringify(text);

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

describe("drafts", () => {
	it("are the reader's own: what Ada wrote on a shared ask is not in Bo's box", async () => {
		const user = userEvent.setup();
		const first = open(ADA);
		await user.type(await box(), "Ada's unsent words");
		first.unmount();
		open(BO);
		expect(await box()).toHaveValue("");
	});

	it("come back for the same reader", async () => {
		const user = userEvent.setup();
		const first = open(ADA);
		await user.type(await box(), "Ada's unsent words");
		first.unmount();
		open(ADA);
		expect(await box()).toHaveValue("Ada's unsent words");
	});

	it("are all let go of by forgetDrafts, and nothing else kept here is", () => {
		localStorage.setItem(draftKey("ada", shared, "comment"), '"words"');
		localStorage.setItem(draftKey("bo", shared, "comment"), '"more"');
		localStorage.setItem("loopback.notify", "on");
		forgetDrafts();
		expect(Object.keys(localStorage)).toEqual(["loopback.notify"]);
	});

	it("of one reader alone are let go of by forgetDrafts(reader), as when that account signs out", () => {
		localStorage.setItem(draftKey("ada", shared, "comment"), '"words"');
		localStorage.setItem(draftKey("ada", shared, "review"), '"notes"');
		// Another reader whose id starts as Ada's does, and one whose id has a dot in it.
		localStorage.setItem(draftKey("adam", shared, "comment"), '"theirs"');
		localStorage.setItem(draftKey("ada.b", shared, "comment"), '"also theirs"');
		localStorage.setItem("loopback.notify", "on");
		forgetDrafts("ada");
		expect(Object.keys(localStorage).toSorted()).toEqual(
			[
				draftKey("adam", shared, "comment"),
				draftKey("ada.b", shared, "comment"),
				"loopback.notify",
			].toSorted(),
		);
	});

	it("go with what had been on screen, so none of it counts as seen by the next person", () => {
		open(BO);
		const [memory, ...others] = heldMemories();
		expect(others).toEqual([]);
		memory?.places.set(askKey(shared), { top: 40, turn: "1" });
		memory?.sights.set(askKey(shared), nothingSeen("1"));

		forgetDrafts("ada");

		expect([memory?.places.size, memory?.sights.size]).toEqual([0, 0]);
	});

	it("in a shape draftKey never writes are let go of by one sweep, and nothing else kept here is", () => {
		localStorage.setItem(
			'loopback.draft.["ada","q-shared"].comment',
			'"sk_live_51Hx9fKz8abcdefgh"',
		);
		localStorage.setItem("loopback.draft.q-shared.comment", '"words"');
		localStorage.setItem(draftKey("ada", shared, "comment"), '"more"');
		localStorage.setItem("loopback.notify", "on");
		sweepDrafts([]);
		expect(Object.keys(localStorage).toSorted()).toEqual(
			[draftKey("ada", shared, "comment"), "loopback.notify"].toSorted(),
		);
	});

	it("never put a reply that reads as a secret in storage, though it is kept as the page lives", async () => {
		const user = userEvent.setup();
		open(ADA);
		const secret = "sk_live_51Hx9fKz8abcdefgh";

		await user.type(await box(), `The key is ${secret}`);

		expect(await box()).toHaveValue(`The key is ${secret}`);

		const everything = Object.keys(localStorage).map(
			(key) => `${key}=${localStorage.getItem(key)}`,
		);

		expect(everything.join("\n")).not.toContain("sk_live");
		expect(kept("ada")).toBeNull();
	});

	it("never put a pasted key of a shape hosted's list brought in storage", async () => {
		const user = userEvent.setup();
		open(ADA);
		await user.click(await box());
		await user.paste("Post to https://discord.com/api/v10/webhooks/123456/abc-DEF_ghi");

		expect(await box()).toHaveValue(
			"Post to https://discord.com/api/v10/webhooks/123456/abc-DEF_ghi",
		);
		expect(kept("ada")).toBeNull();
	});

	it.each([
		"The password: ask Priya",
		"Tokens: 1500 used",
		"const token = getToken();",
		"Use the basic ReactComponent here",
	])("keep %s, words that only name a secret, in storage", async (words) => {
		const user = userEvent.setup();
		open(ADA);
		await user.type(await box(), words);

		expect(kept("ada")).toBe(keptAs(words));
	});

	it("drop what was kept once the words typed on top of it read as a secret", async () => {
		const user = userEvent.setup();
		open(ADA);
		await user.type(await box(), "Key: ");
		expect(kept("ada")).toBe(keptAs("Key: "));
		await user.type(await box(), "sk_live_51Hx9fKz8abcdefgh");
		expect(kept("ada")).toBeNull();
	});
});

/** One ask of each kind the person answers, all Ada's own. */
const { prompt: _, ...common } = { ...shared, ...stamped("ada") };

const review: ReviewAsk = {
	...common,
	id: "r-early",
	kind: "review",
	plan: false,
	prompt: { title: "Welcome mail", content: [{ type: "markdown", text: "Hello there." }] },
};

const action: Ask = {
	...common,
	id: "a-early",
	kind: "action",
	prompt: { title: "Add the key", steps: "1. Open the dashboard.\n2. Add the key.\n" },
};

const KINDS: ReadonlyArray<readonly [kind: string, ask: Ask]> = [
	[
		"a question",
		{
			...common,
			id: "q-early",
			kind: "question",
			prompt: { questions: [{ question: "Which host?" }] },
		},
	],
	[
		"a permission prompt",
		{
			...common,
			...stamped("ada", UNSHARED, "ada", true),
			id: "p-early",
			kind: "question",
			prompt: {
				questions: [{ question: "Run it?", options: [{ label: "Allow" }, { label: "Deny" }] }],
			},
			permission: { tool: "Bash", input: JSON.stringify({ command: "ls" }), cwd: "/work" },
		},
	],
	["an action", action],
	["a review", review],
	[
		"a plan",
		{
			...common,
			...stamped("ada", UNSHARED, "ada", true),
			id: "pl-early",
			kind: "review",
			plan: true,
			prompt: { title: "Plan: queues", content: [{ type: "markdown", text: "# Plan" }] },
		},
	],
	["an update", { ...common, id: "u-early", kind: "update", prompt: { title: "Deployed" } }],
];

/** The dock's one box, whatever it is called: that changes once Loopback says who is reading. */
const words = () => screen.findByRole<HTMLTextAreaElement>("textbox");
const everything = () => JSON.stringify(Object.entries(localStorage));

/** The tick of an action's step. */
const step = (name: RegExp) => screen.findByRole("checkbox", { name });

/** `ask` as `reader` opens it, or before Loopback has said who is reading: `says` tells it. */
const openOne = (ask: Ask, reader?: Whoami) => {
	const whoami = Promise.withResolvers<Response>();

	vi.stubGlobal("fetch", async (url: string) =>
		url.endsWith("/whoami") ? whoami.promise : new Response(null, { status: 404 }),
	);

	const shown = render(
		<Host {...(reader === undefined ? {} : { reader })}>
			<AskDetail ask={ask} />
		</Host>,
	);

	return {
		...shown,
		says: async (who: Whoami) => {
			await act(async () => whoami.resolve(Response.json(who)));
			await waitFor(() => expect(screen.getByRole("button", { name: /^Ask back/ })).toBeVisible());
		},
	};
};

describe("words typed before Loopback has said who is reading", () => {
	it.each(KINDS)("stay in the box of %s, and are kept as that person's", async (_kind, ask) => {
		const user = userEvent.setup();
		const { says, unmount } = openOne(ask);
		await user.type(await words(), "Frankfurt, please");
		expect(everything()).toBe("[]");
		await says(ADA);
		expect(await words()).toHaveValue("Frankfurt, please");
		await user.type(await words(), "!");
		unmount();
		openOne(ask, ADA);
		expect(await words()).toHaveValue("Frankfurt, please!");
	});

	it("stand after what that person had written before, on a line of their own", async () => {
		const user = userEvent.setup();
		const first = openOne(review, ADA);
		await user.type(await words(), "Three careful sentences.");
		first.unmount();
		const { says, unmount } = openOne(review);
		await user.type(await words(), "And war");
		await says(ADA);
		const box = await words();
		expect(box).toHaveValue("Three careful sentences.\nAnd war");
		expect(box).toHaveFocus();
		expect(box.selectionStart).toBe(box.value.length);
		await user.keyboard("mer");
		expect(box).toHaveValue("Three careful sentences.\nAnd warmer");
		unmount();
		const later = openOne(review);
		await later.says(ADA);
		expect(await words()).toHaveValue("Three careful sentences.\nAnd warmer");
	});

	it("aren't there twice when they are what that person had written last", async () => {
		const user = userEvent.setup();

		for (const kept of ["Warmer.", "Warmer.", "Shorter.", "Shorter."]) {
			const { says, unmount } = openOne(review);
			await user.type(await words(), kept);
			await says(ADA);
			unmount();
		}

		openOne(review, ADA);
		expect(await words()).toHaveValue("Warmer.\nShorter.");
	});

	it("stand beside a draft kept on an earlier version, whose comments move with it as ever", async () => {
		const user = userEvent.setup();

		const second: ReviewAsk = {
			...review,
			version: 2,
			prompt: {
				...review.prompt,
				content: [{ type: "markdown", text: "Dear Ada,\n\nHello there.\n\nKind regards" }],
			},
		};

		const before: ReviewDraft = {
			version: 1,
			comment: "Three careful sentences.",
			notes: [
				{
					key: "k1",
					on: { block: 1, quote: "Hello there." },
					text: "Warmer.",
				},
			],
			replies: [],
		};

		localStorage.setItem(draftKey("ada", review, "review"), JSON.stringify(before));
		const { says } = openOne(second);
		await user.type(await words(), "And shorter.");
		// Nobody can write on a part of it, or answer a comment, before Loopback has said who is reading.
		expect(screen.queryByRole("button", { name: /^Comment on / })).toBeNull();
		await says(ADA);
		expect(screen.getByRole("textbox", { name: "Comment on the review" })).toHaveValue(
			"Three careful sentences.\nAnd shorter.",
		);
		expect(JSON.parse(localStorage.getItem(draftKey("ada", review, "review")) ?? "")).toMatchObject(
			{
				version: 2,
				comment: "Three careful sentences.\nAnd shorter.",
				notes: before.notes,
			},
		);
	});

	it("are never put in storage where they read as a secret, and stay in the box", async () => {
		const user = userEvent.setup();
		const { says } = openOne(review);
		await user.type(await words(), "sk_live_51Hx9fKz8abcdefgh");
		await says(ADA);
		expect(await words()).toHaveValue("sk_live_51Hx9fKz8abcdefgh");
		expect(everything()).not.toContain("sk_live");
	});

	it("go with the steps of an action ticked meanwhile, beside those ticked before", async () => {
		const user = userEvent.setup();
		const first = openOne(action, ADA);
		await user.click(await step(/Open the dashboard/));
		first.unmount();
		const { says } = openOne(action);
		await user.click(await step(/Add the key/));
		await says(ADA);
		expect(await step(/Open the dashboard/)).toBeChecked();
		expect(await step(/Add the key/)).toBeChecked();
	});
});
