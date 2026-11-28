import { foldNotes, headProblem } from "@loopbacktools/client";
import type { QuestionAsk, ReviewAsk, UpdateAsk } from "@loopbacktools/client";
import { describe, expect, it } from "vitest";
import { anchorWords } from "../src/review/anchor.ts";
import { commentsOf } from "../src/review/comments.tsx";
import { draftedOf, verdictOf } from "../src/review/draft.ts";
import type { ReviewDraft } from "../src/review/draft.ts";
import {
	contentOf,
	fieldWords,
	headHolds,
	isNamed,
	onProblem,
	placeOrder,
	shownAt,
} from "../src/review/place.ts";
import { bodyOf } from "../src/review/reply.ts";
import { stamped } from "./host.tsx";

const now = new Date().toISOString();

const ROUND_1 = {
	title: "Retry webhooks",
	summary: "A queue, not a cron sweep.",
	content: [{ type: "markdown" as const, text: "Retry with exponential backoff." }],
};

const ROUND_2 = {
	title: "Retry webhooks on a queue",
	content: [{ type: "markdown" as const, text: "Retry with backoff, capped at 30 seconds." }],
};

/** A review on its second round, the first kept by the agent's turn that replaced it. */
const review: ReviewAsk = {
	id: "r-parts",
	kind: "review",
	plan: false,
	version: 2,
	status: "awaiting_human",
	waiting: true,
	owner: "person-1",
	...stamped("person-1"),
	createdAt: now,
	updatedAt: now,
	prompt: ROUND_2,
	thread: [
		{
			author: "human",
			at: now,
			reply: { outcome: "changes_requested", version: 1, comment: "Cap it." },
		},
		{
			author: "agent",
			at: now,
			message: "Capped.",
			replaced: { kind: "review", version: 1, prompt: ROUND_1 },
		},
	],
};

const draft = (parts: Partial<ReviewDraft> = {}): ReviewDraft => ({
	version: 2,
	comment: "",
	notes: [],
	replies: [],
	...parts,
});

/** An update on its second version, its first kept by the agent's turn that replaced it. */
const update: UpdateAsk = {
	...review,
	kind: "update",
	prompt: { title: "Retries are live", body: "Capped at 30 seconds." },
	thread: [
		{
			author: "agent",
			at: now,
			replaced: { kind: "update", version: 1, prompt: { title: "Retries are live" } },
		},
	],
};

/** A question, with its context. */
const question: QuestionAsk = {
	...review,
	kind: "question",
	version: 1,
	prompt: { questions: [{ question: "Which host?" }], context: "Staging runs on Neon." },
	thread: [],
};

describe("what an ask shows, as its comments read it", () => {
	it("reads what each version showed: now, or as the turn that replaced it kept it", () => {
		expect(shownAt(review, 2)).toEqual(ROUND_2);
		expect(shownAt(review, 1)).toEqual(ROUND_1);
		expect(shownAt(review, 3)).toBeUndefined();
		expect(shownAt(update, 1)).toEqual({ title: "Retries are live" });
		expect(shownAt(question, 1)).toBe(question.prompt);
	});

	it("reads each field's words, a prompt holding only its own kind's", () => {
		expect(fieldWords(ROUND_1, "summary")).toBe("A queue, not a cron sweep.");
		expect(fieldWords(update.prompt, "body")).toBe("Capped at 30 seconds.");
		expect(fieldWords(update.prompt, "summary")).toBeUndefined();
		expect(fieldWords(question.prompt, "context")).toBe("Staging runs on Neon.");
		expect(fieldWords(question.prompt, "title")).toBeUndefined();
	});

	it("reads the blocks a review and an update show, and none for a question", () => {
		expect(contentOf(ROUND_2)).toBe(ROUND_2.content);
		expect(contentOf(update.prompt)).toEqual([]);
		expect(contentOf(question.prompt)).toEqual([]);
	});
});

