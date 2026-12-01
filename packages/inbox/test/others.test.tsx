import type { Ask, Audience, AskRef, InboxState, QuestionAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { Effect, SubscriptionRef } from "effect";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAttention } from "../src/attention.ts";
import { useInbox } from "../src/context.tsx";
import { focusOf } from "../src/hooks.ts";
import { Inbox } from "../src/index.ts";
import { Host, READER, stamped } from "./host.tsx";

/** Shared with the whole workspace, to see and ask back only. */
const SEE_ONLY: Audience = { workspace: true, groups: [], canDecide: false };

/** Shared with the whole workspace, and anyone it is shared with may answer. */
const ANSWERABLE: Audience = { workspace: true, groups: [], canDecide: true };

/** Bea's question in her own store, shared as `audience` says, as the server stamps it for READER. */
const beas = (id: string, text: string, audience: Audience): QuestionAsk => ({
	id,
	kind: "question",
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	owner: "bea",
	...stamped("bea", audience, READER.actor.id),
	thread: [],
	createdAt: "2026-11-22T10:00:00.000Z",
	updatedAt: "2026-11-22T10:00:00.000Z",
	prompt: { questions: [{ question: text, options: [{ label: "Yes" }, { label: "No" }] }] },
});

/** The reader's own question: they own it, so they may answer it. */
const mine = (id: string, text: string): QuestionAsk => ({
	...beas(id, text, ANSWERABLE),
	owner: READER.actor.id,
	...stamped(READER.actor.id),
});

const live = (...open: Array<Ask>): InboxState => ({
	status: "live",
	open,
	recent: [],
	heard: new Map(),
	paused: new Map(),
});

/** Notifications as a browser makes them, kept so a test can read them. */
class Shown {
	static made: Array<Shown> = [];
	static permission: NotificationPermission = "granted";
	readonly options: NotificationOptions;
	constructor(_title: string, options: NotificationOptions) {
		this.options = options;
		Shown.made.push(this);
	}
	addEventListener() {}
	close() {}
}

beforeEach(() => {
	Shown.made = [];
	vi.stubGlobal("Notification", Shown);
	// Loopback has no such ask for this reader: the owner has stopped sharing it.
	vi.stubGlobal("fetch", async () =>
		Response.json({ code: "ask.not_found", message: "No such ask." }, { status: 404 }),
	);
	// The person is looking elsewhere: a new ask that needs them would raise a notification.
	vi.spyOn(document, "hasFocus").mockReturnValue(false);
	// Team agents picked, as the person last left it: Bea's shares are listed there, never under
	// "My agents", which lists the reader's own agents' asks alone.
	localStorage.setItem("loopback.filter", "others");
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	localStorage.clear();
	document.title = "";
});

const feed = (state: InboxState) => Effect.runSync(SubscriptionRef.make<InboxState>(state));

/** The tab's title and notifications, as the app's header keeps them with `useAttention`. */
function Attention() {
	useAttention(useInbox(), true, () => {});

	return null;
}

/** The inbox, with the ask the person opens kept as a host keeps it. */
function Navigated({ initial }: { readonly initial: AskRef | null }) {
	const [selected, setSelected] = useState<AskRef | null>(initial);

	return (
		<Inbox selected={selected} onSelect={setSelected} hrefFor={(ask) => `/w/acme/asks/${ask.id}`} />
	);
}

const showInbox = (inbox: SubscriptionRef.SubscriptionRef<InboxState>, opened: AskRef | null) =>
	render(
		<Host reader={READER} inbox={SubscriptionRef.changes(inbox)}>
			<div style={{ height: 600 }}>
				<Navigated initial={opened} />
				<Attention />
			</div>
		</Host>,
	);

/** A section of the list, found by its heading. */
const section = (title: string): HTMLElement => {
	const element = screen
		.getByRole("heading", { level: 2, name: new RegExp(`^${title}`) })
		.closest("section");

	if (element === null) {
		throw new Error(`No section is headed "${title}".`);
	}

	return element;
};

const hears = (inbox: SubscriptionRef.SubscriptionRef<InboxState>, state: InboxState) =>
	act(() => Effect.runSync(SubscriptionRef.set(inbox, state)));

