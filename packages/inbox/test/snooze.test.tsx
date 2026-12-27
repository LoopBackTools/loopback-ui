import type { Actor, AskRef, InboxState, QuestionAsk } from "@loopbacktools/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, SubscriptionRef } from "effect";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAttention } from "../src/attention.ts";
import { useInbox } from "../src/context.tsx";
import { isJsonObject } from "../src/guards.ts";
import type { Json } from "../src/json.ts";
import { Inbox } from "../src/index.ts";
import { snoozeChoices } from "../src/time.ts";
import { Host, stamped, untilItCounts } from "./host.tsx";

const ME: Actor = { id: "person-zane", name: "Zane Brooks" };

const HOST_QUESTION = "Which Postgres host should billing-api use in production?";

/** The boards' own day: a Wednesday afternoon, 18 November 2026, where E8Q-0 has "In an hour" at 15:12. */
const WEDNESDAY = new Date(2026, 10, 18, 14, 12);

/** Thursday morning at 09:00, when "Tomorrow morning" wakes an ask snoozed on WEDNESDAY. */
const THURSDAY_MORNING = new Date(2026, 10, 19, 9, 0);

/**
 * E8Q-0's ask, asked two minutes before `now`: one question, its agent blocked on it creating the
 * production database.
 */
const postgres = (now: Date, extra: Partial<QuestionAsk> = {}): QuestionAsk => {
	const asked = new Date(now.getTime() - 2 * 60_000).toISOString();

	return {
		id: "q1",
		kind: "question",
		status: "awaiting_human",
		version: 1,
		waiting: true,
		blocking: "creating the production database",
		project: "billing-api",
		client: "claude-code 2.0.31",
		owner: ME.id,
		...stamped(ME.id),
		createdAt: asked,
		updatedAt: asked,
		thread: [],
		prompt: {
			questions: [
				{
					question: HOST_QUESTION,
					options: [
						{ label: "Neon, on the Scale plan" },
						{ label: "Supabase, on Pro" },
						{ label: "Crunchy Bridge" },
					],
					recommended: "Neon, on the Scale plan",
				},
			],
			context: "Staging runs on Neon's free tier.",
		},
		...extra,
	};
};

const DEAD_LETTERS = "Keep dead letters for 30 days, or for good?";

/** Another ask that needs the person, asked a minute after `postgres`'s: under it in "Needs you". */
const deadLetters = (now: Date): QuestionAsk => {
	const asked = new Date(now.getTime() - 60_000).toISOString();
	const { blocking: _, ...first } = postgres(now);

	return {
		...first,
		id: "q2",
		project: "queue",
		createdAt: asked,
		updatedAt: asked,
		prompt: {
			questions: [
				{
					question: DEAD_LETTERS,
					options: [{ label: "30 days" }, { label: "For good" }],
				},
			],
		},
	};
};

/** What the person sent that changes something, with its body: every request but a read. */
let sent: Array<{ url: string; method: string; body: unknown }> = [];

/** How Loopback answers each request but `whoami`, by its method and path, given its body. */
let answers = new Map<string, (body: Json | undefined) => Response | Promise<Response>>();

const notFound = () =>
	Response.json({ code: "ask.not_found", message: "No such ask." }, { status: 404 });

/** What the client sends with a request, as far as a test reads it: its body is JSON text, or none. */
interface Sent {
	readonly method?: string;
	readonly body?: string;
}

const stubFetch = () =>
	vi.stubGlobal("fetch", async (url: string, init?: Sent) => {
		const method = init?.method ?? "GET";
		const path = new URL(url).pathname.replace(/^\/api\/v1/, "");

		if (path === "/whoami") {
			return Response.json({ space: "acme", actor: ME, credential: "person" });
		}

		const body: Json | undefined = init?.body === undefined ? undefined : JSON.parse(init.body);

		if (method !== "GET") {
			sent.push({ url, method, body });
		}

		return await (answers.get(`${method} ${path}`) ?? notFound)(body);
	});

/** Notifications as a browser makes them, kept so a test can read them. */
class Shown {
	static made: Array<Shown> = [];
	static permission: NotificationPermission = "granted";
	readonly title: string;
	readonly options: NotificationOptions;
	constructor(title: string, options: NotificationOptions) {
		this.title = title;
		this.options = options;
		Shown.made.push(this);
	}
	addEventListener() {}
	close() {}
}