describe("the parts a comment names by a word", () => {
	it("knows every field an ask shows beside its blocks, and no other word", () => {
		expect(isNamed("title")).toBe(true);
		expect(isNamed("summary")).toBe(true);
		expect(isNamed("body")).toBe(true);
		expect(isNamed("context")).toBe(true);
		expect(isNamed("message")).toBe(false);
		expect(isNamed("toString")).toBe(false);
		expect(isNamed(1)).toBe(false);
		expect(isNamed(undefined)).toBe(false);
	});

	it("comes before the blocks, the title first, and the agent's messages after them", () => {
		const order = [
			{ turn: 2 },
			{ block: 3 },
			{ block: "summary" as const },
			{ block: 1 },
			{ block: "title" as const },
		].toSorted((a, b) => placeOrder(a) - placeOrder(b));

		expect(order).toEqual([
			{ block: "title" },
			{ block: "summary" },
			{ block: 1 },
			{ block: 3 },
			{ turn: 2 },
		]);
	});

	it("puts an update's body after its title and before its blocks, and a question's context first", () => {
		expect(
			[{ block: 1 }, { block: "body" as const }, { block: "title" as const }].toSorted(
				(a, b) => placeOrder(a) - placeOrder(b),
			),
		).toEqual([{ block: "title" }, { block: "body" }, { block: 1 }]);
		expect(placeOrder({ block: "context" })).toBeLessThan(placeOrder({ turn: 1 }));
	});

	it("says why a comment can't be on a part as it stands", () => {
		const shown = review;

		expect(onProblem(shown, { block: "title", quote: "on a queue" })).toBeNull();
		expect(onProblem(shown, { block: "title", quote: "a cron sweep" })).not.toBeNull();
		// Round 2 has no summary: the summary's own check says so, as it isn't a block.
		expect(onProblem(shown, { block: "summary" })).toBe(
			headProblem({ kind: "review", prompt: ROUND_2 }, "summary", { block: "summary" }),
		);
		expect(onProblem(shown, { block: "summary" })).not.toBeNull();
		expect(onProblem(shown, { block: 1, quote: "capped at 30 seconds" })).toBeNull();
		expect(onProblem(shown, { block: 2 })).toBe("This review has no block 2.");
		expect(onProblem(shown, { turn: 2, quote: "Capped" })).toBeNull();
		// The person's own turn is no message of the agent's.
		expect(onProblem(shown, { turn: 1 })).not.toBeNull();
	});

	it("checks an update's and a question's fields as theirs, and names the kind where a block is missing", () => {
		expect(onProblem(update, { block: "body", quote: "30 seconds" })).toBeNull();
		expect(onProblem(update, { block: "summary" })).toBe("This update has no summary.");
		expect(onProblem(update, { block: 3 })).toBe("This update has no block 3.");
		expect(onProblem(question, { block: "context", quote: "Neon" })).toBeNull();
		expect(onProblem(question, { block: "title" })).toBe("This question has no title.");
		expect(onProblem(question, { block: 1 })).toBe("This question has no block 1.");
	});

	it("holds a comment on the whole of one while it reads as it did, and on its words wherever", () => {
		expect(headHolds({ block: "title" }, ROUND_1, ROUND_1)).toBe(true);
		expect(headHolds({ block: "title" }, ROUND_1, ROUND_2)).toBe(false);
		expect(headHolds({ block: "summary" }, ROUND_1, ROUND_2)).toBe(false);
		expect(headHolds({ block: "title" }, undefined, ROUND_2)).toBe(false);
		expect(headHolds({ block: "title", quote: "Retry" }, ROUND_1, ROUND_2)).toBe(true);
		expect(headHolds({ block: 1 }, ROUND_1, ROUND_2)).toBe(true);
		expect(headHolds({ turn: 2 }, undefined, ROUND_2)).toBe(true);
	});
});

describe("comments on a part named by a word", () => {
	it("say what they are on, where they are on the whole of it", () => {
		expect(anchorWords(undefined, { block: "title" })).toBe("The title");
		expect(anchorWords(undefined, { block: "summary" })).toBe("The summary");
		expect(anchorWords(undefined, { block: "summary", quote: "a cron sweep" })).toBe(
			"a cron sweep",
		);
		expect(anchorWords(undefined, { block: 1 })).toBeUndefined();
	});

	it("are listed as its words read, whatever order they were written in", () => {
		const first: ReviewAsk = { ...review, version: 1, prompt: ROUND_1, thread: [] };

		const listed = commentsOf(
			first,
			foldNotes(first.thread),
			[
				{ key: "p1", on: { block: "summary", quote: "a cron sweep" }, text: "Why not?" },
				{ key: "p2", on: { block: "summary", quote: "A queue" }, text: "Which one?" },
				{ key: "p3", on: { block: "title", quote: "webhooks" }, text: "All of them?" },
			],
			"person-1",
		);

		expect(listed.map((each) => each.id)).toEqual(["p3", "p2", "p1"]);
	});
});

