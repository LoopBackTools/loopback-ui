import { RegistryProvider } from "@effect/atom-react";
import { UNSHARED } from "@loopbacktools/client";
import type { Actor, Ask, AskRef, InboxState, ReplyBody } from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, Stream, SubscriptionRef } from "effect";
import { useState } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { draftKey } from "../src/drafts.ts";
import { Inbox, InboxProvider, SearchButton } from "../src/index.ts";
import type { InboxClient, Walled } from "../src/index.ts";
import { noAudience, stamped } from "./host.tsx";
import { fakeRooms } from "./fake-room.ts";

const ADA: Actor = { id: "person-1", name: "Ada" };

/** Hosted's words for a workspace past its plan's limit, as the inbox draws them, unchanged. */
const LINE = "Your agents can't reach you until Monday, when this week's limit resets.";

const at = new Date(Date.now() - 5 * 60_000).toISOString();

const common = {
	version: 1,
	status: "awaiting_human" as const,
	waiting: true,
	project: "billing-api",
	owner: ADA.id,
	...stamped(ADA.id),
	thread: [],
	createdAt: at,
	updatedAt: at,
};

/** A question answered in the person's own words: its one box is the dock's. */
const question: Ask = {
	...common,
	id: "q",
	kind: "question",
	prompt: { questions: [{ question: "Which region should the queue run in?" }] },
};

/** A question whose one choice, picked, is the answer: picking it sends it. */
const choosing: Ask = {
	...common,
	id: "c",
	kind: "question",
	prompt: {
		questions: [
			{ question: "Which Postgres host?", options: [{ label: "Neon" }, { label: "Supabase" }] },
		],
	},
};

const permission: Ask = {
	...common,
	id: "p",
	kind: "question",
	...stamped(ADA.id, UNSHARED, ADA.id, true),
	prompt: {
		questions: [{ question: "Run it?", options: [{ label: "Allow" }, { label: "Deny" }] }],
	},
	permission: { tool: "Bash", input: JSON.stringify({ command: "ls" }), cwd: "/work" },
};

const action: Ask = {
	...common,
	id: "a",
	kind: "action",
	prompt: { title: "Add the Stripe key", steps: "1. Open the dashboard.\n2. Add the key.\n" },
};

const review: Ask = {
	...common,
	id: "r",
	kind: "review",
	plan: false,
	prompt: {
		title: "Keep the old routes?",
		content: [
			{
				type: "markdown",
				filename: "docs/routes.md",
				text: "Keep the old routes for a week, then remove them.",
			},
		],
	},
};

const plan: Ask = {
	...common,
	id: "pl",
	kind: "review",
	plan: true,
	...stamped(ADA.id, UNSHARED, ADA.id, true),
	prompt: { title: "Plan: queues", content: [{ type: "markdown", text: "# Plan\n\nDo it." }] },
};

/** An update its agent follows: a question back goes to it. */
const update: Ask = {
	...common,
	id: "u",
	kind: "update",
	prompt: { title: "Deployed to staging" },
};

/**
 * Each kind of ask the person answers, with the move that sends what they wrote in the dock's box
 * once the wall lifts, as the dock makes it the main one, and what that sends.
 */
const KINDS: ReadonlyArray<
	readonly [name: string, ask: Ask, move: string, outcome: ReplyBody["outcome"]]
> = [
	["question", question, "Send", "answered"],
	["permission prompt", permission, "Deny", "answered"],
	["action", action, "Done", "done"],
	["review", review, "Request changes", "changes_requested"],
	["plan", plan, "Keep planning", "changes_requested"],
	["update", update, "Ask back", "follow_up"],
];

