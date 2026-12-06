import type { QuestionAsk, Whoami } from "@loopbacktools/client";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { draftKey, forgetDrafts, sweepDrafts } from "../src/drafts.ts";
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
