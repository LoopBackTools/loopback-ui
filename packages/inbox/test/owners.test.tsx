import type {
	ActionAsk,
	Actor,
	Ask,
	AskRef,
	Audience,
	InboxState,
	QuestionAsk,
	ReviewAsk,
	Snapshot,
	UpdateAsk,
} from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Stream } from "effect";
import type { Types } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxNavigation } from "../src/context.tsx";
import { AskDetail } from "../src/detail.tsx";
import { Inbox } from "../src/index.ts";
import { AskList } from "../src/list.tsx";
import { FeedSocket, ticketFor } from "./feed.ts";
import { Host, stamped } from "./host.tsx";

/** The person reading, as `whoami` names them. */
const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

/** A colleague, whose agent asks in the same workspace and shares its asks with Ada. */
const BEA: Actor = { id: "bea", name: "Bea Ortiz" };

/** A PNG's signature: enough of an image for the inbox to take it as one. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const SHARED: Audience = { workspace: true, groups: [], canDecide: true };

/** What the server stamps on an ask in `owner`'s store, shared as `audience` says, for Ada to do. */
const adaMay = (owner: string, audience: Audience) => stamped(owner, audience, ADA.id).permissions;

/** A question in `owner`'s store, with id q1 unless a test says, shared with the workspace. */
const question = (owner: Actor, text: string, extra: Partial<QuestionAsk> = {}): QuestionAsk => ({
	id: "q1",
	kind: "question",
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	client: "claude-code 2.0.31",
	raisedBy: owner,
	owner: owner.id,
	audience: SHARED,
	permissions: adaMay(owner.id, extra.audience ?? SHARED),
	thread: [],
	createdAt: minutesAgo(5),
	updatedAt: minutesAgo(5),
	prompt: { questions: [{ question: text, options: [{ label: "Yes" }, { label: "No" }] }] },
	...extra,
});

/** A review in `owner`'s store showing the upload u-shot, with id r1. */
const shot = (owner: Actor): ReviewAsk => ({
	id: "r1",
	kind: "review",
	plan: false,
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	raisedBy: owner,
	owner: owner.id,
	audience: SHARED,
	permissions: adaMay(owner.id, SHARED),
	thread: [],
	createdAt: minutesAgo(5),
	updatedAt: minutesAgo(5),
	prompt: {
		title: `${owner.name}'s pricing page`,
		content: [{ type: "image", uploadId: "u-shot", caption: `${owner.name}'s shot` }],
	},
});

/** Every request but `whoami` and a feed's ticket: its method and its URL, path and query. */
let requests: Array<{ method: string; url: string }> = [];

/** How Loopback answers each request, by its method and path: else a 404. */
let answers = new Map<string, (url: URL) => Response>();

/** What a page of a list waits on before it answers: nothing, unless `snapshots` holds it. */
let pagesHeld: Promise<void> = Promise.resolve();

beforeEach(() => {
	requests = [];
	answers = new Map();
	pagesHeld = Promise.resolve();
	FeedSocket.opened = [];
	vi.stubGlobal("fetch", async (href: string, init?: RequestInit) => {
		const url = new URL(href);
		const path = url.pathname.replace(/^\/api\/v1/, "");

		if (path === "/whoami") {
			return Response.json({ space: "acme", actor: ADA, credential: "person" });
		}

		if (path === "/events/tickets") {
			return ticketFor(href);
		}

		const method = init?.method ?? "GET";
		requests.push({ method, url: `${path}${url.search}` });

		if (path.startsWith("/files/")) {
			return new Response(PNG, { headers: { "content-type": "image/png" } });
		}

		if (path === "/asks") {
			await pagesHeld;
		}

		const answer = answers.get(`${method} ${path}`);

		return answer === undefined
			? Response.json({ code: "ask.not_found", message: "No such ask." }, { status: 404 })
			: answer(url);
	});
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	localStorage.clear();
});

/** Where the app puts an ask: its id, and its owner. */
const hrefFor = (ref: AskRef) => `/w/acme/asks/${ref.id}?owner=${ref.owner}`;

/** An inbox's state, live, holding `open`. */
const live = (open: ReadonlyArray<Ask>): InboxState => ({
	status: "live",
	open: [...open],
	recent: [],
	heard: new Map(),
});

