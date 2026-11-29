import { RegistryProvider } from "@effect/atom-react";
import type { Actor, Ask, InboxState } from "@loopbacktools/client";
import { cleanup, render, screen } from "@testing-library/react";
import { Effect, Stream, SubscriptionRef } from "effect";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Inbox, InboxProvider } from "../src/index.ts";
import type { InboxClient } from "../src/index.ts";
import { noAudience, stamped } from "./host.tsx";

const ADA: Actor = { id: "person-1", name: "Ada" };

const FIRST: Ask = {
	id: "first",
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	owner: ADA.id,
	...stamped(ADA.id),
	thread: [],
	createdAt: new Date(Date.now() - 60_000).toISOString(),
	updatedAt: new Date(Date.now() - 60_000).toISOString(),
	kind: "question",
	prompt: { questions: [{ question: "Question first?" }] },
};

/** What a host starts a workspace no agent has connected to with: beside the list, and in it. */
const EMPTY = {
	list: <p>Three quick steps.</p>,
	main: <h2>{"Let's get you set up."}</h2>,
};

/** A space whose feeds hold `open`, and nothing closed. */
const space = (open: ReadonlyArray<Ask>): InboxClient => {
	const state: InboxState = {
		status: "live",
		open,
		recent: [],
		heard: new Map(),
		paused: new Map(),
	};

	return {
		...noAudience,
		baseUrl: "http://loopback.test",
		whoami: Effect.succeed({ space: "acme", actor: ADA, credential: "person" }),
		snapshot: Effect.die("unused"),
		ask: () => Effect.die("unused"),
		list: () => Effect.succeed({ items: [...open] }),
		reply: () => Effect.die("unused"),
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
		inbox: SubscriptionRef.changes(Effect.runSync(SubscriptionRef.make(state))),
		update: Stream.make("none" as const).pipe(Stream.concat(Stream.never)),
		recheck: Effect.void,
	};
};

/** The inbox as a host keeps it, with its start where it gives one. */
const show = (client: InboxClient, empty: typeof EMPTY | undefined) => {
	function Hosted() {
		const [open, setOpen] = useState<Parameters<typeof Inbox>[0]["selected"]>(null);

		return (
			<Inbox
				selected={open}
				onSelect={setOpen}
				hrefFor={(ask) => `/w/acme/asks/${ask.id}`}
				{...(empty === undefined ? {} : { empty })}
			/>
		);
	}

	render(
		<RegistryProvider>
			<InboxProvider client={client}>
				<div style={{ height: 800 }}>
					<Hosted />
				</div>
			</InboxProvider>
		</RegistryProvider>,
	);
};

/** A screen too narrow for the list and an ask side by side, as a phone's is. */
const phone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

/** The list's pane, beside which a thread opens on a wide screen. */
const list = () => document.querySelector("aside");

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

describe("a host's start, while a workspace has nothing to show", () => {
	it("stands in the list for Nothing yet, and beside it for All done, on a wide screen", async () => {
		show(space([]), EMPTY);
		expect(await screen.findByText("Let's get you set up.")).toBeVisible();
		expect(screen.getByText("Three quick steps.")).toBeVisible();
		expect(list()).toContainElement(screen.getByText("Three quick steps."));
		expect(list()).not.toContainElement(screen.getByText("Let's get you set up."));
		expect(screen.queryByText("Nothing yet")).toBeNull();
		expect(screen.queryByText("All done")).toBeNull();
	});

	it("stands in a phone's list with what it puts beside it, the phone having no room beside it", async () => {
		phone();
		show(space([]), EMPTY);
		expect(await screen.findByText("Let's get you set up.")).toBeVisible();
		expect(list()).toContainElement(screen.getByText("Let's get you set up."));
		expect(screen.queryByText("Three quick steps.")).toBeNull();
		expect(screen.queryByText("Nothing yet")).toBeNull();
	});

	it("gives way to a thread that needs the person, which opens by itself and is listed", async () => {
		show(space([FIRST]), EMPTY);
		expect(await screen.findByRole("heading", { name: "Question first?" })).toBeVisible();
		expect(screen.queryByText("Let's get you set up.")).toBeNull();
		expect(screen.queryByText("Three quick steps.")).toBeNull();
	});

	it("leaves Nothing yet and All done as they are where the host gives none", async () => {
		show(space([]), undefined);
		expect(await screen.findByText("Nothing yet")).toBeVisible();
		expect(screen.getByText("All done")).toBeVisible();
	});
});
