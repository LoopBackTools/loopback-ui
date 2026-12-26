import { hasWords } from "@loopbacktools/client";
import type {
	Actor,
	Ask,
	Entry,
	InboxState,
	QuestionAsk,
	Reply,
	ReplyBody,
	ReviewAsk,
} from "@loopbacktools/client";
import { cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Effect, SubscriptionRef } from "effect";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { draftKey } from "../src/drafts.ts";
import { Inbox } from "../src/inbox.tsx";
import { FailureContext, useArrival } from "../src/send.ts";
import { Host, READER, stamped, untilItCounts } from "./host.tsx";

const base = {
	waiting: true,
	thread: [],
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	status: "awaiting_human" as const,
	createdAt: "2026-11-21T10:00:00.000Z",
	updatedAt: "2026-11-21T10:00:00.000Z",
};

/** The ask the person answers first, one question, which picking a choice sends. */
const first: QuestionAsk = {
	...base,
	id: "q-first",
	kind: "question",
	version: 1,
	prompt: {
		questions: [
			{
				question: "Which Postgres host should billing-api use in production?",
				header: "Host",
				options: [{ label: "Neon, on the Scale plan" }, { label: "Supabase, on Pro" }],
			},
		],
	},
};

/** The ask the person moves on to while the first's answer is on its way, and dismisses. */
const second: QuestionAsk = {
	...base,
	id: "q-second",
	kind: "question",
	version: 1,
	prompt: { questions: [{ question: "Which region first?", options: [{ label: "Europe" }] }] },
};

/** A review, drawn as it was saved: with nothing in it. */
const saved: ReviewAsk = {
	...base,
	id: "r-broken",
	kind: "review",
	plan: false,
	version: 1,
	prompt: { title: "Saved half-way", content: [] },
};

// SAFETY: not an Ask at all, deliberately: a review saved half-way, with no content, which the inbox
// cannot draw and offers only to dismiss (`CannotShow`).
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a check would refuse the half-saved ask this test exists to draw
const undrawable = { ...saved, prompt: { title: "Saved half-way" } } as Ask;

/** A reply that reached `fetch`: the ask it answers, what it says, and whether it was called off. */
interface Post {
	readonly ask: string;
	readonly reply: Reply;
	aborted: boolean;
}

let posts: Array<Post> = [];

/** How Loopback answers each ask's reply, by the ask's id; at once, as the ask closed, by default. */
let answers = new Map<string, () => Promise<Response>>();

/** The asks Loopback holds, by id. */
const held = new Map<string, Ask>([first, second, saved].map((ask) => [ask.id, ask]));

/** What a fresh read of an ask gives, by its id: none has any, by default. */
let reads = new Map<string, () => Response>();

/** Holds the reply to `ask` until the test lets it land, with what it answers then. */
const hold = (ask: string): ((response: Response) => void) => {
	const { promise, resolve } = Promise.withResolvers<Response>();
	answers.set(ask, () => promise);

	return resolve;
};

const closed = (ask: Ask) => Response.json({ ...ask, status: "closed" });

beforeEach(() => {
	posts = [];
	answers = new Map();
	reads = new Map();
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		const path = new URL(url).pathname;
		const replying = /^\/api\/v1\/asks\/([^/]+)\/reply$/.exec(path);

		if (replying === null) {
			const reading = /^\/api\/v1\/asks\/([^/]+)$/.exec(path);

			return reads.get(reading?.[1] ?? "")?.() ?? new Response(null, { status: 404 });
		}

		const ask = replying[1] ?? "";
		const post: Post = { ask, reply: JSON.parse(String(init?.body)), aborted: false };
		posts.push(post);
		init?.signal?.addEventListener("abort", () => {
			post.aborted = true;
		});

		const answer = answers.get(ask);
		const asked = held.get(ask);

		if (answer !== undefined) {
			return await answer();
		}

		return asked === undefined ? new Response(null, { status: 404 }) : closed(asked);
	});
});

