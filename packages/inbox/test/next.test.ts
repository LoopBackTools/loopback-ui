import type { Ask, UpdateAsk } from "@loopbacktools/client";
import { describe, expect, it } from "vitest";
import { focusOf, nextAfter } from "../src/hooks.ts";

const ask = (id: string): Ask => ({
	kind: "question",
	prompt: { questions: [{ question: id }] },
	id,
	status: "awaiting_human",
	version: 1,
	waiting: false,
	thread: [],
	createdAt: "2026-10-28T10:00:00.000Z",
	updatedAt: "2026-10-28T10:00:00.000Z",
});

describe("after answering, the inbox opens", () => {
	const queue = [ask("a"), ask("b"), ask("c")];

	it("the ask below the one answered", () => {
		expect(nextAfter(queue, { id: "a" })).toEqual({ id: "b" });
		expect(nextAfter(queue, { id: "b" })).toEqual({ id: "c" });
	});

	it("the one above when the answered ask was last", () => {
		expect(nextAfter(queue, { id: "c" })).toEqual({ id: "b" });
	});

	it("the first waiting ask when the answered one had already left the list", () => {
		expect(nextAfter(queue, { id: "gone" })).toEqual({ id: "a" });
	});

	it("nothing when nothing else awaits the person", () => {
		expect(nextAfter([ask("a")], { id: "a" })).toBeNull();
		expect(nextAfter([], { id: "a" })).toBeNull();
	});
});

describe("the inbox shows", () => {
	const live = (open: Ask[]) => ({ status: "live" as const, open, recent: [] });
	const now = Date.parse("2026-11-18T14:30:00.000Z");

	it("the ask the person picked", () => {
		expect(focusOf(live([ask("a"), ask("b")]), { id: "b" }, now)).toEqual({ id: "b" });
	});

	it("the top waiting ask when nothing is picked", () => {
		expect(focusOf(live([ask("a"), ask("b")]), null, now)).toEqual({ id: "a" });
	});

	it("nothing when nothing is picked or waiting", () => {
		expect(focusOf(live([]), null, now)).toBeNull();
		expect(focusOf(live([{ ...ask("a"), status: "awaiting_agent" }]), null, now)).toBeNull();
	});

	it("never opens a snoozed ask by itself", () => {
		const snoozed: Ask = { ...ask("a"), snoozedUntil: "2026-11-19T09:00:00.000Z" };
		expect(focusOf(live([snoozed, ask("b")]), null, now)).toEqual({ id: "b" });
		expect(focusOf(live([snoozed]), null, now)).toBeNull();
		// Once it wakes, it is the person's turn again.
		expect(focusOf(live([snoozed]), null, Date.parse("2026-11-19T09:00:01.000Z"))).toEqual({
			id: "a",
		});
	});

	it("never opens an update by itself", () => {
		const update: UpdateAsk = {
			kind: "update",
			prompt: { title: "Webhook retries are live in production" },
			id: "u",
			status: "awaiting_human",
			version: 1,
			waiting: false,
			thread: [],
			createdAt: "2026-11-18T14:00:00.000Z",
			updatedAt: "2026-11-18T14:00:00.000Z",
		};
		expect(focusOf(live([update, ask("b")]), null, now)).toEqual({ id: "b" });
		expect(focusOf(live([update]), null, now)).toBeNull();
	});
});
