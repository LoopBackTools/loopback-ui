import { RegistryProvider } from "@effect/atom-react";
import { make } from "@loopbacktools/client";
import type { ReviewAsk, Whoami } from "@loopbacktools/client";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect } from "effect";
import { useEffect } from "react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InboxProvider, NavigationContext } from "../src/context.tsx";
import type { InboxClient } from "../src/state.ts";
import { AskDetail } from "../src/detail.tsx";
import { useWorkings } from "../src/diagram/working.ts";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { forgetDrafts } from "../src/drafts.ts";
import { fakeRooms } from "./fake-room.ts";
import { Host, stamped, stayPut } from "./host.tsx";

/** Long enough for Mermaid to load and say what type the diagram is. */
const PARSED = { timeout: 15_000 };

const person = (id: string): Whoami => ({ space: "acme", actor: { id }, credential: "person" });
const ADA = person("ada");
const BO = person("bo");

const FLOW = "flowchart TD\n  stripe --> webhooks";
const at = new Date().toISOString();

/** A review of one diagram Ada's agent asked for, which Bo may decide too: each may edit it. */
const drawing = (id: string): ReviewAsk => ({
	...stamped("ada", { workspace: true, groups: [], canDecide: true }, "bo"),
	id,
	kind: "review",
	plan: false,
	version: 1,
	waiting: true,
	thread: [],
	project: "billing-api",
	owner: "ada",
	status: "awaiting_human",
	createdAt: at,
	updatedAt: at,
	prompt: {
		title: "Webhook retries",
		content: [{ type: "diagram", syntax: "mermaid", source: FLOW }],
	},
});

/**
 * The ask's one working diagram, as the page holds it for `reader`, or for whoever the test's own
 * Loopback says once it does.
 */
const opened = async (ask: ReviewAsk, reader?: Whoami) => {
	const { result, unmount } = renderHook(() => useWorkings(ask).get(1), {
		wrapper: ({ children }: { readonly children: ReactNode }) =>
			reader === undefined ? <Host>{children}</Host> : <Host reader={reader}>{children}</Host>,
	});

	await waitFor(() => expect(result.current).toBeDefined(), PARSED);

	return { working: () => result.current, unmount };
};

/** One edit of the diagram, which no room hears of: a box the person added and didn't send. */
const adds = (working: WorkingDocument | undefined, box: string) =>
	act(() => {
		const end = working?.source().length ?? 0;

		expect(
			working?.edit({
				changes: [{ from: end, to: end, insert: `\n  webhooks --> ${box}` }],
				says: `added ${box}`,
			}),
		).toBe("applied");
	});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

describe("a diagram's edits not sent yet", () => {
	it("are there again for the same reader, for as long as the tab is open", async () => {
		const ask = drawing("a-again");
		const first = await opened(ask, ADA);
		adds(first.working(), "retries");
		first.unmount();
		expect((await opened(ask, ADA)).working()?.source()).toContain("retries");
	}, 30_000);

	it("go as the person signs out, for whoever signs in next, themselves included", async () => {
		const ask = drawing("a-signed-out");
		const first = await opened(ask, ADA);
		adds(first.working(), "retries");
		first.unmount();
		forgetDrafts();
		const next = await opened(ask, BO);
		expect(next.working()?.source()).toBe(FLOW);
		next.unmount();
		expect((await opened(ask, ADA)).working()?.source()).toBe(FLOW);
	}, 30_000);

	it("are never another account's in the same tab, and are there again on switching back", async () => {
		const ask = drawing("a-switched");
		const first = await opened(ask, ADA);
		adds(first.working(), "retries");
		first.unmount();
		const other = await opened(ask, BO);
		expect(other.working()?.source()).toBe(FLOW);
		adds(other.working(), "alerts");
		other.unmount();
		const back = await opened(ask, ADA);
		expect(back.working()?.source()).toContain("retries");
		expect(back.working()?.source()).not.toContain("alerts");
	}, 30_000);

	it("go for one account alone as that one signs out, and stay for the others", async () => {
		const ask = drawing("a-one-out");
		const first = await opened(ask, ADA);
		adds(first.working(), "retries");
		first.unmount();
		const other = await opened(ask, BO);
		adds(other.working(), "alerts");
		other.unmount();
		forgetDrafts("ada");
		const stays = await opened(ask, BO);
		expect(stays.working()?.source()).toContain("alerts");
		stays.unmount();
		expect((await opened(ask, ADA)).working()?.source()).toBe(FLOW);
	}, 30_000);

	it("are held on the diagram shown before Loopback said who is reading, which is drawn once", async () => {
		const whoami = Promise.withResolvers<Response>();

		vi.stubGlobal("fetch", async (url: string) =>
			url.endsWith("/whoami") ? whoami.promise : new Response(null, { status: 404 }),
		);

		const ask = drawing("a-late");
		const shown = await opened(ask);
		const before = shown.working();
		await act(async () => whoami.resolve(Response.json(ADA)));
		// Long enough for a second one to have been made, had the first been let go.
		await new Promise((resolve) => {
			setTimeout(resolve, 500);
		});
		expect(shown.working()).toBe(before);
		adds(shown.working(), "retries");
		shown.unmount();
		vi.unstubAllGlobals();
		expect((await opened(ask, BO)).working()?.source()).toBe(FLOW);
		cleanup();
		expect((await opened(ask, ADA)).working()).toBe(before);
	}, 30_000);
});

/** A client `reader` is signed in with, as a deployment makes one for each account. */
const clientOf = (reader: Whoami, whoami = Effect.succeed(reader)): InboxClient => ({
	...make({ baseUrl: "http://loopback.test", token: reader.actor.id }),
	whoami,
	room: fakeRooms().room,
});