/** An inbox holding `open`, in a host that opens `selected`. */
const inboxOf = (
	open: ReadonlyArray<Ask>,
	selected: AskRef | null,
	onSelect: InboxNavigation["onSelect"],
) => (
	<Host inbox={Stream.make(live(open)).pipe(Stream.concat(Stream.never))}>
		<div style={{ height: 600 }}>
			<Inbox selected={selected} onSelect={onSelect} hrefFor={hrefFor} />
		</div>
	</Host>
);

describe("asks named by owner and id", () => {
	it("shows two asks from two owners with one id as two rows, each opening its own", async () => {
		const user = userEvent.setup();
		const mine = question(ADA, "Ship the retry queue behind a flag first?");
		const theirs = question(BEA, "Keep dead letters for 30 days or for good?");
		const onSelect = vi.fn<InboxNavigation["onSelect"]>();
		const { rerender } = render(inboxOf([mine, theirs], null, onSelect));

		const mineRow = await screen.findByRole("link", { name: /Ship the retry queue/ });
		const theirRow = screen.getByRole("link", { name: /Keep dead letters/ });
		expect(mineRow).toHaveAttribute("href", "/w/acme/asks/q1?owner=ada");
		expect(theirRow).toHaveAttribute("href", "/w/acme/asks/q1?owner=bea");

		await user.click(theirRow);
		expect(onSelect).toHaveBeenLastCalledWith({ id: "q1", owner: "bea" });
		await user.click(mineRow);
		expect(onSelect).toHaveBeenLastCalledWith({ id: "q1", owner: "ada" });

		rerender(inboxOf([mine, theirs], { id: "q1", owner: "bea" }, onSelect));
		expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
			"Keep dead letters for 30 days or for good?",
		);
		rerender(inboxOf([mine, theirs], { id: "q1", owner: "ada" }, onSelect));
		await waitFor(() =>
			expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
				"Ship the retry queue behind a flag first?",
			),
		);
	});

	it("sends a reply on another owner's shared ask to that owner's store", async () => {
		const user = userEvent.setup();
		const theirs = question(BEA, "Keep dead letters for 30 days or for good?");
		answers.set("POST /asks/q1/reply", () =>
			Response.json({ ...theirs, status: "closed", closedAt: minutesAgo(0) }),
		);
		render(
			<Host>
				<AskDetail ask={theirs} />
			</Host>,
		);
		await user.click(await screen.findByRole("button", { name: /Yes/ }));
		await waitFor(() =>
			expect(requests).toContainEqual({ method: "POST", url: "/asks/q1/reply?owner=bea" }),
		);
	});

	it("keeps what the person writes by the ask's owner and id", async () => {
		const user = userEvent.setup();
		render(
			<Host>
				<AskDetail ask={question(BEA, "Keep dead letters for 30 days or for good?")} />
			</Host>,
		);
		const box = await screen.findByRole("textbox", { name: "Your answer" });
		expect(box).toHaveValue("");
		await user.type(box, "Thirty days");
		// One question's words are the dock's box's, kept as its own whatever the ask holds.
		expect(localStorage.getItem('loopback.draft.ada.["bea","q1"].comment')).toBe(
			JSON.stringify("Thirty days"),
		);
	});

	it("loads an upload from the store of the ask that shows it", async () => {
		render(
			<Host>
				<AskDetail ask={shot(ADA)} />
				<AskDetail ask={shot(BEA)} />
			</Host>,
		);
		await waitFor(() =>
			expect(
				requests
					.filter((each) => each.url.startsWith("/files/"))
					.toSorted((a, b) => a.url.localeCompare(b.url)),
			).toEqual([
				{ method: "GET", url: "/files/u-shot?owner=ada" },
				{ method: "GET", url: "/files/u-shot?owner=bea" },
			]),
		);
	});
});

const action = (status: "awaiting_human" | "closed"): Ask => {
	const opened: Types.Mutable<Omit<Extract<Ask, { readonly kind: "action" }>, "prompt">> = {
		id: "a1",
		kind: "action",
		status,
		version: 1,
		waiting: status !== "closed",
		project: "billing-api",
		raisedBy: BEA,
		owner: BEA.id,
		audience: SHARED,
		permissions: adaMay(BEA.id, SHARED),
		thread: [],
		createdAt: minutesAgo(5),
		updatedAt: minutesAgo(status === "closed" ? 0 : 5),
	};

	if (status === "closed") {
		opened.closedAt = minutesAgo(0);
	}

	return {
		...opened,
		prompt: { title: "Add the Stripe test key to the vault", steps: "1. Open the vault." },
	};
};

