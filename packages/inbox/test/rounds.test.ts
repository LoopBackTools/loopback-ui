import type { Block, NoteNode } from "@loopbacktools/client";
import { describe, expect, it } from "vitest";
import { placeOf } from "../src/review/rounds.ts";

/** A note as the thread folds it: on round 1, with the agent, unless `parts` say otherwise. */
const note = (parts: Partial<NoteNode>): NoteNode => ({
	id: "n1",
	version: 1,
	on: { block: 1 },
	state: "with_agent",
	turns: [
		{ author: "human", text: "Keep them for good.", resolved: false, at: "2026-11-18T10:00:00Z" },
	],
	...parts,
});

/**
 * Round 2 of a plan: the agent put a summary of what changed first, so the plan that was block 1 is
 * block 2, and changed step 3, which round 1's note on the backoff quoted.
 */
const round2: ReadonlyArray<Block> = [
	{ type: "markdown", text: "Capped the wait at 30 seconds." },
	{
		type: "markdown",
		filename: "docs/plan.md",
		text: [
			"1. Retry with exponential backoff, **capped at 30 seconds**.",
			"2. After the sixth attempt, write the event to **DEAD_LETTERS** and keep it for 30 days.",
		].join("\n"),
	},
	{ type: "code", filename: "src/webhooks/retry.ts", code: "export const MAX_WAIT = 30;" },
];

describe("where an earlier round's comment sits in the round shown", () => {
	it("places an earlier round's note by its quote", () =>
		expect(
			placeOf(note({ version: 1, on: { block: 1, quote: "keep it for 30 days" } }), round2),
		).toBe(2));

	it("leaves a note whose words are gone unplaced", () =>
		expect(placeOf(note({ on: { block: 1, quote: "gone" } }), round2)).toBeUndefined());

	it("finds the words as the reader sees them, through the markdown's marks", () =>
		expect(
			placeOf(note({ on: { block: 1, quote: "backoff, capped at 30 seconds" } }), round2),
		).toBe(2));

	it("takes the first block that holds the words", () =>
		expect(placeOf(note({ on: { block: 3, quote: "30" } }), round2)).toBe(1));

	it("leaves a note on lines, a spot or a whole part unplaced: only words can be found again", () => {
		expect(
			placeOf(note({ on: { block: 3, lines: { start: 1, end: 1 } } }), round2),
		).toBeUndefined();
		expect(placeOf(note({ on: { block: 3 } }), round2)).toBeUndefined();
	});
});
