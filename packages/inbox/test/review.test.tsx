import { EditorView } from "@codemirror/view";
import type { Ask, ReviewAsk, UpdateAsk } from "@loopbacktools/client";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

/** Every reply the inbox sent, as its body. */
let sent: Array<unknown> = [];

beforeEach(() => {
	sent = [];
	// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out.
	vi.spyOn(mermaid, "render").mockImplementation(async () => ({
		svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
		diagramType: "flowchart",
	}));
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (new URL(url).pathname.endsWith("/reply")) {
			sent.push(JSON.parse(String(init?.body)));

			return Response.json({ ...mixed, status: "awaiting_agent" });
		}

		return new Response(null, { status: 404 });
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** Where a webhook goes: the review's first diagram. */
const WEBHOOK = "flowchart LR\n  stripe[Stripe] -->|POST| webhooks[webhooks]";

/** Where a dead letter goes: its second, the one opened in diagram mode. */
const DEAD_LETTER =
	"flowchart LR\n  retrier[retrier] -->|after 6 attempts| dead_letters[DEAD_LETTERS]";

/** The review's words, before its diagrams. */
const WORDS = "The queue retries six times, then keeps the event in R2.";

/** A review of words and two Mermaid diagrams: each is drawn in place, with Edit on its figure. */
const mixed: ReviewAsk = {
	id: "r-mixed",
	kind: "review",
	plan: false,
	status: "awaiting_human",
	version: 1,
	waiting: true,
	project: "billing-api",
	client: "claude-code 2.0.31",
	owner: "person-1",
	...stamped("person-1"),
	thread: [],
	createdAt: "2026-11-22T10:00:00.000Z",
	updatedAt: "2026-11-22T10:00:00.000Z",
	prompt: {
		title: "Webhook retries",
		summary: "Failed webhooks go to a queue and retry with backoff.",
		content: [
			{ type: "markdown", text: WORDS },
			{ type: "diagram", syntax: "mermaid", source: WEBHOOK, caption: "Where a webhook goes" },
			{
				type: "diagram",
				syntax: "mermaid",
				source: DEAD_LETTER,
				caption: "Where a dead letter goes",
			},
		],
	},
};

/** Long enough for Mermaid to load and say what type the diagram is, which picks diagram mode's tools. */
const PARSED = { timeout: 15_000 };

const show = (ask: Ask) =>
	render(
		<Host reader={READER}>
			<AskDetail ask={ask} />
		</Host>,
	);

/** The figure a diagram is drawn in, by its caption. */
const figureOf = async (caption: string): Promise<HTMLElement> => {
	const figure = (await screen.findByRole("img", { name: caption })).closest("figure");

	if (figure === null) {
		throw new Error(`No figure for ${caption}.`);
	}

	return figure;
};

/** Diagram mode's source, open by S, as an editor. */
const sourceOf = async (): Promise<string> => {
	fireEvent.keyDown(document.body, { key: "s" });
	const content = await screen.findByRole("textbox", { name: "Mermaid source" }, PARSED);
	const view = EditorView.findFromDOM(content);

	if (view === null) {
		throw new Error("No editor on the source's content.");
	}

	return view.state.doc.toString();
};

/** That the review is shown as a review: its words, and Edit on each Mermaid figure. */
const expectReview = async () => {
	expect(await screen.findByText(WORDS)).toBeVisible();
	expect(screen.queryByRole("button", { name: "Back to the review" })).toBeNull();
	expect(await screen.findAllByRole("button", { name: "Edit" })).toHaveLength(2);
};

/** Edit pressed on the figure captioned `caption`, and diagram mode open on it. */
const edit = async (caption: string) => {
	const user = userEvent.setup();
	await user.click(within(await figureOf(caption)).getByRole("button", { name: "Edit" }));
	await screen.findByRole("button", { name: "Back to the review" }, PARSED);

	return user;
};

describe("a Mermaid diagram in a review of more than it", () => {
	it("has Edit at its figure's top right, which opens diagram mode on that block", async () => {
		show(mixed);
		const figure = await figureOf("Where a dead letter goes");
		const button = within(figure).getByRole("button", { name: "Edit" });
		expect(button).toHaveClass("absolute", "top-2.5", "right-2.5");

		await edit("Where a dead letter goes");
		// Diagram mode: the review's words and figures give way to the stage, its rail and its card.
		expect(screen.queryByText(WORDS)).toBeNull();
		expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
		expect(await screen.findByRole("button", { name: "Add a box" }, PARSED)).toBeVisible();
		expect(screen.getByRole("heading", { name: "Webhook retries" })).toBeVisible();
		// On that block: its source.
		expect(await sourceOf()).toBe(DEAD_LETTER);
	}, 20_000);

	it("goes back to the review by Back to the review, at the card's top left", async () => {
		show(mixed);
		const user = await edit("Where a webhook goes");
		const back = screen.getByRole("button", { name: "Back to the review" });
		// The card's first control, before who asked and the title.
		const card = back.closest("article");
		expect(card).not.toBeNull();
		expect(card?.querySelector("button")).toBe(back);

		await user.click(back);
		await expectReview();
	}, 20_000);

	it("goes back by Esc with nothing selected, once Esc has left a tool for Select", async () => {
		show(mixed);
		const user = await edit("Where a webhook goes");
		await user.click(await screen.findByRole("button", { name: "Pan" }, PARSED));
		expect(screen.getByRole("button", { name: "Pan" })).toHaveAttribute("aria-pressed", "true");

		// The first Esc leaves Pan for Select, in diagram mode still.
		fireEvent.keyDown(document.body, { key: "Escape" });
		expect(screen.getByRole("button", { name: "Select" })).toHaveAttribute("aria-pressed", "true");
		expect(screen.getByRole("button", { name: "Back to the review" })).toBeVisible();

		// With nothing selected and no tool to leave, the next goes back.
		fireEvent.keyDown(document.body, { key: "Escape" });
		await expectReview();
	}, 20_000);

	it("keeps the review's dock, draft and notes in diagram mode, and sends them from there", async () => {
		const user = userEvent.setup();
		show(mixed);
		// A note on the title, written in the review.
		await user.click(await screen.findByRole("button", { name: "Comment on the title" }));
		await user.type(screen.getByRole("textbox", { name: "Comment" }), "Name the queue.");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await user.type(
			screen.getByRole("textbox", { name: "Comment on the review" }),
			"Six is enough",
		);

		await edit("Where a dead letter goes");
		// The same dock: the words in its box, and the note counted beside its moves.
		expect(screen.getByRole("textbox", { name: "Comment on the review" })).toHaveValue(
			"Six is enough",
		);
		expect(screen.getByText("1 comment")).toBeVisible();

		await user.click(screen.getByRole("button", { name: "Request changes" }));
		await vi.waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]).toMatchObject({
			outcome: "changes_requested",
			version: 1,
			comment: "Six is enough",
			notes: [{ on: { block: "title" }, text: "Name the queue." }],
		});
	}, 20_000);

	it("keeps what was written in diagram mode's dock for the review's", async () => {
		show(mixed);
		const user = await edit("Where a webhook goes");
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Looks right");
		await user.click(screen.getByRole("button", { name: "Back to the review" }));
		await expectReview();
		expect(screen.getByRole("textbox", { name: "Comment on the review" })).toHaveValue(
			"Looks right",
		);
	}, 20_000);
});

describe("a Mermaid diagram in an update", () => {
	it("has Source, which opens its source read only, and no Edit", async () => {
		const update: UpdateAsk = {
			id: "u-diagram",
			kind: "update",
			status: "awaiting_human",
			version: 1,
			waiting: false,
			project: "billing-api",
			owner: "person-1",
			...stamped("person-1"),
			thread: [],
			createdAt: "2026-11-22T10:00:00.000Z",
			updatedAt: "2026-11-22T10:00:00.000Z",
			prompt: {
				title: "Where a webhook goes now",
				content: [
					{ type: "diagram", syntax: "mermaid", source: WEBHOOK, caption: "Where a webhook goes" },
				],
			},
		};

		const user = userEvent.setup();
		show(update);
		const figure = await figureOf("Where a webhook goes");
		expect(within(figure).queryByRole("button", { name: "Edit" })).toBeNull();
		await user.click(within(figure).getByRole("button", { name: "Source" }));
		const content = await screen.findByRole("textbox", { name: "Mermaid source" });
		expect(content).toHaveAttribute("contenteditable", "false");
		expect(EditorView.findFromDOM(content)?.state.doc.toString()).toBe(WEBHOOK);
	});
});
