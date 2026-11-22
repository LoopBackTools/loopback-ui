import type { Ask } from "@loopbacktools/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, READER, stamped } from "./host.tsx";

/**
 * A hunk an agent wrote by hand, its range counting two new lines where it gives four: the contract
 * numbers the two its range counts, and a note on either of the others would be refused.
 */
const UNDER_COUNTED = `--- a/src/retry.ts
+++ b/src/retry.ts
@@ -1,2 +1,2 @@
+export const MAX_ATTEMPTS = 6;
+export const BASE_DELAY = 2;
+export const JITTER = 1;
+export const QUEUE = "retries";
`;

const review: Ask = {
	id: "r1",
	kind: "review",
	plan: false,
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	thread: [],
	createdAt: "2026-11-22T10:00:00.000Z",
	updatedAt: "2026-11-22T10:00:00.000Z",
	prompt: { title: "Retry settings", content: [{ type: "diff", diff: UNDER_COUNTED }] },
};

afterEach(() => {
	cleanup();
	localStorage.clear();
});

/** The rows of a file's card, as the text of each: numbers, sign and code. */
const rowsOf = (card: HTMLElement) =>
	[...card.querySelectorAll("code")].map((code) => code.parentElement?.textContent ?? "");

describe("a review's diff, numbered", () => {
	it("numbers only the lines its hunk's range counts, as the contract does, and offers only those for a note", () => {
		render(
			<Host reader={READER}>
				<AskDetail ask={review} />
			</Host>,
		);
		const file = screen.getByRole("region", { name: "src/retry.ts" });
		expect(rowsOf(file)).toEqual([
			"1+export const MAX_ATTEMPTS = 6;",
			"2+export const BASE_DELAY = 2;",
			"+export const JITTER = 1;",
			'+export const QUEUE = "retries";',
		]);
		expect(
			within(file)
				.getAllByRole("button", { name: /^Added line/ })
				.map((button) => button.getAttribute("aria-label")),
		).toEqual(["Added line 1", "Added line 2"]);
	});
});