/** Every move that sends a reply, on any kind, by the words it is named by. */
const REPLY =
	/^(Send|Approve|Request changes|Keep planning|Allow|Deny|Done|Can't do this|Got it|Ask back|Dismiss|Discard your note)\b/;

/** A wall as a test draws it: the host's words, over the person's asks unless it names another owner's. */
type Wall = Walled & { readonly owner?: string; readonly until?: string };

/** When a paused person's asks carry on by themselves, unless a test says. */
const UNTIL = new Date(Date.now() + 5 * 24 * 3_600_000).toISOString();

/** Whose asks the feeds say are paused under a wall. */
const pausedBy = (wall: Wall | undefined): InboxState["paused"] =>
	new Map(wall === undefined ? [] : [[wall.owner ?? ADA.id, wall.until ?? UNTIL]]);

/** A space as its client sees it: the asks it holds, and every reply and snooze sent to it. */
const space = (open: ReadonlyArray<Ask>, wall: Wall | undefined) => {
	const replies: Array<{ readonly ask: string; readonly reply: ReplyBody }> = [];
	const snoozes: Array<{ readonly ask: string; readonly until: string | null }> = [];

	const state: InboxState = {
		status: "live",
		open: [...open],
		recent: [],
		heard: new Map(),
		paused: pausedBy(wall),
	};

	const inbox = Effect.runSync(SubscriptionRef.make(state));
	const find = (ref: AskRef): Ask => open.find((ask) => ask.id === ref.id) ?? question;

	const client: InboxClient = {
		...noAudience,
		baseUrl: "http://loopback.test",
		whoami: Effect.succeed({ space: "acme", actor: ADA, credential: "person" }),
		snapshot: Effect.die("unused"),
		ask: () => Effect.die("unused"),
		list: () => Effect.succeed({ items: [...open] }),
		reply: (ref, reply) =>
			Effect.sync(() => {
				replies.push({ ask: ref.id, reply });

				return { ...find(ref), status: "closed" as const };
			}),
		snooze: (ref, until) =>
			Effect.sync(() => {
				snoozes.push({ ask: ref.id, until });

				return { ...find(ref), snoozedUntil: until };
			}),
		wake: (ref) =>
			Effect.sync(() => {
				snoozes.push({ ask: ref.id, until: null });

				return find(ref);
			}),
		archive: () => Effect.die("unused"),
		unarchive: () => Effect.die("unused"),
		file: () => Effect.die("unused"),
		agentSignIn: Effect.die("unused"),
		// A colleague's ask is a shared thread, whose room opens: one that never admits anyone.
		room: fakeRooms().room,
		events: Stream.empty,
		inbox: SubscriptionRef.changes(inbox),
		update: Stream.make("none" as const).pipe(Stream.concat(Stream.never)),
		recheck: Effect.void,
	};

	/** The feeds' next word on whose asks are paused. */
	const pause = (next: Wall | undefined) =>
		Effect.runSync(SubscriptionRef.set(inbox, { ...state, paused: pausedBy(next) }));

	return { client, replies, snoozes, pause };
};

/** The inbox with `ask` open, as a host keeps it, walled while `walled` says. */
function Opened({ ask, walled }: { readonly ask: AskRef; readonly walled: Walled | undefined }) {
	const [selected, setSelected] = useState<AskRef | null>(ask);

	return (
		<Inbox
			selected={selected}
			onSelect={setSelected}
			hrefFor={(each) => `/w/acme/asks/${each.id}`}
			header={<SearchButton />}
			{...(walled === undefined ? {} : { walled })}
		/>
	);
}

/**
 * Opens `ask` in a host's inbox, paused and worded as `walled` says. `wall` has the feeds and the host
 * say the next: `undefined`, that the asks carry on, as once the person subscribes.
 */
const show = (ask: Ask, walled?: Wall, open: ReadonlyArray<Ask> = [ask]) => {
	const { client, replies, snoozes, pause } = space(open, walled);

	/** The host's own words, given for no one else's asks, nor where a wall has none. */
	const words = (wall: Wall | undefined): Walled | undefined => {
		if (wall === undefined || wall.line === "") {
			return undefined;
		}

		const { owner: _owner, until: _until, ...said } = wall;

		return said;
	};

	const tree = (now: Wall | undefined) => (
		<RegistryProvider>
			<InboxProvider client={client}>
				<div style={{ height: 800 }}>
					<Opened ask={{ id: ask.id, owner: ask.owner }} walled={words(now)} />
				</div>
			</InboxProvider>
		</RegistryProvider>
	);

	const view = render(tree(walled));

	const wall = (now: Wall | undefined) =>
		act(async () => {
			pause(now);
			view.rerender(tree(now));
			await Promise.resolve();
		});

	return { replies, snoozes, wall };
};

/** The reply dock, docked over the open ask. */
const dock = (): HTMLElement => {
	const found = document.querySelector<HTMLElement>(".surface-dock");

	if (found === null) {
		throw new Error("No dock is drawn.");
	}

	return found;
};

/** The dock's buttons, by their names. */
const dockButtons = () =>
	within(dock())
		.queryAllByRole("button")
		.map((button) => button.textContent);

/** The row an ask is listed in. */
const row = (ask: AskRef): HTMLElement => {
	const found = document.querySelector<HTMLElement>(`nav a[href="/w/acme/asks/${ask.id}"]`);

	if (found === null) {
		throw new Error(`No row lists ${ask.id}.`);
	}

	return found;
};

/** Whatever on the page sends a reply, by its name. */
const replyMoves = () =>
	screen.queryAllByRole("button").filter((button) => REPLY.test(button.textContent ?? ""));

/** The open ask's heading, once it is drawn: a plan's own markdown may head it again. */
const opened = async (): Promise<HTMLElement | undefined> =>
	(await screen.findAllByRole("heading", { level: 1 }))[0];

/** Everything on the page drawn in the waiting orange. */
const orange = () => document.querySelectorAll('[class*="loopback-waiting"]');

/** Every word that says an agent waits on the person. */
const WAITS = /Agent waiting|Waiting for your answer|Blocking|keeps waiting/;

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
});

