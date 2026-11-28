import { RegistryProvider } from "@effect/atom-react";
import type { Actor, Ask, AskRef, InboxState, ReplyBody } from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Deferred, Effect, Stream, SubscriptionRef } from "effect";
import { useState } from "react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Inbox, InboxProvider, usePaused } from "../src/index.ts";
import type { InboxClient } from "../src/index.ts";
import { Host, noAudience, READER, stamped } from "./host.tsx";

const ADA: Actor = { id: "person-1", name: "Ada" };

const question = (id: string, minutes: number): Ask => {
	const at = new Date(Date.now() - minutes * 60_000).toISOString();

	return {
		id,
		version: 1,
		status: "awaiting_human",
		waiting: true,
		project: "billing-api",
		owner: ADA.id,
		...stamped(ADA.id),
		thread: [],
		createdAt: at,
		updatedAt: at,
		kind: "question",
		prompt: { questions: [{ question: `Question ${id}?` }] },
	};
};

const FIRST = question("first", 10);
const SECOND = question("second", 5);

/** What a host covers the inbox with: hosted's wall, say. */
const COVER = <p>You have 2 questions waiting for you</p>;

/** A space as its client sees it, whose replies land only once a test lets them (`land`). */
const space = (open: ReadonlyArray<Ask>, paused: InboxState["paused"] = new Map()) => {
	const replies: Array<ReplyBody> = [];
	const landed = Effect.runSync(Deferred.make<void>());
	const state: InboxState = { status: "live", open, recent: [], heard: new Map(), paused };
	const inbox = Effect.runSync(SubscriptionRef.make(state));

	const client: InboxClient = {
		...noAudience,
		baseUrl: "http://loopback.test",
		whoami: Effect.succeed({ space: "acme", actor: ADA, credential: "person" }),
		snapshot: Effect.die("unused"),
		ask: () => Effect.die("unused"),
		list: () => Effect.succeed({ items: [...open] }),
		reply: (ref, reply) =>
			Effect.gen(function* () {
				replies.push(reply);
				yield* Deferred.await(landed);

				return { ...(open.find(({ id }) => id === ref.id) ?? FIRST), status: "closed" as const };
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
		inbox: SubscriptionRef.changes(inbox),
		update: Stream.make("none" as const).pipe(Stream.concat(Stream.never)),
		recheck: Effect.void,
	};

	return {
		client,
		replies,
		land: () => act(() => Effect.runPromise(Deferred.succeed(landed, undefined))),
		hear: (next: Partial<InboxState>) =>
			act(() => Effect.runSync(SubscriptionRef.set(inbox, { ...state, ...next }))),
	};
};

/**
 * The inbox as a host keeps it, covered or not as a test says (`cover`), with a page of the host's own
 * open in it where one is (`page`), and each ask it was sent on to.
 */
const show = (
	client: InboxClient,
	{
		selected,
		cover,
		page,
	}: {
		readonly selected: AskRef | null;
		readonly cover?: ReactNode;
		readonly page?: ReactNode;
	},
) => {
	const moves: Array<AskRef | null> = [];

	function Hosted({ over }: { readonly over: ReactNode | undefined }) {
		const [open, setOpen] = useState(selected);

		return (
			<Inbox
				selected={open}
				onSelect={(ask) => {
					moves.push(ask);
					setOpen(ask);
				}}
				hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
				{...(over === undefined ? {} : { cover: over })}
				{...(page === undefined ? {} : { main: page })}
			/>
		);
	}

	const tree = (over: ReactNode | undefined) => (
		<RegistryProvider>
			<InboxProvider client={client}>
				<div style={{ height: 800 }}>
					<Hosted over={over} />
				</div>
			</InboxProvider>
		</RegistryProvider>
	);

	const view = render(tree(cover));

	return { moves, cover: (over: ReactNode | undefined) => view.rerender(tree(over)) };
};

/** The reply dock, docked over the open ask. */
const dock = (): HTMLElement => {
	const found = document.querySelector<HTMLElement>(".surface-dock");

	if (found === null) {
		throw new Error("No dock is drawn.");
	}

	return found;
};

/** The ask open beside the list, by its heading. */
const opened = (id: string) => screen.queryByRole("heading", { name: `Question ${id}?` });

/** The list, where the screen shows it. */
const list = () => screen.queryByRole("navigation", { name: "Threads" });

/** A screen too narrow for the list and an ask side by side, as a phone's is. */
const phone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe("a host's cover", () => {
	it("takes the place of the ask the person has open, which comes back with what they wrote", async () => {
		const user = userEvent.setup();
		const { client, replies } = space([SECOND, FIRST]);
		const host = show(client, { selected: { id: "first", owner: ADA.id } });
		await user.type(await within(await screen.findByRole("main")).findByRole("textbox"), "Use eu");
		host.cover(COVER);
		expect(screen.getByText("You have 2 questions waiting for you")).toBeVisible();
		expect(opened("first")).toBeNull();
		expect(screen.queryByRole("textbox")).toBeNull();
		// The list is there still, with no ask in it marked as the one on screen.
		expect(
			within(screen.getByRole("navigation", { name: "Threads" })).getAllByRole("link"),
		).toHaveLength(2);
		expect(document.querySelector("nav [aria-current]")).toBeNull();
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		host.cover(undefined);
		expect(opened("first")).toBeVisible();
		expect(within(dock()).getByRole("textbox")).toHaveValue("Use eu");
		expect(host.moves).toEqual([]);
		expect(replies).toEqual([]);
	});

	it("opens at its top, however far the ask under it was scrolled", async () => {
		const { client } = space([FIRST]);
		const host = show(client, { selected: { id: "first", owner: ADA.id } });
		expect(await screen.findByRole("heading", { name: "Question first?" })).toBeVisible();
		const main = screen.getByRole("main");
		main.scrollTop = 400;
		host.cover(COVER);
		expect(main.scrollTop).toBe(0);
	});

	it("leaves a page of the host's own where the person is reading it, as it isn't covered", async () => {
		const { client } = space([FIRST]);
		const host = show(client, { selected: null, page: <p>Settings</p> });
		expect(await screen.findByText("Settings")).toBeVisible();
		const main = screen.getByRole("main");
		main.scrollTop = 400;
		host.cover(COVER);
		expect(screen.getByText("Settings")).toBeVisible();
		expect(main.scrollTop).toBe(400);
	});

	it("brings back the ask that had opened by itself, though a newer one came meanwhile", async () => {
		const user = userEvent.setup();
		const { client, hear } = space([FIRST]);
		const host = show(client, { selected: null });
		await user.type(await within(await screen.findByRole("main")).findByRole("textbox"), "Use eu");
		host.cover(COVER);
		expect(opened("first")).toBeNull();
		hear({ open: [SECOND, FIRST] });
		host.cover(undefined);
		expect(opened("first")).toBeVisible();
		expect(within(dock()).getByRole("textbox")).toHaveValue("Use eu");
	});

	it("keeps no ask for when it goes that was never on screen: the newest opens by itself then", async () => {
		const { client, hear } = space([FIRST]);
		const host = show(client, { selected: null, cover: COVER });
		expect(await screen.findByText("You have 2 questions waiting for you")).toBeVisible();
		expect(opened("first")).toBeNull();
		hear({ open: [SECOND, FIRST] });
		host.cover(undefined);
		expect(opened("second")).toBeVisible();
	});

	it("is moved on by no reply that lands under it", async () => {
		const user = userEvent.setup();
		const { client, replies, land } = space([SECOND, FIRST]);
		const host = show(client, { selected: { id: "first", owner: ADA.id } });
		await user.type(await within(await screen.findByRole("main")).findByRole("textbox"), "Use eu");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await waitFor(() => expect(replies).toHaveLength(1));
		host.cover(COVER);
		await land();
		expect(screen.getByText("You have 2 questions waiting for you")).toBeVisible();
		expect(host.moves).toEqual([]);
	});

	it("takes a phone's screen, over an open ask and over the list", async () => {
		phone();
		const { client } = space([FIRST]);
		const host = show(client, { selected: null });
		expect(await screen.findByRole("navigation", { name: "Threads" })).toBeVisible();
		host.cover(COVER);
		expect(screen.getByText("You have 2 questions waiting for you")).toBeVisible();
		expect(list()).not.toBeNull();
		expect(list()?.closest(".hidden")).toBeInstanceOf(HTMLElement);
		expect(screen.getByRole("main")).not.toHaveClass("hidden");
		cleanup();
		const asked = show(client, { selected: { id: "first", owner: ADA.id } });
		expect(await screen.findByRole("heading", { name: "Question first?" })).toBeVisible();
		asked.cover(COVER);
		expect(screen.getByText("You have 2 questions waiting for you")).toBeVisible();
		expect(opened("first")).toBeNull();
	});
});

/** Until when the person's own asks are paused, said on the page. */
function Says() {
	return <output>{usePaused() ?? "carrying on"}</output>;
}

/** The page of someone whose feeds say these people's asks are paused. */
const says = (paused: InboxState["paused"]) => {
	const state: InboxState = { status: "live", open: [], recent: [], heard: new Map(), paused };

	render(
		<Host inbox={Stream.make(state).pipe(Stream.concat(Stream.never))} reader={READER}>
			<Says />
		</Host>,
	);
};

describe("whether the person's own asks are paused", () => {
	const UNTIL = new Date(Date.now() + 5 * 24 * 3_600_000).toISOString();

	it("is until when, as the feeds say", async () => {
		says(new Map([["person-1", UNTIL]]));
		expect(await screen.findByText(UNTIL)).toBeVisible();
	});

	it("is not while only another person's are", async () => {
		says(new Map([["person-2", UNTIL]]));
		await act(() => Promise.resolve());
		expect(screen.getByText("carrying on")).toBeVisible();
	});

	it("ends by the page's clock, no one saying so", async () => {
		const soon = new Date(Date.now() + 1500).toISOString();
		says(new Map([["person-1", soon]]));
		expect(await screen.findByText(soon)).toBeVisible();
		expect(await screen.findByText("carrying on", {}, { timeout: 4000 })).toBeVisible();
	});
});
