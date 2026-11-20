import type { ActionAsk, Question, QuestionAsk, ReviewAsk } from "@loopbacktools/client";
import { describe, expect, it } from "vitest";
import { askKey, headline, isPlan, mayDismiss, movesOf } from "../src/asks.ts";

const common = {
	id: "qa7mzdab",
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	thread: [],
	createdAt: "2026-11-18T10:00:00.000Z",
	updatedAt: "2026-11-18T10:00:00.000Z",
} as const;

const questionAsk = (questions: readonly Partial<Question>[]): QuestionAsk => ({
	...common,
	kind: "question",
	prompt: {
		questions: questions.map((question, index) => ({
			question: `Question ${index + 1}?`,
			...question,
		})),
	},
});

const actionAsk = (title: string): ActionAsk => ({ ...common, kind: "action", prompt: { title } });

const reviewAsk = ({ plan }: { readonly plan: boolean }): ReviewAsk => ({
	...common,
	kind: "review",
	plan,
	prompt: { title: "Retry failed webhooks with backoff", content: [] },
});

describe("asks", () => {
	it("keys an ask by its owner and id, as two people's asks can share an id", () => {
		expect(askKey({ id: "qa7mzdab", owner: "p1" })).not.toBe(
			askKey({ id: "qa7mzdab", owner: "p2" }),
		);
		expect(askKey({ id: "qa7mzdab" })).not.toBe(askKey({ id: "qa7mzdab", owner: "p1" }));
	});

	it("names a question ask by its headers, listed", () =>
		expect(
			headline(questionAsk([{ header: "Database" }, { header: "Region" }, { header: "Checks" }])),
		).toBe("Database, Region and Checks"));

	it("names a one-question ask by its question, even when it has a header", () =>
		expect(headline(questionAsk([{ question: "Which Postgres host?", header: "Database" }]))).toBe(
			"Which Postgres host?",
		));

	it("names a question ask with no headers by its first question", () =>
		expect(headline(questionAsk([{ question: "Which Postgres host?" }]))).toBe(
			"Which Postgres host?",
		));

	it("names every other ask by its title", () =>
		expect(headline(actionAsk("Add STRIPE_KEY to the vault"))).toBe("Add STRIPE_KEY to the vault"));

	it("tells a plan from a review", () => {
		expect(isPlan(reviewAsk({ plan: true }))).toBe(true);
		expect(isPlan(reviewAsk({ plan: false }))).toBe(false);
	});
});

describe("what the person reading may reply with", () => {
	const shared = { workspace: true, groups: [], canDecide: false } as const;
	const deciding = { ...shared, canDecide: true } as const;

	it("lets an ask's owner make every move, whoever it is shared with", () =>
		expect(movesOf({ owner: "ada", audience: shared }, "ada")).toEqual({
			askBack: true,
			decide: true,
			dismiss: true,
		}));

	it("lets a colleague ask back, decide only where the audience lets them, and never dismiss", () => {
		expect(movesOf({ owner: "bea", audience: shared }, "ada")).toEqual({
			askBack: true,
			decide: false,
			dismiss: false,
		});
		expect(movesOf({ owner: "bea", audience: deciding }, "ada")).toEqual({
			askBack: true,
			decide: true,
			dismiss: false,
		});
	});

	it("lets anyone make every move on an ask from before owners", () =>
		expect(movesOf({}, "ada")).toEqual({ askBack: true, decide: true, dismiss: true }));

	it("offers every move until the inbox knows who is reading", () =>
		expect(movesOf({ owner: "bea", audience: shared }, undefined)).toEqual({
			askBack: true,
			decide: true,
			dismiss: true,
		}));

	it("dismisses by one rule: the owner, an ask from before owners, or before whoami answers", () => {
		expect(mayDismiss({ owner: "ada" }, "ada")).toBe(true);
		expect(mayDismiss({}, "ada")).toBe(true);
		expect(mayDismiss({ owner: "bea" }, undefined)).toBe(true);
		expect(mayDismiss({ owner: "bea" }, "ada")).toBe(false);
		// An ask whose audience can't be read, as one from a newer Loopback, is no one else's to dismiss.
		expect(movesOf({ owner: "bea" }, "ada").dismiss).toBe(false);
	});
});
