import type { Ask, Choice, Question, QuestionAsk, Reply } from "@loopbacktools/client";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Types } from "effect";
import { AskDetail } from "../src/detail.tsx";
import { draftKey } from "../src/drafts.ts";
import { buttonTone } from "../src/tone.ts";
import { Host, READER, stamped, untilItCounts } from "./host.tsx";

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const base = {
	waiting: true,
	thread: [],
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	client: "claude-code 2.0.31",
	status: "awaiting_human" as const,
	createdAt: minutesAgo(2),
	updatedAt: minutesAgo(2),
};

const NEON: Choice = {
	label: "Neon, on the Scale plan",
	description: "Same as staging. Preview branches, point-in-time recovery, Frankfurt.",
};

const SUPABASE: Choice = {
	label: "Supabase, on Pro",
	description: "Auth and storage we wouldn't use. Point-in-time recovery is an add-on.",
};

const CRUNCHY: Choice = {
	label: "Crunchy Bridge",
	description: "Postgres only. The strongest backups and support, but no branching.",
};

const database: Question = {
	question: "Which Postgres host should billing-api use in production?",
	header: "Database",
	recommended: NEON.label,
	options: [NEON, SUPABASE, CRUNCHY],
};

const region: Question = {
	question: "Which region should the production database run in?",
	header: "Region",
	recommended: "Frankfurt",
	options: [{ label: "Frankfurt" }, { label: "London" }, { label: "Dublin" }],
};

const checks: Question = {
	question: "What should run before each deploy?",
	header: "Checks",
	multiSelect: true,
	recommended: "Migrations dry run",
	options: [{ label: "Migrations dry run" }, { label: "Seed check" }, { label: "Backup snapshot" }],
};

const CONTEXT = "Staging runs on Neon's free tier.";

/** 8FL-0's three questions, at the version the person answers. */
const several: QuestionAsk = {
	...base,
	id: "q-several",
	kind: "question",
	version: 2,
	prompt: { questions: [database, region, checks], context: CONTEXT },
};

/** 8KZ-0's one question, headed so its answer names it. */
const one: QuestionAsk = {
	...base,
	id: "q-one",
	kind: "question",
	version: 1,
	prompt: { questions: [{ ...database, header: "Host" }], context: CONTEXT },
};

let sent: Array<{ url: string; reply: Reply }> = [];

/** What Loopback answers a reply with. */
let answer: () => Response;

beforeEach(() => {
	sent = [];
	answer = () => Response.json({ ...several, status: "closed" });
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		// A choice's picture, as Loopback serves an upload.
		if (new URL(url).pathname.includes("/files/")) {
			return new Response(new Uint8Array([137, 80, 78, 71]), {
				headers: { "content-type": "image/png" },
			});
		}

		if (!new URL(url).pathname.endsWith("/reply")) {
			return new Response(null, { status: 404 });
		}

		sent.push({ url, reply: JSON.parse(String(init?.body)) });

		return answer();
	});
});

afterEach(() => {
	cleanup();
	// What the person writes is kept in this browser until sent; no test's draft is another's.
	localStorage.clear();
	vi.unstubAllGlobals();
});

const show = (ask: Ask) =>
	render(
		<Host reader={READER}>
			<AskDetail ask={ask} />
		</Host>,
	);

/** The card's `n`th question, counting from 1. */
const question = (n: number): HTMLElement => {
	const item = within(screen.getByRole("list", { name: "Questions" })).getAllByRole("listitem")[
		n - 1
	];

	if (item === undefined) {
		throw new Error(`There is no question ${n}.`);
	}

	return item;
};

/** A choice to pick, by its label. */
const choice = (label: string) => screen.getByRole("button", { name: new RegExp(label) });

/** The box for words under a question's choices. */
const ownWords = (scope: HTMLElement = document.body) =>
	within(scope).getByPlaceholderText("Answer in your own words, or add a comment");

/** The dock's box: a comment on the answers, or a question back. */
const comment = () => screen.getByRole("textbox", { name: "Comment" });

/** The dock's box on one question the person answers: its words, or a question back. */
const answerBox = () => screen.getByRole("textbox", { name: "Your answer" });

/** The dock's main move on a question the person answers. */
const sendButton = () => screen.getByRole("button", { name: /^Send/ });

