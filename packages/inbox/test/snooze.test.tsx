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
import { Host, stamped } from "./host.tsx";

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
});

/** The tab's title and notifications, as the app's header keeps them with `useAttention`. */
function Attention() {
	useAttention(useInbox(), true, () => {});

	return null;
}

/** The inbox, with the ask the person opens kept as a host keeps it. */
function Navigated({ initial }: { readonly initial: string | null }) {
	const [selected, setSelected] = useState<AskRef | null>(
		initial === null ? null : { id: initial, owner: ME.id },
	);

	return (
		<Inbox selected={selected} onSelect={setSelected} hrefFor={(ask) => `/w/acme/asks/${ask.id}`} />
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
	const link = within(screen.getByRole("navigation", { name: "Asks" }))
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

	it("snoozes until tomorrow morning, and the button says until when", async () => {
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
		// The card says so as the feed hears of it.
		hears(inbox, { ...ask, snoozedUntil: THURSDAY_MORNING.toISOString() });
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
		hears(inbox, { ...ask, snoozedUntil: new Date(2026, 10, 18, 16, 30).toISOString() });
		expect(await screen.findByRole("button", { name: "Until 16:30" })).toBeVisible();
		expect(screen.queryByRole("dialog", { name: "Pick a date and time" })).toBeNull();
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
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		hears(inbox, { ...ask, snoozedUntil: THURSDAY_MORNING.toISOString() });
		expect(screen.getByRole("button", { name: /Until Thu 09:00/ })).toBeVisible();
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
		await user.click(screen.getByRole("button", { name: /Neon, on the Scale plan/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent.at(-1)).toMatchObject({
			url: expect.stringMatching(/\/asks\/q1\/reply\?owner=person-zane$/),
			body: { outcome: "answered" },
		});
	});

	it("wakes on time, back in Your turn, without a reload", async () => {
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
		expect(section("Your turn")).toContainElement(row(HOST_QUESTION));
		expect(screen.queryByRole("heading", { level: 2, name: /^Snoozed/ })).toBeNull();
		expect(document.title).toBe("(1) Loopback");
		// Woken, it opens by itself on a wide screen, and the person away hears of it.
		expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(HOST_QUESTION);
		expect(raised).toEqual([HOST_QUESTION]);
	});
});
