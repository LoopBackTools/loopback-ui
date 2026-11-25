import { RegistryProvider } from "@effect/atom-react";
import { make } from "@loopbacktools/client";
import type { Ask, AskRef, InboxState, QuestionAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, SubscriptionRef } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InboxProvider, useInbox } from "../src/context.tsx";
import { Inbox, SearchButton, useAttention } from "../src/index.ts";
import { Host, stamped } from "./host.tsx";

const ME = { id: "me", name: "Zane Brooks" };
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** A one-question ask in the person's own store, `minutes` old. */
const question = (id: string, minutes: number, extra: Partial<QuestionAsk> = {}): QuestionAsk => ({
	id,
	kind: "question",
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	client: "claude-code 2.0.31",
	owner: ME.id,
	...stamped(ME.id),
	thread: [],
	createdAt: minutesAgo(minutes),
	updatedAt: minutesAgo(minutes),
	prompt: {
		questions: [{ question: `Question ${id}?`, options: [{ label: "Yes" }, { label: "No" }] }],
	},
	...extra,
});

/** What a search by words finds. */
let found: ReadonlyArray<Ask> = [];

/** How Loopback answers a reply. */
let replied: (ask: Ask) => Ask = (ask) => ask;

beforeEach(() => {
	found = [];
	vi.stubGlobal("fetch", async (href: string, init?: RequestInit) => {
		const url = new URL(href);
		const path = url.pathname.replace(/^\/api\/v1/, "");

		if (path === "/whoami") {
			return Response.json({ space: "acme", actor: ME, credential: "person" });
		}

		if (path === "/asks" && url.searchParams.has("query")) {
			return Response.json({ items: [...found] });
		}

		const id = /^\/asks\/([^/]+)\/reply$/.exec(path)?.[1];
		const ask = found.find((each) => each.id === id);

		if (ask !== undefined && init?.method === "POST") {
			return Response.json(replied(ask));
		}

		return Response.json({ code: "ask.not_found", message: "No such ask." }, { status: 404 });
	});
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	localStorage.clear();
	document.title = "";
});

const hrefFor = (ref: AskRef) => `/w/acme/asks/${ref.id}`;

/** An inbox the test moves, as the feed would. */
const inboxOf = (open: ReadonlyArray<Ask>) =>
	Effect.runSync(
		SubscriptionRef.make<InboxState>({
			status: "live",
			open: [...open],
			recent: [],
			heard: new Map(),
			paused: new Map(),
		}),
	);

const moved = (ref: SubscriptionRef.SubscriptionRef<InboxState>, state: InboxState) =>
	act(() => Effect.runSync(SubscriptionRef.set(ref, state)));

/** The ask, answered Yes now, as Loopback and the feed have it once the person answered it. */
const answeredOf = (ask: QuestionAsk): QuestionAsk => {
	const at = new Date().toISOString();

	return {
		...ask,
		status: "closed",
		waiting: false,
		updatedAt: at,
		closedAt: at,
		thread: [
			{
				author: "human",
				at,
				by: ME,
				reply: { outcome: "answered", version: 1, answers: [{ question: "1", selected: ["Yes"] }] },
			},
		],
	};
};

const searchFor = async (user: ReturnType<typeof userEvent.setup>, words: string) => {
	await user.click(screen.getByRole("button", { name: "Search" }));
	await user.type(screen.getByRole("searchbox"), words);

	return screen.findByRole("list", { name: "Results" }, { timeout: 2000 });
};