const states = (...open: Array<ReadonlyArray<Ask>>) =>
	Stream.fromIterable(
		open.map((asks): InboxState => ({
			status: "live",
			open: asks.filter((ask) => ask.status !== "closed"),
			recent: asks.filter((ask) => ask.status === "closed"),
			heard: new Map(),
		})),
	).pipe(Stream.concat(Stream.never));

describe("what is kept for an ask that closes", () => {
	/** An action in Bea's store, open, whose reply the person was writing. */
	const keys = ['loopback.draft.ada.["bea","a1"].comment', 'loopback.draft.ada.["bea","a1"].ticks'];

	const keep = () => {
		localStorage.setItem(keys[0] ?? "", JSON.stringify("sk_test_51Hx9fKz8"));
		localStorage.setItem(keys[1] ?? "", JSON.stringify({ version: 1, items: [0] }));
		localStorage.setItem(
			'loopback.draft.ada.["bea","q1"].comment',
			JSON.stringify("Another ask's"),
		);
	};

	it("keeps an open ask's draft", async () => {
		keep();
		render(
			<Host inbox={states([action("awaiting_human")])}>
				<div style={{ height: 600 }}>
					<Inbox selected={null} onSelect={() => {}} hrefFor={hrefFor} />
				</div>
			</Host>,
		);
		await screen.findAllByText("Add the Stripe test key to the vault");
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 50);
				}),
		);
		expect(keys.map((key) => localStorage.getItem(key) !== null)).toEqual([true, true]);
	});

	it("lets go of everything kept for an ask once it closes, however it closed, a secret included", async () => {
		keep();
		render(
			<Host inbox={states([action("awaiting_human")], [action("closed")])}>
				<div style={{ height: 600 }}>
					<Inbox selected={null} onSelect={() => {}} hrefFor={hrefFor} />
				</div>
			</Host>,
		);
		await waitFor(() => expect(keys.map((key) => localStorage.getItem(key))).toEqual([null, null]));
		expect(localStorage.getItem('loopback.draft.ada.["bea","q1"].comment')).not.toBeNull();
	});

	it("lets go of drafts kept in a shape from before they were kept by reader, a secret included, with no ask closed", async () => {
		keep();

		// Kept by the ask's owner and id with no reader, and before that by the ask's id alone.
		const old = ['loopback.draft.["bea","a1"].comment', "loopback.draft.q1.comment"];

		localStorage.setItem(old[0] ?? "", JSON.stringify("sk_live_51Hx9fKz8abcdefgh"));
		localStorage.setItem(old[1] ?? "", JSON.stringify("Thirty days"));
		render(
			<Host inbox={states([action("awaiting_human")])}>
				<div style={{ height: 600 }}>
					<Inbox selected={null} onSelect={() => {}} hrefFor={hrefFor} />
				</div>
			</Host>,
		);
		await waitFor(() => expect(old.map((key) => localStorage.getItem(key))).toEqual([null, null]));
		expect(keys.map((key) => localStorage.getItem(key) !== null)).toEqual([true, true]);
		expect(localStorage.getItem('loopback.draft.ada.["bea","q1"].comment')).not.toBeNull();
	});

	it("lets go of what is kept for a closed ask opened from outside the lists", async () => {
		keep();
		render(
			<Host>
				<AskDetail ask={action("closed")} />
			</Host>,
		);
		await waitFor(() => expect(keys.map((key) => localStorage.getItem(key))).toEqual([null, null]));
	});
});

/** The inbox, live on the real client, as a host draws it. */
const showLive = () => {
	vi.stubGlobal("WebSocket", FeedSocket);
	render(
		<Host>
			<div style={{ height: 600 }}>
				<Inbox selected={null} onSelect={() => {}} hrefFor={hrefFor} />
			</div>
		</Host>,
	);
};

