import type { Ask, QuestionAsk, Reply, ReviewAsk } from "@loopbacktools/client";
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
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		const path = new URL(url).pathname;
		const replying = /^\/api\/v1\/asks\/([^/]+)\/reply$/.exec(path);

		if (replying === null) {
			return new Response(null, { status: 404 });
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

	it("says that an answer may not have arrived where nothing answered, and sent again it is one answer", async () => {
		const user = userEvent.setup();
		const recorded: Array<Reply> = [];
		// As the server: it takes the first and refuses the second. Its first answer is lost on the way back.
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
		render(
			<Host reader={READER}>
				<OneAtATime asks={[first]} />
			</Host>,
		);
		await answerFirst(user);
		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent("Your answer may not have arrived");
		expect(alert).toHaveTextContent("Loopback couldn't be reached. Send it again.");
		expect(kept()).toContain("Scale is fine for now");
		expect(advanced).toEqual([]);

		await user.click(screen.getByRole("button", { name: /Neon, on the Scale plan/ }));
		await waitFor(() =>
			expect(screen.getByRole("alert")).toHaveTextContent("This thread has already been answered."),
		);
		expect(posts.map(({ reply }) => reply)).toEqual([recorded[0], recorded[0]]);
		expect(recorded).toHaveLength(1);
	});

	it("doesn't say that the agent has nothing where Loopback failed as it took the answer", async () => {
		const user = userEvent.setup();
		answers.set(first.id, async () =>
			Response.json(
				{ code: "core.retry_later", message: "A store didn't answer. Try again." },
				{ status: 503 },
			),
		);
		render(
			<Host reader={READER}>
				<OneAtATime asks={[first]} />
			</Host>,
		);
		await answerFirst(user);
		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent("Your answer may not have arrived");
		expect(alert).toHaveTextContent("A store didn't answer. Try again.");
		expect(alert).not.toHaveTextContent(/still has nothing/);
	});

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
