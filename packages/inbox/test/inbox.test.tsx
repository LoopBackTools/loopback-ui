import { RegistryProvider } from "@effect/atom-react";
import { ApiError } from "@loopbacktools/client";
import type {
	Actor,
	Ask,
	AskRef,
	InboxState,
	Reply,
	ReviewAsk,
	Update,
} from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, Stream, SubscriptionRef } from "effect";
import type { Types } from "effect";
import { useState } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { draftKey } from "../src/drafts.ts";
import { FoldButton, Inbox, InboxProvider, Sheet } from "../src/index.ts";
import type { InboxClient, InboxNavigation } from "../src/index.ts";
import { reloadPage } from "../src/page.ts";
import { noAudience, stamped } from "./host.tsx";

// oxlint-disable-next-line anti-slop/no-module-mocking -- the inbox reloads with window.location.reload, which jsdom won't let a test replace or watch (it can't be redefined), so the only other stand-in is a seam in the inbox: a change to its props or to what production runs
vi.mock("../src/page.ts", () => ({ reloadPage: vi.fn<() => void>() }));

const ADA: Actor = { id: "person-1", name: "Ada" };
const BEA: Actor = { id: "person-2", name: "Bea" };

const question = (
	id: string,
	text: string,
	raisedBy?: Actor,
): Extract<Ask, { readonly kind: "question" }> => {
	const ask: Types.Mutable<Extract<Ask, { readonly kind: "question" }>> = {
		kind: "question",
		prompt: { questions: [{ question: text, options: [{ label: "Yes" }, { label: "No" }] }] },
		id,
		status: "awaiting_human",
		version: 1,
		waiting: true,
		project: "loopback",
		owner: (raisedBy ?? ADA).id,
		...stamped((raisedBy ?? ADA).id),
		thread: [],
		createdAt: "2026-10-31T10:00:00.000Z",
		updatedAt: "2026-10-31T10:00:00.000Z",
	};

	if (raisedBy !== undefined) {
		ask.raisedBy = raisedBy;
	}

	return ask;
};

/**
 * A space as a client sees it: its asks, held live, the replies sent to it, and how often it asked
 * Loopback again which code serves it (`recheck`). `whoami` is how Loopback says who is reading, `me`
 * at once unless a test says. Once a test has `deployed` an update, a recheck hears it.
 */
const space = (
	me: Actor,
	open: Array<Ask>,
	update: Update = "none",
	whoami: InboxClient["whoami"] = Effect.succeed({
		space: "acme",
		actor: me,
		credential: "person",
	}),
) => {
	const replies: Array<{ ask: AskRef; reply: Reply }> = [];
	const updates = Effect.runSync(SubscriptionRef.make<Update>(update));
	let rechecked = 0;
	let deployed: Update | undefined;

	const state: InboxState = {
		status: "live",
		open,
		recent: [],
		heard: new Map(),
		paused: new Map(),
	};

	const client: InboxClient = {
		...noAudience,
		baseUrl: "http://loopback.test",
		whoami,
		snapshot: Effect.die("unused"),
		ask: () => Effect.die("unused"),
		list: () => Effect.die("unused"),
		reply: (ref, reply) =>
			Effect.sync(() => {
				replies.push({ ask: { id: ref.id, owner: ref.owner }, reply });

				return { ...open.find((ask) => ask.id === ref.id)!, status: "closed" as const };
			}),
		snooze: () => Effect.die("unused"),
		wake: () => Effect.die("unused"),
		archive: () => Effect.die("unused"),
		unarchive: () => Effect.die("unused"),
		file: () => Effect.die("unused"),
		agentSignIn: Effect.die("unused"),
		room: () => {
			throw new Error("Not in this test.");
		},
		events: Stream.empty,
		inbox: Stream.make(state).pipe(Stream.concat(Stream.never)),
		update: SubscriptionRef.changes(updates),
		recheck: Effect.suspend(() => {
			rechecked += 1;

			return deployed === undefined ? Effect.void : SubscriptionRef.set(updates, deployed);
		}),
	};

	return {
		client,
		replies,
		rechecks: () => rechecked,
		deploy: (to: Update) => {
			deployed = to;
		},
	};
};

const navigation = (selected: string | null = null) => ({
	selected: selected === null ? null : { id: selected, owner: ADA.id },
	onSelect: vi.fn<InboxNavigation["onSelect"]>(),
	hrefFor: (ask: AskRef) => `/w/acme/asks/${ask.id}`,
});

const show = (client: InboxClient, nav: InboxNavigation) =>
	render(
		<RegistryProvider>
			<InboxProvider client={client}>
				<button type="button">The host&apos;s own button</button>
				<div style={{ height: 600 }}>
					<Inbox header={<FoldButton />} {...nav} />
				</div>
			</InboxProvider>
		</RegistryProvider>,
	);

afterEach(() => {
	cleanup();
	localStorage.clear();
});

describe("an inbox inside a host's app", () => {
	it("opens an ask through the host's navigation, leaving new tabs to the browser", async () => {
		const user = userEvent.setup();
		const nav = navigation();
		const { client } = space(ADA, [question("q1", "First?", ADA), question("q2", "Second?", ADA)]);
		show(client, nav);
		const row = await screen.findByRole("link", { name: /Second\?/ });
		expect(row).toHaveAttribute("href", "/w/acme/asks/q2");

		await user.click(row);
		expect(nav.onSelect).toHaveBeenLastCalledWith({ id: "q2", owner: ADA.id });
		expect(window.location.hash).toBe("");

		nav.onSelect.mockClear();
		// Whether the inbox left the click to the browser, read once it had it, then cancelled, as jsdom
		// can't open a tab and says so on stderr when asked to.
		let leftToBrowser: boolean | undefined;

		document.addEventListener(
			"click",
			(event) => {
				leftToBrowser = !event.defaultPrevented;
				event.preventDefault();
			},
			{ once: true },
		);

		await user.keyboard("{Control>}");
		await user.click(row);
		await user.keyboard("{/Control}");
		expect(nav.onSelect).not.toHaveBeenCalled();
		expect(leftToBrowser).toBe(true);
	});

	it("moves on through the host once an ask is answered", async () => {
		const user = userEvent.setup();
		const nav = navigation("q1");

		const { client, replies } = space(ADA, [
			question("q1", "First?", ADA),
			question("q2", "Second?", ADA),
		]);

		show(client, nav);
		await screen.findAllByText("First?");
		await user.keyboard("1");
		await waitFor(() => expect(replies).toHaveLength(1));
		expect(replies[0]).toEqual({
			ask: { id: "q1", owner: ADA.id },
			reply: { outcome: "answered", version: 1, answers: [{ question: "1", selected: ["Yes"] }] },
		});
		await waitFor(() => expect(nav.onSelect).toHaveBeenLastCalledWith({ id: "q2", owner: ADA.id }));
	});

	it("leaves keys pressed in the host's own controls to the host", async () => {
		const user = userEvent.setup();
		const { client, replies } = space(ADA, [question("q1", "First?", ADA)]);
		show(client, navigation("q1"));
		await screen.findAllByText("First?");

		const hostButton = screen.getByRole("button", { name: "The host's own button" });
		act(() => hostButton.focus());
		await user.keyboard("1");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(replies).toEqual([]);

		act(() => hostButton.blur());
		await user.keyboard("1");
		await waitFor(() => expect(replies).toHaveLength(1));
	});
});

/** Three asks, in the order the inbox moves on through them. */
const threeAsks = () => [
	question("q1", "First?", ADA),
	question("q2", "Second?", ADA),
	question("q3", "Third?", ADA),
];

const ANSWERED_AT = "2026-10-31T10:10:00.000Z";

/** An ask closed by an answer that didn't come from this page: the person's own, or `by` another. */
const answered = (ask: Extract<Ask, { readonly kind: "question" }>, by: Actor = ADA) => ({
	...ask,
	status: "closed" as const,
	closedAt: ANSWERED_AT,
	updatedAt: ANSWERED_AT,
	thread: [
		{
			author: "human" as const,
			by,
			reply: {
				outcome: "answered" as const,
				version: 1,
				answers: [{ question: "1", selected: ["Yes"] }],
			},
			at: ANSWERED_AT,
		},
	],
});

/**
 * The space of `threeAsks`, its reply to q1 held until the test lets it land, and the asks a reply
 * was sent to.
 */
