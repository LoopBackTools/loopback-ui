import type { Ask, Block } from "@loopbacktools/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host, stamped } from "./host.tsx";
import { BIDI, CODE, CODE_SHOWN, COMMAND, COMMAND_COPIED, COMMAND_SHOWN } from "./unseen.ts";

const RETRY = `diff --git a/src/webhooks/retry.ts b/src/webhooks/retry.ts
--- a/src/webhooks/retry.ts
+++ b/src/webhooks/retry.ts
@@ -14,3 +14,3 @@ export default {
 		const event = await verify(request);
-		await apply(event);
+		await retry(event);
 		return new Response(null);
`;

const CONSUMER = `--- /dev/null
+++ b/src/webhooks/consumer.ts
@@ -0,0 +1,1 @@
+export default {};
`;

const review = (content: Array<Block>): Ask => ({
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
	createdAt: "2026-11-15T10:00:00.000Z",
	updatedAt: "2026-11-15T10:00:00.000Z",
	prompt: { title: "Retry failed webhooks", content },
});

const show = (ask: Ask) =>
	render(
		<Host>
			<AskDetail ask={ask} />
		</Host>,
	);

afterEach(() => {
	cleanup();
	localStorage.clear();
});

/** The rows of a file's card, as the text of each: numbers, sign and code. */
const rowsOf = (card: HTMLElement) =>
	[...card.querySelectorAll("code")].map((code) => code.parentElement?.textContent ?? "");