afterEach(() => {
	cleanup();
	// What the person writes is kept in this browser until sent; no test's draft is another's.
	localStorage.clear();
	vi.unstubAllGlobals();
});

/** What the person typed into the first ask's reply, as this browser keeps it until it is sent. */
const kept = () => localStorage.getItem(draftKey(READER.actor.id, first, "comment"));

/** Which asks the inbox was told were answered, each by the view of its own ask (`onReplied`). */
let advanced: Array<string> = [];

/** One ask open at a time, as the inbox has it, with a link to each to open it instead. */
function OneAtATime({ asks }: { readonly asks: ReadonlyArray<Ask> }) {
	const [open, setOpen] = useState(asks[0] ?? first);

	return (
		<>
			<nav aria-label="Threads">
				{asks.map((ask) => (
					<button key={ask.id} type="button" onClick={() => setOpen(ask)}>
						{ask.id}
					</button>
				))}
			</nav>
			<AskDetail ask={open} onReplied={() => advanced.push(open.id)} />
		</>
	);
}

/** Answers the first ask from its dock, its words added to the choice picked. */
const answerFirst = async (user: ReturnType<typeof userEvent.setup>) => {
	await user.type(screen.getByRole("textbox", { name: "Your answer" }), "Scale is fine for now");
	await user.click(screen.getByRole("button", { name: /Neon, on the Scale plan/ }));
	await waitFor(() => expect(posts.map((post) => post.ask)).toEqual([first.id]));
};

describe("replies on two asks at once", () => {
	beforeEach(() => {
		advanced = [];
	});

	it.each([
		["from its dock", second],
		["as an ask the inbox cannot draw", undrawable],
	])(
		"keeps an answer that is still on its way when another ask is dismissed meanwhile, %s",
		async (_, other) => {
			const user = userEvent.setup();
			const land = hold(first.id);
			vi.spyOn(console, "error").mockImplementation(() => {});
			render(
				<Host reader={READER}>
					<OneAtATime asks={[first, other]} />
				</Host>,
			);
			await answerFirst(user);
			const typed = kept();
			expect(typed).toContain("Scale is fine for now");

			await user.click(
				within(screen.getByRole("navigation", { name: "Threads" })).getByText(other.id),
			);
			await untilItCounts();
			await user.click(screen.getByRole("button", { name: "Dismiss" }));
			await waitFor(() => expect(advanced).toEqual([other.id]));

			// The first answer is still on its way: nothing called it off, nor answered for it.
			expect(posts.map(({ ask, aborted }) => ({ ask, aborted }))).toEqual([
				{ ask: first.id, aborted: false },
				{ ask: other.id, aborted: false },
			]);
			expect(posts[1]?.reply).toEqual({ outcome: "dismissed" });
			expect(kept()).toEqual(typed);

			land(closed(first));
			await waitFor(() => expect(advanced).toEqual([other.id, first.id]));
			expect(kept()).toBeNull();
			expect(posts[0]?.aborted).toBe(false);
		},
	);

	it("shows a reply's own failure, not another ask's", async () => {
		const user = userEvent.setup();
		const land = hold(first.id);
		render(
			<Host reader={READER}>
				<section aria-label="First">
					<AskDetail ask={first} onReplied={() => advanced.push(first.id)} />
				</section>
				<section aria-label="Second">
					<AskDetail ask={second} onReplied={() => advanced.push(second.id)} />
				</section>
			</Host>,
		);
		await untilItCounts();
		const one = within(screen.getByRole("region", { name: "First" }));
		const two = within(screen.getByRole("region", { name: "Second" }));
		await user.click(one.getByRole("button", { name: /Neon, on the Scale plan/ }));
		await waitFor(() => expect(posts.map((post) => post.ask)).toEqual([first.id]));
		await user.click(two.getByRole("button", { name: "Dismiss" }));
		await waitFor(() => expect(advanced).toEqual([second.id]));

		land(
			Response.json(
				{
					code: "ask.changed",
					message: "This ask changed while you were answering. Read it again.",
				},
				{ status: 409 },
			),
		);
		const alert = await one.findByRole("alert");
		expect(alert).toHaveTextContent("It changed before your answer landed");
		expect(two.queryByRole("alert")).toBeNull();
		expect(advanced).toEqual([second.id]);
		expect(posts.map(({ ask, aborted }) => ({ ask, aborted }))).toEqual([
			{ ask: first.id, aborted: false },
			{ ask: second.id, aborted: false },
		]);
	});
});