const held = () => {
	const { client, replies } = space(ADA, threeAsks());
	const { promise, resolve } = Promise.withResolvers<void>();
	const sent: Array<string> = [];

	const holding: InboxClient = {
		...client,
		reply: (ref, reply) => {
			sent.push(ref.id);

			return ref.id === "q1"
				? Effect.flatMap(
						Effect.promise(() => promise),
						() => client.reply(ref, reply),
					)
				: client.reply(ref, reply);
		},
	};

	return { client: holding, replies, sent, land: resolve };
};

/** The person's comment on q1, as this browser keeps it until the reply has gone. */
/** What is kept of q1's answer in the dock's box: its one question's words. */
const firstDraft = () =>
	localStorage.getItem(draftKey(ADA.id, { id: "q1", owner: ADA.id }, "comment"));

/** The inbox in a host that keeps which ask is open, from `initial`, each move it is told to make kept. */
function Moving({
	moves,
	initial = "q1",
}: {
	readonly moves: Array<string | null>;
	readonly initial?: string | null;
}) {
	const [selected, setSelected] = useState<AskRef | null>(
		initial === null ? null : { id: initial, owner: ADA.id },
	);

	return (
		<div style={{ height: 600 }}>
			<Inbox
				header={<FoldButton />}
				selected={selected}
				onSelect={(ask) => {
					moves.push(ask?.id ?? null);
					setSelected(ask);
				}}
				hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
			/>
		</div>
	);
}

/** Answers q1 in the dock's box and a pick, its reply held. */
const answerFirst = async (user: ReturnType<typeof userEvent.setup>, sent: Array<string>) => {
	await user.type(await screen.findByRole("textbox", { name: "Your answer" }), "Ship it.");
	await user.click(screen.getByRole("button", { name: /Yes/ }));
	await waitFor(() => expect(sent).toEqual(["q1"]));
	expect(firstDraft()).toContain("Ship it.");
};

describe("a reply that lands once the person has moved on", () => {
	it("leaves the person on the ask they moved to", async () => {
		const user = userEvent.setup();
		const moves: Array<string | null> = [];
		const { client, replies, sent, land } = held();
		render(
			<RegistryProvider>
				<InboxProvider client={client}>
					<Moving moves={moves} />
				</InboxProvider>
			</RegistryProvider>,
		);
		await answerFirst(user, sent);

		await user.click(screen.getByRole("link", { name: /Third\?/ }));
		expect(moves).toEqual(["q3"]);
		expect(within(screen.getByRole("main")).getByText("Third?")).toBeVisible();

		land();
		// The reply has landed, and everything that follows it has run: its draft is let go.
		await waitFor(() => expect(firstDraft()).toBeNull());
		expect(replies.map(({ ask }) => ask.id)).toEqual(["q1"]);
		expect(moves).toEqual(["q3"]);
		expect(within(screen.getByRole("main")).getByText("Third?")).toBeVisible();
	});

	it("follows on through the host where nothing was picked, though the feed heard of the answer first", async () => {
		const user = userEvent.setup();
		const moves: Array<string | null> = [];
		const { client, sent, land } = held();

		const feed = Effect.runSync(
			SubscriptionRef.make<InboxState>({
				status: "live",
				open: threeAsks(),
				recent: [],
				heard: new Map(),
				paused: new Map(),
			}),
		);

		render(
			<RegistryProvider>
				<InboxProvider client={{ ...client, inbox: SubscriptionRef.changes(feed) }}>
					<Moving moves={moves} initial={null} />
				</InboxProvider>
			</RegistryProvider>,
		);
		// Nothing is picked: the top ask that needs the person opens by itself.
		await answerFirst(user, sent);

		// The server has the answer, and the feed says so before the reply comes back: the ask the person
		// is on stays, closed, until their reply moves them on.
		const [first, ...rest] = threeAsks();
		await act(() =>
			Effect.runPromise(
				SubscriptionRef.set(feed, {
					status: "live",
					open: rest,
					recent: first === undefined ? [] : [answered(first)],
					heard: new Map(),
					paused: new Map(),
				}),
			),
		);
		expect(within(screen.getByRole("main")).getByRole("heading", { level: 1 })).toHaveTextContent(
			"First?",
		);
		expect(moves).toEqual([]);

		land();
		await waitFor(() => expect(moves).toEqual(["q2"]));
		expect(within(screen.getByRole("main")).getByRole("heading", { level: 1 })).toHaveTextContent(
			"Second?",
		);
	});

	it("moves on as before where the person is still on the ask when it lands", async () => {
		const user = userEvent.setup();
		const moves: Array<string | null> = [];
		const { client, sent, land } = held();
		render(
			<RegistryProvider>
				<InboxProvider client={client}>
					<Moving moves={moves} />
				</InboxProvider>
			</RegistryProvider>,
		);
		await answerFirst(user, sent);
		expect(moves).toEqual([]);

		land();
		await waitFor(() => expect(firstDraft()).toBeNull());
		expect(moves).toEqual(["q2"]);
	});
});

/**
 * A space whose feed the test moves as the server's would, the inbox in a host that keeps which ask is
 * open, from nothing picked, each move it is told to make kept: what is open beside the list, by its
 * headline.
 */
const fed = (open: Array<Ask>) => {
	const { client, replies } = space(ADA, open);

	const feed = Effect.runSync(
		SubscriptionRef.make<InboxState>({
			status: "live",
			open,
			recent: [],
			heard: new Map(),
			paused: new Map(),
		}),
	);

	const moves: Array<string | null> = [];

	render(
		<RegistryProvider>
			<InboxProvider client={{ ...client, inbox: SubscriptionRef.changes(feed) }}>
				<Moving moves={moves} initial={null} />
			</InboxProvider>
		</RegistryProvider>,
	);

	const hear = (
		state: Pick<InboxState, "open" | "recent">,
		status: InboxState["status"] = "live",
	) =>
		act(() =>
			Effect.runPromise(
				SubscriptionRef.set(feed, {
					status,
					open: state.open,
					recent: state.recent,
					heard: new Map(),
					paused: new Map(),
				}),
			),
		);

	return { moves, hear, replies };
};

/** The headline of the ask open beside the list. */
const onScreen = () => within(screen.getByRole("main")).getByRole("heading", { level: 1 });

/** An ask whose agent owes the person an answer to their question back. */
const askedBack = (ask: Extract<Ask, { readonly kind: "question" }>) => ({
	...ask,
	status: "awaiting_agent" as const,
	thread: [
		{
			author: "human" as const,
			reply: { outcome: "follow_up" as const, question: "Which is cheaper?" },
			at: "2026-10-31T10:05:00.000Z",
		},
	],
});

describe("the ask the inbox shows by itself, with nothing picked", () => {
	const first = question("q1", "First?", ADA);
	const second = question("q2", "Second?", ADA);

	it("stays on screen when a newer ask arrives above it", async () => {
		const { moves, hear } = fed([first, second]);
		expect(await screen.findByRole("heading", { level: 1, name: "First?" })).toBeVisible();

		await hear({ open: [question("q0", "Newest?", ADA), first, second], recent: [] });
		expect(
			within(screen.getByRole("navigation", { name: "Threads" })).getByText("Newest?"),
		).toBeVisible();
		expect(onScreen()).toHaveTextContent("First?");
		expect(moves).toEqual([]);
	});

	it("stays on screen when an ask above it is handed back to the person", async () => {
		const above = question("q0", "Above?", ADA);
		const { moves, hear } = fed([askedBack(above), first, second]);
		expect(await screen.findByRole("heading", { level: 1, name: "First?" })).toBeVisible();

		await hear({ open: [{ ...above, version: 2 }, first, second], recent: [] });
		expect(onScreen()).toHaveTextContent("First?");
		expect(moves).toEqual([]);
	});

	it("stays on screen, closed, when its own agent closes it", async () => {
		const { moves, hear } = fed([first, second]);
		expect(await screen.findByRole("heading", { level: 1, name: "First?" })).toBeVisible();

		await hear({
			open: [second],
			recent: [
				{
					...first,
					status: "closed",
					closedAt: "2026-10-31T10:10:00.000Z",
					thread: [
						{ author: "agent", closed: "Shipped another way.", at: "2026-10-31T10:10:00.000Z" },
					],
				},
			],
		});
		expect(onScreen()).toHaveTextContent("First?");
		expect(
			within(screen.getByRole("region", { name: /reason/ })).getByText("Shipped another way."),
		).toBeVisible();
		expect(moves).toEqual([]);
	});

	it("stays on screen when a reconnect's snapshot brings an ask opened while the feed was down", async () => {
		const { moves, hear } = fed([first, second]);
		expect(await screen.findByRole("heading", { level: 1, name: "First?" })).toBeVisible();

		await hear({ open: [first, second], recent: [] }, "reconnecting");
		await hear({ open: [question("q0", "Newest?", ADA), first, second], recent: [] });
		expect(onScreen()).toHaveTextContent("First?");
		expect(moves).toEqual([]);
	});

	it("is let go when the person picks another ask", async () => {
		const user = userEvent.setup();
		const { moves, hear } = fed([first, second]);
		expect(await screen.findByRole("heading", { level: 1, name: "First?" })).toBeVisible();
		await hear({ open: [question("q0", "Newest?", ADA), first, second], recent: [] });

		await user.click(screen.getByRole("link", { name: /Second\?/ }));
		expect(moves).toEqual(["q2"]);
		expect(onScreen()).toHaveTextContent("Second?");
	});
});

