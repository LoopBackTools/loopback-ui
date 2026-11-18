import { ShikiProvider } from "@cloudflare/kumo/code";
import type { Ask, Block } from "@loopbacktools/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Host } from "./host.tsx";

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

const review = (content: Block[]): Ask => ({
	id: "r1",
	kind: "review",
	plan: false,
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	thread: [],
	createdAt: "2026-11-15T10:00:00.000Z",
	updatedAt: "2026-11-15T10:00:00.000Z",
	prompt: { title: "Retry failed webhooks", content },
});

const show = (ask: Ask) =>
	render(
		<Host>
			<ShikiProvider engine="javascript" languages={["typescript", "diff"]}>
				<AskDetail ask={ask} />
			</ShikiProvider>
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

	it("names every file changed in a bar, each a link to its card, the one chosen marked", async () => {
		const user = userEvent.setup();
		show(
			review([
				{ type: "diff", diff: RETRY },
				{ type: "markdown", text: "The consumer is new." },
				{ type: "diff", diff: CONSUMER },
			]),
		);
		const bar = screen.getByRole("navigation", { name: "Files changed" });
		const retry = within(bar).getByRole("link", { name: /retry\.ts/ });
		const consumer = within(bar).getByRole("link", { name: /consumer\.ts/ });
		expect(retry).toHaveAttribute("aria-current", "location");
		expect(consumer.getAttribute("href")).toBe(
			`#${screen.getByRole("region", { name: "src/webhooks/consumer.ts" }).id}`,
		);
		await user.click(consumer);
		expect(consumer).toHaveAttribute("aria-current", "location");
		expect(retry).not.toHaveAttribute("aria-current");
		expect(screen.getByText("New")).toBeInTheDocument();
	});

	it("lays every diff out side by side when asked, and remembers it", async () => {
		const user = userEvent.setup();
		show(review([{ type: "diff", diff: RETRY }]));
		const split = screen.getByRole("button", { name: "Split" });
		await user.click(split);
		expect(split).toHaveAttribute("aria-pressed", "true");
		expect(localStorage.getItem("loopback.diff")).toBe("split");
		const card = screen.getByRole("region", { name: "src/webhooks/retry.ts" });
		// The removed line and the line that replaced it now share a row.
		const code = (text: string) =>
			[...card.querySelectorAll("code")].find((each) => each.textContent?.includes(text));
		const row = code("await apply(event);")?.closest(".grid");
		expect(row).toBeInstanceOf(HTMLElement);
		expect(code("await retry(event);")?.closest(".grid")).toBe(row);
	});

	it("folds a file away once it is marked viewed", async () => {
		const user = userEvent.setup();
		show(review([{ type: "diff", diff: RETRY }]));
		const card = screen.getByRole("region", { name: "src/webhooks/retry.ts" });
		await user.click(within(card).getByRole("checkbox", { name: "Viewed" }));
		expect(rowsOf(card)).toEqual([]);
		expect(
			within(card).getByRole("button", { name: "Unfold src/webhooks/retry.ts" }),
		).toHaveAttribute("aria-expanded", "false");
	});

	it("shows a diff it can't read as it came", () => {
		show(review([{ type: "diff", diff: "Moved the retry into a queue.", filename: "notes" }]));
		expect(screen.queryByRole("navigation", { name: "Files changed" })).toBeNull();
		expect(screen.getByText("Moved the retry into a queue.")).toBeInTheDocument();
	});
});