describe("several questions", () => {
	it("numbers several questions as one card and folds each to its answer, with a Change link", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		expect(within(question(1)).getByText("Neon, on the Scale plan")).toBeVisible();
		expect(within(question(1)).getByRole("button", { name: "Change" })).toBeVisible();
		expect(within(question(2)).getAllByRole("button").length).toBe(3); // still open
		expect(within(question(3)).getByText("3")).toBeVisible();
		await user.click(within(question(1)).getByRole("button", { name: "Change" }));
		expect(within(question(1)).getAllByRole("button", { name: /^\d/ })).toHaveLength(3);
	});

	it("sends every answer together with the comment, naming the version", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		await user.type(ownWords(question(2)), "Frankfurt, with a read replica in London");
		await user.type(comment(), "Go ahead once both are set.");
		await user.click(screen.getByRole("checkbox", { name: /Migrations dry run/ }));
		await user.click(screen.getByRole("checkbox", { name: /Backup snapshot/ }));
		await user.click(screen.getByRole("button", { name: /^Send/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.url).toMatch(/\/api\/v1\/asks\/q-several\/reply\?owner=person-1$/);
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 2,
			comment: "Go ahead once both are set.",
			answers: [
				{ question: "Database", selected: ["Neon, on the Scale plan"] },
				{ question: "Region", selected: [], text: "Frankfurt, with a read replica in London" },
				{ question: "Checks", selected: ["Migrations dry run", "Backup snapshot"] },
			],
		});
	});

	it("keeps Send off until every question has a choice or words, counting them", async () => {
		const user = userEvent.setup();
		show(several);
		expect(screen.getByText("0 of 3 answered")).toBeVisible();
		await user.click(choice("Neon, on the Scale plan"));
		await user.type(ownWords(question(2)), "Frankfurt, with a read replica in London");
		expect(screen.getByText("2 of 3 answered")).toBeVisible();
		expect(screen.getByRole("button", { name: /Send/ })).toBeDisabled();
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		expect(sent).toHaveLength(0);
	});

	it("ticks the choices of a question that takes several", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		await user.click(choice("Frankfurt"));
		await user.click(screen.getByRole("checkbox", { name: /Backup snapshot/ }));
		expect(screen.getByRole("checkbox", { name: /Backup snapshot/ })).toBeChecked();
		expect(screen.getByRole("checkbox", { name: /Seed check/ })).not.toBeChecked();
		expect(within(question(3)).getByText("Pick any")).toBeVisible();
	});

	it("gives each question its own box for words, never a choice", async () => {
		const user = userEvent.setup();
		show(several);
		expect(ownWords(question(1)).tagName).toBe("TEXTAREA");
		expect(within(question(1)).getAllByRole("button", { name: /^\d/ })).toHaveLength(3);
		await user.click(choice("Neon, on the Scale plan"));
		await user.click(choice("Frankfurt"));
		// A question that takes several asks in 8XE-0's words.
		expect(
			within(question(3)).getByPlaceholderText("Add your own answer, or a comment").tagName,
		).toBe("TEXTAREA");
	});

	it("picks a choice of the first open question by its number", async () => {
		const user = userEvent.setup();
		show(several);
		await user.keyboard("2");
		expect(within(question(1)).getByText("Supabase, on Pro")).toBeVisible();
		expect(within(question(1)).getByRole("button", { name: "Change" })).toBeVisible();
		await user.keyboard("1");
		expect(within(question(2)).getByText("Frankfurt")).toBeVisible();
		expect(sent).toHaveLength(0);
	});

	it("picks one choice by a number held down, however often it repeats", () => {
		show(several);
		fireEvent.keyDown(document.body, { key: "1" });

		for (let repeats = 0; repeats < 3; repeats += 1) {
			fireEvent.keyDown(document.body, { key: "1", repeat: true });
		}

		expect(within(question(1)).getByText("Neon, on the Scale plan")).toBeVisible();
		expect(within(question(1)).getByRole("button", { name: "Change" })).toBeVisible();
		expect(within(question(2)).queryByRole("button", { name: "Change" })).toBeNull();
		expect(choice("Frankfurt")).toHaveAttribute("aria-pressed", "false");
		expect(sent).toHaveLength(0);

		// Let go and pressed again, it's for the question that is open now.
		fireEvent.keyUp(document.body, { key: "1" });
		fireEvent.keyDown(document.body, { key: "1" });
		expect(within(question(2)).getByRole("button", { name: "Change" })).toBeVisible();
	});

	it("picks by number only where the choices are numbered: not where they are ticked, nor on a phone", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		await user.click(choice("Frankfurt"));
		await user.keyboard("2");
		expect(screen.getByRole("checkbox", { name: /Seed check/ })).not.toBeChecked();
		cleanup();
		localStorage.clear();

		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: false,
			media: query,
			addEventListener: () => {},
			removeEventListener: () => {},
		}));
		show(several);
		await user.keyboard("1");
		expect(within(question(1)).queryByRole("button", { name: "Change" })).toBeNull();
		expect(
			within(question(1)).getByRole("button", { name: /Neon, on the Scale plan/ }),
		).toHaveAttribute("aria-pressed", "false");
	});

	it("keeps focus with the questions as they fold and open again", async () => {
		const user = userEvent.setup();
		show(several);
		choice("Neon, on the Scale plan").focus();
		await user.keyboard("{Enter}");
		expect(within(question(2)).getByRole("heading", { name: /Which region/ })).toHaveFocus();

		await user.type(ownWords(question(2)), "Frankfurt, with a read replica in London");
		await user.tab(); // onto Done, under the box
		expect(within(question(2)).getByRole("button", { name: "Done" })).toHaveFocus();
		await user.tab(); // onto Checks, which opens as Region folds
		expect(within(question(2)).getByRole("button", { name: "Change" })).toBeVisible();
		expect(within(question(3)).getByRole("heading", { name: /What should run/ })).toHaveFocus();

		await user.click(within(question(1)).getByRole("button", { name: "Change" }));
		expect(within(question(1)).getByRole("heading", { name: /Which Postgres host/ })).toHaveFocus();

		// Leaving for the dock's box folds the question and leaves focus where the person put it.
		await user.click(comment());
		expect(within(question(1)).getByRole("button", { name: "Change" })).toBeVisible();
		expect(comment()).toHaveFocus();
	});

	it("offers Done under the open question once it has words, which folds it and opens the next", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		expect(within(question(2)).queryByRole("button", { name: "Done" })).toBeNull();
		await user.type(ownWords(question(2)), "Frankfurt, with a read replica in London");
		await user.click(within(question(2)).getByRole("button", { name: "Done" }));
		expect(within(question(2)).getByText("Frankfurt, with a read replica in London")).toBeVisible();
		expect(within(question(2)).getByRole("button", { name: "Change" })).toBeVisible();
		expect(within(question(3)).getByRole("heading", { name: /What should run/ })).toHaveFocus();
		expect(sent).toHaveLength(0);
	});

	it("offers Done on a question that takes several once one is ticked, folding it to its ticks", async () => {
		const user = userEvent.setup();
		show({ ...several, prompt: { questions: [checks, database], context: CONTEXT } });
		expect(within(question(1)).queryByRole("button", { name: "Done" })).toBeNull();
		await user.click(screen.getByRole("checkbox", { name: /Backup snapshot/ }));
		await user.click(within(question(1)).getByRole("button", { name: "Done" }));
		expect(within(question(1)).getByText("Backup snapshot")).toBeVisible();
		expect(within(question(2)).getByRole("heading", { name: /Which Postgres host/ })).toHaveFocus();
	});

	it("puts focus on the last question's Change when Done folds it", async () => {
		const user = userEvent.setup();
		show({ ...several, prompt: { questions: [database, region], context: CONTEXT } });
		await user.click(choice("Neon, on the Scale plan"));
		await user.type(ownWords(question(2)), "Frankfurt, with a read replica in London");
		await user.click(within(question(2)).getByRole("button", { name: "Done" }));
		expect(within(question(2)).getByRole("button", { name: "Change" })).toHaveFocus();
		expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
	});

	it("still moves on with a click on the next question, Done or not", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		await user.type(ownWords(question(2)), "Frankfurt, with a read replica in London");
		await user.click(within(question(3)).getByRole("button", { name: /What should run/ }));
		expect(within(question(2)).getByRole("button", { name: "Change" })).toBeVisible();
		expect(within(question(3)).getByRole("heading", { name: /What should run/ })).toBeVisible();
	});

	it("draws Done as the dock's other moves are drawn, with a folded answer's tick", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		await user.type(ownWords(question(2)), "Frankfurt");
		const done = within(question(2)).getByRole("button", { name: "Done" });
		expect(done.className).toContain(buttonTone.secondary);
		expect(done.querySelector("path")?.getAttribute("d")).toBe("M5 12.5l4.5 4.5L19 7.5");
	});

	it("offers no Done to someone it is shared with who may only ask back", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		await user.type(ownWords(question(2)), "Frankfurt, with a read replica in London");
		cleanup();

		show({ ...several, permissions: { ...several.permissions, decide: false } });
		expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
		const change = within(question(2)).queryByRole("button", { name: "Change" });

		if (change !== null) {
			await user.click(change);
		}

		expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
	});

	it("keeps focus on an earlier Change reached by Shift+Tab, folding the answered question it left", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		await user.type(ownWords(question(2)), "Frankfurt, with a read replica in London");
		choice("Frankfurt").focus();
		await user.tab({ shift: true }); // back onto Database's Change
		expect(within(question(2)).getByRole("button", { name: "Change" })).toBeVisible();
		expect(within(question(1)).getByRole("button", { name: "Change" })).toHaveFocus();
	});

	it("puts focus on the last question's Change once every question is folded", async () => {
		const user = userEvent.setup();
		show({ ...several, prompt: { questions: [database, region], context: CONTEXT } });
		choice("Neon, on the Scale plan").focus();
		await user.keyboard("{Enter}");
		await user.tab(); // onto Frankfurt
		await user.keyboard("{Enter}");
		expect(within(question(2)).getByRole("button", { name: "Change" })).toHaveFocus();
	});

	it("sends a choice a kept draft holds twice once, as Loopback takes each choice once", async () => {
		const user = userEvent.setup();
		// As another version of this page might have left the draft: Seed check ticked twice.
		localStorage.setItem(
			`loopback.draft.${READER.actor.id}.${JSON.stringify([several.owner, several.id])}.answers`,
			JSON.stringify({
				Database: { selected: [NEON.label], text: "" },
				Region: { selected: ["Frankfurt"], text: "" },
				Checks: { selected: ["Seed check", "Seed check"], text: "" },
			}),
		);
		show(several);
		await user.click(screen.getByRole("button", { name: /^Send/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		const reply = sent[0]?.reply;
		expect(reply?.outcome === "answered" ? reply.answers : null).toEqual([
			{ question: "Database", selected: [NEON.label] },
			{ question: "Region", selected: ["Frankfurt"] },
			{ question: "Checks", selected: ["Seed check"] },
		]);
	});

	it("keeps what was written and picked across a reload", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		await user.type(ownWords(question(2)), "Frankfurt, with a read replica in London");
		await user.type(comment(), "Go ahead once both are set.");
		cleanup();

		show(several);
		expect(within(question(1)).getByText("Neon, on the Scale plan")).toBeVisible();
		expect(within(question(2)).getByText("Frankfurt, with a read replica in London")).toBeVisible();
		expect(comment()).toHaveValue("Go ahead once both are set.");
		expect(screen.getByText("2 of 3 answered")).toBeVisible();
	});
});

