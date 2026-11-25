import type { ActionAsk, Ask, Reply } from "@loopbacktools/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER, stamped } from "./host.tsx";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const STEPS = `1. Open the Loopback vault in 1Password.
2. Make the item from the Loopback folder:

   \`\`\`
   op item create --vault Loopback
   \`\`\`
3. Tell Sam it's there:

   > The Stripe test key is in the Loopback vault, under Stripe test.
`;

/** An action of three steps: a command to run in the second, a message to pass on in the third. */
const action: ActionAsk = {
	id: "a-vault",
	kind: "action",
	version: 1,
	status: "awaiting_human",
	waiting: true,
	blocking: "testing the webhook retries",
	project: "billing-api",
	client: "claude-code 2.0.31",
	owner: "person-zane",
	...stamped("person-zane"),
	thread: [],
	createdAt: minutesAgo(3),
	updatedAt: minutesAgo(3),
	prompt: { title: "Add the Stripe test key to the Loopback vault", steps: STEPS },
};

/**
 * The same action at version 2, after the person said they couldn't: the agent found another way,
 * and said why as it changed the steps.
 */
const otherWay: ActionAsk = {
	...action,
	version: 2,
	updatedAt: minutesAgo(1),
	prompt: {
		title: "Ask Priya to add the Stripe test key",
		steps:
			"1. Send Priya this message.\n\n   > Could you add the Stripe test key to the Loopback vault?\n2. Press Done when she says it's in.\n",
	},
	thread: [
		{
			author: "human",
			reply: {
				outcome: "cant_do",
				version: 1,
				reason: "I don't have access to that vault. Priya does.",
			},
			at: minutesAgo(2),
		},
		{
			author: "agent",
			message: "You don't have the vault, so this now goes through Priya, who does.",
			replaced: { kind: "action", version: 1, prompt: action.prompt },
			at: minutesAgo(1),
		},
	],
};

let calls: Array<string> = [];
let sent: Array<{ url: string; reply: Reply }> = [];

beforeEach(() => {
	calls = [];
	sent = [];
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		calls.push(url);

		if (!new URL(url).pathname.endsWith("/reply")) {
			return new Response(null, { status: 404 });
		}

		sent.push({ url, reply: JSON.parse(String(init?.body)) });

		return Response.json({ ...action, status: "closed" });
	});
});

afterEach(() => {
	cleanup();
	// What the person ticks and writes is kept in this browser; no test's is another's.
	localStorage.clear();
	vi.unstubAllGlobals();
});

/** `ask` in the inbox, as zane, its owner, reads it. */
const shown = (ask: Ask) => (
	<Host reader={{ ...READER, actor: { id: "person-zane" } }}>
		<AskDetail ask={ask} />
	</Host>
);

const show = (ask: Ask) => render(shown(ask));

/** Every request the inbox made but the one asking who is signed in, which any ask makes. */
const fetches = () => calls.filter((url) => !url.endsWith("/whoami"));

/** A step's box, by the words of its step. */
const step = (words: RegExp) => screen.getByRole("checkbox", { name: words });

/** The command in the second step. */
const codeBlock = () => screen.getByRole("figure", { name: "Command" });

/** What the person copied last. */
const clipboard = () => navigator.clipboard.readText();

/** The dock's box, while it takes a comment or a question back. */
const comment = () => screen.getByRole("textbox", { name: "Comment" });