describe("a share the reader can only see", () => {
	it("a see-only share waits on others, not on you", async () => {
		showInbox(feed(live(beas("s1", "Which region?", SEE_ONLY))), null);
		const waiting = await screen.findByRole("heading", { level: 2, name: /^Waiting on others/ });
		expect(waiting).toBeVisible();
		expect(within(section("Waiting on others")).getByText("Which region?")).toBeVisible();
		expect(screen.queryByRole("heading", { level: 2, name: /^Your turn/ })).toBeNull();
	});

	it("a see-only share neither counts nor notifies", async () => {
		const inbox = feed(live());
		showInbox(inbox, null);
		await screen.findByText("All done");
		hears(inbox, live(beas("s1", "Which region?", SEE_ONLY)));
		await within(section("Waiting on others")).findByText("Which region?");
		expect(document.title).toBe("Loopback");
		expect(Shown.made).toEqual([]);
	});

	it("a see-only share never opens by itself", () => {
		const seen = beas("s1", "Which region?", SEE_ONLY);
		const answerable = beas("s2", "Which host?", ANSWERABLE);
		const now = Date.now();
		expect(focusOf(live(seen), null, now)).toBeNull();
		expect(focusOf(live(seen, answerable), null, now)).toEqual({ id: "s2", owner: "bea" });
	});

	it("all done shows when only see-only shares remain", async () => {
		showInbox(feed(live(beas("s1", "Which region?", SEE_ONLY))), null);
		expect(await screen.findByText("All done")).toBeVisible();
		expect(screen.getByText("Nothing needs you right now.")).toBeVisible();
	});

	it("an ask the owner stops sharing leaves the list, and its open view moves on", async () => {
		const gone = beas("s1", "Which region?", SEE_ONLY);
		const kept = beas("s2", "Which host?", ANSWERABLE);
		const inbox = feed(live(gone, kept));
		showInbox(inbox, { id: "s1", owner: "bea" });
		expect(await within(section("Waiting on others")).findByText("Which region?")).toBeVisible();
		hears(inbox, live(kept));
		expect(screen.queryByRole("heading", { level: 2, name: /^Waiting on others/ })).toBeNull();
		// Looked up by its owner and id, the ask is no longer in the owner's store for this reader: the
		// view moves on to the next ask that needs them, as after a reply, and says nothing is gone.
		expect(await screen.findByRole("heading", { level: 1, name: "Which host?" })).toBeVisible();
		expect(screen.queryByText("This thread is gone")).toBeNull();
		expect(screen.queryByText("Which region?")).toBeNull();
		expect(within(section("Your turn")).getByText("Which host?")).toBeVisible();
	});

	it("an ask the owner stops sharing, with nothing else to answer, goes back to the list", async () => {
		const inbox = feed(live(beas("s1", "Which region?", SEE_ONLY)));
		showInbox(inbox, { id: "s1", owner: "bea" });
		expect(await screen.findByRole("heading", { level: 1, name: "Which region?" })).toBeVisible();
		hears(inbox, live());
		expect(await screen.findByText("All done")).toBeVisible();
		expect(screen.queryByText("This thread is gone")).toBeNull();
		expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
	});

	it("a share you can answer is your turn", async () => {
		const inbox = feed(live());
		showInbox(inbox, null);
		await screen.findByText("All done");
		hears(inbox, live(beas("s2", "Which host?", ANSWERABLE)));
		expect(await within(section("Your turn")).findByText("Which host?")).toBeVisible();
		expect(screen.queryByRole("heading", { level: 2, name: /^Waiting on others/ })).toBeNull();
		expect(document.title).toBe("(1) Loopback");
		expect(Shown.made.map((note) => note.options.body)).toEqual(["Which host?"]);
	});

	it("a see-only update waits on others too, an update being your turn only when it is yours", async () => {
		const update: Ask = {
			...beas("u1", "Deployed to staging", SEE_ONLY),
			kind: "update",
			prompt: { title: "Deployed to staging" },
		};

		showInbox(feed(live(update)), null);
		expect(
			await within(section("Waiting on others")).findByText("Deployed to staging"),
		).toBeVisible();
		expect(screen.queryByRole("heading", { level: 2, name: /^Your turn/ })).toBeNull();
		expect(document.title).toBe("Loopback");
	});

	it("the reader's own ask is their turn", async () => {
		showInbox(feed(live(mine("m1", "Ship it?"))), null);
		expect(await within(section("Your turn")).findByText("Ship it?")).toBeVisible();
	});
});
