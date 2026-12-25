import type { Ask, Entry, QuestionAsk, Reply, ReviewAsk } from "@loopbacktools/client";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { draftKey } from "../src/drafts.ts";
import { Host, READER, stamped } from "./host.tsx";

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
				"Your answer had already arrived. It's the first one you sent.",
			),
		);
		expect(recorded).toMatchObject([{ answers: [{ selected: ["Neon, on the Scale plan"] }] }]);
		expect(kept()).toContain("Scale is fine for now");
		expect(advanced).toEqual([]);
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
