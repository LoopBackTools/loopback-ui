import type { Ask, Audience, Reply } from "@loopbacktools/client";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER, stamped } from "./host.tsx";
import { at, common, KINDS } from "./kinds.ts";

const LINE =
	"The agent isn't connected. It can still answer when it's back, or you can dismiss this.";

let sent: Array<{ url: string; reply: Reply }> = [];

beforeEach(() => {
	sent = [];
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (!new URL(url).pathname.endsWith("/reply")) {
			return new Response(null, { status: 404 });
		}

		sent.push({ url, reply: JSON.parse(String(init?.body)) });

		return Response.json({ ...common, status: "closed" });
	});
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

const show = (ask: Ask, onReplied = () => {}) =>
	render(
		<Host reader={READER}>
			<AskDetail ask={ask} onReplied={onReplied} />
		</Host>,
	);

describe.each(KINDS)("an %s waiting on its agent", (_name, make) => {
	it("has Dismiss, which sends dismissed", async () => {
		const user = userEvent.setup();
		show(make(true));
		await user.click(await screen.findByRole("button", { name: "Dismiss" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({ outcome: "dismissed" });
	});

	it("never says the agent isn't connected, whether or not an agent follows it", async () => {
		const { unmount } = show(make(false));
		expect(await screen.findByRole("button", { name: "Dismiss" })).toBeVisible();
		expect(screen.queryByText(LINE)).toBeNull();
		expect(screen.queryByText(/isn't connected/)).toBeNull();
		unmount();

		show(make(true));
		expect(await screen.findByRole("button", { name: "Dismiss" })).toBeVisible();
		expect(screen.queryByText(LINE)).toBeNull();
	});

	it("shows no Dismiss to someone who can't dismiss it", async () => {
		const audience: Audience = { workspace: true, groups: [], canDecide: true };
		const mine = make(false);
		const hook = mine.kind === "review" && mine.plan === true;

		const shared: Ask = {
			...mine,
			...stamped("person-2", audience, "person-1", hook),
			owner: "person-2",
		};

		expect(shared.permissions?.dismiss).toBe(false);
		show(shared);
		await screen.findByRole("article");

		expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
		expect(screen.queryByText(LINE)).toBeNull();
	});
});

const BODY_LINE = "The agent has your question and will answer here.";

const asked = (waiting: boolean): Ask => ({
	...common,
	id: "k",
	kind: "question",
	waiting,
	...stamped("person-1"),
	prompt: { questions: [{ question: "Which region?" }] },
	thread: [{ author: "human", reply: { outcome: "follow_up", question: "Who calls it?" }, at }],
});

describe("the body's line for a question asked back", () => {
	it.each([true, false])("shows as it always did, with waiting %s", async (waiting) => {
		show(asked(waiting));
		expect(await screen.findByText(BODY_LINE)).toBeVisible();
		expect(screen.queryByText(LINE)).toBeNull();
	});

	it("shows to someone who can't dismiss it too", async () => {
		const audience: Audience = { workspace: true, groups: [], canDecide: true };
		show({ ...asked(false), ...stamped("person-2", audience, "person-1"), owner: "person-2" });
		expect(await screen.findByText(BODY_LINE)).toBeVisible();
		expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
	});
});