describe("the steps", () => {
	it("ticks steps in this browser alone", async () => {
		const user = userEvent.setup();
		show(action);
		expect(screen.getByText("0 of 3 steps ticked")).toBeVisible();
		await user.click(step(/Open the Loopback vault/));
		expect(step(/Open the Loopback vault/)).toBeChecked();
		expect(screen.getByText("1 of 3 steps ticked")).toBeVisible();
		expect(fetches()).toHaveLength(0);

		cleanup();
		show(action);
		expect(step(/Open the Loopback vault/)).toBeChecked();
		expect(step(/Make the item from the Loopback folder/)).not.toBeChecked();
		expect(screen.getByText("1 of 3 steps ticked")).toBeVisible();
	});

	it("ticks a step from anywhere in its row: its words and the room around them", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(screen.getByText("Open the Loopback vault in 1Password."));
		expect(step(/Open the Loopback vault/)).toBeChecked();
		const row = step(/Tell Sam/).closest("li");
		expect(row).not.toBeNull();
		await user.click(row ?? document.body);
		expect(step(/Tell Sam/)).toBeChecked();
		await user.click(screen.getByText("Open the Loopback vault in 1Password."));
		expect(step(/Open the Loopback vault/)).not.toBeChecked();
		expect(screen.getByText("1 of 3 steps ticked")).toBeVisible();
	});

	it("ticks nothing from a step's command or message, which are there to copy", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(within(codeBlock()).getByText("op item create --vault Loopback"));
		await user.click(within(codeBlock()).getByRole("button", { name: /Copy/ }));
		const message = screen.getByRole("figure", { name: "Message" });
		await user.click(within(message).getByText(/The Stripe test key is in the Loopback vault/));
		expect(screen.getByText("0 of 3 steps ticked")).toBeVisible();
	});

	it("ticks only the step a click is in, a step's own steps apart from it", async () => {
		const user = userEvent.setup();
		show({
			...action,
			id: "a-nested",
			prompt: {
				...action.prompt,
				steps: "1. Open the vault.\n   1. Find the Loopback folder.\n2. Make the item.\n",
			},
		});
		await user.click(screen.getByText("Find the Loopback folder."));
		expect(step(/Find the Loopback folder/)).toBeChecked();
		expect(step(/^Open the vault/)).not.toBeChecked();
	});

	it("leaves a step as it is when its words are selected rather than clicked", async () => {
		const user = userEvent.setup();
		show(action);
		const words = screen.getByText("Open the Loopback vault in 1Password.");
		await user.pointer([
			{ keys: "[MouseLeft>]", target: words, offset: 0, coords: { clientX: 100, clientY: 20 } },
			{ target: words, offset: 8, coords: { clientX: 160, clientY: 20 } },
			{ keys: "[/MouseLeft]", target: words, offset: 8, coords: { clientX: 160, clientY: 20 } },
		]);
		expect(document.getSelection()?.toString()).toBe("Open the");
		expect(step(/Open the Loopback vault/)).not.toBeChecked();
	});

	it("selects a word of a step with a double click, leaving the step as it was", async () => {
		const user = userEvent.setup();
		show(action);
		const words = screen.getByText("Open the Loopback vault in 1Password.");
		await user.pointer({ keys: "[MouseLeft][MouseLeft]", target: words, offset: 10 });
		expect(document.getSelection()?.toString()).toBe("Loopback");
		expect(step(/Open the Loopback vault/)).not.toBeChecked();
	});

	it("selects a step's words with a triple click, leaving the step as it was", async () => {
		const user = userEvent.setup();
		show(action);
		const words = screen.getByText("Open the Loopback vault in 1Password.");
		await user.pointer({ keys: "[MouseLeft][MouseLeft][MouseLeft]", target: words, offset: 10 });
		expect(document.getSelection()?.toString()).toContain("Open the Loopback vault in 1Password.");
		expect(step(/Open the Loopback vault/)).not.toBeChecked();
	});

	it("leaves a ticked step ticked when its words are double-clicked", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(step(/Open the Loopback vault/));
		const words = screen.getByText("Open the Loopback vault in 1Password.");
		await user.pointer({ keys: "[MouseLeft][MouseLeft]", target: words, offset: 10 });
		expect(document.getSelection()?.toString()).toBe("Loopback");
		expect(step(/Open the Loopback vault/)).toBeChecked();
	});

	it("ticks a step when the hand moved a little as it clicked, catching a letter on the way", async () => {
		const user = userEvent.setup();
		show(action);
		const words = screen.getByText("Open the Loopback vault in 1Password.");
		await user.pointer([
			{ keys: "[MouseLeft>]", target: words, offset: 0, coords: { clientX: 100, clientY: 20 } },
			{ target: words, offset: 1, coords: { clientX: 104, clientY: 21 } },
			{ keys: "[/MouseLeft]", target: words, offset: 1, coords: { clientX: 104, clientY: 21 } },
		]);
		expect(step(/Open the Loopback vault/)).toBeChecked();
		expect(document.getSelection()?.toString()).toBe("");
	});

	it("names each step's box by its own words, not by the command or message under it", () => {
		show(action);
		expect(screen.getAllByRole("checkbox").map((box) => box.getAttribute("aria-label"))).toEqual([
			"Open the Loopback vault in 1Password.",
			"Make the item from the Loopback folder:",
			"Tell Sam it's there:",
		]);
	});

	it("unticks a step ticked by mistake", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(step(/Tell Sam/));
		await user.click(step(/Tell Sam/));
		expect(step(/Tell Sam/)).not.toBeChecked();
		expect(screen.getByText("0 of 3 steps ticked")).toBeVisible();
	});

	it("starts the ticks afresh on the agent's new steps", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(step(/Open the Loopback vault/));
		cleanup();
		show(otherWay);
		expect(step(/Send Priya this message/)).not.toBeChecked();
		expect(screen.getByText("0 of 2 steps ticked")).toBeVisible();
	});

	it("counts one step as one step", async () => {
		const user = userEvent.setup();
		show({ ...action, id: "a-one", prompt: { ...action.prompt, steps: "1. Open the vault." } });
		expect(screen.getByText("0 of 1 step ticked")).toBeVisible();
		await user.click(step(/Open the vault/));
		expect(screen.getByText("1 of 1 step ticked")).toBeVisible();
	});

	it("copies a command", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(within(codeBlock()).getByRole("button", { name: /Copy/ }));
		expect(await clipboard()).toBe("op item create --vault Loopback");
		expect(within(codeBlock()).getByRole("button", { name: /Copied/ })).toBeVisible();
	});

	it("copies a message the agent wrote to pass on", async () => {
		const user = userEvent.setup();
		show(action);
		const message = screen.getByRole("figure", { name: "Message" });
		await user.click(within(message).getByRole("button", { name: /Copy/ }));
		expect(await clipboard()).toBe(
			"The Stripe test key is in the Loopback vault, under Stripe test.",
		);
	});

	it("copies nothing, and breaks nothing, where the browser has no clipboard", async () => {
		const user = userEvent.setup();
		// Outside a secure context, as a self-hosted inbox on plain http is, the browser has none.
		Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
		const errors: Array<unknown> = [];
		const caught = (event: ErrorEvent) => errors.push(event.error);
		window.addEventListener("error", caught);
		const quiet = vi.spyOn(console, "error").mockImplementation(() => {});

		try {
			show(action);
			await user.click(within(codeBlock()).getByRole("button", { name: /Copy/ }));
			expect(errors).toEqual([]);
			expect(within(codeBlock()).getByRole("button", { name: "Copy" })).toBeVisible();
		} finally {
			window.removeEventListener("error", caught);
			quiet.mockRestore();
		}
	});
});