/** The page has heard who is reading: nothing goes on by itself before. */
const known = async () =>
	expect(await screen.findByRole("textbox", { name: "Your answer" })).toBeEnabled();

describe("an ask on screen that is answered elsewhere", () => {
	const first = question("q1", "First?", ADA);
	const second = question("q2", "Second?", ADA);
	const third = question("q3", "Third?", ADA);

	it("goes to All done with nothing else waiting, and says so once", async () => {
		const { moves, hear } = fed([first]);
		await known();

		await hear({ open: [], recent: [answered(first)] });
		expect(within(screen.getByRole("main")).getByText("All done")).toBeVisible();
		expect(moves).toEqual([null]);
		expect(screen.getAllByText("Answered on another device. All done.")).toHaveLength(1);
	});

	it("goes on to the ask below it, as an answer here does, and says which", async () => {
		const user = userEvent.setup();
		const { moves, hear } = fed([first, second, third]);
		await known();
		await user.click(screen.getByRole("link", { name: /Second\?/ }));

		await hear({ open: [first, third], recent: [answered(second)] });
		expect(moves).toEqual(["q2", "q3"]);
		expect(onScreen()).toHaveTextContent("Third?");
		expect(screen.getByText("Answered on another device. Next: Third?")).toBeInTheDocument();
	});

	it("sends no press that was meant for the ask before, and says so", async () => {
		const user = userEvent.setup();
		const { hear, replies } = fed([first, second]);
		await known();

		await hear({ open: [second], recent: [answered(first)] });
		expect(onScreen()).toHaveTextContent("Second?");
		await user.click(screen.getByRole("button", { name: /Yes/ }));
		expect(
			screen.getByText(/Not sent yet\. Something new came in\. Press again to send\./),
		).toBeInTheDocument();
		expect(replies).toEqual([]);
	});

	it("says who or what answered, where that wasn't the person", async () => {
		const { hear } = fed([first, second]);
		await known();

		await hear({
			open: [second],
			recent: [answered(first, BEA)],
		});
		expect(onScreen()).toHaveTextContent("Second?");
		expect(screen.getByText("Answered by someone else. Next: Second?")).toBeInTheDocument();

		await hear({
			open: [],
			recent: [
				{
					...second,
					status: "closed",
					closedAt: ANSWERED_AT,
					thread: [
						{
							author: "agent",
							closed: "Answered in the terminal.",
							origin: "terminal",
							at: ANSWERED_AT,
						},
					],
				},
			],
		});
		expect(screen.getByText("Answered in the terminal. All done.")).toBeInTheDocument();
	});

	it("goes on from a question asked back elsewhere, which waits for the agent", async () => {
		const { moves, hear } = fed([first, second]);
		await known();

		await hear({ open: [askedBack(first), second], recent: [] });
		expect(moves).toEqual(["q2"]);
		expect(onScreen()).toHaveTextContent("Second?");
	});

	it("stays with what they wrote and didn't send, and shows it", async () => {
		const user = userEvent.setup();
		const { moves, hear } = fed([first, second]);
		await known();
		await user.type(screen.getByRole("textbox", { name: "Your answer" }), "Ship it on Friday.");

		await hear({ open: [second], recent: [answered(first)] });
		expect(onScreen()).toHaveTextContent("First?");
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Answered on another device. What you wrote here wasn't sent.",
		);
		expect(
			within(screen.getByRole("region", { name: "What didn't go through" })).getByText(
				"Ship it on Friday.",
			),
		).toBeVisible();
		expect(moves).toEqual([]);

		// What the feeds say next changes nothing about it.
		await hear({ open: [second, third], recent: [answered(first)] });
		expect(screen.getByText("Ship it on Friday.")).toBeVisible();
		expect(moves).toEqual([]);
	});

	it("goes on over a choice that was only picked", async () => {
		const user = userEvent.setup();

		const both = {
			...first,
			prompt: {
				questions: [
					{ question: "First?", options: [{ label: "Yes" }, { label: "No" }] },
					{ question: "And then?", options: [{ label: "Now" }, { label: "Later" }] },
				],
			},
		};

		const { hear } = fed([both, second]);
		await user.click((await screen.findAllByText("Yes"))[0]!);

		await hear({ open: [second], recent: [answered(both)] });
		expect(onScreen()).toHaveTextContent("Second?");
	});

	it("leaves an answered ask on screen that they opened to read", async () => {
		const user = userEvent.setup();
		const { moves, hear } = fed([second]);
		await known();
		await hear({ open: [second], recent: [answered(first)] });
		await user.click(screen.getByRole("button", { name: /Recent/ }));
		await user.click(screen.getByRole("link", { name: /First\?/ }));

		await hear({ open: [second, third], recent: [answered(first)] });
		expect(onScreen()).toHaveTextContent("First?");
		expect(moves).toEqual(["q1"]);
	});
});

/**
 * Holds the canvas around the list and the card to their gaps on a wide screen: 12 at the left and 16
 * at the right, 16 between the list and what is open, 12 above and below the list, and the card's
 * column with no padding beside it of its own to add to them.
 */
const expectCanvasGaps = (card: Element | null) => {
	const canvas = document.querySelector(".bg-kumo-canvas");
	expect(canvas).toHaveClass("md:pl-3", "md:pr-4", "md:gap-4");
	expect(canvas?.className).not.toMatch(/(^|\s)md:(px|gap)-3(\s|$)/);
	expect(screen.getAllByRole("complementary")[0]?.parentElement).toHaveClass("md:py-3");
	expect(card).toBeInstanceOf(HTMLElement);
	expect(card?.parentElement?.className).not.toMatch(/(^|\s)(md:)?p[xlr]?-/);
	expect(card?.parentElement).toHaveClass("pt-3");
};

/** The card open beside the list that shows `words`. */
const cardOf = async (words: string): Promise<Element | null> =>
	(await screen.findAllByText(words))
		.find((each) => each.closest("main") !== null)
		?.closest("article") ?? null;