describe.each(KINDS)("a walled workspace's %s", (_, ask, move, outcome) => {
	it("reads as it does, in the list and opened, with the wall's line and Subscribe for its moves", async () => {
		const user = userEvent.setup();
		const onSubscribe = vi.fn<() => void>();
		const { replies } = show(ask, { line: LINE, onSubscribe });
		expect(await opened()).toBeVisible();
		expect(
			within(screen.getByRole("navigation", { name: "Threads" })).getAllByRole("link"),
		).toHaveLength(1);
		// Said as it appears, and nothing else of the dock's: no hint, no box, no failure.
		expect(within(dock()).getByRole("status")).toHaveTextContent(LINE);
		expect(dock().textContent).toBe(`${LINE}Subscribe`);
		expect(dockButtons()).toEqual(["Subscribe"]);
		expect(within(dock()).queryByRole("textbox")).toBeNull();
		expect(replyMoves()).toEqual([]);
		await user.click(within(dock()).getByRole("button", { name: "Subscribe" }));
		expect(onSubscribe).toHaveBeenCalledOnce();
		expect(replies).toEqual([]);
	});

	it("offers only the line to someone who may not subscribe", async () => {
		show(ask, { line: LINE });
		await opened();
		expect(dock().textContent).toBe(LINE);
		expect(dockButtons()).toEqual([]);
		expect(replyMoves()).toEqual([]);
	});

	it("sends nothing on ⌘↵, with words drafted that the keys would send", async () => {
		const user = userEvent.setup();
		const { replies, wall } = show(ask);
		await opened();
		await user.type(within(dock()).getByRole("textbox"), "Hold on");
		await wall({ line: LINE, onSubscribe: () => {} });
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await user.keyboard("{Control>}{Enter}{/Control}");
		expect(replies).toEqual([]);
		expect(within(dock()).getByText(LINE)).toBeVisible();
	});

	it("offers no snooze, nor waking a snoozed one, until the wall lifts", async () => {
		const { snoozes, wall: to } = show(ask, { line: LINE, onSubscribe: () => {} });
		await opened();
		expect(within(dock()).getByText(LINE)).toBeVisible();
		expect(screen.queryByRole("button", { name: "Snooze" })).toBeNull();
		await to(undefined);
		expect(await screen.findByRole("button", { name: "Snooze" })).toBeVisible();
		cleanup();

		const snoozed = { ...ask, snoozedUntil: new Date(Date.now() + 3_600_000).toISOString() };
		const again = show(snoozed, { line: LINE, onSubscribe: () => {} });
		await opened();
		expect(screen.queryByRole("button", { name: /^Until / })).toBeNull();
		await again.wall(undefined);
		expect(await screen.findByRole("button", { name: /^Until / })).toBeVisible();
		expect([...snoozes, ...again.snoozes]).toEqual([]);
	});

	it("keeps its moves where only another person's asks are paused", async () => {
		show(ask, { line: LINE, owner: "person-2" });
		await opened();
		expect(screen.queryByText(LINE)).toBeNull();
		expect(screen.getByRole("button", { name: "Snooze" })).toBeVisible();
		expect(replyMoves()).not.toHaveLength(0);
	});

	it("says until when where the host has no words, as for a colleague's ask, and offers no move", async () => {
		const colleagues = { ...ask, owner: "person-2" };
		show(colleagues, { line: LINE, onSubscribe: () => {}, owner: "person-2" });
		await opened();
		expect(dock().textContent).toMatch(/^Paused until .+\.$/);
		expect(screen.queryByText(LINE)).toBeNull();
		expect(replyMoves()).toEqual([]);
		expect(screen.queryByRole("button", { name: "Snooze" })).toBeNull();
		cleanup();

		show(ask, { line: "" });
		await opened();
		expect(dock().textContent).toMatch(/^Paused until .+\.$/);
	});

	it("gives its moves back as its pause ends by itself, no one saying so", async () => {
		vi.useFakeTimers({
			now: Date.now(),
			toFake: ["Date", "setTimeout", "clearTimeout"],
			shouldAdvanceTime: true,
		});
		onTestFinished(() => {
			vi.useRealTimers();
		});

		show(ask, { line: LINE, until: new Date(Date.now() + 120_000).toISOString() });
		await opened();
		expect(within(dock()).getByText(LINE)).toBeVisible();
		act(() => {
			vi.advanceTimersByTime(120_000);
		});
		expect(screen.queryByText(LINE)).toBeNull();
		expect(screen.getByRole("button", { name: "Snooze" })).toBeVisible();
		expect(replyMoves()).not.toHaveLength(0);
	});

	it("keeps what the person wrote while walled, and gives the moves back with it once the wall lifts", async () => {
		const user = userEvent.setup();
		const { replies, wall } = show(ask);
		await opened();
		await user.type(within(dock()).getByRole("textbox"), "Use eu-west, please");
		await wall({ line: LINE, onSubscribe: () => {} });
		expect(within(dock()).queryByRole("textbox")).toBeNull();
		expect(replyMoves()).toEqual([]);
		// The week resets, or the person subscribes: the dock comes back, nothing reloaded.
		await wall(undefined);
		expect(within(dock()).getByRole("textbox")).toHaveValue("Use eu-west, please");
		expect(within(dock()).queryByText(LINE)).toBeNull();
		await user.click(within(dock()).getByRole("button", { name: move }));
		await waitFor(() => expect(replies).toHaveLength(1));
		expect(replies[0]?.reply.outcome).toBe(outcome);
		expect(JSON.stringify(replies[0]?.reply)).toContain("Use eu-west, please");
	});

	it("keeps it through going to another ask and back behind the wall", async () => {
		const user = userEvent.setup();
		const { replies, wall } = show(ask, undefined, [ask, choosing]);
		await opened();
		await user.type(within(dock()).getByRole("textbox"), "Use eu-west, please");
		await wall({ line: LINE, onSubscribe: () => {} });
		await user.click(row(choosing));
		expect(await screen.findByRole("button", { name: /Neon/ })).toBeVisible();
		await user.click(row(ask));
		await waitFor(() => expect(screen.queryByRole("button", { name: /Neon/ })).toBeNull());
		expect(dock().textContent).toBe(`${LINE}Subscribe`);
		await wall(undefined);
		expect(within(dock()).getByRole("textbox")).toHaveValue("Use eu-west, please");
		expect(replies).toEqual([]);
	});

	it("draws the line and Subscribe on a phone, at a thumb's size, with no moves", async () => {
		phone();
		const user = userEvent.setup();
		const onSubscribe = vi.fn<() => void>();
		show(ask, { line: LINE, onSubscribe });
		expect(await opened()).toBeVisible();
		// Said as it appears, and nothing else of the dock's: no hint, no box, no failure.
		expect(within(dock()).getByRole("status")).toHaveTextContent(LINE);
		expect(dock().textContent).toBe(`${LINE}Subscribe`);
		expect(dockButtons()).toEqual(["Subscribe"]);
		expect(within(dock()).getByRole("button", { name: "Subscribe" })).toHaveClass("min-h-11");
		expect(replyMoves()).toEqual([]);
		await user.click(within(dock()).getByRole("button", { name: "Subscribe" }));
		expect(onSubscribe).toHaveBeenCalledOnce();
	});
});