/**
 * Loopback as it takes the first reply to the first ask and refuses the next, as its own test has it
 * ("takes a reply, and refuses a second one"), with its answer to the first lost on the way back. A
 * fresh read has the reply in the thread, as `by`'s.
 */
const losesItsAnswer = (by = READER.actor.id) => {
	const recorded: Array<Reply> = [];

	answers.set(first.id, async () => {
		if (recorded.length > 0) {
			return Response.json(
				{ code: "ask.closed", message: "This thread has already been answered." },
				{ status: 409 },
			);
		}

		recorded.push(posts.at(-1)!.reply);
		throw new TypeError("Failed to fetch");
	});
	reads.set(first.id, () =>
		Response.json({
			...first,
			status: "closed",
			waiting: false,
			// A reply moves the thread's time.
			updatedAt: "2026-11-21T10:01:00.000Z",
			thread: recorded.map((reply) => ({
				author: "human",
				reply,
				by: { id: by },
				at: first.updatedAt,
			})),
		}),
	);

	return recorded;
};

const answerAndLose = async () => {
	const user = userEvent.setup();
	render(
		<Host reader={READER}>
			<OneAtATime asks={[first]} />
		</Host>,
	);
	await answerFirst(user);
	const alert = await screen.findByRole("alert");
	expect(alert).toHaveTextContent("Your answer may not have arrived");

	return { user, alert };
};

const again = async (user: ReturnType<typeof userEvent.setup>, choice = /Neon, on the Scale/) => {
	await user.click(screen.getByRole("button", { name: choice }));
	await waitFor(() => expect(posts).toHaveLength(2));
};

const drawn = (ask: Ask) => (
	<Host reader={READER}>
		<AskDetail ask={ask} />
	</Host>
);

/** The person's question back on the first ask, as its thread holds it. */
const askedBack: Entry = {
	author: "human",
	reply: { outcome: "follow_up", question: "Why not SQLite?" },
	by: READER.actor,
	at: first.updatedAt,
};

/** The ask as it is drawn now: afresh, as its thread closes. */
const main = () => within(screen.getByRole("article"));

const answered = (host: string, more: Partial<Extract<ReplyBody, { outcome: "answered" }>> = {}) =>
	({
		outcome: "answered",
		version: 1,
		answers: [{ question: "Host", selected: [host] }],
		...more,
	}) satisfies ReplyBody;

const own = (text: string) => answered("", { answers: [{ question: "Host", selected: [], text }] });

const both = (host: string, region: string) =>
	answered("", {
		answers: [
			{ question: "Host", selected: [host] },
			{ question: "Region", selected: [region] },
		],
	});

const LONG = "Neither: we run our own in Frankfurt, and it stays there until spring";

/** What the page says of `sent`, none of it answered, once the thread holds `reply`, given by `by`. */
const says = (
	sent: ReadonlyArray<ReplyBody>,
	reply: ReplyBody,
	by: Actor | null = READER.actor,
) => {
	const entry: Entry = { author: "human", reply, at: first.updatedAt, ...(by && { by }) };
	const shown = { failure: { title: "Lost" }, unanswered: { from: 0, tries: sent } };

	const { result } = renderHook(() => useArrival({ ...first, thread: [entry] }), {
		wrapper: ({ children }) => (
			<Host reader={READER}>
				<FailureContext value={[shown, () => {}]}>{children}</FailureContext>
			</Host>
		),
	});

	if (result.current === undefined) {
		return undefined;
	}

	const { failure, unsent } = result.current;
	const line = [failure.title, failure.rest].filter(hasWords).join(" ");

	return unsent === undefined ? line : [line, unsent];
};