describe("the list beside the ask", () => {
	it("folds to a rail of the open asks, each named, keeping the one open marked, and remembers it", async () => {
		const user = userEvent.setup();
		const { client } = space(ADA, [question("q1", "First?", ADA), question("q2", "Second?", ADA)]);
		show(client, navigation("q2"));
		expect(await screen.findByRole("heading", { name: /Needs you/ })).toBeInTheDocument();

		await user.click(screen.getByRole("button", { name: "Collapse the inbox list" }));
		expect(screen.queryByRole("heading", { name: /Needs you/ })).toBeNull();
		const asks = screen.getByRole("navigation", { name: "Threads" });
		expect(within(asks).getByRole("link", { name: "First?" })).toHaveAttribute(
			"href",
			"/w/acme/asks/q1",
		);
		expect(within(asks).getByRole("link", { name: "Second?" })).toHaveAttribute(
			"aria-current",
			"page",
		);
		expect(localStorage.getItem("loopback.sidebar.collapsed")).toBe("yes");

		await user.click(screen.getByRole("button", { name: "Expand the inbox list" }));
		expect(screen.getByRole("heading", { name: /Needs you/ })).toBeInTheDocument();
		expect(localStorage.getItem("loopback.sidebar.collapsed")).toBeNull();
	});

	it("opens as the person left it, folded", async () => {
		localStorage.setItem("loopback.sidebar.collapsed", "yes");
		const { client } = space(ADA, [question("q1", "First?", ADA)]);
		show(client, navigation("q1"));
		expect(
			await screen.findByRole("button", { name: "Expand the inbox list" }),
		).toBeInTheDocument();
		expect(screen.queryByRole("heading", { name: /Needs you/ })).toBeNull();
	});

	it("resizes from its edge with the arrow keys, within its bounds, and remembers the width", async () => {
		const user = userEvent.setup();
		const { client } = space(ADA, [question("q1", "First?", ADA)]);
		show(client, navigation("q1"));
		const edge = await screen.findByRole("separator", { name: "Resize the inbox list" });
		expect(edge).toHaveAttribute("aria-valuenow", "400");
		act(() => edge.focus());
		await user.keyboard("{ArrowRight}{ArrowRight}");
		expect(edge).toHaveAttribute("aria-valuenow", "432");
		expect(localStorage.getItem("loopback.sidebar")).toBe("432");

		for (let step = 0; step < 20; step++) {
			await user.keyboard("{ArrowLeft}");
		}

		expect(edge).toHaveAttribute("aria-valuenow", "280");
	});

	it("gives way to the ask in a narrow window, keeping the width the person chose for a wider one", async () => {
		// A window 768 wide, as a 1152 one at 150% zoom: the canvas lays its root out 768 wide.
		const width = vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (
			this: Element,
		) {
			return this.classList.contains("bg-kumo-canvas") ? 768 : 0;
		});

		onTestFinished(() => width.mockRestore());
		const user = userEvent.setup();
		const { client } = space(ADA, [question("q1", "First?", ADA)]);
		show(client, navigation("q1"));
		const edge = await screen.findByRole("separator", { name: "Resize the inbox list" });
		// 768 less the canvas's 12 at the left, its 16 from the list to the card and its 16 from the card to
		// the right edge (44), less the ask's narrowest (360): a plan's dock keeps its moves to two rows
		// beside it.
		await waitFor(() => expect(edge).toHaveAttribute("aria-valuenow", "364"));
		expect(edge).toHaveAttribute("aria-valuemax", "364");
		expect(screen.getByRole("complementary")).toHaveStyle({ "--sidebar": "364px" });

		// Reaching for more room than the window has keeps the 400 chosen for a wider one.
		act(() => edge.focus());
		await user.keyboard("{ArrowRight}");
		expect(edge).toHaveAttribute("aria-valuenow", "364");
		expect(localStorage.getItem("loopback.sidebar")).toBe("400");
		await user.keyboard("{ArrowLeft}");
		expect(edge).toHaveAttribute("aria-valuenow", "348");
		expect(localStorage.getItem("loopback.sidebar")).toBe("348");
	});

	// jsdom lays nothing out, so these hold the canvas to the rules that lay it out. There were 28
	// from the list to the card and 28 from the card to the window's right edge at 1410: the
	// canvas's 12 and the card's own 16. Each is now 16, the canvas's 12 at the left, top and bottom.
	it("sets the list 16 from the card and the card 16 from the window's right edge, the canvas 12 around them", async () => {
		const { client } = space(ADA, [question("q1", "First?", ADA)]);
		show(client, navigation("q1"));
		expectCanvasGaps(await cardOf("First?"));
	});

	it("keeps those gaps 16 beside the rail, the person's fold and a review's alike", async () => {
		localStorage.setItem("loopback.sidebar.collapsed", "yes");
		const { client } = space(ADA, [question("q1", "First?", ADA)]);
		show(client, navigation("q1"));
		expect(await screen.findByRole("button", { name: "Expand the inbox list" })).toBeVisible();
		expectCanvasGaps(await cardOf("First?"));
		cleanup();
		localStorage.clear();

		const reviewing = space(ADA, [review("r1", "Retry failed webhooks")]);
		show(reviewing.client, navigation("r1"));
		expect(await screen.findByRole("button", { name: "Expand the inbox list" })).toBeVisible();
		await screen.findByRole("complementary", { name: "Comments" });
		expectCanvasGaps(await cardOf("Retry failed webhooks"));
	});

	it("lines a notice above the card up with it, with no padding beside it of its own", async () => {
		const { client } = space(ADA, [question("q1", "First?", ADA)]);
		render(
			<RegistryProvider>
				<InboxProvider client={client}>
					<div style={{ height: 600 }}>
						<Inbox header={<FoldButton />} {...navigation("q1")} banner={<p>Add a passkey</p>} />
					</div>
				</InboxProvider>
			</RegistryProvider>,
		);
		const lane = (await screen.findByText("Add a passkey")).parentElement?.parentElement;
		expect(lane).toHaveClass("md:px-0");
		expect(lane?.className).not.toMatch(/(^|\s)md:px-[1-9]/);
		expectCanvasGaps(await cardOf("First?"));
	});

	it("leaves a review beside the rail no room for its comments where the card would be under its narrowest, the gaps 16", async () => {
		// 764 less the canvas's 44 and the rail's 72 is 648 beside the rail: less the card's 360 and the gap
		// of 12 to the comments, 276, under the column's narrowest, 280.
		const width = vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(function (
			this: Element,
		) {
			return this.classList.contains("bg-kumo-canvas") ? 764 : 0;
		});

		onTestFinished(() => width.mockRestore());
		const { client } = space(ADA, [review("r1", "Retry failed webhooks")]);
		show(client, navigation("r1"));
		expect(await screen.findByRole("button", { name: "Expand the inbox list" })).toBeVisible();
		await screen.findByText("Retry failed webhooks");
		expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Side" })).toBeNull();
	});

	it("scrolls the list whole, header and footer with it, in a short window", async () => {
		const { client } = space(ADA, [question("q1", "First?", ADA)]);
		show(client, navigation("q1"));
		const list = await screen.findByRole("complementary");
		expect(list).toHaveClass("short:overflow-y-auto");
		const rows = screen.getByRole("heading", { name: /Needs you/ }).closest(".overflow-y-auto");
		expect(rows).toHaveClass("short:flex-none", "short:overflow-visible");
	});

	// Its icons just fill it, so a scrollbar that takes room would cut them.
	it("scrolls the list without a scrollbar where it is folded to its icons, and with one in full", async () => {
		const { client } = space(ADA, [question("q1", "First?", ADA)]);
		show(client, navigation("q1"));
		const list = await screen.findByRole("complementary");
		expect(list).not.toHaveClass("[scrollbar-width:none]");
		await userEvent.click(screen.getByRole("button", { name: "Collapse the inbox list" }));
		expect(await screen.findByRole("button", { name: "Expand the inbox list" })).toBeVisible();
		expect(list).toHaveClass("short:overflow-y-auto", "[scrollbar-width:none]");
	});

	it("marks no ask in the list on a phone until the person opens one", async () => {
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: false,
			media: query,
			addEventListener: () => {},
			removeEventListener: () => {},
		}));
		const { client } = space(ADA, [question("q1", "First?", ADA)]);
		show(client, navigation());
		const row = await screen.findByRole("link", { name: /First\?/ });
		expect(row).not.toHaveAttribute("aria-current");
		expect(screen.queryByRole("button", { name: "Collapse the inbox list" })).toBeNull();
		vi.unstubAllGlobals();
	});
});

const page = (client: InboxClient, wideScreen: boolean) => {
	if (!wideScreen) {
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: false,
			media: query,
			addEventListener: () => {},
			removeEventListener: () => {},
		}));
	}

	return render(
		<RegistryProvider>
			<InboxProvider client={client}>
				<div style={{ height: 600 }}>
					<Inbox
						header={<FoldButton />}
						{...navigation()}
						banner={<p>Add a passkey</p>}
						main={
							<Sheet>
								<h1>Settings</h1>
							</Sheet>
						}
					/>
				</div>
			</InboxProvider>
		</RegistryProvider>,
	);
};

describe("a host's own page and notice", () => {
	it("opens the host's page beside the list in place of an ask, none opened or marked", async () => {
		const { client } = space(ADA, [question("q1", "First?", ADA)]);
		page(client, true);
		expect(await screen.findByRole("heading", { name: "Settings" })).toBeInTheDocument();
		expect(await screen.findByRole("link", { name: /First\?/ })).not.toHaveAttribute(
			"aria-current",
		);
		expect(screen.queryByRole("textbox")).toBeNull();
	});

	it("puts the host's notice above what is open on a wide screen, and atop the list on a phone", async () => {
		const { client } = space(ADA, [question("q1", "First?", ADA)]);
		page(client, true);
		const wideNotice = await screen.findByText("Add a passkey");
		expect(wideNotice.closest("main")).toBeInstanceOf(HTMLElement);
		cleanup();

		page(client, false);
		const phoneNotice = await screen.findByText("Add a passkey");
		expect(phoneNotice.closest("main")).toBeNull();
		expect(phoneNotice.closest("aside")).toBeInstanceOf(HTMLElement);
		vi.unstubAllGlobals();
	});
});