/**
 * Both feeds' first snapshots, the person's own as given, the workspace's empty, with the asks they
 * list. A snapshot on either feed lets go of every page loaded before it, so a page that landed
 * between the two would rightly be asked for again: the feeds come in in either order, so a page
 * the inbox asks for waits until both are in, which they are once it stops connecting and lists
 * the asks.
 */
const snapshots = async (own: Snapshot) => {
	await waitFor(() =>
		expect(FeedSocket.opened.map((each) => each.feed).toSorted()).toEqual(["own", "workspace"]),
	);
	const held = Promise.withResolvers<void>();
	pagesHeld = held.promise;

	act(() => {
		FeedSocket.of("own").frame({ type: "snapshot", snapshot: own });
		FeedSocket.of("workspace").frame({ type: "snapshot", snapshot: { open: [], recent: [] } });
	});
	await screen.findByRole("navigation", { name: "Asks" });
	held.resolve();
};

const closed = (id: string, minutes: number): QuestionAsk => ({
	...question(ADA, `Closed question ${id}?`, { id }),
	status: "closed",
	waiting: false,
	closedAt: minutesAgo(minutes),
});

/** `count` open questions of Ada's, the newest first, a minute apart. */
const opens = (count: number, from = 0): Array<QuestionAsk> =>
	Array.from({ length: count }, (_, at) => ({
		...question(ADA, `Open question ${from + at + 1}?`, { id: `q-${from + at + 1}` }),
		createdAt: minutesAgo(from + at + 1),
		updatedAt: minutesAgo(from + at + 1),
	}));

