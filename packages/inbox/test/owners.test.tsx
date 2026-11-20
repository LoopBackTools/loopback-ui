import type {
	Actor,
	Ask,
	AskRef,
	Audience,
	InboxState,
	QuestionAsk,
	ReviewAsk,
} from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Stream } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InboxNavigation } from "../src/context.tsx";
import { AskDetail } from "../src/detail.tsx";
import { Inbox } from "../src/index.ts";
import { FeedSocket, ticketFor } from "./feed.ts";
import { Host } from "./host.tsx";

/** The person reading, as `whoami` names them. */
const ADA: Actor = { id: "ada", name: "Ada Lovelace" };
/** A colleague, whose agent asks in the same workspace and shares its asks with Ada. */
const BEA: Actor = { id: "bea", name: "Bea Ortiz" };

/** A PNG's signature: enough of an image for the inbox to take it as one. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const SHARED: Audience = { workspace: true, groups: [], canDecide: true };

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
	thread: [],
	createdAt: minutesAgo(5),
	updatedAt: minutesAgo(5),
	prompt: {
		title: `${owner.name}'s pricing page`,
		content: [{ type: "image", uploadId: "u-shot", caption: `${owner.name}'s shot` }],
	},
});

/** Every request but `whoami` and a feed's ticket: its method and its URL, path and query. */
let requests: { method: string; url: string }[] = [];
/** How Loopback answers each request, by its method and path: else a 404. */
let answers = new Map<string, (url: URL) => Response>();

beforeEach(() => {
	requests = [];
	answers = new Map();
	FeedSocket.opened = [];
	vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
		const href = String(input instanceof Request ? input.url : input);
		const url = new URL(href);
		const path = url.pathname.replace(/^\/api\/v1/, "");
		if (path === "/whoami") return Response.json({ space: "acme", actor: ADA });
		if (path === "/events/tickets") return ticketFor(href);
		const method = init?.method ?? "GET";
		requests.push({ method, url: `${path}${url.search}` });
		if (path.startsWith("/files/")) {
			return new Response(PNG, { headers: { "content-type": "image/png" } });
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

/** Where the app puts an ask: its id, and its owner when it has one. */
const hrefFor = (ref: AskRef) =>
	`/w/acme/asks/${ref.id}${ref.owner === undefined ? "" : `?owner=${ref.owner}`}`;

/** An inbox's state, live, holding `open`. */
const live = (open: readonly Ask[]): InboxState => ({
	status: "live",
	open: [...open],
	recent: [],
});

/** An inbox holding `open`, in a host that opens `selected`. */
const inboxOf = (
	open: readonly Ask[],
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

	it("keeps what the person writes by the ask's owner and id, never reading words kept by an id alone", async () => {
		const user = userEvent.setup();
		// Kept by a build that named asks by their id: which owner's q1 it was for, it can't say.
		localStorage.setItem("loopback.draft.q1.comment", JSON.stringify("Words for some q1"));
		render(
			<Host>
				<AskDetail ask={question(BEA, "Keep dead letters for 30 days or for good?")} />
			</Host>,
		);
		const box = await screen.findByRole("textbox", { name: "Comment" });
		expect(box).toHaveValue("");
		await user.type(box, "Thirty days");
		expect(localStorage.getItem('loopback.draft.["bea","q1"].comment')).toBe(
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

describe("a list that comes back short", () => {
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

	/** Both feeds' snapshots: the person's own as given, the workspace's empty. */
	const snapshots = async (own: object) => {
		await waitFor(() =>
			expect(FeedSocket.opened.map((each) => each.feed).toSorted()).toEqual(["own", "workspace"]),
		);
		act(() => {
			FeedSocket.of("own").frame({ type: "snapshot", snapshot: own });
			FeedSocket.of("workspace").frame({ type: "snapshot", snapshot: { open: [], recent: [] } });
		});
	};

	const closed = (id: string, minutes: number): QuestionAsk => ({
		...question(ADA, `Closed question ${id}?`, { id }),
		status: "closed",
		waiting: false,
		closedAt: minutesAgo(minutes),
	});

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
		await act(async () => new Promise((done) => setTimeout(done, 50)));
		expect(requests).toHaveLength(1);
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
		await act(async () => new Promise((done) => setTimeout(done, 50)));
		expect(requests).toHaveLength(1);
	});
});

describe("an ask shared with the person", () => {
	const show = (ask: Ask) =>
		render(
			<Host>
				<AskDetail ask={ask} />
			</Host>,
		);

	/** Once `whoami` has answered, which says whose the ask is. */
	const known = () =>
		waitFor(() => expect(screen.queryByRole("button", { name: /^Send/ })).toBeNull());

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

	it("offers a colleague only Ask back on a plan, which only its owner decides", async () => {
		const plan: ReviewAsk = {
			...shot(BEA),
			id: "p1",
			plan: true,
			audience: { workspace: false, groups: ["platform"], canDecide: false },
			prompt: {
				title: "Plan: move webhook retries onto a queue",
				content: [{ type: "markdown", filename: "~/.claude/plans/retries.md", text: "## Steps" }],
			},
		};
		show(plan);
		await waitFor(() => expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull());
		expect(screen.queryByRole("button", { name: /Keep planning/ })).toBeNull();
		expect(screen.queryByRole("button", { name: /Dismiss/ })).toBeNull();
		expect(screen.getByRole("button", { name: /Ask back/ })).toBeVisible();
		expect(screen.getByRole("textbox", { name: "Comment on the plan" })).toBeVisible();
		expect(screen.queryByRole("button", { name: /^Comment on/ })).toBeNull();
		expect(document.querySelector("[data-quotable]")).toBeNull();
	});

	/** A review in Bea's store of a plan's words and a file's lines, shared with the workspace. */
	const review = (audience: Audience): ReviewAsk => ({
		...shot(BEA),
		audience,
		prompt: {
			title: "Retry webhooks from a queue",
			content: [
				{ type: "markdown", text: "The handler sends a failed event to RETRIES." },
				{ type: "code", filename: "src/retry.ts", startLine: 42, code: "export const MAX = 6;" },
			],
		},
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

	it("keeps every move for the ask's owner, whoever it is shared with", async () => {
		show(
			question(ADA, "Ship the retry queue behind a flag first?", {
				audience: { ...SHARED, canDecide: false },
			}),
		);
		// Long enough for whoami to have answered, which says the ask is the person's own.
		await act(async () => new Promise((done) => setTimeout(done, 50)));
		expect(screen.getByRole("button", { name: /Dismiss/ })).toBeVisible();
		expect(screen.getByRole("button", { name: /Yes/ })).toBeEnabled();
	});
});