describe("several questions' own boxes beside the dock's", () => {
	it("never hold Send back while empty: every question picked, every own box empty, Send sends", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		await user.click(choice("Frankfurt"));
		await user.click(screen.getByRole("checkbox", { name: /Backup snapshot/ }));
		expect(screen.getByPlaceholderText("Add your own answer, or a comment")).toHaveValue("");
		expect(screen.getByRole("button", { name: /^Send/ })).toBeEnabled();
		await user.click(screen.getByRole("button", { name: /^Send/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 2,
			answers: [
				{ question: "Database", selected: ["Neon, on the Scale plan"] },
				{ question: "Region", selected: ["Frankfurt"] },
				{ question: "Checks", selected: ["Backup snapshot"] },
			],
		});
	});

	it("go with Ask back, each under its question's name, after the dock's words", async () => {
		const user = userEvent.setup();
		answer = () => Response.json({ ...several, status: "awaiting_agent" });
		show(several);
		await user.type(ownWords(question(1)), "Neon, if it has Frankfurt");
		await user.click(question(2));
		await user.type(ownWords(question(2)), "Why not Paris?");
		await user.type(comment(), "Is Crunchy Bridge in the EU?");
		await user.click(screen.getByRole("button", { name: "Ask back" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "follow_up",
			question:
				"Is Crunchy Bridge in the EU?\n\nDatabase: Neon, if it has Frankfurt\n\nRegion: Why not Paris?",
		});
	});

	it("are asked back with the dock's box empty, a question with no header by its number", async () => {
		const user = userEvent.setup();
		const { header: _none, ...unnamed } = region;
		answer = () => Response.json({ ...several, status: "awaiting_agent" });
		show({ ...several, prompt: { questions: [database, unnamed] } });
		await user.click(screen.getByText(region.question));
		await user.type(ownWords(question(2)), "Why not Paris?");
		await user.click(screen.getByRole("button", { name: "Ask back" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "follow_up",
			question: "Question 2: Why not Paris?",
		});
	});

	it("are let go once asked back, so they never go as answers, and what is picked is kept", async () => {
		const user = userEvent.setup();
		answer = () => Response.json({ ...several, status: "awaiting_agent" });
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		await user.type(ownWords(question(2)), "Why not Paris?");
		await user.click(screen.getByRole("button", { name: "Ask back" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(await screen.findByText("1 of 3 answered")).toBeVisible();
		expect(within(question(1)).getByText("Neon, on the Scale plan")).toBeVisible();
		expect(ownWords(question(2))).toHaveValue("");
		await user.type(ownWords(question(2)), "Paris");
		expect(ownWords(question(2))).toHaveValue("Paris");
	});

	it("are kept where Ask back doesn't go", async () => {
		const user = userEvent.setup();
		answer = () => Response.json({ code: "ask.conflict", message: "No." }, { status: 503 });
		show(several);
		await user.type(ownWords(question(1)), "Why Neon?");
		await user.click(screen.getByRole("button", { name: "Ask back" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(await within(question(1)).findByText("Why Neon?")).toBeVisible();
	});

	it("leave Ask back to go to the dock's box while nothing is written, picks or none", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		await user.click(screen.getByRole("button", { name: "Ask back" }));
		expect(sent).toHaveLength(0);
		expect(comment()).toHaveFocus();
	});

	it("leave focus where the person types, and ⌘↵ typed in one makes the dock's main move", async () => {
		const user = userEvent.setup();
		show(several);
		await user.click(choice("Neon, on the Scale plan"));
		await user.click(choice("Frankfurt"));
		await user.type(comment(), "Go ahead once both are set.");
		await user.click(screen.getByRole("checkbox", { name: /Seed check/ }));
		const own = screen.getByPlaceholderText("Add your own answer, or a comment");
		await user.click(own);

		for (const letter of "and a smoke test") {
			await user.keyboard(letter === " " ? " " : letter);
			expect(own).toHaveFocus();
		}

		expect(comment()).toHaveValue("Go ahead once both are set.");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 2,
			comment: "Go ahead once both are set.",
			answers: [
				{ question: "Database", selected: ["Neon, on the Scale plan"] },
				{ question: "Region", selected: ["Frankfurt"] },
				{ question: "Checks", selected: ["Seed check"], text: "and a smoke test" },
			],
		});
	});

	it("never take the dock's words: written there, they go as the comment, and no question's box holds them", async () => {
		const user = userEvent.setup();
		show(several);
		await user.type(comment(), "Hold the region until I've checked the DPA.");
		await user.click(choice("Neon, on the Scale plan"));
		expect(ownWords(question(2))).toHaveValue("");
		expect(comment()).toHaveValue("Hold the region until I've checked the DPA.");
		await user.click(choice("Frankfurt"));
		await user.click(screen.getByRole("checkbox", { name: /Seed check/ }));
		await user.click(screen.getByRole("button", { name: /^Send/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toMatchObject({
			comment: "Hold the region until I've checked the DPA.",
		});
		const reply = sent[0]?.reply;
		expect(reply?.outcome === "answered" ? reply.answers.map((each) => each.text) : null).toEqual([
			undefined,
			undefined,
			undefined,
		]);
	});

	it("never take what was written in the dock's box while the ask had one question, when the agent adds more", async () => {
		const user = userEvent.setup();

		const first: QuestionAsk = {
			...several,
			version: 1,
			prompt: { questions: [database], context: CONTEXT },
		};

		const { rerender } = show(first);
		await user.type(answerBox(), "Which of these has an EU region today?");

		rerender(
			<Host reader={READER}>
				<AskDetail ask={several} />
			</Host>,
		);
		expect(comment()).toHaveValue("Which of these has an EU region today?");
		// Database is still open, its own box empty, and nothing is answered.
		expect(ownWords(question(1))).toHaveValue("");
		expect(screen.getByText("0 of 3 answered")).toBeVisible();
	});
});

/** The ask at `version`, its Database offering `options`, replacing the version before it. */
const at = (version: number, options: ReadonlyArray<Choice>, message?: string): QuestionAsk => {
	const said: Types.Mutable<
		Pick<Extract<QuestionAsk["thread"][number], { readonly author: "agent" }>, "message">
	> = {};

	if (message !== undefined) {
		said.message = message;
	}

	return {
		...base,
		id: "q-changing",
		kind: "question",
		version,
		prompt: { questions: [{ ...database, options }, region], context: CONTEXT },
		thread:
			version === 1
				? []
				: [
						{
							author: "agent",
							...said,
							replaced: {
								kind: "question",
								version: version - 1,
								prompt: {
									questions: [{ ...database, options: [SUPABASE, CRUNCHY] }, region],
									context: CONTEXT,
								},
							},
							at: minutesAgo(3.1),
						},
					],
	};
};

describe("a change the agent made while the person answers", () => {
	it("says it changed, with the agent's message in the thread, and tags the new choices New", () => {
		show(at(2, [NEON, SUPABASE], "Crunchy Bridge is out: no branching."));
		expect(screen.getByText("Changed 3 min ago.")).toBeVisible();
		expect(
			screen.getByText("Crunchy Bridge is out: no branching.").closest("[data-turn]"),
		).toHaveTextContent(/^Changed 3 min ago/);
		expect(within(choice("Neon, on the Scale plan")).getByText("New")).toBeVisible();
		expect(within(choice("Supabase, on Pro")).queryByText("New")).toBeNull();
	});

	it.each([
		["one question", (ask: QuestionAsk) => ({ ...ask.prompt, questions: [database] })],
		["several", (ask: QuestionAsk) => ask.prompt],
	])("draws the choices of %s after the latest reply, to answer under it", (_, promptOf) => {
		const ask = at(2, [NEON, SUPABASE], "Crunchy Bridge is out: no branching.");
		show({ ...ask, prompt: promptOf(ask) });
		const turn = screen.getByText("Crunchy Bridge is out: no branching.");
		const first = choice("Neon, on the Scale plan");
		expect(turn.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it("drops a picked choice the agent took away", async () => {
		const user = userEvent.setup();
		const { rerender } = show(at(1, [SUPABASE, CRUNCHY]));
		await user.type(ownWords(question(1)), "something managed");
		await user.click(choice("Crunchy Bridge"));

		rerender(
			<Host reader={READER}>
				<AskDetail ask={at(2, [NEON, SUPABASE])} />
			</Host>,
		);
		expect(within(question(1)).getByText("something managed")).toBeVisible();
		expect(within(question(1)).queryByText(/Crunchy Bridge/)).toBeNull();
		await user.click(choice("Frankfurt"));
		await untilItCounts();
		await user.click(screen.getByRole("button", { name: /^Send/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		const reply = sent[0]?.reply;
		expect(reply?.outcome === "answered" ? reply.version : null).toBe(2);
		expect(reply?.outcome === "answered" ? reply.answers[0] : null).toEqual({
			question: "Database",
			selected: [],
			text: "something managed",
		});
	});

	it("says so when the ask changed under the answer", async () => {
		const user = userEvent.setup();
		answer = () =>
			Response.json(
				{
					code: "ask.changed",
					message: "This ask changed while you were answering. Read it again.",
				},
				{ status: 409 },
			);
		show(one);
		await user.click(choice("Neon, on the Scale plan"));
		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent("It changed before your answer landed");
		expect(alert).toHaveTextContent("Look at what changed, then send again.");
		expect(alert).not.toHaveTextContent("not accepted");
	});
});

const keep = (version: number, last: string): QuestionAsk => ({
	...base,
	id: "q-keep",
	kind: "question",
	version,
	prompt: {
		questions: [
			{
				question: "How long should dead letters be kept?",
				options: [{ label: "1 week" }, { label: "2 weeks" }, { label: last }],
			},
		],
	},
	thread:
		version === 1
			? []
			: [
					{
						author: "agent",
						message: "Swapped For good for 30 days.",
						replaced: {
							kind: "question",
							version: 1,
							prompt: {
								questions: [
									{
										question: "How long should dead letters be kept?",
										options: [{ label: "1 week" }, { label: "2 weeks" }, { label: "For good" }],
									},
								],
							},
						},
						at: minutesAgo(0),
					},
				],
});

describe("an agent's change while the person types", () => {
	it("keeps the person in the box they were writing in, so a digit they type is a word, not an answer", async () => {
		const user = userEvent.setup();
		const { rerender } = show(keep(1, "For good"));
		await user.click(answerBox());
		await user.keyboard("Keep them for ");
		rerender(
			<Host reader={READER}>
				<AskDetail ask={keep(2, "30 days")} />
			</Host>,
		);
		expect(answerBox()).toHaveFocus();
		await user.keyboard("2 weeks");
		expect(answerBox()).toHaveValue("Keep them for 2 weeks");
		expect(answerBox()).toHaveFocus();
		expect(sent).toEqual([]);
	});

	it("picks nothing by a digit typed where the change, not the person, left focus", async () => {
		const user = userEvent.setup();
		const { rerender } = show(keep(1, "For good"));
		screen.getByRole("button", { name: /Ask back/ }).focus();
		rerender(
			<Host reader={READER}>
				<AskDetail ask={keep(2, "30 days")} />
			</Host>,
		);
		await user.keyboard("2");
		await new Promise((done) => {
			setTimeout(done, 20);
		});
		expect(sent).toEqual([]);
		// Once the person puts focus somewhere, a digit picks again.
		await untilItCounts();
		await user.click(screen.getByText("How long should dead letters be kept?"));
		await user.keyboard("2");
		await waitFor(() => expect(sent).toHaveLength(1));
	});
});

describe("a choice's row", () => {
	/** A question whose choices have pictures, any of which can be ticked. */
	const pictured: QuestionAsk = {
		...base,
		id: "q-pictured",
		kind: "question",
		version: 1,
		prompt: {
			questions: [
				{
					question: "Which shots of the pricing page go in the launch post?",
					multiSelect: true,
					options: [
						{
							label: "The whole page",
							description: "Both plans side by side.",
							image: "u-pricing",
						},
						{ label: "The Pro card alone", image: "u-pricing" },
					],
				},
			],
		},
	};

	it("ticks from anywhere in the row: its box, its words and its picture", async () => {
		const user = userEvent.setup();
		show(pictured);
		const row = screen.getByRole("checkbox", { name: /The whole page/ });
		await user.click(within(row).getByText("Both plans side by side."));
		expect(row).toBeChecked();
		await waitFor(() => expect(row.querySelector("img")).not.toBeNull());
		await user.click(row.querySelector("img") ?? row);
		expect(row).not.toBeChecked();
		await user.click(within(row).getByText("The whole page"));
		expect(row).toBeChecked();
	});

	it("keeps a picture from being dragged away, so a click whose hand moves still ticks its row", async () => {
		show(pictured);
		const row = screen.getByRole("checkbox", { name: /The Pro card alone/ });
		await waitFor(() => expect(row.querySelector("img")).not.toBeNull());
		expect(row.querySelector("img")).toHaveAttribute("draggable", "false");
	});
});

describe("one question", () => {
	it("has one box for words, the dock's, and none under the choices", () => {
		show(one);
		expect(screen.getAllByRole("textbox")).toEqual([answerBox()]);
		expect(screen.queryByRole("textbox", { name: "Your own words" })).toBeNull();
		expect(answerBox()).toHaveAttribute(
			"placeholder",
			"Answer in your own words, or ask a question back",
		);
	});

	it("sends a one-question ask the moment a choice is picked, with the dock's words added to it", async () => {
		const user = userEvent.setup();
		show(one);
		await user.type(answerBox(), "Scale is fine for now");
		await user.click(choice("Neon, on the Scale plan"));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [
				{ question: "Host", selected: ["Neon, on the Scale plan"], text: "Scale is fine for now" },
			],
		});
	});

	it("sends the dock's words as the answer in the person's own words, with nothing picked", async () => {
		const user = userEvent.setup();
		show(one);
		await user.type(answerBox(), "Neon, but on Launch");
		await user.click(screen.getByRole("button", { name: /^Send/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "Host", selected: [], text: "Neon, but on Launch" }],
		});
	});

	it("keeps its dock as it was while there are words in the box: Send keeps its keycaps, and ⌘↵ sends the words", async () => {
		const user = userEvent.setup();
		show(one);
		await user.type(answerBox(), "Neon, but on Launch");
		expect(sendButton()).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
		expect(within(sendButton()).getByText("↵").parentElement).not.toHaveClass("invisible");
		expect(screen.getByRole("button", { name: /Ask back/ })).not.toHaveAttribute(
			"aria-keyshortcuts",
		);
		expect(screen.queryByText(/Enter sends nothing/)).toBeNull();
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent.map((each) => each.reply)).toEqual([
			{
				outcome: "answered",
				version: 1,
				answers: [{ question: "Host", selected: [], text: "Neon, but on Launch" }],
			},
		]);
	});

	it("adds the dock's words to the choices ticked on a question that takes several", async () => {
		const user = userEvent.setup();
		show({ ...one, prompt: { questions: [checks] } });
		expect(answerBox()).toHaveAttribute(
			"placeholder",
			"Add your own answer, or ask a question back",
		);
		expect(screen.getAllByRole("textbox")).toHaveLength(1);
		await user.click(screen.getByRole("checkbox", { name: /Seed check/ }));
		await user.type(answerBox(), "And a smoke test");
		await user.click(screen.getByRole("button", { name: /^Send/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "Checks", selected: ["Seed check"], text: "And a smoke test" }],
		});
	});

	it("answers a question with no choices from the dock's box", async () => {
		const user = userEvent.setup();
		show({ ...one, prompt: { questions: [{ question: "What should the bucket be called?" }] } });
		expect(screen.getAllByRole("textbox")).toEqual([answerBox()]);
		expect(answerBox()).toHaveAttribute(
			"placeholder",
			"Answer in your own words, or ask a question back",
		);
		await user.type(answerBox(), "billing-dead-letters");
		await user.click(screen.getByRole("button", { name: /^Send/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "1", selected: [], text: "billing-dead-letters" }],
		});
	});

	it("shows an own-words draft kept from before in the dock's box, and a comment kept beside it", () => {
		localStorage.setItem(
			draftKey(READER.actor.id, one, "answers"),
			JSON.stringify({ Host: { selected: [], text: "Neon, but on Launch" } }),
		);
		localStorage.setItem(
			draftKey(READER.actor.id, one, "comment"),
			JSON.stringify("Look at 10 GB."),
		);
		show(one);
		expect(answerBox()).toHaveValue("Neon, but on Launch\n\nLook at 10 GB.");
	});

	it("gives the person who can't answer it the dock's box for a question back, and no box to answer in", () => {
		show({
			...one,
			...stamped("person-2", { workspace: true, groups: [], canDecide: false }, "person-1"),
		});
		expect(screen.queryByPlaceholderText("Answer in your own words, or add a comment")).toBeNull();
		expect(comment()).toHaveAttribute("placeholder", "Ask the owner's agent a question");
		expect(screen.queryByRole("textbox", { name: "Your answer" })).toBeNull();
	});

	it("names a question without a header by its number", async () => {
		const user = userEvent.setup();
		show({
			...one,
			prompt: { questions: [{ question: "Which region first?", options: [{ label: "Europe" }] }] },
		});
		await user.click(choice("Europe"));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "1", selected: ["Europe"] }],
		});
	});

	it("tags the recommended choice Recommended, in grey", () => {
		show(one);
		// The board's tag grey, #C4C4C8 in dark (`--loopback-ghost`); never the waiting orange.
		expect(within(choice("Neon, on the Scale plan")).getByText("Recommended")).toHaveClass(
			"text-(--loopback-ghost)",
		);
		expect(within(choice("Supabase, on Pro")).queryByText("Recommended")).toBeNull();
	});

	it("picks a choice by its number, but not while a box for words has focus", async () => {
		const user = userEvent.setup();
		show(one);
		await user.type(answerBox(), "2");
		expect(sent).toHaveLength(0);
		expect(answerBox()).toHaveValue("2");
		answerBox().blur();
		await user.keyboard("2");
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "Host", selected: ["Supabase, on Pro"], text: "2" }],
		});
	});

	it("says beside the moves that picking a choice sends it", () => {
		show(one);
		expect(
			screen.getByText("Picking a choice sends it, with any comment you've written"),
		).toBeVisible();
	});

	it("asks back with the dock's words, and without any, goes to the box to write them", async () => {
		const user = userEvent.setup();
		answer = () => Response.json({ ...one, status: "awaiting_agent" });
		show({ ...one, prompt: { questions: [checks] } });
		await user.click(screen.getByRole("button", { name: "Ask back" }));
		expect(sent).toHaveLength(0);
		expect(answerBox()).toHaveFocus();
		await user.click(screen.getByRole("checkbox", { name: /Seed check/ }));
		await user.type(answerBox(), "What about latency?");
		await user.click(screen.getByRole("button", { name: "Ask back" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({ outcome: "follow_up", question: "What about latency?" });
		await waitFor(() => expect(answerBox()).toHaveValue(""));
		expect(screen.getByRole("checkbox", { name: /Seed check/ })).toBeChecked();
	});

	it("answers in the person's own words on a phone, from the dock's box", async () => {
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: false,
			media: query,
			addEventListener: () => {},
			removeEventListener: () => {},
		}));
		const user = userEvent.setup();
		show(one);
		expect(screen.getAllByRole("textbox")).toEqual([answerBox()]);
		await user.type(answerBox(), "Neon, but on Launch");
		await user.click(screen.getByRole("button", { name: "Send" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "Host", selected: [], text: "Neon, but on Launch" }],
		});
	});
});

// jsdom matches no media: the short window's variant is held to its rule in styles.test.ts, and a
// headless Chrome zoomed to 200% and 300% drew the reply at the end of the ask (the UX-9 report).
describe("a short window", () => {
	it("rests the reply at the end of the ask on a wide screen, where it would cover what is read", () => {
		show(one);
		const docked = document.querySelector(".surface-dock")?.parentElement;
		expect(docked).toHaveClass("sticky", "short:static");
	});

	it("rests the reply at the end of the ask on a phone's screen too", () => {
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: false,
			media: query,
			addEventListener: () => {},
			removeEventListener: () => {},
		}));
		show(one);
		const docked = document.querySelector(".surface-dock")?.parentElement;
		expect(docked).toHaveClass("sticky", "short:static");
	});
});