describe("a reply whose answer was lost", () => {
	beforeEach(() => {
		advanced = [];
	});

	it("may not have arrived, and sent again it is one answer, which had", async () => {
		const recorded = losesItsAnswer();
		const { user, alert } = await answerAndLose();
		expect(alert).toHaveTextContent("Loopback couldn't be reached. Send it again.");
		expect(kept()).toContain("Scale is fine for now");
		expect(advanced).toEqual([]);

		await again(user);
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent(/^Your answer had already arrived\.$/),
		);
		expect(screen.queryByText(/not accepted|already been answered/)).toBeNull();
		expect(posts.map(({ reply }) => reply)).toEqual([recorded[0], recorded[0]]);
		expect(recorded).toHaveLength(1);
		// It has gone, so its words don't wait to be sent.
		await waitFor(() => expect(kept()).toBeNull());
	});

	it("is the one that counts where the next says something else, whose words stay", async () => {
		const recorded = losesItsAnswer();
		const { user } = await answerAndLose();
		await again(user, /Supabase, on Pro/);
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent(
				/^Your first answer had already arrived: Neon, on the Scale plan\. "Supabase, on Pro" didn't go through\.$/,
			),
		);
		expect(recorded).toMatchObject([{ answers: [{ selected: ["Neon, on the Scale plan"] }] }]);
		expect(kept()).toContain("Scale is fine for now");
		expect(advanced).toEqual([]);
	});

	it("closes the thread on the page at once, though the page's own copy still waits", async () => {
		losesItsAnswer();
		const user = userEvent.setup();

		const inbox = Effect.runSync(
			SubscriptionRef.make<InboxState>({
				status: "live",
				open: [first],
				recent: [],
				heard: new Map(),
				paused: new Map(),
			}),
		);

		render(
			<Host reader={READER} inbox={SubscriptionRef.changes(inbox)}>
				<Inbox
					selected={{ id: first.id, owner: first.owner }}
					onSelect={() => {}}
					hrefFor={(ask) => ask.id}
				/>
			</Host>,
		);
		await screen.findByRole("textbox", { name: "Your answer" });
		await answerFirst(user);
		await screen.findByRole("alert");
		expect(main().getByText("Waiting for your answer")).toBeVisible();

		const box = screen.getByRole("textbox", { name: "Your answer" });
		await user.clear(box);
		await user.type(box, "Neon is down today");
		const brought = vi.spyOn(Element.prototype, "scrollIntoView");
		await again(user, /Supabase, on Pro/);
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent(
				/^Your first answer had already arrived: Neon, on the Scale plan\. "Supabase, on Pro" didn't go through\.$/,
			),
		);
		expect(main().queryByText("Waiting for your answer")).toBeNull();
		expect(main().getByText(/^You answered/)).toBeVisible();
		// The choice they pressed has gone, and with it the place where they stood.
		expect(brought.mock.contexts.at(-1)).toContainElement(screen.getByRole("alert"));
		expect(main().getByRole("heading", { level: 1 })).toHaveFocus();
		brought.mockRestore();
		expect(main().getByRole("list", { name: "Answers" })).toHaveTextContent(
			"Neon, on the Scale plan. Scale is fine for now",
		);
		// No box holds it any more, so it stands there to be copied.
		expect(main().getByRole("region", { name: "What didn't go through" })).toHaveTextContent(
			"Neon is down today",
		);

		// What the page's own copy says later counts again.
		const later = "2026-11-21T10:05:00.000Z";
		const reopened = { ...first, updatedAt: later };
		Effect.runSync(SubscriptionRef.update(inbox, (was) => ({ ...was, open: [reopened] })));
		await waitFor(() => expect(main().getByText("Waiting for your answer")).toBeVisible());
	});

	describe("is held against what was sent", () => {
		it.each([
			[
				"just what was sent last",
				[answered("Neon")],
				answered("Neon"),
				"Your answer had already arrived.",
			],
			[
				"the first of two",
				[answered("Neon"), answered("Supabase")],
				answered("Neon"),
				`Your first answer had already arrived: Neon. "Supabase" didn't go through.`,
			],
			[
				"the second of three",
				[answered("Neon"), answered("Supabase"), answered("Fly")],
				answered("Supabase"),
				`An earlier answer of yours had already arrived: Supabase. "Fly" didn't go through.`,
			],
			[
				"one that this page never sent",
				[answered("Neon")],
				answered("Supabase"),
				`You've already answered this: Supabase. "Neon" didn't go through.`,
			],
			[
				"one that this page never sent, though it tried the same twice",
				[answered("Neon"), answered("Neon")],
				answered("Supabase"),
				`You've already answered this: Supabase. "Neon" didn't go through.`,
			],
			[
				"the same choice from elsewhere, without the words",
				[answered("Neon", { comment: "Scale is fine" })],
				answered("Neon"),
				[
					"You've already answered this: Neon. What you wrote now didn't go through.",
					"Scale is fine",
				],
			],
			[
				"the same choice from elsewhere, with nothing lost",
				[answered("Neon")],
				answered("Neon", { comment: "Scale is fine" }),
				"You've already answered this: Neon.",
			],
			[
				"a long one, and the person's own words were lost",
				[own(LONG), own(`${LONG}, or May`)],
				own(LONG),
				[
					"Your first answer had already arrived. What you wrote now didn't go through.",
					`${LONG}, or May`,
				],
			],
			[
				"several, of which one was picked otherwise",
				[both("Neon", "Asia"), both("Neon", "Europe")],
				both("Neon", "Asia"),
				"Your first answer had already arrived. What you chose now didn't go through.",
			],
			[
				"a no, and a yes with notes was lost",
				[
					{
						outcome: "approved",
						version: 1,
						comment: "Ship it",
						notes: [{ on: { block: 0 }, text: "Rename this" }],
					} satisfies ReplyBody,
				],
				{ outcome: "dismissed" } satisfies ReplyBody,
				[
					`You've already answered this: Dismiss. "Approve" didn't go through.`,
					"Ship it\n\nRename this",
				],
			],
		])("%s", (_, sent, arrived, said) => {
			expect(says(sent, arrived)).toEqual(said);
		});

		it("doesn't call one the person's own that doesn't say whose it is", () => {
			expect(says([answered("Neon")], answered("Supabase"), null)).toBe(
				`This is already answered: Supabase. "Neon" didn't go through.`,
			);
		});

		it("isn't told from somebody else's", () => {
			expect(says([answered("Neon")], answered("Neon"), { id: "person-2" })).toBeUndefined();
		});
	});

	describe("where the person answered on their phone instead", () => {
		const onThePhone: Entry = {
			author: "human",
			reply: {
				outcome: "answered",
				version: 1,
				answers: [{ question: "Host", selected: ["Supabase, on Pro"] }],
			},
			by: READER.actor,
			at: first.updatedAt,
		};

		const SAYS =
			/^You've already answered this: Supabase, on Pro\. "Neon, on the Scale plan" didn't go through\.$/;

		beforeEach(() => {
			losesItsAnswer();
			reads.set(first.id, () =>
				Response.json({ ...first, status: "closed", waiting: false, thread: [onThePhone] }),
			);
		});

		it("says so as it is sent once more here, and keeps what they wrote", async () => {
			const { user } = await answerAndLose();
			await again(user);
			await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(SAYS));
			expect(kept()).toContain("Scale is fine for now");
		});

		it("says so as the thread on screen brings it, and keeps what they wrote", async () => {
			const { rerender } = render(drawn(first));
			await answerFirst(userEvent.setup());
			await screen.findByRole("alert");
			rerender(drawn({ ...first, status: "awaiting_agent", waiting: false, thread: [onThePhone] }));
			await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(SAYS));
			expect(posts).toHaveLength(1);
			expect(kept()).toContain("Scale is fine for now");
		});

		it.each([
			["the same", "Supabase, on Pro", /^Your answer had already arrived\.$/],
			["another", "Neon, on the Scale plan", SAYS],
		])("says so of %s answer here too, where none was lost", async (_, choice, says) => {
			answers.set(first.id, async () =>
				Response.json(
					{ code: "ask.closed", message: "This thread has already been answered." },
					{ status: 409 },
				),
			);
			render(drawn(first));
			await userEvent.setup().click(screen.getByRole("button", { name: new RegExp(choice) }));
			await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(says));
			expect(posts).toHaveLength(1);
		});

		it("shows what they wrote over the thread once that has closed", async () => {
			const { rerender } = render(drawn(first));
			await answerFirst(userEvent.setup());
			await screen.findByRole("alert");
			// The person is elsewhere on the page meanwhile, as in the list, and stays there.
			const elsewhere = document.createElement("button");
			document.body.append(elsewhere);
			elsewhere.focus();
			rerender(drawn({ ...first, status: "closed", waiting: false, thread: [onThePhone] }));
			await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(SAYS));
			expect(elsewhere).toHaveFocus();
			elsewhere.remove();
			expect(screen.getByRole("region", { name: "What didn't go through" })).toHaveTextContent(
				"Scale is fine for now",
			);
		});
	});

	it("is said over the reason too, where the agent has closed the thread since", async () => {
		const { rerender } = render(drawn(first));
		answers.set(first.id, async () => {
			throw new TypeError("Failed to fetch");
		});
		await answerFirst(userEvent.setup());
		await screen.findByRole("alert");
		rerender(
			drawn({
				...first,
				status: "closed",
				waiting: false,
				thread: [
					{ author: "human", reply: posts[0]!.reply, by: READER.actor, at: first.updatedAt },
					{ author: "agent", closed: "Moved to Neon.", at: first.updatedAt },
				],
			}),
		);
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent(/^Your answer had already arrived\.$/),
		);
		expect(screen.getByText("Moved to Neon.")).toBeVisible();
	});

	it.each([
		["somebody else's answer is there", () => losesItsAnswer("person-2")],
		[
			"the thread can't be read",
			() => {
				losesItsAnswer();
				reads.clear();
			},
		],
	])("says what the next was refused with where %s", async (_, lose) => {
		lose();
		const { user } = await answerAndLose();
		await again(user);
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent(
				/Your reply was not accepted.*This thread has already been answered\./,
			),
		);
		expect(kept()).toContain("Scale is fine for now");
	});

	it("had arrived once the thread on screen holds it, and what comes after is heard again", async () => {
		const user = userEvent.setup();
		answers.set(first.id, async () => {
			throw new TypeError("Failed to fetch");
		});
		const { rerender } = render(drawn(first));
		await user.type(screen.getByRole("textbox", { name: "Your answer" }), "Why not SQLite?");
		await user.click(screen.getByRole("button", { name: /Ask back/ }));
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent("Your answer may not have arrived"),
		);

		rerender(drawn({ ...first, status: "awaiting_agent", waiting: false, thread: [askedBack] }));
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent(/^Your answer had already arrived\.$/),
		);
		expect(posts).toHaveLength(1);

		// The agent answers, and what the person sends next is refused for a reason of its own.
		answers.set(first.id, async () =>
			Response.json({ code: "reply.invalid", message: "Pick one choice." }, { status: 422 }),
		);
		rerender(
			drawn({
				...first,
				thread: [askedBack, { author: "agent", message: "Too many writers.", at: first.updatedAt }],
			}),
		);
		await user.click(screen.getByRole("button", { name: /Neon, on the Scale plan/ }));
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent(
				/Your reply was not accepted.*Pick one choice\./,
			),
		);
	});

	it("isn't taken for one the person gave before it", async () => {
		const user = userEvent.setup();
		const before = { ...first, thread: [askedBack] };
		losesItsAnswer();
		reads.set(first.id, () => Response.json(before));
		render(drawn(before));
		await answerFirst(user);
		await screen.findByRole("alert");
		await again(user);
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent("This thread has already been answered."),
		);
	});

	it.each([
		["A store didn't answer. Try again.", "Send it again."],
		["Something went wrong in Loopback. Incident 8f2c-41.", "Send it again. Incident 8f2c-41."],
	])("says that Loopback failed, and not how: %s", async (message, end) => {
		answers.set(first.id, async () =>
			Response.json({ code: "server.defect", message }, { status: 503 }),
		);
		const { alert } = await answerAndLose();
		expect(alert.textContent).toBe(
			`Your answer may not have arrivedSomething went wrong in Loopback. ${end}`,
		);
	});
});