/** A choice of the open question, by the label it is named by after its number. */
const choice = (label: string) => screen.findByRole("button", { name: new RegExp(label) });

/** The open question's own box for words. */
const words = () => screen.getByRole("textbox", { name: "Your own words" });

describe("a paused question's choices", () => {
	/** Two questions at once, each with a box of its own for words. */
	const several: Ask = {
		...common,
		id: "two",
		kind: "question",
		prompt: {
			questions: [
				{ question: "Which Postgres host?", options: [{ label: "Neon" }, { label: "Supabase" }] },
				{ question: "Which region?", options: [{ label: "Frankfurt" }, { label: "Dublin" }] },
			],
		},
	};

	it("can't be picked, by a click or by its digit, and a pick once the wall lifts is sent", async () => {
		const user = userEvent.setup();
		const { replies, wall } = show(choosing, { line: LINE, onSubscribe: () => {} });
		expect(await choice("Neon")).toBeDisabled();
		expect(await choice("Supabase")).toBeDisabled();
		await user.click(await choice("Neon"));
		await user.keyboard("2");
		expect(await choice("Neon")).toHaveAttribute("aria-pressed", "false");
		expect(await choice("Supabase")).toHaveAttribute("aria-pressed", "false");
		await wall(undefined);
		expect(replies).toEqual([]);
		await user.click(await choice("Neon"));
		await waitFor(() => expect(replies).toHaveLength(1));
		expect(replies[0]?.reply).toMatchObject({
			outcome: "answered",
			answers: [{ question: "1", selected: ["Neon"] }],
		});
	});

	it("keep what was picked and written before the pause, shown as it was, until the wall lifts", async () => {
		const user = userEvent.setup();
		const { replies, wall } = show(several);
		await user.type(await screen.findByRole("textbox", { name: "Your own words" }), "Or ours");
		await wall({ line: LINE, onSubscribe: () => {} });
		expect(words()).toBeDisabled();
		expect(words()).toHaveValue("Or ours");
		expect(await choice("Neon")).toBeDisabled();
		await wall(undefined);
		expect(words()).toBeEnabled();
		await user.click(await choice("Neon"));
		await user.click(await choice("Dublin"));
		await wall({ line: LINE, onSubscribe: () => {} });
		// Both folded to their answers; opened again, to read, the pick is there and stays.
		await user.click(screen.getAllByRole("button", { name: /Change/ })[0]!);
		expect(await choice("Neon")).toHaveAttribute("aria-pressed", "true");
		await user.click(await choice("Supabase"));
		expect(await choice("Supabase")).toHaveAttribute("aria-pressed", "false");
		await wall(undefined);
		await user.click(within(dock()).getByRole("button", { name: "Send" }));
		await waitFor(() => expect(replies).toHaveLength(1));
		expect(replies[0]?.reply).toMatchObject({
			answers: [
				{ question: "1", selected: ["Neon"], text: "Or ours" },
				{ question: "2", selected: ["Dublin"] },
			],
		});
	});

	it("can be picked where only another person's asks are paused", async () => {
		const user = userEvent.setup();
		const { replies } = show(choosing, { line: LINE, owner: "person-2" });
		await user.click(await choice("Neon"));
		await waitFor(() => expect(replies).toHaveLength(1));
	});
});