describe("the dock", () => {
	it("marks it done with a note", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(step(/Open the Loopback vault/));
		await user.type(comment(), "item Stripe test");
		await user.click(screen.getByRole("button", { name: /^Done/ }));
		expect(sent[0]?.reply).toEqual({ outcome: "done", version: 1, note: "item Stripe test" });
		expect(sent).toHaveLength(1);
	});

	it("marks it done with ⌘↵, with no note where nothing is written", async () => {
		const user = userEvent.setup();
		show(action);
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent[0]?.reply).toEqual({ outcome: "done", version: 1 });
	});

	it("asks why when they can't, and sends the reason", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(screen.getByRole("button", { name: "Can't do this" }));
		const why = screen.getByRole("textbox", { name: "Can't do this" });
		expect(why).toHaveFocus();
		expect(screen.queryByRole("button", { name: /^Done/ })).toBeNull();
		expect(screen.getByRole("button", { name: /^Send/ })).toBeDisabled();
		await user.type(why, "no access to that vault");
		await user.click(screen.getByRole("button", { name: /^Send/ }));
		expect(sent[0]?.reply).toEqual({
			outcome: "cant_do",
			version: 1,
			reason: "no access to that vault",
		});
	});

	it("goes back to Done with Cancel, keeping what was written", async () => {
		const user = userEvent.setup();
		show(action);
		await user.type(comment(), "no access to that vault");
		await user.click(screen.getByRole("button", { name: "Can't do this" }));
		expect(screen.getByRole("textbox", { name: "Can't do this" })).toHaveValue(
			"no access to that vault",
		);
		await user.click(screen.getByRole("button", { name: "Cancel" }));
		expect(comment()).toHaveValue("no access to that vault");
		expect(screen.getByRole("button", { name: /^Done/ })).toBeEnabled();
		expect(sent).toHaveLength(0);
	});

	it("asks back with the comment's words", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(screen.getByRole("button", { name: "Ask back" }));
		expect(comment()).toHaveFocus();
		expect(sent).toHaveLength(0);
		await user.type(comment(), "Which vault, the team's or mine?");
		await user.click(screen.getByRole("button", { name: "Ask back" }));
		expect(sent[0]?.reply).toEqual({
			outcome: "follow_up",
			question: "Which vault, the team's or mine?",
		});
	});

	it("dismisses it", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(screen.getByRole("button", { name: "Dismiss" }));
		expect(sent[0]?.reply).toEqual({ outcome: "dismissed" });
	});

	it("warns before a reply that looks like a secret goes", async () => {
		const user = userEvent.setup();
		show(action);
		expect(screen.queryByRole("status")).toBeNull();
		await user.type(comment(), "sk_live_51Hx2bEwqKp3Zt9Ls0aBcDeFgH");
		expect(screen.getByRole("status")).toBeVisible(); // the board's warning
		expect(screen.getByRole("status")).toHaveTextContent(
			"That looks like a secret. Replies are stored, so it's safer left out.",
		);
	});

	it("warns in BU8-0's amber, falling back to no orange", async () => {
		const user = userEvent.setup();
		show(action);
		await user.type(comment(), "sk_live_51Hx2bEwqKp3Zt9Ls0aBcDeFgH");
		const warning = screen.getByRole("status");

		const classes = [warning, ...warning.querySelectorAll("*")]
			.map((element) => element.getAttribute("class") ?? "")
			.join(" ");

		expect(classes).toContain("border-(--loopback-caution-edge,#f2b65a40)");
		expect(classes).toContain("bg-(--loopback-caution,#f2b65a14)");
		expect(classes).toContain("text-(--loopback-caution-mark,#f2b65a)");
		expect(classes).toContain("text-(--loopback-caution-text,#f7d8a0)");
		// Kumo's warning colours are orange, which means only that an agent is waiting.
		expect(classes).not.toMatch(/brand|waiting|orange|kumo-warning/);
	});

	it("takes the secret out of the reply with Remove it, keeping the rest", async () => {
		const user = userEvent.setup();
		show(action);
		await user.type(comment(), "It's in. The secret is whsec_8f3KqP2LmZx9Tn4");
		await user.click(within(screen.getByRole("status")).getByRole("button", { name: "Remove it" }));
		expect(comment()).toHaveValue("It's in. The secret is");
		expect(screen.queryByRole("status")).toBeNull();
	});

	it("warns of pasted credentials in a URL, and Remove it takes them out in one press, keeping its scheme and @", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(comment());
		await user.paste("Connect to postgres://admin:hunter2-s3cret@db.internal:5432/app now");
		expect(screen.getByRole("status")).toHaveTextContent(
			"That looks like a secret. Replies are stored, so it's safer left out.",
		);
		await user.click(within(screen.getByRole("status")).getByRole("button", { name: "Remove it" }));
		expect(comment()).toHaveValue("Connect to postgres://@db.internal:5432/app now");
		expect(screen.queryByRole("status")).toBeNull();
	});

	it("takes a pasted webhook's whole link out with Remove it in one press, what rides on it too", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(comment());
		await user.paste(
			"Post to https://hooks.slack.com/services/T000/B000/XXXXXXXX?q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8Gu4Na7Wb now",
		);
		await user.click(within(screen.getByRole("status")).getByRole("button", { name: "Remove it" }));
		expect(comment()).toHaveValue("Post to now");
		expect(screen.queryByRole("status")).toBeNull();
	});

	it("keeps a markdown link's ) and the full stop after a pasted webhook when Remove it takes the webhook", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(comment());
		await user.paste("See [the hook](https://hooks.slack.com/services/T000/B000/XXXXXXXX).");
		await user.click(within(screen.getByRole("status")).getByRole("button", { name: "Remove it" }));
		expect(comment()).toHaveValue("See [the hook]().");
		expect(screen.queryByRole("status")).toBeNull();
	});

	it("keeps a key's name and its = when Remove it takes the key given to it", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(comment());
		await user.paste("Set STRIPE_KEY=q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8 then");
		await user.click(within(screen.getByRole("status")).getByRole("button", { name: "Remove it" }));
		expect(comment()).toHaveValue("Set STRIPE_KEY= then");
		expect(screen.queryByRole("status")).toBeNull();
	});

	it("takes pasted credentials glued after a key out with the key, in one press of Remove it", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(comment());
		await user.paste(
			"Pull from q8Zr2Lw9Xv4Bn7Tk1Hs6Pd3Mf0Jc5Ye8https://ci:t0ken@git.internal/org/repo now",
		);
		await user.click(within(screen.getByRole("status")).getByRole("button", { name: "Remove it" }));
		expect(comment()).toHaveValue("Pull from https://@git.internal/org/repo now");
		expect(screen.queryByRole("status")).toBeNull();
	});

	it.each([
		"ghp_16C7e42F292c6912E7710c838347Ae178B4a",
		"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFkYSJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
		"AKIAIOSFODNN7EXAMPLE",
	])("warns of the pasted key %s, known by its shape", async (key) => {
		const user = userEvent.setup();
		show(action);
		await user.click(comment());
		await user.paste(`The key is ${key} for now`);
		expect(screen.getByRole("status")).toBeVisible();
	});

	it.each([
		"The password: ask Priya",
		"Tokens: 1500 used",
		"const token = getToken();",
		"Use the basic ReactComponent here",
	])("doesn't warn of %s, words that only name a secret", async (words) => {
		const user = userEvent.setup();
		show(action);
		await user.type(comment(), words);
		expect(comment()).toHaveValue(words);
		expect(screen.queryByRole("status")).toBeNull();
	});

	it("warns of a secret in the reason too", async () => {
		const user = userEvent.setup();
		show(action);
		await user.click(screen.getByRole("button", { name: "Can't do this" }));
		await user.type(screen.getByRole("textbox", { name: "Can't do this" }), "AKIAIOSFODNN7EXAMPLE");
		expect(screen.getByRole("status")).toBeVisible();
	});
});