const HELD = "Not sent yet. Something new came in. Press again to send.";

/** A review whose words are all on screen, as jsdom lays nothing out. */
const review: ReviewAsk = {
	...saved,
	id: "r-table",
	prompt: { title: "Drop the table", content: [{ type: "markdown", text: "Drop it." }] },
};

/** A plan with a file of its own, which has a switch besides its answers. */
const plan: ReviewAsk = {
	...review,
	id: "p-table",
	plan: true,
	prompt: {
		title: "Drop the table",
		content: [{ type: "markdown", filename: "~/.claude/plans/table.md", text: "Drop it." }],
	},
};

/** The agent's next version of `ask`. */
const revised = <Kind extends QuestionAsk | ReviewAsk>(ask: Kind): Kind => ({
	...ask,
	version: 2,
	updatedAt: "2026-11-21T10:05:00.000Z",
});

/** A word from the agent in the thread of `ask`, which stays at its version. */
const withWord = <Kind extends QuestionAsk | ReviewAsk>(ask: Kind): Kind => ({
	...ask,
	updatedAt: "2026-11-21T10:05:00.000Z",
	thread: [{ author: "agent", at: "2026-11-21T10:05:00.000Z", message: "The backup is done." }],
});

const pageOf = (ask: Ask) => (
	<Host reader={READER}>
		<AskDetail ask={ask} />
	</Host>
);

