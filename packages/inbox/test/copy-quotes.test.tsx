import type { Ask } from "@loopbacktools/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER, stamped } from "./host.tsx";
import { common } from "./kinds.ts";

/** A message the agent wants passed on, and the words around it. */
const MESSAGE = "Could you add the Stripe test key to the Loopback vault?";
const SAID = `Here's what to send Priya.\n\n> ${MESSAGE}\n`;

const agent = {
	...common,
	waiting: true,
	status: "awaiting_human" as const,
	...stamped("person-1"),
};

/** Each place in an ask a quote is a message to pass on: all the agent's words, and the person's. */
const COPIED: ReadonlyArray<readonly [string, Ask]> = [
	[
		"a question's context",
		{
			...agent,
			id: "q",
			kind: "question",
			prompt: { questions: [{ question: "Shall I ask Priya?" }], context: SAID },
		},
	],
	[
		"an update's body",
		{ ...agent, id: "u", kind: "update", prompt: { title: "Waiting on the key", body: SAID } },
	],
	[
		"the agent's reply in the thread",
		{
			...agent,
			id: "r",
			kind: "review",
			plan: false,
			prompt: { title: "Keep the old routes?", content: [] },
			thread: [{ author: "agent", message: SAID, at: common.createdAt }],
		},
	],
	[
		"a review's document",
		{
			...agent,
			id: "d",
			kind: "review",
			plan: false,
			prompt: { title: "The note to Priya", content: [{ type: "markdown", text: SAID }] },
		},
	],
	[
		"an update's part",
		{
			...agent,
			id: "up",
			kind: "update",
			prompt: { title: "Waiting on the key", content: [{ type: "markdown", text: SAID }] },
		},
	],
	[
		"the person's own reply",
		{
			...agent,
			id: "c",
			kind: "action",
			prompt: { title: "Add the key", steps: "1. Add it.\n" },
			thread: [
				{
					author: "human",
					by: { id: "person-1" },
					reply: { outcome: "cant_do", version: 1, reason: SAID },
					at: common.createdAt,
				},
			],
		},
	],
];

/** Where a quote stays words: a plan, whose quotes are part of what it hands Claude Code. */
const NOT_COPIED: ReadonlyArray<readonly [string, Ask]> = [
	[
		"a plan",
		{
			...agent,
			id: "p",
			kind: "review",
			plan: true,
			...stamped("person-1", undefined, "person-1", true),
			prompt: {
				title: "Plan: the key",
				content: [{ type: "markdown", text: `# Plan\n\n${SAID}` }],
			},
		},
	],
];

beforeEach(() => {
	vi.stubGlobal("fetch", async () => Response.json({}));
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const show = (ask: Ask) =>
	render(
		<Host reader={READER}>
			<AskDetail ask={ask} />
		</Host>,
	);

describe("a quote in an ask's words", () => {
	it.each(COPIED)("in %s is a message, with Copy, which copies it", async (_, ask) => {
		const user = userEvent.setup();
		show(ask);
		const message = await screen.findByRole("figure", { name: "Message" });
		expect(message).toHaveTextContent(MESSAGE);
		await user.click(within(message).getByRole("button", { name: "Copy" }));
		expect(await navigator.clipboard.readText()).toBe(MESSAGE);
	});

	it.each(NOT_COPIED)("in %s stays words, with no Copy", async (_, ask) => {
		show(ask);
		expect(await screen.findByText(MESSAGE)).toBeVisible();
		expect(screen.queryByRole("figure", { name: "Message" })).toBeNull();
	});
});