/** The nearest element that holds both `one` and `other`. */
const holdingBoth = (one: Element, other: Element): Element | null => {
	let shared = one.parentElement;

	while (shared !== null && !shared.contains(other)) {
		shared = shared.parentElement;
	}

	return shared;
};

describe("a host's notice over a review", () => {
	it("puts the host's notice over the review's card alone, beside its comments, as an update's is", async () => {
		const { client } = space(ADA, [review("r1", "Retry failed webhooks")]);
		render(
			<RegistryProvider>
				<InboxProvider client={client}>
					<div style={{ height: 600 }}>
						<Inbox header={<FoldButton />} {...navigation("r1")} banner={<p>Add a passkey</p>} />
					</div>
				</InboxProvider>
			</RegistryProvider>,
		);
		const comments = await screen.findByRole("complementary", { name: "Comments" });
		const notice = await screen.findByText("Add a passkey");
		expect(screen.getAllByText("Add a passkey")).toHaveLength(1);
		const title = screen.getByText("Retry failed webhooks");
		expect(notice.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		// Over the card alone, in its column: what holds both the notice and the card holds no comments.
		expect(holdingBoth(notice, title)?.contains(comments)).toBe(false);
	});
});

/** A space Ada's agent and Bea's have each asked in, as Ada opens it. */
const twoOwners = () =>
	space(ADA, [question("q1", "Ada's agent asks?", ADA), question("q2", "Bea's agent asks?", BEA)])
		.client;

describe("a space several people's agents ask in", () => {
	it("shows the person's own agents' asks first, and their team's agents' on a switch", async () => {
		const user = userEvent.setup();
		show(twoOwners(), navigation());
		const asks = await screen.findByRole("navigation", { name: "Threads" });
		await within(asks).findByText("Ada's agent asks?");

		// Each side counts what needs the person there: Ada's own question, and Bea's.
		const whose = screen.getByRole("group", { name: "Whose asks" });
		expect(within(whose).getByRole("button", { name: "My agents 1" })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		expect(within(asks).queryByText("Bea's agent asks?")).toBeNull();

		await user.click(within(whose).getByRole("button", { name: "Team agents 1" }));
		expect(within(whose).getByRole("button", { name: "Team agents 1" })).toHaveAttribute(
			"aria-pressed",
			"true",
		);
		expect(within(asks).getByText("Bea's agent asks?")).toBeInTheDocument();
		expect(within(asks).queryByText("Ada's agent asks?")).toBeNull();
		expect(localStorage.getItem("loopback.filter")).toBe("others");
	});

	it("shows the person's own agents' asks where the browser remembers everyone's", async () => {
		localStorage.setItem("loopback.filter", "all");
		show(twoOwners(), navigation());
		const asks = await screen.findByRole("navigation", { name: "Threads" });
		await within(asks).findByText("Ada's agent asks?");
		expect(within(asks).queryByText("Bea's agent asks?")).toBeNull();
	});

	it("keeps the switch on the rail, by icon, each way named", async () => {
		const user = userEvent.setup();
		localStorage.setItem("loopback.sidebar.collapsed", "yes");
		show(twoOwners(), navigation());
		const asks = await screen.findByRole("navigation", { name: "Threads" });
		await within(asks).findByRole("link", { name: "Ada's agent asks?" });

		const whose = screen.getByRole("group", { name: "Whose asks" });
		await user.click(within(whose).getByRole("button", { name: "Team agents 1" }));
		expect(within(asks).getByRole("link", { name: "Bea's agent asks?" })).toBeInTheDocument();
		expect(within(asks).queryByRole("link", { name: "Ada's agent asks?" })).toBeNull();
	});

	it("offers no choice where only the person's own agents ask", async () => {
		const { client } = space(ADA, [question("q1", "Mine?", ADA), question("q2", "Older?")]);
		show(client, navigation());
		await screen.findAllByText("Mine?");
		expect(screen.queryByRole("group", { name: "Whose asks" })).toBeNull();
	});
});

describe("switching spaces", () => {
	it("follows the client the host hands over, and nothing of the last one", async () => {
		const acme = space(ADA, [question("a1", "Acme's ask?", ADA)]);
		const globex = space(ADA, [question("g1", "Globex's ask?", ADA)]);
		const nav = navigation();

		const view = (client: InboxClient) => (
			<RegistryProvider>
				<InboxProvider client={client}>
					<Inbox header={<FoldButton />} {...nav} />
				</InboxProvider>
			</RegistryProvider>
		);

		const { rerender } = render(view(acme.client));
		const asks = await screen.findByRole("navigation", { name: "Threads" });
		await within(asks).findByText("Acme's ask?");

		rerender(view(globex.client));
		await within(await screen.findByRole("navigation", { name: "Threads" })).findByText(
			"Globex's ask?",
		);
		expect(screen.queryByText("Acme's ask?")).toBeNull();
	});
});

/** The page as the person has it: in view, or behind another tab. */
const viewed = (state: DocumentVisibilityState) => {
	Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
	document.dispatchEvent(new Event("visibilitychange"));
};

/** A review on the person's move: open on a wide screen, its comments fold the list to its rail. */
const review = (id: string, title: string): ReviewAsk => ({
	kind: "review",
	plan: false,
	prompt: { title, content: [{ type: "markdown", text: "Failed webhooks go to a queue." }] },
	id,
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "loopback",
	owner: ADA.id,
	...stamped(ADA.id),
	thread: [],
	createdAt: "2026-10-31T10:00:00.000Z",
	updatedAt: "2026-10-31T10:00:00.000Z",
});

/** The update's title, wherever the inbox draws it. */
const UPDATED = "Loopback has been updated";

/** The rail's mark of the update, which reloads. */
const MARK = "Reload: Loopback has been updated";

/** The phone's bar over what is open: its way back to the list, and its moves. */
const barOf = async (): Promise<HTMLElement> => {
	const back = await screen.findByRole("button", { name: "Inbox" });
	const bar = back.closest<HTMLElement>("[data-phone-bar]");

	if (bar === null) {
		throw new Error("The way back to the list is in no phone's bar.");
	}

	return bar;
};

/** The names of the buttons in `within`, in the order they are drawn. */
const namesIn = (within: HTMLElement): ReadonlyArray<string> =>
	[...within.querySelectorAll("button")].map(
		(button) => button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "",
	);

/**
 * Holds a notice in the list to the rules that keep it inside the list's padding: as wide as what
 * holds it, with no margin of its own beside that, so the padding around it is what insets it.
 */
const insideItsPadding = (title: HTMLElement, card: string) => {
	const drawn = title.closest(card);
	expect(drawn).toBeInstanceOf(HTMLElement);
	expect(drawn).toHaveClass("w-full");
	expect(drawn?.className).not.toMatch(/(^|\s)-?(m|mx|ml|mr|ms|me)-/);
	expect(drawn?.parentElement?.className).toMatch(/(^|\s)px?-/);
};

/** A screen too narrow for the list and an ask side by side, as a phone's is. */
const phone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

describe("an inbox Loopback was updated under", () => {
	afterEach(() => {
		viewed("visible");
		vi.mocked(reloadPage).mockClear();
		vi.unstubAllGlobals();
	});

	it("offers the reload in the list, as before, with no mark of it elsewhere", async () => {
		const { client } = space(ADA, [question("q1", "First?", ADA)], "available");
		show(client, navigation("q1"));
		const notice = await screen.findByText(UPDATED);
		expect(screen.getAllByText(UPDATED)).toHaveLength(1);
		expect(notice.closest("aside")).toBeInstanceOf(HTMLElement);
		expect(notice.closest("main")).toBeNull();
		expect(screen.queryByRole("button", { name: MARK })).toBeNull();
		cleanup();

		phone();
		show(client, navigation());
		const onPhone = await screen.findByText(UPDATED);
		expect(screen.getAllByText(UPDATED)).toHaveLength(1);
		expect(onPhone.closest("aside")).toBeInstanceOf(HTMLElement);
		// The top ask that needs the person is drawn behind the phone's list, out of sight, its bar too.
		const main = screen.getByRole("main");
		expect(main).toHaveClass("hidden");

		for (const mark of screen.queryAllByRole("button", { name: MARK })) {
			expect(main.contains(mark)).toBe(true);
		}
	});

	it("offers the reload with a review open, from a mark on the rail and above the review beside its comments", async () => {
		const user = userEvent.setup();

		const { client } = space(
			ADA,
			[review("r1", "Retry failed webhooks"), question("q1", "First?", ADA)],
			"available",
		);

		show(client, navigation("r1"));
		expect(await screen.findByRole("button", { name: "Expand the inbox list" })).toBeVisible();
		const comments = await screen.findByRole("complementary", { name: "Comments" });
		const notice = await screen.findByText(UPDATED);
		expect(screen.getAllByText(UPDATED)).toHaveLength(1);
		expect(notice.closest("main")).toBeInstanceOf(HTMLElement);
		expect(comments.contains(notice)).toBe(false);
		const title = screen.getByText("Retry failed webhooks");
		expect(notice.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		// Over the card alone, in its column: what holds both the banner and the card holds no comments.
		let shared: HTMLElement | null = notice.parentElement;

		while (shared !== null && !shared.contains(title)) {
			shared = shared.parentElement;
		}

		expect(shared?.contains(comments)).toBe(false);

		const mark = screen.getByRole("button", { name: MARK });
		expect(mark.closest("main")).toBeNull();
		expect(mark.closest("aside")).toBeInstanceOf(HTMLElement);
		expect(within(mark.closest("aside")!).getByRole("navigation", { name: "Threads" })).toBe(
			screen.getByRole("navigation", { name: "Threads" }),
		);
		await user.click(mark);
		expect(reloadPage).toHaveBeenCalledOnce();
		await user.click(screen.getByRole("button", { name: "Reload" }));
		expect(reloadPage).toHaveBeenCalledTimes(2);
	});

	it("offers the reload from the rail and above the ask with the list folded by the person", async () => {
		localStorage.setItem("loopback.sidebar.collapsed", "yes");
		const { client } = space(ADA, [question("q1", "First?", ADA)], "available");
		show(client, navigation("q1"));
		expect(await screen.findByRole("button", { name: "Expand the inbox list" })).toBeVisible();
		const notice = await screen.findByText(UPDATED);
		expect(screen.getAllByText(UPDATED)).toHaveLength(1);
		expect(notice.closest("main")).toBeInstanceOf(HTMLElement);
		expect(
			notice.compareDocumentPosition(screen.getByText("First?")) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(screen.getByRole("button", { name: MARK }).closest("aside")).toBeInstanceOf(HTMLElement);
	});

	it("marks the update in a phone's bar with an ask open, ahead of its moves, and reloads from it", async () => {
		const user = userEvent.setup();
		phone();
		const { client } = space(ADA, [question("q1", "First?", ADA)], "available");
		show(client, navigation("q1"));
		const bar = await barOf();
		const names = namesIn(bar);
		expect(names).toContain(MARK);
		expect(names.indexOf(MARK)).toBeLessThan(names.indexOf("Snooze"));
		await user.click(within(bar).getByRole("button", { name: MARK }));
		expect(reloadPage).toHaveBeenCalledOnce();
	});

	it("leaves a phone's bar as it was while there is no update", async () => {
		phone();
		const { client } = space(ADA, [question("q1", "First?", ADA)]);
		show(client, navigation("q1"));
		const bar = await barOf();
		expect(within(bar).queryByRole("button", { name: MARK })).toBeNull();
		expect(namesIn(bar)).toContain("Snooze");
	});

	// jsdom lays nothing out, so this holds the banner to the rules that lay it out. Full width with a
	// margin beside it, it ran 7px past the list's padding on a wide screen and to a phone's edge (P57).
	it("draws the update inside the list's padding, never past its edge", async () => {
		const { client } = space(ADA, [question("q1", "First?", ADA)], "available");
		show(client, navigation("q1"));
		const notice = await screen.findByText(UPDATED);
		insideItsPadding(notice, ".bg-kumo-info-tint");
	});

	it("offers the reload above the open ask on a phone, with the same action", async () => {
		const user = userEvent.setup();
		phone();
		const { client } = space(ADA, [question("q1", "First?", ADA)], "available");
		show(client, navigation("q1"));
		const notice = await screen.findByText(UPDATED);
		expect(screen.getAllByText(UPDATED)).toHaveLength(1);
		const main = screen.getByRole("main");
		expect(main).not.toHaveClass("hidden");
		expect(main.contains(notice)).toBe(true);
		// Above the ask, its way back to the list included.
		expect(
			notice.compareDocumentPosition(screen.getByRole("button", { name: "Inbox" })) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		await user.click(screen.getByRole("button", { name: "Reload" }));
		expect(reloadPage).toHaveBeenCalledOnce();
	});

	it("reloads once the page is out of view when a later revision answers with a review open, the list on its rail", async () => {
		const { client } = space(ADA, [review("r1", "Retry failed webhooks")], "required");
		show(client, navigation("r1"));
		expect(await screen.findByRole("button", { name: "Expand the inbox list" })).toBeVisible();
		await screen.findByText("Retry failed webhooks");
		expect(reloadPage).not.toHaveBeenCalled();
		await act(async () => viewed("hidden"));
		expect(reloadPage).toHaveBeenCalledOnce();
	});

	it("offers a reload once a later deploy answers, and leaves it to the person", async () => {
		const user = userEvent.setup();
		const { client } = space(ADA, [question("q1", "First?", ADA)], "available");
		show(client, navigation());
		expect(await screen.findByText("Reload to use the new version.")).toBeInTheDocument();
		await act(async () => viewed("hidden"));
		expect(reloadPage).not.toHaveBeenCalled();
		await user.click(screen.getByRole("button", { name: "Reload" }));
		expect(reloadPage).toHaveBeenCalledOnce();
	});

	it("reloads once the page is out of view when a later revision answers, never under the person", async () => {
		const { client } = space(ADA, [question("q1", "First?", ADA)], "required");
		show(client, navigation());
		expect(await screen.findByText(/reloads onto the new version/)).toBeInTheDocument();
		expect(reloadPage).not.toHaveBeenCalled();
		await act(async () => viewed("hidden"));
		expect(reloadPage).toHaveBeenCalledOnce();
	});

	it("keeps what the person wrote and picked through the reload, until it is sent", async () => {
		const user = userEvent.setup();

		const ask: Ask = {
			...question("q1", "Which?", ADA),
			prompt: {
				questions: [
					{ question: "Which?", options: [{ label: "Yes" }, { label: "No" }], multiSelect: true },
				],
			},
		};

		const { client, replies } = space(ADA, [ask], "required");
		const first = show(client, navigation("q1"));
		await user.click(await screen.findByRole("checkbox", { name: /Yes/ }));
		await user.type(screen.getByRole("textbox", { name: "Your answer" }), "Both, really");
		first.unmount();

		show(client, navigation("q1"));
		expect(await screen.findByRole("checkbox", { name: /Yes/ })).toBeChecked();
		expect(screen.getByRole("textbox", { name: "Your answer" })).toHaveValue("Both, really");
		await user.click(screen.getByRole("button", { name: /^Send/ }));
		await waitFor(() => expect(replies).toHaveLength(1));
		expect(replies[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "1", selected: ["Yes"], text: "Both, really" }],
		});
		expect(localStorage.length).toBe(0);
	});
});

/** What the inbox says when Loopback couldn't say who is reading. */
const FAILED = "Loopback couldn't say who you are";

/** The mark of it where the list can't show it, which asks again. */
const ASK_AGAIN = "Try again: Loopback couldn't say who you are";

/** A whoami Loopback refuses, as it does a stale sign-in, counting how often it is asked. */
const refusing = () => {
	let asked = 0;

	const whoami = Effect.suspend(() => {
		asked += 1;

		return Effect.fail(
			new ApiError({ status: 403, code: "auth.unauthorized", message: "Sign in again." }),
		);
	});

	return { whoami, asked: () => asked };
};

describe("an inbox Loopback couldn't say who is reading", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("says so in the list, as before, with no mark of it elsewhere", async () => {
		const { whoami } = refusing();
		const { client } = space(ADA, [question("q1", "First?", ADA)], "none", whoami);
		show(client, navigation("q1"));
		const notice = await screen.findByText(FAILED);
		expect(screen.getAllByText(FAILED)).toHaveLength(1);
		expect(notice.closest("aside")).toBeInstanceOf(HTMLElement);
		expect(notice.closest("main")).toBeNull();
		expect(screen.queryByRole("button", { name: ASK_AGAIN })).toBeNull();
		cleanup();

		phone();
		show(client, navigation());
		const onPhone = await screen.findByText(FAILED);
		expect(screen.getAllByText(FAILED)).toHaveLength(1);
		expect(onPhone.closest("aside")).toBeInstanceOf(HTMLElement);
		expect(screen.getByRole("main")).toHaveClass("hidden");
	});

	it("says so inside the list's padding, never past its edge", async () => {
		const { whoami } = refusing();
		const { client } = space(ADA, [question("q1", "First?", ADA)], "none", whoami);
		show(client, navigation("q1"));
		insideItsPadding(await screen.findByText(FAILED), ".bg-kumo-danger-tint");
	});

	it("says so with a review open, from a mark on the rail and above the review beside its comments, asking again from either", async () => {
		const user = userEvent.setup();
		const { whoami, asked } = refusing();

		const { client } = space(
			ADA,
			[review("r1", "Retry failed webhooks"), question("q1", "First?", ADA)],
			"none",
			whoami,
		);

		show(client, navigation("r1"));
		expect(await screen.findByRole("button", { name: "Expand the inbox list" })).toBeVisible();
		const comments = await screen.findByRole("complementary", { name: "Comments" });
		const notice = await screen.findByText(FAILED);
		expect(screen.getAllByText(FAILED)).toHaveLength(1);
		expect(notice.closest("main")).toBeInstanceOf(HTMLElement);
		const title = screen.getByText("Retry failed webhooks");
		expect(notice.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		expect(holdingBoth(notice, title)?.contains(comments)).toBe(false);

		const mark = screen.getByRole("button", { name: ASK_AGAIN });
		expect(mark.closest("main")).toBeNull();
		expect(mark.closest("aside")).toBeInstanceOf(HTMLElement);
		const first = asked();
		await user.click(mark);
		await waitFor(() => expect(asked()).toBe(first + 1));
		await user.click(await screen.findByRole("button", { name: "Try again" }));
		await waitFor(() => expect(asked()).toBe(first + 2));
	});

	it("says so above the open ask on a phone, and marks it in the bar, asking again from it", async () => {
		const user = userEvent.setup();
		phone();
		const { whoami, asked } = refusing();
		const { client } = space(ADA, [question("q1", "First?", ADA)], "none", whoami);
		show(client, navigation("q1"));
		const notice = await screen.findByText(FAILED);
		expect(screen.getAllByText(FAILED)).toHaveLength(1);
		const main = screen.getByRole("main");
		expect(main).not.toHaveClass("hidden");
		expect(main.contains(notice)).toBe(true);
		const bar = await barOf();
		expect(notice.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
		const first = asked();
		await user.click(within(bar).getByRole("button", { name: ASK_AGAIN }));
		await waitFor(() => expect(asked()).toBe(first + 1));
	});
});

/** What the inbox says once it hears nothing more. */
const STOPPED = "This page has stopped updating";

/** The mark of it where the list can't show it, which follows the inbox again. */
const FOLLOW_AGAIN = `Try again: ${STOPPED}`;

/** The refusal someone taken out of the workspace meets, which no wait changes. */
const REMOVED = new ApiError({
	status: 403,
	code: "not_a_member",
	message: "You're not in this workspace.",
});

/**
 * An inbox that held `open` live, then stopped on `refusal`, as the client's own does: its last state
 * says so, and it fails. Followed again, it says what `again` gives. It counts how often it is
 * followed.
 */
const stopping = (
	open: Array<Ask>,
	refusal: ApiError,
	{
		again = Stream.never,
		whoami,
	}: {
		readonly again?: InboxClient["inbox"];
		readonly whoami?: InboxClient["whoami"];
	} = {},
) => {
	const { client } = space(ADA, open, "none", whoami);
	let followed = 0;

	const live: InboxState = {
		status: "live",
		open,
		recent: [],
		heard: new Map(),
		paused: new Map(),
	};

	const stopped: InboxClient = {
		...client,
		inbox: Stream.suspend(() => {
			followed += 1;

			return followed === 1
				? Stream.make(live, { ...live, status: "stopped" as const, refusal }).pipe(
						Stream.concat(Stream.fail(refusal)),
					)
				: again;
		}),
	};

	return { client: stopped, live, followed: () => followed };
};

describe("an inbox that has stopped", () => {
	afterEach(() => {
		vi.mocked(reloadPage).mockClear();
		vi.unstubAllGlobals();
	});

	it("says so in the list, and why, over the asks it still holds", async () => {
		const { client } = stopping([question("q1", "First?", ADA)], REMOVED);
		show(client, navigation("q1"));
		const notice = await screen.findByText(STOPPED);
		expect(screen.getAllByText(STOPPED)).toHaveLength(1);
		expect(notice.closest("aside")).toBeInstanceOf(HTMLElement);
		expect(screen.getByText(/You're not in this workspace\./)).toBeVisible();
		expect(screen.getAllByText("First?").length).toBeGreaterThan(0);
		expect(screen.queryByRole("button", { name: FOLLOW_AGAIN })).toBeNull();
		insideItsPadding(notice, ".bg-kumo-danger-tint");
	});

	it("is followed again by Try again, its asks staying until news of them comes", async () => {
		const user = userEvent.setup();
		const news = Effect.runSync(SubscriptionRef.make<InboxState | null>(null));

		const { client, live, followed } = stopping([question("q1", "First?", ADA)], REMOVED, {
			again: SubscriptionRef.changes(news).pipe(Stream.filter((state) => state !== null)),
		});

		const tell = (state: InboxState) =>
			act(async () => Effect.runSync(SubscriptionRef.set(news, state)));

		// Loopback has the first no more, as after its owner stopped sharing it meanwhile.
		const gone = new ApiError({ status: 404, code: "ask.not_found", message: "No such ask." });
		show({ ...client, ask: () => Effect.fail(gone) }, navigation());
		await screen.findByText(STOPPED);
		await user.click(screen.getByRole("button", { name: "Try again" }));
		await waitFor(() => expect(followed()).toBe(2));
		// Followed from nothing, as the client follows it: the page goes on showing what it held.
		await tell({ ...live, status: "connecting", open: [] });
		expect(screen.queryByText(STOPPED)).toBeNull();
		expect(screen.getAllByText("First?").length).toBeGreaterThan(0);
		await tell({ ...live, open: [question("q2", "Second?", ADA)] });
		expect((await screen.findAllByText("Second?")).length).toBeGreaterThan(0);
		await waitFor(() => expect(screen.queryByText("First?")).toBeNull());
	});

	it("still holds its asks once it is refused again", async () => {
		const user = userEvent.setup();

		const nothing: InboxState = {
			status: "connecting",
			open: [],
			recent: [],
			heard: new Map(),
			paused: new Map(),
		};

		const { client, followed } = stopping([question("q1", "First?", ADA)], REMOVED, {
			again: Stream.make(nothing, {
				...nothing,
				status: "stopped" as const,
				refusal: REMOVED,
			}).pipe(Stream.concat(Stream.fail(REMOVED))),
		});

		show(client, navigation());
		await screen.findByText(STOPPED);
		await user.click(screen.getByRole("button", { name: "Try again" }));
		await waitFor(() => expect(followed()).toBe(2));
		expect(await screen.findByText(STOPPED)).toBeVisible();
		expect(screen.getAllByText("First?").length).toBeGreaterThan(0);
	});

	it("offers the reload that leads to signing in, once the sign-in is what was refused", async () => {
		const user = userEvent.setup();

		const { client } = stopping(
			[question("q1", "First?", ADA)],
			new ApiError({ status: 401, code: "auth.unauthorized", message: "Not signed in." }),
		);

		show(client, navigation());
		await screen.findByText(STOPPED);
		expect(
			screen.getByText(/sign-in\. Copy anything you.ve typed, then reload to sign in again\.$/),
		).toBeVisible();
		expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
		await user.click(screen.getByRole("button", { name: "Reload" }));
		expect(reloadPage).toHaveBeenCalledTimes(1);
	});

	it("says it once where who is reading was refused too, and asks both again", async () => {
		const user = userEvent.setup();
		const { whoami, asked } = refusing();
		const { client, followed } = stopping([question("q1", "First?", ADA)], REMOVED, { whoami });
		show(client, navigation("q1"));
		await screen.findByText(STOPPED);
		expect(screen.queryByText(FAILED)).toBeNull();
		const first = asked();
		await user.click(screen.getByRole("button", { name: "Try again" }));
		await waitFor(() => expect(followed()).toBe(2));
		await waitFor(() => expect(asked()).toBe(first + 1));
	});

	it("never says there is nothing to answer, as it can't know", async () => {
		const { client } = stopping([], REMOVED);
		show(client, navigation());
		await screen.findByText(STOPPED);
		expect(screen.queryByText("Nothing yet")).toBeNull();
		expect(screen.queryByText("All done")).toBeNull();
	});

	it("says so with a review open, from a mark on the rail and above the review", async () => {
		const user = userEvent.setup();

		const { client, followed } = stopping(
			[review("r1", "Retry failed webhooks"), question("q1", "First?", ADA)],
			REMOVED,
		);

		show(client, navigation("r1"));
		const mark = await screen.findByRole("button", { name: FOLLOW_AGAIN });
		expect(mark.closest("aside")).toBeInstanceOf(HTMLElement);
		const notice = await screen.findByText(STOPPED);
		expect(screen.getAllByText(STOPPED)).toHaveLength(1);
		expect(notice.closest("main")).toBeInstanceOf(HTMLElement);
		await user.click(mark);
		await waitFor(() => expect(followed()).toBe(2));
	});

	it("says so above the open ask on a phone, and marks it in the bar", async () => {
		const user = userEvent.setup();
		phone();
		const { client, followed } = stopping([question("q1", "First?", ADA)], REMOVED);
		show(client, navigation("q1"));
		const notice = await screen.findByText(STOPPED);
		expect(screen.getAllByText(STOPPED)).toHaveLength(1);
		expect(screen.getByRole("main").contains(notice)).toBe(true);
		await user.click(within(await barOf()).getByRole("button", { name: FOLLOW_AGAIN }));
		await waitFor(() => expect(followed()).toBe(2));
	});
});

/** Says the page went online again, as a browser does once its network is back. */
const online = () => window.dispatchEvent(new Event("online"));

/** Says the window has focus again, as a browser does once the person comes back to it. */
const focused = () => window.dispatchEvent(new Event("focus"));

/**
 * The inbox on a client that counts how often it asks Loopback again which code serves it, once
 * drawn, on a page in view, the page's clock then held.
 */
const counting = async () => {
	const made = space(ADA, [question("q1", "First?", ADA)]);
	show(made.client, navigation("q1"));
	await screen.findAllByText("First?");
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

	return made;
};

/** Lets a second go by on the page's held clock. */
const aSecond = () => act(() => vi.advanceTimersByTime(1000));

/** An inbox that has stopped, on a page whose clock is then held, and what it hears followed again. */
const stoppedPage = async (refusal = REMOVED) => {
	const news = Effect.runSync(SubscriptionRef.make<InboxState | null>(null));

	const made = stopping([question("q1", "First?", ADA)], refusal, {
		again: SubscriptionRef.changes(news).pipe(
			Stream.filter((state) => state !== null),
			// One that stops says so last of all, then fails, as the client's own does.
			Stream.flatMap((state) =>
				state.refusal === undefined
					? Stream.make(state)
					: Stream.make(state).pipe(Stream.concat(Stream.fail(state.refusal))),
			),
		),
	});

	show(made.client, navigation());
	const notice = await screen.findByText(STOPPED);
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });

	return {
		...made,
		notice,
		tell: (state: InboxState) => act(async () => Effect.runSync(SubscriptionRef.set(news, state))),
	};
};

const comesBack = async () => {
	await act(async () => focused());
	await aSecond();
};

describe("an inbox that has stopped, as the person comes back to the page", () => {
	afterEach(() => {
		vi.useRealTimers();
		viewed("visible");
	});

	it("is followed again without a press, and shows what's new once it is let in", async () => {
		const { followed, live, tell } = await stoppedPage();
		await comesBack();
		expect(followed()).toBe(2);
		await tell({ ...live, open: [question("q2", "Second?", ADA)] });
		expect(screen.queryByText(STOPPED)).toBeNull();
		expect(screen.getAllByText("Second?").length).toBeGreaterThan(0);
	});

	it("keeps its notice while it is followed, and after it is refused again, so nothing is read out twice", async () => {
		const { followed, live, notice, tell } = await stoppedPage();
		const changes = vi.fn<MutationCallback>();
		const watched = new MutationObserver(changes);
		const aside = notice.closest("aside");
		expect(aside).not.toBeNull();
		watched.observe(aside ?? document.body, {
			childList: true,
			characterData: true,
			subtree: true,
		});
		await comesBack();
		expect(followed()).toBe(2);
		await tell({ ...live, status: "connecting", open: [] });
		expect(screen.getByText(STOPPED)).toBe(notice);
		expect(screen.getAllByText("First?").length).toBeGreaterThan(0);
		await tell({ ...live, status: "stopped", open: [], refusal: REMOVED });
		expect(screen.getByText(STOPPED)).toBe(notice);
		expect(screen.getAllByText("First?").length).toBeGreaterThan(0);
		expect(changes).not.toHaveBeenCalled();
		watched.disconnect();
	});

	it("is followed again for a sign-in that was refused too", async () => {
		const { followed } = await stoppedPage(
			new ApiError({ status: 401, code: "auth.unauthorized", message: "Not signed in." }),
		);

		await comesBack();
		expect(followed()).toBe(2);
	});

	it("is followed again once in ten seconds, however often the person looks", async () => {
		const { followed } = await stoppedPage();
		await comesBack();
		await comesBack();
		await comesBack();
		expect(followed()).toBe(2);
		await act(() => vi.advanceTimersByTime(8000));
		expect(followed()).toBe(2);
		await comesBack();
		expect(followed()).toBe(3);
	});

	it("isn't followed again while nobody looks, nor as the page goes out of view", async () => {
		const { followed } = await stoppedPage();
		await act(() => vi.advanceTimersByTime(60_000));
		await act(async () => viewed("hidden"));
		await act(() => vi.advanceTimersByTime(60_000));
		expect(followed()).toBe(1);
	});

	it("isn't followed anew while it hears what's new", async () => {
		const { followed, live, tell } = await stoppedPage();
		await comesBack();
		await tell(live);
		await act(() => vi.advanceTimersByTime(60_000));
		await comesBack();
		expect(followed()).toBe(2);
	});
});

describe("an inbox coming back into view", () => {
	afterEach(() => {
		vi.useRealTimers();
		viewed("visible");
	});

	it("asks Loopback again, once, as the page comes back into view", async () => {
		const { rechecks } = await counting();
		await act(async () => viewed("hidden"));
		await aSecond();
		expect(rechecks()).toBe(0);
		await act(async () => viewed("visible"));
		await aSecond();
		expect(rechecks()).toBe(1);
		await aSecond();
		expect(rechecks()).toBe(1);
	});

	it("asks Loopback again, once, as the window has focus again", async () => {
		const { rechecks } = await counting();
		await act(async () => focused());
		await aSecond();
		expect(rechecks()).toBe(1);
		await aSecond();
		expect(rechecks()).toBe(1);
	});

	it("asks Loopback again, once, as the page is online again", async () => {
		const { rechecks } = await counting();
		await act(async () => online());
		await aSecond();
		expect(rechecks()).toBe(1);
		await aSecond();
		expect(rechecks()).toBe(1);
	});

	it("asks once for a burst of them, as coming back into view and focus come together, and again for the next", async () => {
		const { rechecks } = await counting();
		await act(async () => {
			viewed("visible");
			focused();
			online();
			focused();
		});
		await aSecond();
		expect(rechecks()).toBe(1);
		await act(async () => focused());
		await aSecond();
		expect(rechecks()).toBe(2);
	});

	it("asks nothing while the page is out of view, nor for a return it left again before asking", async () => {
		const { rechecks } = await counting();
		await act(async () => {
			viewed("hidden");
			focused();
			online();
		});
		await aSecond();
		expect(rechecks()).toBe(0);
		await act(async () => {
			viewed("visible");
			viewed("hidden");
		});
		await aSecond();
		expect(rechecks()).toBe(0);
	});

	it("offers the reload once a recheck hears a later build, with nothing else asked", async () => {
		const { rechecks, deploy } = await counting();
		deploy("available");
		expect(screen.queryByText(UPDATED)).toBeNull();
		await act(async () => focused());
		await aSecond();
		expect(rechecks()).toBe(1);
		vi.useRealTimers();
		expect(await screen.findByText(UPDATED)).toBeInTheDocument();
	});
});