const alerts = () => screen.queryAllByRole("alert").map(({ textContent }) => textContent);

describe("an answer pressed just as something new comes in", () => {
	it("isn't sent where it is a yes, says so, and goes once pressed again", async () => {
		const user = userEvent.setup();
		held.set(review.id, revised(review));
		const { rerender } = render(pageOf(review));
		await screen.findByRole("button", { name: /^Approve/ });
		rerender(pageOf(revised(review)));
		await user.click(screen.getByRole("button", { name: /^Approve/ }));
		expect(alerts().join()).toContain(HELD);
		expect(posts).toEqual([]);

		await untilItCounts();
		await user.click(screen.getByRole("button", { name: /^Approve/ }));
		await waitFor(() => expect(posts).toHaveLength(1));
		expect(posts[0]?.reply).toMatchObject({ outcome: "approved", version: 2 });
	});

	it("isn't sent where a word came into the thread, and it is a yes", async () => {
		const user = userEvent.setup();
		const { rerender } = render(pageOf(review));
		await screen.findByRole("button", { name: /^Approve/ });
		rerender(pageOf(withWord(review)));
		await user.click(screen.getByRole("button", { name: /^Approve/ }));
		expect(alerts().join()).toContain(HELD);
		expect(posts).toEqual([]);
	});

	it("goes where a word came into the thread, and they wrote it", async () => {
		const user = userEvent.setup();
		const { rerender } = render(pageOf(first));
		await user.type(await screen.findByRole("textbox", { name: "Your answer" }), "Neither");
		rerender(pageOf(withWord(first)));
		await user.keyboard("{Control>}{Enter}{/Control}");
		await waitFor(() => expect(posts).toHaveLength(1));
	});

	it("keeps what they wrote where a new version came, and says so until they write on", async () => {
		const user = userEvent.setup();
		const { rerender } = render(pageOf(first));
		await user.type(await screen.findByRole("textbox", { name: "Your answer" }), "Neither");
		rerender(pageOf(revised(first)));
		const box = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Your answer" });
		box.focus();
		await user.keyboard("{Control>}{Enter}{/Control}");
		expect(posts).toEqual([]);
		expect(box.value).toBe("Neither");
		expect(alerts().join()).toContain(HELD);
		await user.type(box, ", please");
		expect(alerts().join()).not.toContain(HELD);
	});
});