describe("another way, after can't", () => {
	it("shows the other way with the Changed line, and the can't and the agent's answer in the thread, in order", () => {
		show(otherWay);
		expect(screen.getByText(/^Changed .* ago\.$/)).toBeVisible();
		const turns = [...document.querySelectorAll("[data-turn]")].map((turn) => turn.textContent);
		expect(turns).toEqual([
			expect.stringMatching(
				/^You couldn't do this .*I don't have access to that vault\. Priya does\.$/,
			),
			expect.stringMatching(
				/You don't have the vault, so this now goes through Priya, who does\.$/,
			),
		]);
		// Said once, in the thread: never quoted over the steps.
		expect(screen.queryByText(/You said:/)).toBeNull();
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
			"Ask Priya to add the Stripe test key",
		);
	});

	it.each(["awaiting_human", "awaiting_agent"] as const)(
		"draws the steps after the latest reply while it is %s",
		(status) => {
			show({ ...otherWay, status });
			const turn = [...document.querySelectorAll("[data-turn]")].at(-1);
			const step = screen.getAllByRole("listitem").at(-1);

			expect(
				turn === undefined || step === undefined
					? 0
					: turn.compareDocumentPosition(step) & Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy();
		},
	);

	it("answers the new version", async () => {
		const user = userEvent.setup();
		show(otherWay);
		await user.click(screen.getByRole("button", { name: /^Done/ }));
		expect(sent[0]?.reply).toEqual({ outcome: "done", version: 2 });
	});

	it("opens the other way with Done once the can't is sent and the agent has answered", async () => {
		const user = userEvent.setup();
		const { rerender } = show(action);
		await user.click(screen.getByRole("button", { name: "Can't do this" }));
		await user.type(screen.getByRole("textbox", { name: "Can't do this" }), "No access to it");
		await user.click(screen.getByRole("button", { name: /^Send/ }));
		expect(sent[0]?.reply.outcome).toBe("cant_do");
		rerender(shown(otherWay));
		expect(screen.getByRole("button", { name: /^Done/ })).toBeEnabled();
		expect(screen.getByRole("button", { name: "Can't do this" })).toBeEnabled();
		expect(screen.queryByRole("textbox", { name: "Can't do this" })).toBeNull();
	});

	it("opens a new version with Done, though the dock was asking why on the last", async () => {
		const user = userEvent.setup();
		const { rerender } = show(action);
		await user.click(screen.getByRole("button", { name: "Can't do this" }));
		rerender(shown(otherWay));
		expect(screen.getByRole("button", { name: /^Done/ })).toBeEnabled();
		expect(screen.queryByRole("textbox", { name: "Can't do this" })).toBeNull();
	});
});

describe("once it isn't the person's move", () => {
	it("shows the steps and the thread with no dock while the agent answers", () => {
		show({
			...action,
			status: "awaiting_agent",
			thread: [
				{
					author: "human",
					reply: { outcome: "follow_up", question: "Which vault?" },
					at: minutesAgo(1),
				},
			],
		});
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
			"Add the Stripe test key to the Loopback vault",
		);
		expect(screen.getByText("op item create --vault Loopback")).toBeVisible();
		expect(screen.getByText("Which vault?")).toBeVisible();
		expect(screen.queryByRole("button", { name: /^Done/ })).toBeNull();
	});

	it("shows what the person said when it closed", () => {
		show({
			...action,
			status: "closed",
			closedAt: minutesAgo(1),
			thread: [
				{
					author: "human",
					reply: { outcome: "done", version: 1, note: "item Stripe test" },
					at: minutesAgo(1),
				},
			],
		});
		expect(screen.getByText(/^You marked this done at \d\d:\d\d$/)).toBeVisible();
		expect(screen.getByText("item Stripe test")).toBeVisible();
		expect(screen.queryByRole("checkbox")).toBeNull();
		expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
	});
});
