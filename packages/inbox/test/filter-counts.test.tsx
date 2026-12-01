import type { Ask, AskRef, Audience, InboxState, QuestionAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, SubscriptionRef } from "effect";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askKey } from "../src/asks.ts";
import { useAttention } from "../src/attention.ts";
import { useInbox } from "../src/context.tsx";
import { FoldButton, Inbox } from "../src/index.ts";
import { Host, READER, stamped } from "./host.tsx";

/** Shared with the whole workspace, and anyone it is shared with may answer. */
const ANSWERABLE: Audience = { workspace: true, groups: [], canDecide: true };

/** Shared with the whole workspace, to see and ask back only. */
const SEE_ONLY: Audience = { workspace: true, groups: [], canDecide: false };

/** Bea's question in her own store, shared as `audience` says, as the server stamps it for READER. */
const beas = (id: string, text: string, audience: Audience = ANSWERABLE): QuestionAsk => ({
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

/** The reader's own question, which their agent is working on: nothing for them to do. */
const minesWorking = (id: string, text: string): QuestionAsk => ({
	...beas(id, text),
	owner: READER.actor.id,
	...stamped(READER.actor.id),
	status: "awaiting_agent",
});

/** The reader's own question, theirs to answer. */
const minesWaiting = (id: string, text: string): QuestionAsk => ({
	...beas(id, text),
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

/** Notifications as a browser makes them, kept so a test can click them. */
class Shown {
	static made: Array<Shown> = [];
	static permission: NotificationPermission = "granted";
	readonly tag: string | undefined;
	readonly listeners: Array<() => void> = [];
	constructor(_title: string, options: NotificationOptions) {
		this.tag = options.tag;
		Shown.made.push(this);
	}
	addEventListener(_type: string, listener: () => void) {
		this.listeners.push(listener);
	}
	close() {}
}

beforeEach(() => {
	Shown.made = [];
	vi.stubGlobal("Notification", Shown);
	vi.stubGlobal("fetch", async () =>
		Response.json({ code: "ask.not_found", message: "No such ask." }, { status: 404 }),
	);
	// jsdom has no window to bring forward, and says so on stderr unless the call is stood in for.
	vi.spyOn(window, "focus").mockImplementation(() => undefined);
	// The person is looking elsewhere: a new ask that needs them raises a notification.
	vi.spyOn(document, "hasFocus").mockReturnValue(false);
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	localStorage.clear();
	document.title = "";
});

const feed = (state: InboxState) => Effect.runSync(SubscriptionRef.make<InboxState>(state));

const hears = (inbox: SubscriptionRef.SubscriptionRef<InboxState>, state: InboxState) =>
	act(() => Effect.runSync(SubscriptionRef.set(inbox, state)));

/**
 * The inbox as the app hosts it: the ask open kept as a route keeps it, which a link sets, and the
 * tab's title and notifications kept with `useAttention`, whose click opens its ask there too.
 */
function Hosted({ initial }: { readonly initial: AskRef | null }) {
	const [selected, setSelected] = useState<AskRef | null>(initial);
	useAttention(useInbox(), true, setSelected);

	return (
		<Inbox
			header={<FoldButton />}
			selected={selected}
			onSelect={setSelected}
			hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
		/>
	);
}

const showInbox = (inbox: SubscriptionRef.SubscriptionRef<InboxState>, opened: AskRef | null) =>
	render(
		<Host reader={READER} inbox={SubscriptionRef.changes(inbox)}>
			<div style={{ height: 600 }}>
				<Hosted initial={opened} />
			</div>
		</Host>,
	);

const whose = () => screen.getByRole("group", { name: "Whose asks" });

const choice = (name: string) => within(whose()).getByRole("button", { name });

const threads = () => screen.getByRole("navigation", { name: "Threads" });

describe("whose asks, with something that needs the person on the side not shown", () => {
	it("counts what needs them on each side, and a notification opens Team agents for a teammate's ask", async () => {
		const inbox = feed(live(minesWorking("m1", "Ship it?")));
		showInbox(inbox, { owner: READER.actor.id, id: "m1" });
		await screen.findByRole("navigation", { name: "Threads" });

		hears(
			inbox,
			live(
				minesWorking("m1", "Ship it?"),
				beas("b1", "Which region?"),
				beas("b2", "Which bucket?", SEE_ONLY),
			),
		);

		// My agents is picked and needs nothing of the person: no count. Team agents has one that
		// does, Bea's answerable share; her see-only one waits on others, so isn't counted.
		expect(choice("My agents")).toHaveAttribute("aria-pressed", "true");
		expect(choice("Team agents 1")).toHaveAttribute("aria-pressed", "false");
		expect(within(threads()).queryByText("Which region?")).toBeNull();
		// The tab counts every ask that needs the person, whichever side the list shows.
		expect(document.title).toBe("(1) Loopback");

		const note = Shown.made.find((made) => made.tag === askKey({ owner: "bea", id: "b1" }));
		expect(note).toBeDefined();
		act(() => note?.listeners.forEach((listener) => listener()));

		expect(await within(threads()).findByText("Which region?")).toBeInTheDocument();
		expect(choice("Team agents 1")).toHaveAttribute("aria-pressed", "true");
		expect(choice("My agents")).toHaveAttribute("aria-pressed", "false");
		expect(document.title).toBe("(1) Loopback");
	});

	it("opens Team agents for a link to a teammate's ask", async () => {
		showInbox(feed(live(minesWaiting("m1", "Ship it?"), beas("b1", "Which region?"))), {
			owner: "bea",
			id: "b1",
		});

		expect(
			await within(await screen.findByRole("navigation", { name: "Threads" })).findByText(
				"Which region?",
			),
		).toBeInTheDocument();
		expect(choice("Team agents 1")).toHaveAttribute("aria-pressed", "true");
		expect(choice("My agents 1")).toHaveAttribute("aria-pressed", "false");
	});

	it("opens a teammate's ask by itself, on Team agents, once none of the person's own needs them", async () => {
		showInbox(feed(live(minesWorking("m1", "Ship it?"), beas("b1", "Which region?"))), null);

		expect(
			await within(await screen.findByRole("navigation", { name: "Threads" })).findByText(
				"Which region?",
			),
		).toBeInTheDocument();
		expect(choice("Team agents 1")).toHaveAttribute("aria-pressed", "true");
		expect(screen.queryByText("All done")).toBeNull();
	});

	it("keeps My agents, and opens the person's own ask by itself, while one of theirs needs them", async () => {
		const user = userEvent.setup();
		showInbox(feed(live(minesWaiting("m1", "Ship it?"), beas("b1", "Which region?"))), null);
		await within(await screen.findByRole("navigation", { name: "Threads" })).findByText("Ship it?");

		expect(choice("My agents 1")).toHaveAttribute("aria-pressed", "true");
		expect(choice("Team agents 1")).toHaveAttribute("aria-pressed", "false");

		// The person's own pick stands: the ask open beside the list doesn't take them back.
		await user.click(choice("Team agents 1"));
		expect(choice("Team agents 1")).toHaveAttribute("aria-pressed", "true");
		expect(within(threads()).getByText("Which region?")).toBeInTheDocument();
	});

	it("counts each side on the folded list's rail too", async () => {
		localStorage.setItem("loopback.sidebar.collapsed", "yes");
		showInbox(feed(live(minesWorking("m1", "Ship it?"), beas("b1", "Which region?"))), {
			owner: READER.actor.id,
			id: "m1",
		});
		await screen.findByRole("navigation", { name: "Threads" });

		expect(choice("My agents")).toHaveAttribute("aria-pressed", "true");
		expect(choice("Team agents 1")).toHaveTextContent("1");
	});
});