describe("a walled workspace's review", () => {
	it("takes a comment as a draft, which goes with Request changes once the wall lifts", async () => {
		const user = userEvent.setup();
		const { replies, wall } = show(review, { line: LINE, onSubscribe: () => {} });
		(await screen.findByRole("button", { name: "Comment on docs/routes.md" })).focus();
		await user.keyboard("{Enter}");
		await user.keyboard("A week is too short.");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		expect(screen.getByText("A week is too short.")).toBeVisible();
		expect(dockButtons()).toEqual(["Subscribe"]);
		expect(replies).toEqual([]);
		await wall(undefined);
		expect(within(dock()).getByText("1 comment")).toBeVisible();
		await user.click(within(dock()).getByRole("button", { name: "Request changes" }));
		await waitFor(() => expect(replies).toHaveLength(1));
		expect(replies[0]?.reply).toMatchObject({
			outcome: "changes_requested",
			notes: [{ on: { block: 1 }, text: "A week is too short." }],
		});
	});

	it("keeps a phone's way to its comments beside the line", async () => {
		phone();
		const user = userEvent.setup();
		show(review, { line: LINE, onSubscribe: () => {} });
		(await screen.findByRole("button", { name: "Comment on docs/routes.md" })).focus();
		await user.keyboard("{Enter}");
		await user.keyboard("A week is too short.");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		expect(dockButtons()).toEqual(["1 comment", "Subscribe"]);
		await user.click(within(dock()).getByRole("button", { name: "1 comment" }));
		expect(
			within(screen.getByRole("dialog", { name: "Comments" })).getByText("A week is too short."),
		).toBeVisible();
	});
});

