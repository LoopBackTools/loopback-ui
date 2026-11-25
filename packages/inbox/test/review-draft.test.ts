import type { Block } from "@loopbacktools/client";
import { describe, expect, it } from "vitest";
import { pointOf } from "../src/review/anchor.ts";
import { approvalProblem, keptOnVersion, verdictOf } from "../src/review/draft.ts";
import type { DraftNote, ReviewDraft } from "../src/review/draft.ts";

/** A draft on version 1 of a review, with `parts` written. */
const draft = (parts: Partial<ReviewDraft> = {}): ReviewDraft => ({
	version: 1,
	comment: "",
	notes: [],
	replies: [],
	...parts,
});

/** A draft note on words of the review's first block. */
const onQuote = (quote: string): DraftNote => ({
	key: `d-${quote}`,
	on: { block: 1, quote },
	text: `About "${quote}"`,
});

const n1 = onQuote("and still returns 200");

describe("a review's verdict, from the draft", () => {
	it("makes a request for changes of the comment, the notes and the replies", () =>
		expect(
			verdictOf(
				draft({
					comment: "Tighten it",
					notes: [n1],
					replies: [{ note: "n2", text: "", resolved: true }],
				}),
				"changes_requested",
			),
		).toEqual({
			outcome: "changes_requested",
			version: 1,
			comment: "Tighten it",
			notes: [{ on: n1.on, text: n1.text }],
			replies: [{ note: "n2", resolved: true }],
		}));

	it("approves with notes and no replies", () =>
		expect(verdictOf(draft({ notes: [n1] }), "approved")).toEqual({
			outcome: "approved",
			version: 1,
			notes: [{ on: n1.on, text: n1.text }],
		}));

	it("asks back with the box's words, the notes and the replies, naming their version", () =>
		expect(
			verdictOf(
				draft({
					comment: " Why a queue? ",
					notes: [n1],
					replies: [{ note: "n2", text: "", resolved: true }],
				}),
				"follow_up",
			),
		).toEqual({
			outcome: "follow_up",
			question: "Why a queue?",
			version: 1,
			notes: [{ on: n1.on, text: n1.text }],
			replies: [{ note: "n2", resolved: true }],
		}));

	it("asks back with words alone, or comments alone", () => {
		expect(verdictOf(draft({ comment: "Why a queue?" }), "follow_up")).toEqual({
			outcome: "follow_up",
			question: "Why a queue?",
		});
		expect(verdictOf(draft({ notes: [n1] }), "follow_up")).toEqual({
			outcome: "follow_up",
			version: 1,
			notes: [{ on: n1.on, text: n1.text }],
		});
		expect(
			verdictOf(draft({ replies: [{ note: "n2", text: "Why?", resolved: false }] }), "follow_up"),
		).toEqual({ outcome: "follow_up", version: 1, replies: [{ note: "n2", text: "Why?" }] });
	});

	it("leaves out a note, a reply and a comment with nothing in them", () =>
		expect(
			verdictOf(
				draft({
					comment: "  ",
					notes: [n1, { ...onQuote("gone now"), text: " " }],
					replies: [
						{ note: "n2", text: "", resolved: false },
						{ note: "n3", text: " Keep them ", resolved: false },
					],
				}),
				"changes_requested",
			),
		).toEqual({
			outcome: "changes_requested",
			version: 1,
			notes: [{ on: n1.on, text: n1.text }],
			replies: [{ note: "n3", text: "Keep them" }],
		}));

	it("won't let an approval drop a reply's words", () =>
		expect(
			approvalProblem(
				draft({ replies: [{ note: "n2", text: "fine", resolved: false }] }),
				"Request changes",
			),
		).toBe("Your reply on n2 goes with Request changes."));

	it("names every reply an approval would drop", () =>
		expect(
			approvalProblem(
				draft({
					replies: [
						{ note: "n1", text: "fine", resolved: false },
						{ note: "n2", text: "", resolved: true },
						{ note: "n3", text: "also", resolved: true },
					],
				}),
				"Request changes",
			),
		).toBe("Your replies on n1 and n3 go with Request changes."));

	it("lets an approval go with notes, a comment and resolves alone", () =>
		expect(
			approvalProblem(
				draft({
					comment: "Ship it",
					notes: [n1],
					replies: [{ note: "n2", text: "", resolved: true }],
				}),
				"Request changes",
			),
		).toBeNull());
});