describe("a list that comes back short", () => {
	it("loads the next page of Recent once when its snapshot has few asks and more to come", async () => {
		answers.set("GET /asks", () => Response.json({ items: [closed("r-older", 600)] }));
		showLive();
		const newest = closed("r-newest", 10);
		await snapshots({
			open: [],
			recent: [newest],
			nextRecent: `${Date.parse(newest.closedAt ?? "")}_r-newest`,
		});
		await waitFor(() =>
			expect(requests).toEqual([
				{
					method: "GET",
					url: `/asks?before=${Date.parse(newest.closedAt ?? "")}_r-newest&limit=50`,
				},
			]),
		);
		// The page ends the list: nothing more is asked for.
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 50);
				}),
		);
		expect(requests).toHaveLength(1);
	});

	it("follows the open asks past the snapshot's first page to the end, whatever its length", async () => {
		const first = opens(50);
		const last = first.at(-1);
		const cursor = `${Date.parse(last?.createdAt ?? "")}_${last?.id}`;
		answers.set("GET /asks", () => Response.json({ items: opens(1, 50) }));
		showLive();
		await snapshots({ open: first, recent: [], nextOpen: cursor });
		await waitFor(() =>
			expect(requests).toEqual([
				{ method: "GET", url: `/asks?open=true&before=${cursor}&limit=50` },
			]),
		);
		expect(await screen.findByRole("heading", { name: /Your turn/ })).toHaveTextContent(
			"Your turn51",
		);
	});

	it("loads the open asks past the first page again after a reconnect's snapshot lets them go", async () => {
		const first = opens(50);
		const last = first.at(-1);
		const cursor = `${Date.parse(last?.createdAt ?? "")}_${last?.id}`;
		answers.set("GET /asks", () => Response.json({ items: opens(1, 50) }));
		showLive();
		await snapshots({ open: first, recent: [], nextOpen: cursor });
		await waitFor(() =>
			expect(screen.getByRole("heading", { name: /Your turn/ })).toHaveTextContent("Your turn51"),
		);
		// The person's feed reconnects: the server sends the same snapshot again, its first page and its
		// place.
		act(() => {
			FeedSocket.of("own").frame({
				type: "snapshot",
				snapshot: { open: first, recent: [], nextOpen: cursor },
			});
		});
		await waitFor(() =>
			expect(requests).toEqual([
				{ method: "GET", url: `/asks?open=true&before=${cursor}&limit=50` },
				{ method: "GET", url: `/asks?open=true&before=${cursor}&limit=50` },
			]),
		);
		await waitFor(() =>
			expect(screen.getByRole("heading", { name: /Your turn/ })).toHaveTextContent("Your turn51"),
		);
	});

	it("never follows a place a page leaves the open list carrying on from again", async () => {
		const first = opens(50);
		const last = first.at(-1);
		const cursor = `${Date.parse(last?.createdAt ?? "")}_${last?.id}`;
		// A server at fault: every page brings one ask and says the list carries on from where it was.
		answers.set("GET /asks", () =>
			requests.length > 400
				? Response.json({ items: [] })
				: Response.json({ items: opens(1, 50 + requests.length), nextBefore: cursor }),
		);
		showLive();
		await snapshots({ open: first, recent: [], nextOpen: cursor });
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 1000);
				}),
		);
		const settled = requests.length;
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 1000);
				}),
		);
		expect(requests.length).toBe(settled);
		// The client's own `more` reads on to a page's worth; the inbox asks for that place no more.
		expect(settled).toBeLessThanOrEqual(60);
	});

	it("tries a page that failed again, and says so while it hasn't loaded", async () => {
		const user = userEvent.setup();
		const first = opens(50);
		const last = first.at(-1);
		const cursor = `${Date.parse(last?.createdAt ?? "")}_${last?.id}`;
		let up = false;
		answers.set("GET /asks", () =>
			up
				? Response.json({ items: opens(1, 50) })
				: Response.json({ code: "unavailable", message: "Try again soon." }, { status: 503 }),
		);
		showLive();
		await snapshots({ open: first, recent: [], nextOpen: cursor });
		// Tried more than once before it says so.
		const alert = await screen.findByRole("alert", {}, { timeout: 5000 });
		expect(alert).toHaveTextContent("Some asks didn't load.");
		expect(
			requests.filter((each) => each.url.startsWith("/asks?open=true")).length,
		).toBeGreaterThan(1);
		up = true;
		await user.click(within(alert).getByRole("button", { name: "Try again" }));
		await waitFor(() =>
			expect(screen.getByRole("heading", { name: /Your turn/ })).toHaveTextContent("Your turn51"),
		);
		expect(screen.queryByRole("alert")).toBeNull();
	});

	it("loads the next page of the open asks once when its snapshot has few and more to come", async () => {
		answers.set("GET /asks", () =>
			Response.json({ items: [question(ADA, "An older question?", { id: "q-older" })] }),
		);
		showLive();
		const newest = question(ADA, "The newest question?", { id: "q-newest" });
		await snapshots({
			open: [newest],
			recent: [],
			nextOpen: `${Date.parse(newest.createdAt)}_q-newest`,
		});
		await waitFor(() =>
			expect(requests).toEqual([
				{
					method: "GET",
					url: `/asks?open=true&before=${Date.parse(newest.createdAt)}_q-newest&limit=50`,
				},
			]),
		);
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 50);
				}),
		);
		expect(requests).toHaveLength(1);
	});
});

const show = (ask: Ask) =>
	render(
		<Host>
			<AskDetail ask={ask} />
		</Host>,
	);

/** Once `whoami` has answered, which says whose the ask is. */
const known = () =>
	waitFor(() => expect(screen.queryByRole("button", { name: /^Send/ })).toBeNull());

/** A review in Bea's store of a plan's words and a file's lines, shared with the workspace. */
const review = (audience: Audience): ReviewAsk => ({
	...shot(BEA),
	audience,
	permissions: adaMay(BEA.id, audience),
	prompt: {
		title: "Retry webhooks from a queue",
		content: [
			{ type: "markdown", text: "The handler sends a failed event to RETRIES." },
			{ type: "code", filename: "src/retry.ts", startLine: 42, code: "export const MAX = 6;" },
		],
	},
});

/** An action in Bea's store, shared with the workspace as `audience` says. */
const actionFor = (audience: Audience): ActionAsk => ({
	id: "a1",
	kind: "action",
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	raisedBy: BEA,
	owner: BEA.id,
	audience,
	permissions: adaMay(BEA.id, audience),
	thread: [],
	createdAt: minutesAgo(5),
	updatedAt: minutesAgo(5),
	prompt: { title: "Add the Stripe test key to the vault", steps: "1. Open the vault." },
});