describe("search's results", () => {
	const neon = question("q-neon", 5, {
		prompt: {
			questions: [
				{ question: "Move staging to Neon?", options: [{ label: "Yes" }, { label: "No" }] },
			],
		},
	});

	it("follow the inbox: a result says how it ended once the feed hears it closed", async () => {
		found = [neon];
		const ref = inboxOf([neon]);
		const user = userEvent.setup();
		render(
			<Host inbox={SubscriptionRef.changes(ref)}>
				<div style={{ height: 600 }}>
					<Inbox selected={null} onSelect={() => {}} hrefFor={hrefFor} header={<SearchButton />} />
				</div>
			</Host>,
		);
		const results = await searchFor(user, "neon");
		expect(within(results).getByText("Agent waiting")).toBeVisible();
		moved(ref, {
			status: "live",
			open: [],
			recent: [answeredOf(neon)],
			heard: new Map(),
			paused: new Map(),
		});
		await waitFor(() => expect(within(results).getByText("Answered")).toBeVisible());
		expect(within(results).queryByText("Agent waiting")).toBeNull();
	});

	it("follow a reply the person sent, as the feed hears of it", async () => {
		found = [neon];
		replied = (ask) => (ask.kind === "question" ? answeredOf(ask) : ask);
		const ref = inboxOf([neon]);
		const user = userEvent.setup();

		const view = (selected: AskRef | null) => (
			<Host inbox={SubscriptionRef.changes(ref)}>
				<div style={{ height: 600 }}>
					<Inbox
						selected={selected}
						onSelect={() => {}}
						hrefFor={hrefFor}
						header={<SearchButton />}
					/>
				</div>
			</Host>
		);

		render(view({ id: "q-neon", owner: ME.id }));
		const results = await searchFor(user, "neon");
		await user.click(screen.getByRole("button", { name: /^1 ?Yes/ }));
		expect(within(results).getByText("Agent waiting")).toBeVisible();
		moved(ref, {
			status: "live",
			open: [],
			recent: [answeredOf(neon)],
			heard: new Map(),
			paused: new Map(),
		});
		await waitFor(() => expect(within(results).getByText("Answered")).toBeVisible());
	});

	it("never repeat a one-question ask's question as its matched line", async () => {
		found = [neon];
		const user = userEvent.setup();
		render(
			<Host inbox={SubscriptionRef.changes(inboxOf([]))}>
				<div style={{ height: 600 }}>
					<Inbox selected={null} onSelect={() => {}} hrefFor={hrefFor} header={<SearchButton />} />
				</div>
			</Host>,
		);
		const results = await searchFor(user, "neon");
		const [row] = within(results).getAllByRole("listitem");
		expect(row?.textContent?.split("Move staging to Neon?")).toHaveLength(2);
	});
});

function Head() {
	useAttention(useInbox(), true, () => {});

	return <SearchButton />;
}

describe("attention while search has a narrow screen to itself", () => {
	const raised: Array<string> = [];

	class Note {
		static permission = "granted";
		constructor(_title: string, options: { body: string }) {
			raised.push(options.body);
		}
		addEventListener() {}
		close() {}
	}

	beforeEach(() => {
		raised.length = 0;
		vi.stubGlobal("Notification", Note);
		vi.spyOn(document, "hasFocus").mockReturnValue(false);
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: false,
			media: query,
			addEventListener: () => {},
			removeEventListener: () => {},
		}));
	});

	it("still counts and notifies a new ask while search has the screen", async () => {
		const ref = inboxOf([question("q-a", 5)]);
		const user = userEvent.setup();
		render(
			<Host inbox={SubscriptionRef.changes(ref)}>
				<div style={{ height: 600 }}>
					<Inbox selected={null} onSelect={() => {}} hrefFor={hrefFor} header={<Head />} />
				</div>
			</Host>,
		);
		await waitFor(() => expect(document.title).toBe("(1) Loopback"));
		await user.click(screen.getByRole("button", { name: "Search" }));
		expect(screen.getByRole("searchbox")).toBeVisible();
		moved(ref, {
			status: "live",
			open: [question("q-b", 0), question("q-a", 5)],
			recent: [],
			heard: new Map(),
			paused: new Map(),
		});
		await waitFor(() => expect(document.title).toBe("(2) Loopback"));
		expect(raised).toEqual(["Question q-b?"]);
	});
});

const clientOf = (open: Array<Ask>) => ({
	...make({ baseUrl: "http://loopback.test", token: "token" }),
	inbox: SubscriptionRef.changes(inboxOf(open)),
});

describe("switching workspaces", () => {
	it("starts the next workspace's inbox without the last one's search", async () => {
		const acme = clientOf([question("a1", 5)]);
		const globex = clientOf([question("g1", 5)]);

		const view = (client: typeof acme) => (
			<RegistryProvider>
				<InboxProvider client={client}>
					<div style={{ height: 600 }}>
						<Inbox
							selected={null}
							onSelect={() => {}}
							hrefFor={hrefFor}
							header={<SearchButton />}
						/>
					</div>
				</InboxProvider>
			</RegistryProvider>
		);

		const user = userEvent.setup();
		const { rerender } = render(view(acme));
		await user.click(screen.getByRole("button", { name: "Search" }));
		await user.type(screen.getByRole("searchbox"), "acme billing");
		rerender(view(globex));
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 50);
				}),
		);
		expect(screen.queryByRole("searchbox")).toBeNull();
	});
});