/** The notifications raised, by what each says. */
const notifications = () => Shown.made.map((note) => note.options.body);

/** A screen too narrow for the list and an ask side by side, as a phone's is. */
const phone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

beforeEach(() => {
	sent = [];
	moved = [];
	answers = new Map();
	Shown.made = [];
	stubFetch();
	vi.stubGlobal("Notification", Shown);
	// The person is looking elsewhere: a new ask that needs them would raise a notification.
	vi.spyOn(document, "hasFocus").mockReturnValue(false);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	localStorage.clear();
	document.title = "";
});

/** An inbox the test moves on, as the feed would. */
const feed = (state: InboxState) => Effect.runSync(SubscriptionRef.make<InboxState>(state));

const live = (...open: Array<QuestionAsk>): InboxState => ({
	status: "live",
	open,
	recent: [],
	heard: new Map(),
	paused: new Map(),
});

/** The tab's title and notifications, as the app's header keeps them with `useAttention`. */
function Attention() {
	useAttention(useInbox(), true, () => {});

	return null;
}

/** Where the inbox moved the host to, in order: an ask, or `null` for the inbox's home. */
let moved: Array<AskRef | null> = [];

/** The inbox, with the ask the person opens kept as a host keeps it, each move kept in `moved`. */
function Navigated({ initial }: { readonly initial: string | null }) {
	const [selected, setSelected] = useState<AskRef | null>(
		initial === null ? null : { id: initial, owner: ME.id },
	);

	return (
		<Inbox
			selected={selected}
			onSelect={(ask) => {
				moved.push(ask);
				setSelected(ask);
			}}
			hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
		/>
	);
}

const showInbox = (inbox: SubscriptionRef.SubscriptionRef<InboxState>, opened: string | null) =>
	render(
		<Host inbox={SubscriptionRef.changes(inbox)}>
			<div style={{ height: 600 }}>
				<Navigated initial={opened} />
				<Attention />
			</div>
		</Host>,
	);

/** A section of the list, found by its heading. */
const section = (title: string): HTMLElement => {
	const found = screen.getByRole("heading", { level: 2, name: new RegExp(`^${title}`) });
	const element = found.closest("section");

	if (element === null) {
		throw new Error(`No section is headed "${title}".`);
	}

	return element;
};

/** The row an ask is listed in, found by its headline. */
const row = (name: string): HTMLElement => {
	const link = within(screen.getByRole("navigation", { name: "Threads" }))
		.getByText(name)
		.closest("a");

	if (link === null) {
		throw new Error(`No row is named "${name}".`);
	}

	return link;
};

/** Loopback's answer to a snooze: the ask as it was, snoozed until the time asked. */
const snoozing = (ask: QuestionAsk) => (body: Json | undefined) =>
	Response.json({ ...ask, snoozedUntil: isJsonObject(body) ? body["until"] : undefined });

/** The feed hears an ask as a move left it, as Loopback tells every page the person has open. */
const hears = (inbox: SubscriptionRef.SubscriptionRef<InboxState>, ...open: Array<QuestionAsk>) =>
	act(() => Effect.runSync(SubscriptionRef.set(inbox, live(...open))));