describe("a review's diffs", () => {
	it("shows each file under its path and how much changed, each line numbered as its side numbers it", () => {
		show(review([{ type: "diff", diff: RETRY }]));
		const file = screen.getByRole("region", { name: "src/webhooks/retry.ts" });
		expect(within(file).getByText("1 added, 1 removed")).toBeInTheDocument();
		expect(within(file).queryByText(/^@@/)).toBeNull();
		expect(rowsOf(file)).toEqual([
			"14\t\tconst event = await verify(request);",
			"15−\t\tawait apply(event);",
			"15+\t\tawait retry(event);",
			"16\t\treturn new Response(null);",
		]);
	});

	it("says how many lines are hidden between one hunk and the next", () => {
		show(
			review([
				{ type: "diff", diff: `${RETRY}@@ -21,0 +22,1 @@\n+export const MAX_ATTEMPTS = 6;\n` },
			]),
		);
		const file = screen.getByRole("region", { name: "src/webhooks/retry.ts" });
		expect(within(file).getByText("5 lines hidden")).toBeInTheDocument();
		expect(rowsOf(file).at(-1)).toBe("22+export const MAX_ATTEMPTS = 6;");
	});

	it("draws a diff as AYI-0 does, with no files bar, layout switch, Viewed box or New tag", () => {
		show(
			review([
				{ type: "diff", diff: RETRY },
				{ type: "markdown", text: "The consumer is new." },
				{ type: "diff", diff: CONSUMER },
			]),
		);
		expect(screen.getByRole("region", { name: "src/webhooks/consumer.ts" })).toBeInTheDocument();
		expect(screen.queryByRole("navigation", { name: "Files changed" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Split" })).toBeNull();
		expect(screen.queryByRole("button", { name: "Unified" })).toBeNull();
		expect(screen.queryByRole("checkbox", { name: "Viewed" })).toBeNull();
		expect(screen.queryByText("New")).toBeNull();
		expect(screen.getByText("1 added")).toBeInTheDocument();
	});

	it("draws a diff's code plain, in the board's greys, with no syntax colours", () => {
		show(review([{ type: "diff", diff: RETRY }]));
		const file = screen.getByRole("region", { name: "src/webhooks/retry.ts" });
		const code = [...file.querySelectorAll("code")];
		expect(code).toHaveLength(4);

		for (const line of code) {
			expect(line.children).toHaveLength(0);
			expect(line.className).toMatch(/--loopback-diff-(added-)?text/);
		}
	});

	it("folds a file by its path, and unfolds it again", async () => {
		const user = userEvent.setup();
		show(review([{ type: "diff", diff: RETRY }]));
		const file = screen.getByRole("region", { name: "src/webhooks/retry.ts" });
		await user.click(within(file).getByRole("button", { name: "Fold src/webhooks/retry.ts" }));
		expect(rowsOf(file)).toEqual([]);
		const unfold = within(file).getByRole("button", { name: "Unfold src/webhooks/retry.ts" });
		expect(unfold).toHaveAttribute("aria-expanded", "false");
		await user.click(unfold);
		expect(rowsOf(file)).toHaveLength(4);
	});

	it("shows a diff it can't read as it came, plain, with a Copy button", () => {
		show(review([{ type: "diff", diff: "Moved the retry into a queue.", filename: "notes" }]));
		const text = screen.getByText("Moved the retry into a queue.", { selector: "code" });
		expect(text.children).toHaveLength(0);
		expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
	});

	it("draws each character of a line that draws nothing as its code point", () => {
		show(
			review([
				{
					type: "diff",
					diff: `--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,1 +1,1 @@\n-const ok = true;\n+${CODE}\n`,
				},
			]),
		);
		const file = screen.getByRole("region", { name: "src/a.ts" });
		expect(rowsOf(file)).toEqual(["1−const ok = true;", `1+${CODE_SHOWN}`]);
		expect(within(file).getAllByText("U+2069")).toHaveLength(3);
		expect(document.body.textContent).not.toMatch(BIDI);
	});

	it("names a file whose path holds characters that draw nothing by their code points", () => {
		const path = "src/re\u2067\u2066try.ts";
		show(
			review([
				{
					type: "diff",
					diff: `--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-const ok = true;\n+const ok = false;\n`,
				},
			]),
		);

		const fold = within(screen.getByRole("region", { name: path })).getByRole("button", {
			name: `Fold ${path}`,
		});

		expect(fold).toHaveTextContent(/^src\/reU\+2067U\+2066try\.ts/);
		expect(fold.textContent).not.toMatch(BIDI);
	});

	it("draws them as their code points in a diff it can't read too, and copies it without them", async () => {
		const user = userEvent.setup();
		show(review([{ type: "diff", diff: COMMAND, filename: "notes" }]));
		expect(document.querySelector("pre code")?.textContent).toBe(COMMAND_SHOWN);
		expect(document.body.textContent).not.toMatch(BIDI);
		await user.click(screen.getByRole("button", { name: "Copy" }));
		expect(await navigator.clipboard.readText()).toBe(COMMAND_COPIED);
	});
});

const WIDE = `const key = "${"k".repeat(300)}";${" ".repeat(300)}remove(everything);`;
const DEEP = `src/${"a-long-folder/".repeat(12)}remove.ts`;

describe("a line too long for its box", () => {
	const blocks: ReadonlyArray<readonly [string, Block]> = [
		["a diff", { type: "diff", diff: `--- /dev/null\n+++ b/${DEEP}\n@@ -0,0 +1,1 @@\n+${WIDE}\n` }],
		["a diff that can't be read as one", { type: "diff", diff: WIDE, filename: DEEP }],
		["code", { type: "code", code: WIDE, filename: DEEP }],
		["code in markdown", { type: "markdown", text: `\`\`\`ts\n${WIDE}\n\`\`\`` }],
	];

	it.each(blocks)(
		"wraps in %s, broken anywhere, and nothing around it scrolls sideways",
		(_, block) => {
			const { container } = show(review([block]));

			const lines = [...container.querySelectorAll(".loopback-code")].filter((each) =>
				each.textContent?.includes("remove(everything);"),
			);

			expect(lines.length).toBeGreaterThan(0);

			for (const line of lines) {
				const wrapping = line.closest(".whitespace-pre-wrap");
				expect(wrapping?.className).toMatch(/overflow-wrap:anywhere|wrap-anywhere/);
				expect(line.closest(".overflow-x-auto")).toBeNull();
				expect(line.closest(".whitespace-pre")).toBeNull();
			}
		},
	);

	it.each(blocks.slice(0, 3))("has %s's file name whole over it", (_, block) => {
		const { container } = show(review([block]));

		const names = [...container.querySelectorAll("p, span")].filter(
			(each) => each.textContent === DEEP,
		);

		expect(names.length).toBeGreaterThan(0);

		for (const name of names) {
			expect(name.closest(".truncate")).toBeNull();
			expect(name.closest("[class*='overflow-wrap:anywhere']")).not.toBeNull();
		}
	});
});