describe("a draft on a new version", () => {
	it("keeps draft comments the new round still holds", () => {
		const next = keptOnVersion(
			draft({ notes: [onQuote("and still returns 200"), onQuote("gone now")] }),
			2,
			[{ type: "markdown", text: "It sends it to RETRIES and still returns 200." }],
		);

		expect(next.version).toBe(2);
		expect(next.notes.map((n) => n.on.quote)).toEqual(["and still returns 200"]);
	});

	it("follows a draft quote to the block that holds its words now", () => {
		const before: Array<Block> = [
			{ type: "markdown", text: "It sends it to RETRIES and still returns 200." },
		];

		// Round 2 puts a paragraph first: the quoted words are unchanged, in block 2.
		const after: Array<Block> = [
			{ type: "markdown", text: "Context added in round 2." },
			...before,
		];

		expect(keptOnVersion(draft({ notes: [n1] }), 2, after, before).notes).toEqual([
			{ ...n1, on: { block: 2, quote: "and still returns 200" } },
		]);
	});

	it("keeps a draft quote where it was while that block still holds it", () => {
		const twice: Array<Block> = [
			{ type: "markdown", text: "It still returns 200." },
			{ type: "markdown", text: "And here it still returns 200 too." },
		];

		const onSecond: DraftNote = {
			...onQuote("still returns 200"),
			on: { block: 2, quote: "still returns 200" },
		};

		expect(keptOnVersion(draft({ notes: [onSecond] }), 2, twice, twice).notes).toEqual([onSecond]);
	});

	it("keeps the comment and the replies, and drops a note on a block the new version doesn't have", () => {
		const kept = keptOnVersion(
			draft({
				comment: "Tighten it",
				notes: [{ key: "d1", on: { block: 2, lines: { start: 1, end: 1 } }, text: "Why?" }],
				replies: [{ note: "n1", text: "Keep them", resolved: false }],
			}),
			3,
			[{ type: "markdown", text: "Only one block now." }],
		);

		expect(kept).toEqual({
			version: 3,
			comment: "Tighten it",
			notes: [],
			replies: [{ note: "n1", text: "Keep them", resolved: false }],
		});
	});
});

const code = (startLine: number, lines: ReadonlyArray<string>): Block => ({
	type: "code",
	filename: "src/webhooks/retry.ts",
	startLine,
	code: lines.join("\n"),
});

const image = (uploadId: string): Block => ({
	type: "image",
	uploadId,
	width: 880,
	height: 500,
});

const diagram = (source: string): Block => ({ type: "diagram", syntax: "dot", source });

describe("a draft's place in a part, on a new version", () => {
	const v1 = [code(42, ["const a = 1;", "const b = 2;", "const c = 3;", "const d = 4;"])];

	const onLines: DraftNote = {
		key: "d1",
		on: { block: 1, lines: { start: 42, end: 44 } },
		text: "Why three?",
	};

	it("drops a comment on lines the new version shifted, though it still numbers them", () => {
		// Two lines added above: 42 to 44 now hold other code.
		const v2 = [
			code(40, ["// Retries", "", "const a = 1;", "const b = 2;", "const c = 3;", "const d = 4;"]),
		];

		expect(keptOnVersion(draft({ notes: [onLines] }), 2, v2, v1).notes).toEqual([]);
	});

	it("keeps a comment on lines of a part the new version left as it was", () => {
		const v2 = [...v1, { type: "markdown", text: "A note added after it." } as const];
		expect(keptOnVersion(draft({ notes: [onLines] }), 2, v2, v1).notes).toEqual([onLines]);
	});

	it("follows a comment on lines of a part that only moved", () => {
		const v2 = [{ type: "markdown", text: "A note added before it." } as const, ...v1];
		expect(keptOnVersion(draft({ notes: [onLines] }), 2, v2, v1).notes).toEqual([
			{ ...onLines, on: { ...onLines.on, block: 2 } },
		]);
	});

	it("follows a comment on a whole part that only moved", () => {
		const onPart: DraftNote = { key: "d1", on: { block: 1 }, text: "Split this file." };
		const v2 = [{ type: "markdown", text: "A note added before it." } as const, ...v1];
		expect(keptOnVersion(draft({ notes: [onPart] }), 2, v2, v1).notes).toEqual([
			{ ...onPart, on: { block: 2 } },
		]);
	});

	it("drops a comment on a place in a part when it can't tell what the part was", () =>
		expect(keptOnVersion(draft({ notes: [onLines] }), 2, v1).notes).toEqual([]));

	it("drops a comment on a spot of an image the new version replaced", () => {
		const onSpot: DraftNote = {
			key: "d1",
			on: { block: 1, point: { x: 0.3, y: 0.6 } },
			text: "Too orange.",
		};

		expect(
			keptOnVersion(draft({ notes: [onSpot] }), 2, [image("u-2")], [image("u-1")]).notes,
		).toEqual([]);
	});

	it("keeps a comment on a diagram's node while the diagram still names it", () => {
		const onNode: DraftNote = {
			key: "d1",
			on: { block: 1, region: "Stripe" },
			text: "Name the queue.",
		};

		expect(
			keptOnVersion(
				draft({ notes: [onNode] }),
				2,
				[diagram("digraph { Stripe -> Queue }")],
				[diagram("digraph { Stripe -> Worker }")],
			).notes,
		).toEqual([onNode]);
	});
});

describe("a spot on an image", () => {
	it("places a spot as fractions of the image", () =>
		expect(pointOf({ left: 100, top: 50, width: 400, height: 200 }, 228, 170)).toEqual({
			x: 0.32,
			y: 0.6,
		}));

	it("keeps a spot on the image when the pointer is past its edge", () =>
		expect(pointOf({ left: 100, top: 50, width: 400, height: 200 }, 90, 400)).toEqual({
			x: 0,
			y: 1,
		}));
});