/** An update in `owner`'s store, unread, shared with the workspace as `audience` says. */
const update = (owner: Actor, id: string, audience: Audience = SHARED): UpdateAsk => ({
	id,
	kind: "update",
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	raisedBy: owner,
	owner: owner.id,
	audience,
	permissions: adaMay(owner.id, audience),
	thread: [],
	createdAt: minutesAgo(5),
	updatedAt: minutesAgo(5),
	prompt: { title: `${owner.name}'s retries are live`, body: "Landing first time." },
});

/** An ask of a kind this page can't read, in `owner`'s store, with what the server stamps for Ada. */
const unknown = (owner: Actor): Ask => ({
	kind: "unknown",
	was: "poll",
	id: "x1",
	status: "awaiting_human",
	waiting: true,
	owner: owner.id,
	permissions: adaMay(owner.id, SHARED),
	createdAt: minutesAgo(5),
	updatedAt: minutesAgo(5),
});

describe("an ask shared with the person", () => {
	it("offers a colleague only Ask back and the box on a question that doesn't let them decide", async () => {
		show(
			question(BEA, "Keep dead letters for 30 days or for good?", {
				audience: { ...SHARED, canDecide: false },
			}),
		);
		await known();
		expect(screen.getByRole("textbox", { name: "Comment" })).toBeVisible();
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeVisible();
		expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull();
		// Picking a choice would send an answer the colleague may not give.
		expect(screen.getByRole("button", { name: /Yes/ })).toBeDisabled();
		expect(screen.queryByText(/Picking a choice sends it/)).toBeNull();
	});

	it("lets a colleague answer a question that lets them decide, but never dismiss it", async () => {
		show(
			question(BEA, "Keep dead letters for 30 days or for good?", {
				prompt: {
					questions: [
						{ question: "Keep dead letters?", header: "Letters", options: [{ label: "Yes" }] },
						{ question: "Retry nightly?", header: "Retries", options: [{ label: "Yes" }] },
					],
				},
			}),
		);
		await waitFor(() => expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull());
		expect(screen.getByRole("button", { name: /^Send/ })).toBeVisible();
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeVisible();
	});

	it("offers a colleague no move on a plan: a hook opened it, so it is shared with them to see", async () => {
		const audience: Audience = { workspace: false, groups: ["platform"], canDecide: false };

		const plan: ReviewAsk = {
			...shot(BEA),
			id: "p1",
			plan: true,
			// As the server stamps a plan for Ada: plan mode's hook opened it.
			...stamped(BEA.id, audience, ADA.id, true),
			raisedBy: BEA,
			prompt: {
				title: "Plan: move webhook retries onto a queue",
				content: [{ type: "markdown", filename: "~/.claude/plans/retries.md", text: "## Steps" }],
			},
		};

		show(plan);
		// The dock keeps its box, as every ask's does, with Ask back greyed out.
		expect(await screen.findByRole("textbox", { name: "Comment on the plan" })).toBeVisible();
		// Long enough for whoami to have answered, which says what Ada may do with it.
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 50);
				}),
		);
		expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /Keep planning/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull();
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeDisabled();
		expect(screen.queryByRole("button", { name: /^Comment on/ })).toBeNull();
		expect(document.querySelector("[data-quotable]")).toBeNull();
	});

	it("offers a colleague only Ask back on a review that doesn't let them decide, and nothing to comment on", async () => {
		show(review({ ...SHARED, canDecide: false }));
		await waitFor(() => expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull());
		expect(screen.queryByRole("button", { name: /Request changes/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull();
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeVisible();
		expect(screen.getByRole("textbox", { name: "Comment on the review" })).toBeVisible();
		// A comment on a part would go only with a verdict the colleague may not give.
		expect(screen.queryByRole("button", { name: /^Comment on/ })).toBeNull();
		expect(screen.queryByRole("button", { name: "Line 42" })).toBeNull();
		expect(document.querySelector("[data-quotable]")).toBeNull();
	});

	it("lets a colleague give a review either verdict where it lets them decide, and comment on it, but never dismiss it", async () => {
		show(review(SHARED));
		await waitFor(() => expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull());
		expect(screen.getByRole("button", { name: /^Approve/ })).toBeVisible();
		expect(screen.getByRole("button", { name: /Request changes/ })).toBeVisible();
		expect(screen.getByRole("button", { name: "Line 42" })).toBeVisible();
		expect(screen.getByRole("button", { name: /^Comment on part 1/ })).toBeInTheDocument();
	});

	it("offers a colleague only Ask back and the box on an action that doesn't let them decide", async () => {
		show(actionFor({ ...SHARED, canDecide: false }));
		await waitFor(() => expect(screen.queryByRole("button", { name: /^Done/ })).toBeNull());
		expect(screen.queryByRole("button", { name: /Can't do this/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull();
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeVisible();
		expect(screen.getByRole("textbox", { name: "Comment" })).toBeVisible();
	});

	it("lets a colleague mark an update read only where it lets them decide", async () => {
		const view = show(update(BEA, "u1", { ...SHARED, canDecide: false }));
		await waitFor(() => expect(screen.queryByRole("button", { name: /Mark as read/ })).toBeNull());
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeVisible();
		view.unmount();
		show(update(BEA, "u2"));
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 50);
				}),
		);
		expect(screen.getByRole("button", { name: /Mark as read/ })).toBeVisible();
	});

	it.each([
		[
			"a question",
			() => question(BEA, "Keep dead letters?", { audience: { ...SHARED, canDecide: false } }),
			"Comment",
		],
		["a review", () => review({ ...SHARED, canDecide: false }), "Comment on the review"],
		["an action", () => actionFor({ ...SHARED, canDecide: false }), "Comment"],
		["an update", () => update(BEA, "u1", { ...SHARED, canDecide: false }), "Ask a question back"],
	] as const)(
		"makes Ask back a colleague's main move on %s, with ⌘↵, once they write",
		async (_, ask, label) => {
			const user = userEvent.setup();
			answers.set(`POST /asks/${ask().id}/reply`, () =>
				Response.json({ ...ask(), status: "awaiting_agent" }),
			);
			show(ask());
			const askBack = await screen.findByRole("button", { name: /Ask back/ });
			await waitFor(() => expect(askBack).not.toHaveAttribute("aria-keyshortcuts"));
			await user.type(screen.getByRole("textbox", { name: label }), "Who decides this?");
			expect(askBack).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
			expect(askBack).toHaveAttribute("data-tone", "primary");
			await user.keyboard("{Meta>}{Enter}{/Meta}");
			await waitFor(() =>
				expect(requests).toContainEqual({
					method: "POST",
					url: `/asks/${ask().id}/reply?owner=bea`,
				}),
			);
		},
	);

	it("marks read with Mark all read only the updates the person may mark read: one POST", async () => {
		const user = userEvent.setup();
		answers.set("POST /asks/u-own/reply", () =>
			Response.json({ ...update(ADA, "u-own"), status: "closed", closedAt: minutesAgo(0) }),
		);
		render(
			<Host>
				<AskList
					inbox={live([
						update(ADA, "u-own"),
						update(BEA, "u-shared", { ...SHARED, canDecide: false }),
					])}
					selected={null}
				/>
			</Host>,
		);
		// Long enough for whoami to have answered, which says whose each update is.
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 50);
				}),
		);
		await user.click(screen.getByRole("button", { name: "Mark all read" }));
		await waitFor(() => expect(requests.filter((each) => each.method === "POST")).toHaveLength(1));
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 50);
				}),
		);
		expect(requests.filter((each) => each.method === "POST")).toEqual([
			{ method: "POST", url: "/asks/u-own/reply?owner=ada" },
		]);
	});

	it("lets only the owner dismiss an ask this page can't show", async () => {
		const view = show(unknown(BEA));
		await waitFor(() => expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull());
		expect(screen.getByText("This ask can't be shown")).toBeVisible();
		view.unmount();
		show(unknown(ADA));
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 50);
				}),
		);
		expect(screen.getByRole("button", { name: /Dismiss/ })).toBeVisible();
	});

	it("keeps every move for the ask's owner, whoever it is shared with", async () => {
		show(
			question(ADA, "Ship the retry queue behind a flag first?", {
				audience: { ...SHARED, canDecide: false },
			}),
		);
		// Long enough for whoami to have answered, which says the ask is the person's own.
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 50);
				}),
		);
		expect(screen.getByRole("button", { name: /Dismiss/ })).toBeVisible();
		expect(screen.getByRole("button", { name: /Yes/ })).toBeEnabled();
	});
});