/** The ask as the page draws it, through `client`, and its one working diagram as it is held then. */
const page = () => {
	let working: WorkingDocument | undefined;

	function Peek({ ask }: { readonly ask: ReviewAsk }) {
		const now = useWorkings(ask).get(1);

		useEffect(() => {
			working = now;
		}, [now]);

		return null;
	}

	return {
		working: () => working,
		of: (ask: ReviewAsk, client: InboxClient) => (
			<RegistryProvider>
				<InboxProvider client={client}>
					<NavigationContext value={stayPut}>
						<AskDetail ask={ask} />
						<Peek ask={ask} />
					</NavigationContext>
				</InboxProvider>
			</RegistryProvider>
		),
	};
};

/** What the diagram's boxes are called, as it is drawn now. */
const boxes = (): string =>
	screen
		.queryAllByRole("group")
		.map((one) => one.getAttribute("aria-label") ?? "")
		.filter((name) => /stripe|webhooks|retries/.test(name))
		.join(" | ");

/** Everything the diagram has shown from now on, up to when `done` holds and a second after it. */
const shownUntil = async (change: () => void, done: () => void): Promise<string> => {
	const seen: Array<string> = [];
	const watched = new MutationObserver(() => seen.push(boxes()));
	watched.observe(document.body, { childList: true, subtree: true, attributes: true });
	change();
	seen.push(boxes());
	await waitFor(done, PARSED);
	await new Promise((resolve) => {
		setTimeout(resolve, 1000);
	});
	watched.disconnect();

	return seen.join("\n");
};

/** Ada's page, on which she adds a box and doesn't send it. */
const edited = async (ask: ReviewAsk) => {
	const { working, of } = page();
	const shown = render(of(ask, clientOf(ADA)));
	await waitFor(() => expect(boxes()).toContain("webhooks"), PARSED);
	await waitFor(() => expect(working()).toBeDefined(), PARSED);
	adds(working(), "retries");
	await waitFor(() => expect(boxes()).toContain("retries"), PARSED);

	return { ...shown, working, of };
};

const drawn = () => expect(boxes()).toContain("webhooks");

describe("a diagram as it was last drawn, with an edit not sent yet", () => {
	beforeEach(() => {
		vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
	});

	it("isn't shown to whoever signs in next, not even at first, themselves included", async () => {
		const ask = drawing("d-signed-out");
		await edited(ask);
		cleanup();
		forgetDrafts();
		const seen = await shownUntil(() => render(page().of(ask, clientOf(BO))), drawn);
		expect(seen).not.toContain("retries");
		cleanup();
		const again = await shownUntil(() => render(page().of(ask, clientOf(ADA))), drawn);
		expect(again).not.toContain("retries");
	}, 60_000);

	it("isn't shown to another account switched to, and is there again at once on switching back", async () => {
		const ask = drawing("d-switched");
		await edited(ask);
		cleanup();
		const seen = await shownUntil(() => render(page().of(ask, clientOf(BO))), drawn);
		expect(seen).not.toContain("retries");
		cleanup();
		render(page().of(ask, clientOf(ADA)));
		await waitFor(() => expect(boxes()).toContain("retries"), PARSED);
	}, 60_000);

	it("goes where the account changes under an open page, as by a switch in another tab", async () => {
		const ask = drawing("d-other-tab");
		const { rerender, of, working } = await edited(ask);

		const seen = await shownUntil(
			() => rerender(of(ask, clientOf(BO))),
			() => expect(working()?.source()).toBe(FLOW),
		);

		expect(seen).not.toContain("retries");
		expect(boxes()).toContain("webhooks");
	}, 60_000);

	it("goes before Loopback has said who the other account is", async () => {
		const ask = drawing("d-not-said");
		const { rerender, of } = await edited(ask);
		const seen = await shownUntil(() => rerender(of(ask, clientOf(BO, Effect.never))), drawn);
		expect(seen).not.toContain("retries");
	}, 60_000);
});

const box = () => screen.getByRole("textbox", { name: "Comment on the review" });
const diagram = () => screen.getAllByRole("group", { name: /webhooks/ })[0];

describe("an ask opened before Loopback has said who is reading", () => {
	it("isn't drawn a second time once it does, so the box being typed in stays that one", async () => {
		vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));

		const ask = drawing("w-first");
		const whoami = Promise.withResolvers<Whoami>();
		const user = userEvent.setup();
		render(
			page().of(
				ask,
				clientOf(
					ADA,
					Effect.promise(async () => whoami.promise),
				),
			),
		);
		await waitFor(drawn, PARSED);

		const before = { box: box(), diagram: diagram() };
		await user.type(box(), "Warmer, please");
		expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull();

		await act(async () => whoami.resolve(ADA));
		await screen.findByRole("button", { name: /^Approve/ });
		expect(box()).toBe(before.box);
		expect(diagram()).toBe(before.diagram);
		expect(document.activeElement).toBe(before.box);
	}, 30_000);

	it("keeps the words typed meanwhile from another account that takes the first one's place", async () => {
		vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
		localStorage.clear();

		const ask = drawing("w-other");
		const user = userEvent.setup();
		const { of } = page();
		const { rerender } = render(of(ask, clientOf(ADA, Effect.never)));
		await waitFor(drawn, PARSED);
		await user.type(box(), "Warmer, please");
		rerender(of(ask, clientOf(BO)));
		await screen.findByRole("button", { name: /^Approve/ });
		expect(box()).toHaveProperty("value", "");
		expect(JSON.stringify(Object.entries(localStorage))).not.toContain("Warmer");
	}, 30_000);
});