describe("what any reply carrying the draft says of it", () => {
	it("says the version, the box's words, the notes and the replies, trimmed", () =>
		expect(
			draftedOf(
				draft({
					comment: "  Tighten it  ",
					notes: [
						{ key: "d1", on: { block: 1, quote: "capped at 30 seconds" }, text: " Why 30? " },
						{ key: "p1", on: { block: "title" }, text: "Name the queue." },
					],
					replies: [
						{ note: "n1", text: " Still? ", resolved: false },
						{ note: "n2", text: "", resolved: true },
					],
				}),
			),
		).toEqual({
			version: 2,
			comment: "Tighten it",
			notes: [
				{ on: { block: 1, quote: "capped at 30 seconds" }, text: "Why 30?" },
				{ on: { block: "title" }, text: "Name the queue." },
			],
			replies: [
				{ note: "n1", text: "Still?" },
				{ note: "n2", resolved: true },
			],
		}));

	it("leaves out every part with nothing in it, and says the version alone where nothing is drafted", () => {
		expect(
			draftedOf(
				draft({
					comment: "   ",
					notes: [{ key: "d1", on: { block: 1 }, text: "  " }],
					replies: [{ note: "n1", text: " ", resolved: false }],
				}),
			),
		).toEqual({ version: 2 });

		expect(Object.keys(draftedOf(draft()))).toEqual(["version"]);
	});
});

describe("a reply carrying the draft, as its body is written", () => {
	it("keeps every part of a verdict, its notes and replies in lists of their own", () => {
		const verdict = verdictOf(
			draft({
				comment: "Tighten it",
				notes: [{ key: "d1", on: { block: 1 }, text: "Why?" }],
				replies: [{ note: "n1", text: "Still?", resolved: true }],
			}),
			"changes_requested",
		);

		expect(bodyOf(verdict)).toEqual(verdict);
	});

	it("keeps a reply's edited diagrams in a list of their own", () => {
		const diagrams = [{ block: 2, source: "flowchart LR\n  a --> b\n" }];

		for (const reply of [
			{ outcome: "approved", version: 2, diagrams },
			{ outcome: "changes_requested", version: 2, diagrams },
			{ outcome: "follow_up", question: "Why 30?", diagrams },
		] as const) {
			const body = bodyOf(reply);

			expect(body).toEqual(reply);
			expect("diagrams" in body && body.diagrams).not.toBe(diagrams);
		}
	});

	it("adds no notes or replies to a reply that has none", () => {
		expect(bodyOf({ outcome: "follow_up", question: "Why 30?" })).toEqual({
			outcome: "follow_up",
			question: "Why 30?",
		});

		expect(Object.keys(bodyOf({ outcome: "approved", version: 2, mode: "auto" }))).toEqual([
			"outcome",
			"version",
			"mode",
		]);
	});

	it("keeps an update's read and a question's answers with the notes and replies they carry", () => {
		const notes = [{ on: { block: "body" as const }, text: "Why?" }];
		const replies = [{ note: "n1", resolved: true }];

		expect(bodyOf({ outcome: "read", version: 2, comment: "Fine.", notes, replies })).toEqual({
			outcome: "read",
			version: 2,
			comment: "Fine.",
			notes,
			replies,
		});

		expect(
			bodyOf({
				outcome: "answered",
				version: 1,
				answers: [{ question: "Host", selected: ["Neon"], text: "On Scale" }],
				notes,
			}),
		).toEqual({
			outcome: "answered",
			version: 1,
			answers: [{ question: "Host", selected: ["Neon"], text: "On Scale" }],
			notes,
		});
	});
});