describe("the snooze menu", () => {
	it("offers the board's times, and none of this evening once it's past", () => {
		const afternoon = new Date(2026, 10, 18, 14, 30);
		expect(snoozeChoices(afternoon).map((c) => c.label)).toEqual([
			"In an hour",
			"This evening",
			"Tomorrow morning",
			"Next week",
		]);
		expect(snoozeChoices(afternoon).map((c) => c.until)).toEqual([
			new Date(2026, 10, 18, 15, 30),
			new Date(2026, 10, 18, 18, 0),
			new Date(2026, 10, 19, 9, 0),
			new Date(2026, 10, 23, 9, 0),
		]);
		expect(snoozeChoices(new Date(2026, 10, 18, 19, 0)).map((c) => c.label)).not.toContain(
			"This evening",
		);
		// On a Sunday, tomorrow morning is next week's Monday morning: offered once, as tomorrow.
		expect(snoozeChoices(new Date(2026, 10, 22, 14, 30)).map((c) => c.label)).toEqual([
			"In an hour",
			"This evening",
			"Tomorrow morning",
		]);
		expect(snoozeChoices(new Date(2026, 10, 23, 8, 0)).at(-1)?.until).toEqual(
			new Date(2026, 10, 30, 9, 0),
		); // a Monday
	});

	it("snoozes until tomorrow morning, and the ask then says until when", async () => {
		vi.setSystemTime(WEDNESDAY);
		const user = userEvent.setup();
		const ask = postgres(WEDNESDAY);
		answers.set("POST /asks/q1/snooze", snoozing(ask));
		const inbox = feed(live(ask));
		showInbox(inbox, "q1");
		await user.click(await screen.findByRole("button", { name: "Snooze" }));
		expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
			"In an hour 15:12",
			"This evening 18:00",
			"Tomorrow morning Thu 09:00",
			"Next week Mon 09:00",
			"Pick a date and time",
		]);
		await user.click(screen.getByRole("menuitem", { name: /^Tomorrow morning/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]).toMatchObject({
			url: expect.stringMatching(/\/asks\/q1\/snooze\?owner=person-zane$/),
			method: "POST",
			body: { until: THURSDAY_MORNING.toISOString() },
		});
		// Back at the inbox's home; opened again from Snoozed, the ask says until when.
		await waitFor(() => expect(moved).toEqual([null]));
		hears(inbox, { ...ask, snoozedUntil: THURSDAY_MORNING.toISOString() });
		await user.click(within(section("Snoozed")).getByText(HOST_QUESTION));
		expect(await screen.findByRole("button", { name: "Until Thu 09:00" })).toBeVisible();
	});

	it("says the agent keeps waiting", async () => {
		vi.setSystemTime(WEDNESDAY);
		const user = userEvent.setup();
		showInbox(feed(live(postgres(WEDNESDAY))), "q1");
		await user.click(await screen.findByRole("button", { name: "Snooze" }));
		expect(await screen.findByText("Claude Code keeps waiting while it's snoozed.")).toBeVisible();
	});

	it("says nothing of waiting where no agent waits", async () => {
		vi.setSystemTime(WEDNESDAY);
		const user = userEvent.setup();
		showInbox(feed(live(postgres(WEDNESDAY, { waiting: false }))), "q1");
		await user.click(await screen.findByRole("button", { name: "Snooze" }));
		expect(await screen.findByRole("menuitem", { name: /^Tomorrow morning/ })).toBeVisible();
		expect(screen.queryByText(/keeps waiting/)).toBeNull();
	});

	it("wakes a snoozed ask from the menu's first item", async () => {
		vi.setSystemTime(WEDNESDAY);
		const user = userEvent.setup();
		const ask = postgres(WEDNESDAY);
		const snoozed = { ...ask, snoozedUntil: THURSDAY_MORNING.toISOString() };
		answers.set("DELETE /asks/q1/snooze", () => Response.json(ask));
		const inbox = feed(live(snoozed));
		showInbox(inbox, "q1");
		await user.click(await screen.findByRole("button", { name: "Until Thu 09:00" }));
		const items = await screen.findAllByRole("menuitem");
		expect(items[0]).toHaveTextContent("Unsnooze");
		await user.click(items[0]!);
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]).toMatchObject({
			url: expect.stringMatching(/\/asks\/q1\/snooze\?owner=person-zane$/),
			method: "DELETE",
		});
		hears(inbox, ask);
		expect(await screen.findByRole("button", { name: "Snooze" })).toBeVisible();
		// Woken, it stays on screen: only a snooze goes back to the inbox's home.
		expect(moved).toEqual([]);
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(HOST_QUESTION);
	});

	it("snoozes until a date and time picked, and refuses one already past", async () => {
		vi.setSystemTime(WEDNESDAY);
		const user = userEvent.setup();
		const ask = postgres(WEDNESDAY);
		answers.set("POST /asks/q1/snooze", snoozing(ask));
		const inbox = feed(live(ask));
		showInbox(inbox, "q1");
		await user.click(await screen.findByRole("button", { name: "Snooze" }));
		await user.click(await screen.findByRole("menuitem", { name: "Pick a date and time" }));
		const picker = await screen.findByRole("dialog", { name: "Pick a date and time" });
		// Today, at 13:00, which went by an hour ago.
		await user.click(
			within(picker).getByRole("button", { name: /^Today, Wednesday, November 18th/ }),
		);
		fireEvent.change(within(picker).getByLabelText("Time"), { target: { value: "13:00" } });
		const snooze = within(picker).getByRole("button", { name: "Snooze" });
		expect(snooze).toBeDisabled();
		// A day gone by can't be picked at all.
		expect(within(picker).getByRole("button", { name: /^Tuesday, November 17th/ })).toBeDisabled();
		expect(sent).toEqual([]);
		fireEvent.change(within(picker).getByLabelText("Time"), { target: { value: "16:30" } });
		expect(snooze).toBeEnabled();
		await user.click(snooze);
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.body).toEqual({ until: new Date(2026, 10, 18, 16, 30).toISOString() });
		// Back at the inbox's home, the picker gone with the ask.
		await waitFor(() => expect(moved).toEqual([null]));
		expect(screen.queryByRole("dialog", { name: "Pick a date and time" })).toBeNull();
		expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
		hears(inbox, { ...ask, snoozedUntil: new Date(2026, 10, 18, 16, 30).toISOString() });
		await user.click(within(section("Snoozed")).getByText(HOST_QUESTION));
		expect(await screen.findByRole("button", { name: "Until 16:30" })).toBeVisible();
	});

	it("opens as a bottom sheet on a phone", async () => {
		vi.setSystemTime(WEDNESDAY);
		phone();
		const user = userEvent.setup();
		const ask = postgres(WEDNESDAY);
		answers.set("POST /asks/q1/snooze", snoozing(ask));
		const inbox = feed(live(ask));
		showInbox(inbox, "q1");
		await user.click(await screen.findByRole("button", { name: "Snooze" }));
		const sheet = screen.getByRole("dialog", { name: "Snooze until" });
		expect(sheet).toBeVisible();
		// The same items as the desktop's menu.
		expect(
			within(sheet)
				.getAllByRole("button")
				.map((item) => item.textContent),
		).toEqual([
			"In an hour 15:12",
			"This evening 18:00",
			"Tomorrow morning Thu 09:00",
			"Next week Mon 09:00",
			"Pick a date and time",
		]);
		expect(within(sheet).getByText("Claude Code keeps waiting while it's snoozed.")).toBeVisible();
		await user.click(within(sheet).getByRole("button", { name: /^Tomorrow morning/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.body).toEqual({ until: THURSDAY_MORNING.toISOString() });
		// Back at the list, the phone's home: the sheet, the ask and its bar are gone.
		await waitFor(() => expect(moved).toEqual([null]));
		expect(screen.getByRole("main")).toHaveClass("hidden");
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
		expect(screen.queryByRole("button", { name: "Inbox" })).toBeNull();
		hears(inbox, { ...ask, snoozedUntil: THURSDAY_MORNING.toISOString() });
		await user.click(within(section("Snoozed")).getByText(HOST_QUESTION));
		expect(await screen.findByRole("button", { name: /Until Thu 09:00/ })).toBeVisible();
	});
});