describe("a walled workspace's closed ask", () => {
	const closed: Ask = {
		...question,
		id: "done",
		status: "closed",
		closedAt: at,
		thread: [{ author: "human", reply: { outcome: "dismissed" }, by: ADA, at }],
	};

	it.each([
		["Archive", closed],
		["Unarchive", { ...closed, archivedAt: at }],
	] as const)("offers no %s until the wall lifts", async (move, ask) => {
		const { wall } = show(ask, { line: LINE });
		await opened();
		expect(screen.queryByRole("button", { name: move })).toBeNull();
		await wall(undefined);
		expect(await screen.findByRole("button", { name: move })).toBeVisible();
	});
});

describe("a walled workspace's update", () => {
	it("draws the wall over the step that asks before Got it drops a note, keeping the note", async () => {
		const user = userEvent.setup();
		// A note written while the agent followed it; the agent follows no longer.
		const unfollowed = { ...update, waiting: false };
		localStorage.setItem(draftKey(ADA.id, unfollowed, "comment"), JSON.stringify("Which bucket?"));
		const { replies, wall } = show(unfollowed);
		await user.click(await screen.findByRole("button", { name: "Got it" }));
		expect(screen.getByRole("button", { name: "Discard your note" })).toBeVisible();
		await wall({ line: LINE, onSubscribe: () => {} });
		expect(dockButtons()).toEqual(["Subscribe"]);
		expect(screen.queryByRole("button", { name: "Discard your note" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await wall(undefined);
		expect(within(dock()).getByRole("textbox")).toHaveValue("Which bucket?");
		expect(replies).toEqual([]);
	});
});

describe("⌘↵ behind the wall", () => {
	it("takes no step of the dock's either, so none is there once the wall lifts", async () => {
		const user = userEvent.setup();
		const unfollowed = { ...update, waiting: false };
		localStorage.setItem(draftKey(ADA.id, unfollowed, "comment"), JSON.stringify("Which bucket?"));
		const { replies, wall } = show(unfollowed, { line: LINE, onSubscribe: () => {} });
		await opened();
		expect(dockButtons()).toEqual(["Subscribe"]);
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await wall(undefined);
		expect(await screen.findByRole("button", { name: "Got it" })).toBeVisible();
		expect(screen.queryByRole("button", { name: "Discard your note" })).toBeNull();
		expect(within(dock()).getByRole("textbox")).toHaveValue("Which bucket?");
		expect(replies).toEqual([]);
	});
});

describe("a walled workspace's action", () => {
	it("keeps the steps ticked before the wall and behind it", async () => {
		const user = userEvent.setup();

		const steps: Ask = {
			...action,
			prompt: {
				title: "Add the Stripe key",
				steps: "- [ ] Open the dashboard.\n- [ ] Add the key.\n",
			},
		};

		const { replies, wall } = show(steps);
		await opened();
		const [first, second] = screen.getAllByRole("checkbox");
		await user.click(first!);
		await wall({ line: LINE, onSubscribe: () => {} });
		expect(dockButtons()).toEqual(["Subscribe"]);
		expect(first).toBeChecked();
		await user.click(second!);
		expect(second).toBeChecked();
		await wall(undefined);
		expect(within(dock()).getByText("2 of 2 steps ticked")).toBeVisible();
		expect(replies).toEqual([]);
	});
});

describe("a walled workspace's ask on the agent's move", () => {
	it("draws the line in place of Dismiss", async () => {
		const { replies } = show({ ...question, status: "awaiting_agent" }, { line: LINE });
		await opened();
		expect(dock().textContent).toBe(LINE);
		expect(dockButtons()).toEqual([]);
		expect(replyMoves()).toEqual([]);
		expect(replies).toEqual([]);
	});
});

describe("a walled workspace's ask this page can't show", () => {
	const unknown: Ask = {
		kind: "unknown",
		was: "poll",
		id: "x",
		owner: ADA.id,
		...stamped(ADA.id),
		status: "awaiting_human",
		waiting: true,
		createdAt: at,
		updatedAt: at,
	};

	it("draws the line and Subscribe in place of Dismiss", async () => {
		const user = userEvent.setup();
		const onSubscribe = vi.fn<() => void>();
		show(unknown, { line: LINE, onSubscribe });
		expect(await screen.findByText(/This thread can't be shown/)).toBeInTheDocument();
		expect(screen.getByRole("status")).toHaveTextContent(LINE);
		expect(replyMoves()).toEqual([]);
		await user.click(screen.getByRole("button", { name: "Subscribe" }));
		expect(onSubscribe).toHaveBeenCalledOnce();
	});

	it("draws the line alone for someone who may not subscribe, and Dismiss again once the wall lifts", async () => {
		const { wall } = show(unknown, { line: LINE });
		expect(await screen.findByText(LINE)).toBeVisible();
		expect(screen.queryByRole("button", { name: "Subscribe" })).toBeNull();
		expect(replyMoves()).toEqual([]);
		await wall(undefined);
		expect(screen.getByRole("button", { name: "Dismiss" })).toBeVisible();
		expect(screen.queryByText(LINE)).toBeNull();
	});
});

describe("that an agent waits, while the workspace is walled", () => {
	const blocking: Ask = {
		...question,
		id: "b",
		blocking: "the migration",
		prompt: { questions: [{ question: "Which host should the queue run on?" }] },
	};

	const wall: Wall = { line: LINE, onSubscribe: () => {} };

	it("isn't said or drawn in orange, in the list or on the open ask, until the wall lifts", async () => {
		const { wall: to } = show(question, undefined, [question, blocking]);
		await opened();
		expect(within(row(question)).getByText("Agent waiting")).toBeVisible();
		expect(within(row(blocking)).getByText("Blocking")).toBeVisible();
		expect(screen.getByText("Waiting for your answer")).toBeVisible();
		expect(orange()).toHaveLength(3);

		await to(wall);
		expect(document.body.textContent).not.toMatch(WAITS);
		expect(orange()).toHaveLength(0);
		expect(within(row(question)).getByText("Which region should the queue run in?")).toBeVisible();
		expect(within(row(blocking)).getByText("Which host should the queue run on?")).toBeVisible();

		await to(undefined);
		expect(within(row(question)).getByText("Agent waiting")).toBeVisible();
		expect(within(row(blocking)).getByText("Blocking")).toBeVisible();
		expect(screen.getByText("Waiting for your answer")).toBeVisible();
		expect(orange()).toHaveLength(3);
	});

	it("isn't said on an open ask whose agent said what it blocks", async () => {
		const { wall: to } = show(blocking);
		await opened();
		expect(document.querySelector("main")).toHaveTextContent("Blocking: the migration");
		await to(wall);
		expect(document.body.textContent).not.toMatch(WAITS);
		expect(orange()).toHaveLength(0);
	});

	it("is said of an ask that isn't paused, in the list and on the ask", async () => {
		show(question, { ...wall, owner: "person-2" });
		await opened();
		expect(document.body.textContent).toMatch(WAITS);
		expect(row(question).querySelectorAll('[class*="loopback-waiting"]')).not.toHaveLength(0);
	});

	it("isn't drawn on the rail, nor said by its tooltip", async () => {
		localStorage.setItem("loopback.sidebar.collapsed", "yes");
		const user = userEvent.setup();
		const { wall: to } = show(question, undefined, [question, blocking]);
		await opened();
		// One dot for each ask on the rail, and the open ask's.
		expect(orange()).toHaveLength(3);
		await user.hover(row(blocking));
		expect(await screen.findByText("Blocking")).toBeVisible();
		await user.unhover(row(blocking));

		await to(wall);
		await waitFor(() => expect(orange()).toHaveLength(0));
		await user.hover(row(blocking));
		// The rail names an ask to no one but a screen reader, so its words are the tooltip's.
		expect(await screen.findByText("Which host should the queue run on?")).toBeVisible();
		expect(document.body.textContent).not.toMatch(WAITS);
	});

	it("isn't said of search's results", async () => {
		const user = userEvent.setup();
		const { wall: to } = show(question, wall, [question, blocking]);
		await opened();
		await user.click(screen.getByRole("button", { name: "Search" }));
		await user.type(screen.getByRole("searchbox"), "queue");
		const results = await screen.findByRole("list", { name: "Results" }, { timeout: 2000 });
		expect(within(results).getAllByRole("listitem")).toHaveLength(2);
		expect(document.body.textContent).not.toMatch(WAITS);
		expect(orange()).toHaveLength(0);

		await to(undefined);
		expect(within(results).getByText("Agent waiting")).toBeVisible();
		expect(within(results).getByText("Blocking")).toBeVisible();
	});
});