/** `ask` at its next version, with what the agent wrote along with it. */
const turned = <Kind extends QuestionAsk | ReviewAsk>(ask: Kind, message?: string): Kind => ({
	...revised(ask),
	thread: [
		{
			author: "agent",
			at: "2026-11-21T10:05:00.000Z",
			replaced: { kind: ask.kind, version: 1, prompt: ask.prompt },
			...(message !== undefined && { message }),
		},
	],
});

/** What a screen reader is told by itself. */
const readOut = () =>
	[...document.querySelectorAll("[aria-live=polite]")].map(({ textContent }) => textContent);

describe("where the focus goes as the agent's turn draws the ask afresh", () => {
	it.each([
		["Approve", review],
		["Ask back", review],
		["Neon, on the Scale plan", first],
	])("goes from %s to the dock, where no key sends anything", async (name, ask) => {
		const user = userEvent.setup();
		const { rerender } = render(pageOf(ask));
		(await screen.findByRole("button", { name: new RegExp(name) })).focus();
		rerender(pageOf(turned(ask)));
		// On the dock itself, by the name a screen reader reads out.
		expect(screen.getByRole("group", { name: "Your answer" })).toHaveFocus();
		expect(document.activeElement).toHaveClass("surface-dock");
		await untilItCounts();
		await user.keyboard("{Enter} 1");
		expect(posts).toEqual([]);
		await user.tab();
		expect(document.activeElement?.closest(".surface-dock")).not.toBeNull();
	});

	it("stays on any other control, by its name", async () => {
		const { rerender } = render(pageOf(plan));
		(await screen.findByRole("button", { name: "Raw" })).focus();
		rerender(pageOf(turned(plan)));
		expect(screen.getByRole("button", { name: "Raw" })).toHaveFocus();
	});

	it.each([
		["a new version", turned(review), "There's a new version."],
		[
			"a new version with the agent's words",
			turned(review, "I took the index out."),
			"There's a new version. The agent says: I took the index out.",
		],
		["no more than a reply", withWord(review), "The agent replied: The backup is done."],
		[
			"the beginning of a long one",
			turned(review, `${"word ".repeat(39)}breaks off here`),
			`There's a new version. The agent says: ${"word ".repeat(39).trim()}`,
		],
	])("reads out %s, once, a moment after", async (_, next, says) => {
		const { rerender } = render(pageOf(review));
		await screen.findByRole("button", { name: /^Approve/ });
		rerender(pageOf(next));
		expect(readOut()).not.toContain(says);
		await waitFor(() => expect(readOut()).toContain(says), { timeout: 2000 });

		const said = [...document.querySelectorAll("[aria-live=polite]")].find(
			({ textContent }) => textContent === says,
		)?.firstChild;

		// The same ask, read again.
		rerender(pageOf({ ...next }));
		expect(said?.isConnected).toBe(true);
	});

	it("reads out nothing as an ask opens, nor as the person has replied", async () => {
		const { rerender } = render(pageOf(turned(review, "I took the index out.")));
		await screen.findByRole("button", { name: /^Approve/ });
		await untilItCounts();
		expect(readOut().join("")).toBe("");

		const asked = turned(review, "I took the index out.");

		rerender(
			pageOf({
				...asked,
				thread: [
					...asked.thread,
					{
						author: "human",
						at: "2026-11-21T10:06:00.000Z",
						reply: { outcome: "follow_up", question: "Why?" },
					},
				],
			}),
		);
		await untilItCounts();
		expect(readOut().join("")).toBe("");
	});
});