/** Loopback's refusal of a snooze, as it refuses one of an ask already closed. */
const refused = () =>
	Response.json(
		{ code: "ask.closed", message: "Only an open ask can be snoozed." },
		{ status: 409 },
	);

describe("after a snooze", () => {
	it("goes back to the inbox's home on a wide screen, which opens what needs the person by itself", async () => {
		vi.setSystemTime(WEDNESDAY);
		const user = userEvent.setup();
		const ask = postgres(WEDNESDAY);
		const other = deadLetters(WEDNESDAY);
		answers.set("POST /asks/q1/snooze", snoozing(ask));
		const inbox = feed(live(ask, other));
		showInbox(inbox, "q1");
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(HOST_QUESTION);
		await user.click(screen.getByRole("button", { name: "Snooze" }));
		await user.click(await screen.findByRole("menuitem", { name: /^Tomorrow morning/ }));
		// Home, through the host, as Back to the inbox goes: never on to the next ask by name.
		await waitFor(() => expect(moved).toEqual([null]));
		// Before the feed hears of the snooze, the home already leaves the ask out of what it opens.
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(DEAD_LETTERS);
		hears(inbox, { ...ask, snoozedUntil: THURSDAY_MORNING.toISOString() }, other);
		expect(within(section("Snoozed")).getByText(HOST_QUESTION)).toBeVisible();
		expect(within(section("Needs you")).queryByText(HOST_QUESTION)).toBeNull();
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(DEAD_LETTERS);
		expect(moved).toEqual([null]);
	});

	it("lets go of the ask that opened by itself, and says All done with nothing left", async () => {
		vi.setSystemTime(WEDNESDAY);
		const user = userEvent.setup();
		const ask = postgres(WEDNESDAY);
		answers.set("POST /asks/q1/snooze", snoozing(ask));
		const inbox = feed(live(ask));
		// The home itself: nothing picked, and the ask opened by itself.
		showInbox(inbox, null);
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(HOST_QUESTION);
		await user.click(screen.getByRole("button", { name: "Snooze" }));
		await user.click(await screen.findByRole("menuitem", { name: /^Next week/ }));
		await waitFor(() => expect(screen.queryByRole("heading", { level: 1 })).toBeNull());
		expect(screen.getByText("All done")).toBeVisible();
		expect(moved).toEqual([null]);
		hears(inbox, { ...ask, snoozedUntil: new Date(2026, 10, 23, 9, 0).toISOString() });
		expect(within(section("Snoozed")).getByText(HOST_QUESTION)).toBeVisible();
		expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
		expect(screen.getByText("All done")).toBeVisible();
	});

	it("goes back to the list on a phone from the sheet's date and time", async () => {
		vi.setSystemTime(WEDNESDAY);
		phone();
		const user = userEvent.setup();
		const ask = postgres(WEDNESDAY);
		answers.set("POST /asks/q1/snooze", snoozing(ask));
		const inbox = feed(live(ask, deadLetters(WEDNESDAY)));
		showInbox(inbox, "q1");
		await user.click(await screen.findByRole("button", { name: "Snooze" }));
		await user.click(
			within(screen.getByRole("dialog", { name: "Snooze until" })).getByRole("button", {
				name: "Pick a date and time",
			}),
		);
		const picker = screen.getByRole("dialog", { name: "Pick a date and time" });
		fireEvent.change(within(picker).getByLabelText("Time"), { target: { value: "16:30" } });
		await user.click(within(picker).getByRole("button", { name: "Snooze" }));
		await waitFor(() => expect(moved).toEqual([null]));
		expect(sent[0]?.body).toEqual({ until: new Date(2026, 10, 19, 16, 30).toISOString() });
		// The list takes the screen: what is beside it on a wide screen is hidden on a phone.
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(screen.getByRole("main")).toHaveClass("hidden");
		expect(screen.getByRole("navigation", { name: "Threads" })).toBeVisible();
	});

	it("stays on the ask, saying why, where the snooze didn't go", async () => {
		vi.setSystemTime(WEDNESDAY);
		const user = userEvent.setup();
		answers.set("POST /asks/q1/snooze", refused);
		showInbox(feed(live(postgres(WEDNESDAY), deadLetters(WEDNESDAY))), "q1");
		await user.click(await screen.findByRole("button", { name: "Snooze" }));
		await user.click(await screen.findByRole("menuitem", { name: /^Tomorrow morning/ }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"It was not snoozed. Only an open ask can be snoozed.",
		);
		expect(moved).toEqual([]);
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(HOST_QUESTION);
	});

	it("stays on the ask on a phone, the sheet saying why, where the snooze didn't go", async () => {
		vi.setSystemTime(WEDNESDAY);
		phone();
		const user = userEvent.setup();
		answers.set("POST /asks/q1/snooze", refused);
		showInbox(feed(live(postgres(WEDNESDAY))), "q1");
		await user.click(await screen.findByRole("button", { name: "Snooze" }));
		const sheet = screen.getByRole("dialog", { name: "Snooze until" });
		await user.click(within(sheet).getByRole("button", { name: /^Tomorrow morning/ }));
		expect(await within(sheet).findByRole("alert")).toHaveTextContent(
			"It was not snoozed. Only an open ask can be snoozed.",
		);
		expect(sheet).toBeVisible();
		expect(moved).toEqual([]);
		// Closed, the sheet leaves the person on the ask.
		await user.keyboard("{Escape}");
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(screen.getByRole("main")).not.toHaveClass("hidden");
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(HOST_QUESTION);
	});

	it("stays on the ask on a phone once it is unsnoozed", async () => {
		vi.setSystemTime(WEDNESDAY);
		phone();
		const user = userEvent.setup();
		const ask = postgres(WEDNESDAY);
		answers.set("DELETE /asks/q1/snooze", () => Response.json(ask));
		const inbox = feed(live({ ...ask, snoozedUntil: THURSDAY_MORNING.toISOString() }));
		showInbox(inbox, "q1");
		await user.click(await screen.findByRole("button", { name: /Until Thu 09:00/ }));
		await user.click(
			within(screen.getByRole("dialog", { name: "Until Thu 09:00" })).getByRole("button", {
				name: "Unsnooze",
			}),
		);
		await waitFor(() => expect(sent).toHaveLength(1));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		hears(inbox, ask);
		expect(moved).toEqual([]);
		expect(screen.getByRole("main")).not.toHaveClass("hidden");
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(HOST_QUESTION);
	});
});

describe("after a move that closes an ask", () => {
	it("says All done once the last ask is answered, before the feed hears of it", async () => {
		vi.setSystemTime(WEDNESDAY);
		const user = userEvent.setup();
		const ask = postgres(WEDNESDAY);
		const at = new Date(WEDNESDAY.getTime() + 1000).toISOString();

		const closed: QuestionAsk = {
			...ask,
			status: "closed",
			waiting: false,
			updatedAt: at,
			closedAt: at,
			thread: [{ author: "human", by: ME, at, reply: { outcome: "dismissed" } }],
		};

		answers.set("POST /asks/q1/reply", () => Response.json(closed));
		const inbox = feed(live(ask));
		showInbox(inbox, null);
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(HOST_QUESTION);
		await user.click(screen.getByRole("button", { name: /Dismiss/ }));
		await waitFor(() => expect(moved).toEqual([null]));
		expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
		expect(screen.getByText("All done")).toBeVisible();
		act(() =>
			Effect.runSync(
				SubscriptionRef.set(inbox, {
					status: "live",
					open: [],
					recent: [closed],
					heard: new Map(),
					paused: new Map(),
				}),
			),
		);
		expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
		expect(screen.getByText("All done")).toBeVisible();
	});

	it("keeps every ask just replied to from opening again, while the feed hears of none of them", async () => {
		vi.setSystemTime(WEDNESDAY);
		const user = userEvent.setup();
		const first = postgres(WEDNESDAY);
		const second = deadLetters(WEDNESDAY);
		const at = new Date(WEDNESDAY.getTime() + 1000).toISOString();

		const dismissed = (ask: QuestionAsk): QuestionAsk => ({
			...ask,
			status: "closed",
			waiting: false,
			updatedAt: at,
			closedAt: at,
			thread: [{ author: "human", by: ME, at, reply: { outcome: "dismissed" } }],
		});

		answers.set("POST /asks/q1/reply", () => Response.json(dismissed(first)));
		answers.set("POST /asks/q2/reply", () => Response.json(dismissed(second)));
		showInbox(feed(live(first, second)), null);
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(HOST_QUESTION);
		await user.click(screen.getByRole("button", { name: /Dismiss/ }));
		await waitFor(() =>
			expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(DEAD_LETTERS),
		);
		await untilItCounts();
		await user.click(screen.getByRole("button", { name: /Dismiss/ }));
		await waitFor(() => expect(sent).toHaveLength(2));
		await waitFor(() => expect(screen.queryByRole("heading", { level: 1 })).toBeNull());
		expect(screen.getByText("All done")).toBeVisible();
	});

	it("opens an ask asked back on again once the agent answers it", async () => {
		vi.setSystemTime(WEDNESDAY);
		const user = userEvent.setup();
		const ask = postgres(WEDNESDAY);
		const at = new Date(WEDNESDAY.getTime() + 1000).toISOString();

		const asked: QuestionAsk = {
			...ask,
			status: "awaiting_agent",
			waiting: false,
			updatedAt: at,
			thread: [
				{ author: "human", by: ME, at, reply: { outcome: "follow_up", question: "Why Neon?" } },
			],
		};

		answers.set("POST /asks/q1/reply", () => Response.json(asked));
		const inbox = feed(live(ask));
		showInbox(inbox, null);
		await screen.findByRole("heading", { level: 1 });
		await user.type(screen.getByRole("textbox", { name: "Your answer" }), "Why Neon?");
		await user.click(screen.getByRole("button", { name: /Ask back/ }));
		await waitFor(() => expect(moved).toEqual([null]));
		expect(screen.getByText("All done")).toBeVisible();
		// The agent's answer is the first the feed hears of it: the turn between came and went unheard.
		hears(inbox, {
			...ask,
			updatedAt: new Date(WEDNESDAY.getTime() + 2000).toISOString(),
			thread: [...asked.thread, { author: "agent", at, message: "It branches." }],
		});
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(HOST_QUESTION);
	});
});

describe("a snoozed ask", () => {
	it("never opens, counts or notifies a snoozed ask", async () => {
		vi.setSystemTime(WEDNESDAY);
		const inbox = feed(live());
		showInbox(inbox, null);
		expect(await screen.findByText("All done")).toBeVisible();
		// Snoozed on another device, as the feed hears it.
		act(() =>
			Effect.runSync(
				SubscriptionRef.set(
					inbox,
					live(postgres(WEDNESDAY, { snoozedUntil: THURSDAY_MORNING.toISOString() })),
				),
			),
		);
		expect(within(section("Snoozed")).getByText(HOST_QUESTION)).toBeVisible();
		expect(screen.getByText("All done")).toBeVisible();
		expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
		expect(document.title).toBe("Loopback");
		expect(notifications()).toEqual([]);
	});

	it("answers a snoozed ask from Snoozed", async () => {
		vi.setSystemTime(WEDNESDAY);
		const user = userEvent.setup();
		const ask = postgres(WEDNESDAY, { snoozedUntil: THURSDAY_MORNING.toISOString() });
		answers.set("POST /asks/q1/reply", () => Response.json({ ...ask, status: "closed" }));
		showInbox(feed(live(ask)), null);
		await user.click(row(HOST_QUESTION));
		// Its full view and dock, and when it wakes.
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(HOST_QUESTION);
		expect(screen.getByRole("button", { name: "Until Thu 09:00" })).toBeVisible();
		expect(screen.getByRole("textbox", { name: "Your answer" })).toBeVisible();
		await untilItCounts();
		await user.click(screen.getByRole("button", { name: /Neon, on the Scale plan/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent.at(-1)).toMatchObject({
			url: expect.stringMatching(/\/asks\/q1\/reply\?owner=person-zane$/),
			body: { outcome: "answered" },
		});
	});

	it("wakes on time, back in Needs you, without a reload", async () => {
		// snoozedUntil 09:00:10; rendered at 08:59:59, the 30-second tick next lands at 09:00:29, so
		// only the snoozedUntil tick can wake it by 09:00:11.
		const raised: Array<string> = [];
		vi.stubGlobal(
			"Notification",
			class {
				static permission = "granted";
				constructor(_title: string, options: { readonly body: string }) {
					raised.push(options.body);
				}
				addEventListener() {}
				close() {}
			},
		);
		vi.spyOn(document, "hasFocus").mockReturnValue(false);
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 10, 19, 8, 59, 59));

		const ask = postgres(new Date(2026, 10, 19, 8, 59, 59), {
			snoozedUntil: new Date(2026, 10, 19, 9, 0, 10).toISOString(),
		});

		showInbox(feed(live(ask)), null);
		await act(() => vi.advanceTimersByTimeAsync(0));
		expect(section("Snoozed")).toContainElement(row(HOST_QUESTION));
		expect(document.title).toBe("Loopback");
		expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
		await act(() => vi.advanceTimersByTimeAsync(12_000));
		expect(section("Needs you")).toContainElement(row(HOST_QUESTION));
		expect(screen.queryByRole("heading", { level: 2, name: /^Snoozed/ })).toBeNull();
		expect(document.title).toBe("(1) Loopback");
		// Woken, it opens by itself on a wide screen, and the person away hears of it.
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(HOST_QUESTION);
		expect(raised).toEqual([HOST_QUESTION]);
	});
});
