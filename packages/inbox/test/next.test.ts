import type { Ask, AskRef, UpdateAsk } from "@loopbacktools/client";
import { describe, expect, it } from "vitest";
import { focusOf, nextAfter } from "../src/hooks.ts";
import { stamped } from "./host.tsx";

const ask = (id: string): Ask => ({
	kind: "question",
	prompt: { questions: [{ question: id }] },
	id,
	status: "awaiting_human",
	version: 1,
	waiting: false,
	owner: "person-1",
	...stamped("person-1"),
	thread: [],
	createdAt: "2026-10-28T10:00:00.000Z",
	updatedAt: "2026-10-28T10:00:00.000Z",
});

/** The person's ask `id`, as the inbox names it. */
const ref = (id: string): AskRef => ({ id, owner: "person-1" });

describe("after answering, the inbox opens", () => {
	const queue = [ask("a"), ask("b"), ask("c")];

	it("the ask below the one answered", () => {
		expect(nextAfter(queue, ref("a"))).toEqual(ref("b"));
		expect(nextAfter(queue, ref("b"))).toEqual(ref("c"));
	});

	it("the one above when the answered ask was last", () => {
		expect(nextAfter(queue, ref("c"))).toEqual(ref("b"));
	});

	it("the first waiting ask when the answered one had already left the list", () => {
		expect(nextAfter(queue, ref("gone"))).toEqual(ref("a"));
	});

	it("nothing when nothing else awaits the person", () => {
		expect(nextAfter([ask("a")], ref("a"))).toBeNull();
		expect(nextAfter([], ref("a"))).toBeNull();
	});
});

const live = (open: Array<Ask>) => ({
	status: "live" as const,
	open,
	recent: [],
	heard: new Map(),
	paused: new Map(),
});

describe("the inbox shows", () => {
	const now = Date.parse("2026-11-18T14:30:00.000Z");

	it("the ask the person picked", () => {
		expect(focusOf(live([ask("a"), ask("b")]), ref("b"), now)).toEqual(ref("b"));
	});

	it("the top waiting ask when nothing is picked", () => {
		expect(focusOf(live([ask("a"), ask("b")]), null, now)).toEqual(ref("a"));
	});

	it("nothing when nothing is picked or waiting", () => {
		expect(focusOf(live([]), null, now)).toBeNull();
		expect(focusOf(live([{ ...ask("a"), status: "awaiting_agent" }]), null, now)).toBeNull();
	});

	it("never opens a snoozed ask by itself", () => {
		const snoozed: Ask = { ...ask("a"), snoozedUntil: "2026-11-19T09:00:00.000Z" };
		expect(focusOf(live([snoozed, ask("b")]), null, now)).toEqual(ref("b"));
		expect(focusOf(live([snoozed]), null, now)).toBeNull();
		// Once it wakes, it is the person's turn again.
		expect(focusOf(live([snoozed]), null, Date.parse("2026-11-19T09:00:01.000Z"))).toEqual(
			ref("a"),
		);
	});

	it("never opens an update no one hears the person on by itself, as an auto-mode block's", () => {
		const { permissions } = stamped("person-1");

		const blocked: UpdateAsk = {
			kind: "update",
			prompt: { title: "Auto mode blocked: Bash" },
			id: "a",
			status: "awaiting_human",
			version: 1,
			waiting: false,
			owner: "person-1",
			...stamped("person-1"),
			permissions: { ...permissions, askBack: false },
			thread: [],
			createdAt: "2026-10-28T10:00:00.000Z",
			updatedAt: "2026-10-28T10:00:00.000Z",
		};

		expect(focusOf(live([blocked, ask("b")]), null, now)).toEqual(ref("b"));
		expect(focusOf(live([blocked]), null, now)).toBeNull();
		// Picked, it opens.
		expect(focusOf(live([blocked]), ref("a"), now)).toEqual(ref("a"));
	});

	it("opens an update by itself, as any ask that needs the person", () => {
		const update: UpdateAsk = {
			kind: "update",
			prompt: { title: "Webhook retries are live in production" },
			id: "u",
			status: "awaiting_human",
			version: 1,
			waiting: false,
			owner: "person-1",
			...stamped("person-1"),
			thread: [],
			createdAt: "2026-11-18T14:00:00.000Z",
			updatedAt: "2026-11-18T14:00:00.000Z",
		};

		expect(focusOf(live([update, ask("b")]), null, now)).toEqual(ref("u"));
		expect(focusOf(live([update]), null, now)).toEqual(ref("u"));
	});
});
