import type { ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Match } from "effect";
import mermaid from "mermaid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Diagram } from "../src/review/diagram.tsx";
import { Host, stamped } from "./host.tsx";
import { BIDI, COMMAND, COMMAND_SHOWN } from "./unseen.ts";

/** A PNG's signature: enough of an image for the inbox to take it as one. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The start of an MP4's first box. */
const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

/** A review with one block of each kind revision 6 sends. */
const review: ReviewAsk = {
	id: "r-blocks",
	kind: "review",
	plan: false,
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	owner: "person-1",
	...stamped("person-1"),
	client: "claude-code 2.0.31",
	thread: [],
	createdAt: "2026-11-18T10:00:00.000Z",
	updatedAt: "2026-11-18T10:00:00.000Z",
	prompt: {
		title: "Retry failed webhooks with backoff",
		content: [
			{
				type: "markdown",
				filename: "docs/plan.md",
				text: "## Goal\n\nA webhook that fails to apply is retried until it lands.",
			},
			{
				type: "code",
				filename: "src/webhooks/retry.ts",
				language: "ts",
				startLine: 42,
				code: [
					"/** Seconds before an attempt. */",
					"export const backoff = (attempt: number) => 2 ** attempt + Math.random();",
					"export const MAX_ATTEMPTS = 6;",
				].join("\n"),
			},
			{
				type: "image",
				uploadId: "u-pricing",
				caption: "The pricing page",
				width: 880,
				height: 500,
				regions: [
					{ id: "3F:12", label: "Pricing card › CTA", x: 478, y: 354, width: 228, height: 44 },
					{ id: "3F:9", label: "Pro card › Badge", x: 577, y: 190, width: 129, height: 24 },
				],
			},
			{ type: "video", uploadId: "u1", caption: "The queue draining" },
			{
				type: "diagram",
				syntax: "mermaid",
				source: "flowchart LR\n  Stripe --> Worker --> RETRIES",
				caption: "Where a failed webhook goes",
			},
		],
	},
};

/** An upload as Loopback serves it, by its id. */
const fileFor = (uploadId: string): Response | undefined =>
	Match.value(uploadId).pipe(
		Match.when("u-pricing", () => new Response(PNG, { headers: { "content-type": "image/png" } })),
		Match.when("u1", () => new Response(MP4, { headers: { "content-type": "video/mp4" } })),
		Match.orElse(() => undefined),
	);

beforeEach(() => {
	vi.stubGlobal("fetch", async (url: string) => {
		const uploadId = /\/files\/([^/?]+)/.exec(url)?.[1];
		const file = uploadId === undefined ? undefined : fileFor(decodeURIComponent(uploadId));

		return file ?? Response.json({ code: "not_found", message: "No such file" }, { status: 404 });
	});
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

const show = (ask: ReviewAsk = review) =>
	render(
		<Host>
			<AskDetail ask={ask} />
		</Host>,
	);

/** The review's code block, named by its file. */
const codeBlock = () => screen.getByRole("figure", { name: "src/webhooks/retry.ts" });

describe("a review's blocks", () => {
	it("numbers a code block's lines from where the excerpt starts", () => {
		show();
		expect(
			within(codeBlock())
				.getAllByTestId("line-number")
				.map((n) => n.textContent),
		).toEqual(["42", "43", "44"]);
	});

	it("copies a code block's code whole", async () => {
		const user = userEvent.setup();
		show();
		await user.click(within(codeBlock()).getByRole("button", { name: "Copy" }));
		expect(await navigator.clipboard.readText()).toBe(
			review.prompt.content[1]?.type === "code" ? review.prompt.content[1].code : "",
		);
	});

	it("draws code plain, in the board's grey, with no syntax colours", () => {
		show();
		const lines = within(codeBlock()).getAllByText(/./, { selector: "code" });
		expect(lines).toHaveLength(3);

		for (const line of lines) {
			expect(line.children).toHaveLength(0);
			expect(line.className).toContain("--loopback-line-text");
		}
	});

	it("sets a file's markdown under a rule, as A48-0 does, naming the file only to a screen reader", () => {
		show();
		const doc = screen.getByRole("region", { name: "docs/plan.md" });
		expect(doc.firstElementChild).toBe(within(doc).getByRole("separator"));
		expect(
			within(doc).getByText("A webhook that fails to apply is retried until it lands."),
		).toBeVisible();
		expect(screen.queryByText("docs/plan.md")).toBeNull();
	});

	it("draws fenced code in markdown plain, with a Copy button", () => {
		show({
			...review,
			prompt: {
				title: "A command",
				content: [
					{ type: "markdown", text: "Run this:\n\n```sh\nwrangler deploy --env production\n```" },
				],
			},
		});
		const command = screen.getByText("wrangler deploy --env production", { selector: "code" });
		expect(command.children).toHaveLength(0);
		expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
	});

	it("draws a one-line fence with no language as code too, with a Copy button", async () => {
		const user = userEvent.setup();
		show({
			...review,
			prompt: {
				title: "A command",
				content: [
					{ type: "markdown", text: "Run this:\n\n```\nwrangler deploy\n```\n\nThen `wait`." },
				],
			},
		});
		expect(screen.getByText("wrangler deploy", { selector: "pre code" })).toBeVisible();
		expect(screen.getByText("wait", { selector: "p > code" })).toBeVisible();
		await user.click(screen.getByRole("button", { name: "Copy" }));
		expect(await navigator.clipboard.readText()).toBe("wrangler deploy");
	});

	// jsdom lays nothing out, so this holds the image to the rules that size it. A headless Chrome at
	// 390 wide drew a 1170 by 2532 screenshot 390 by 591, 30% squashed, under the first ones; at 1440 by
	// 900, a card 878 wide drew that screenshot 291 wide and a 600 by 400 image 600 wide, under a
	// desktop cap of 70% of the window's height on an image drawn at its own size.
	it("draws an image as wide as the card on any screen, at its own shape, as tall as that makes it", async () => {
		show();
		const picture = await screen.findByRole("img", { name: "The pricing page" });
		expect(picture.tagName).toBe("IMG");
		expect(picture).toHaveClass("block", "w-full");
		expect(picture.className).not.toMatch(/max-h-|w-fit|h-full|object-/);
		expect(picture.parentElement).toHaveClass("w-full");
		expect(picture.parentElement?.className).not.toMatch(/w-fit/);
		expect(picture.closest("a")).toHaveClass("w-full");
		expect(picture.closest("a")?.className).not.toMatch(/w-fit/);
	});

	it("outlines an image's regions by their labels", async () => {
		show();
		expect(await screen.findByRole("img", { name: "Pricing card › CTA" })).toBeInTheDocument();
		expect(screen.getByRole("img", { name: "Pro card › Badge" })).toBeInTheDocument();
	});

	it("names a region whose label holds characters that draw nothing by their code points in its tooltip", async () => {
		const label = `Pricing card ${COMMAND}`;
		show({
			...review,
			prompt: {
				title: "Pricing",
				content: [
					{
						type: "image",
						uploadId: "u-pricing",
						width: 880,
						height: 500,
						regions: [{ id: "cta", label, x: 478, y: 354, width: 228, height: 44 }],
					},
				],
			},
		});
		const region = await screen.findByRole("img", { name: label });
		expect(region).toHaveAttribute("title", `Pricing card ${COMMAND_SHOWN}`);
		expect(region.getAttribute("title")).not.toMatch(BIDI);
	});

	it("outlines a region in B2F-0's dark, falling back to no orange", async () => {
		show();
		const region = await screen.findByRole("img", { name: "Pricing card › CTA" });
		const outline = region.firstElementChild?.className ?? "";
		expect(outline).toContain("border-(--loopback-region,#1c1d22)");
		expect(outline).not.toMatch(/brand|waiting|orange/);
	});

	it("lays a region over a larger one it sits in, so the pointer finds the smaller", async () => {
		show({
			...review,
			prompt: {
				title: "Pricing",
				content: [
					{
						type: "image",
						uploadId: "u-pricing",
						width: 880,
						height: 500,
						regions: [
							{ id: "cta", label: "Pricing card › CTA", x: 478, y: 354, width: 228, height: 44 },
							{ id: "pro", label: "Pro card", x: 452, y: 164, width: 280, height: 260 },
						],
					},
				],
			},
		});
		const cta = await screen.findByRole("img", { name: "Pricing card › CTA" });
		const card = screen.getByRole("img", { name: "Pro card" });
		expect(card.compareDocumentPosition(cta) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it("plays a video from its upload", async () => {
		show();
		expect((await screen.findByTestId("video")).getAttribute("src")).toMatch(/^blob:/);
		expect(screen.getByText("The queue draining")).toBeVisible();
	});

	it("shows a diagram's source until it is drawn", () => {
		show();
		expect(screen.getByText(/flowchart LR/)).toBeVisible();
		expect(screen.getByText("Where a failed webhook goes")).toBeVisible();
	});

	it("shows raw HTML and script links in markdown as nothing that runs", () => {
		show({
			...review,
			prompt: {
				title: "Markup",
				content: [
					{
						type: "markdown",
						text: '<img src="x" onerror="alert(1)">\n\n[Open](javascript:alert(1)) and <a href="https://evil.test">here</a>',
					},
				],
			},
		});
		expect(document.querySelector("[onerror]")).toBeNull();
		expect(document.querySelector('a[href^="javascript"]')).toBeNull();
		expect(document.querySelector('a[href="https://evil.test"]')).toBeNull();
	});
});

const DOT_SOURCE = "digraph { Stripe -> Worker }";

/** Every place a dot diagram is asked to be drawn: Mermaid's render, with each source, and any worker started. */
const asked = { mermaid: new Array<string>(), workers: 0 };

beforeEach(() => {
	asked.mermaid = [];
	asked.workers = 0;
	vi.spyOn(mermaid, "render").mockImplementation(async (_id, source) => {
		asked.mermaid.push(source);

		return {
			svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
			diagramType: "flowchart",
		};
	});
	vi.stubGlobal(
		"Worker",
		class {
			constructor() {
				asked.workers += 1;
			}
		},
	);
});

/** A Mermaid diagram beside the dot one: what it offers is what the dot one is denied. */
const BESIDE = {
	type: "diagram",
	syntax: "mermaid",
	source: "flowchart LR\n  Stripe --> Worker",
	caption: "As Mermaid",
} as const;

/**
 * What a dot block must show: its source, drawn nowhere, with nothing to edit. Beside a Mermaid
 * block, that block offers `offered` (Edit in a review, Source in an update), so the dot block's lack
 * of it is the dot ruling, not a button nothing offers.
 */
const expectSourceOnly = async (offered?: "Edit" | "Source") => {
	const source = screen.getByText(DOT_SOURCE);
	expect(source).toBeVisible();
	const figure = source.closest("figure");
	expect(figure).not.toBeNull();

	if (offered !== undefined) {
		const drawn = (await screen.findByRole("img", { name: "As Mermaid" })).closest("figure");
		expect(drawn).not.toBeNull();
		expect(within(drawn ?? document.body).getByRole("button", { name: offered })).toBeVisible();
	}

	await act(
		async () =>
			new Promise((done) => {
				setTimeout(done, 50);
			}),
	);
	expect(figure?.querySelector("[data-drawn]")).toBeNull();
	expect(
		within(figure ?? document.body).queryByRole("button", { name: /^(Edit|Source)/ }),
	).toBeNull();
	// Mermaid draws only the Mermaid block, and only once for its source, however often it is shown.
	expect(asked.mermaid.filter((each) => each !== BESIDE.source)).toEqual([]);
	expect(asked.workers).toBe(0);
};

describe("a dot diagram", () => {
	const dot = { type: "diagram", syntax: "dot", source: DOT_SOURCE } as const;

	/** An update showing `content`. */
	const update = (content: ReadonlyArray<typeof dot | typeof BESIDE>) => (
		<Host>
			<AskDetail
				ask={{
					id: "u-dot",
					kind: "update",
					status: "awaiting_human",
					version: 1,
					waiting: false,
					project: "billing-api",
					owner: "person-1",
					...stamped("person-1"),
					thread: [],
					createdAt: "2026-11-15T10:00:00.000Z",
					updatedAt: "2026-11-15T10:00:00.000Z",
					prompt: { title: "Where a failed webhook goes", content: [...content] },
				}}
			/>
		</Host>
	);

	it("shows its source, asking neither Mermaid nor a worker", async () => {
		render(<Diagram block={dot} />);
		await expectSourceOnly();
	});

	it("shows its source in a review, which opens as a review", async () => {
		show({ ...review, prompt: { ...review.prompt, content: [dot] } });
		await expectSourceOnly();
		expect(screen.getByRole("button", { name: "Ask back" })).toBeVisible();
	});

	it("offers no Edit in a review, beside a Mermaid diagram that does", async () => {
		show({ ...review, prompt: { ...review.prompt, content: [dot, BESIDE] } });
		await expectSourceOnly("Edit");
	});

	it("shows its source in an update", async () => {
		render(update([dot]));
		await expectSourceOnly();
	});

	it("offers no Source in an update, beside a Mermaid diagram that does", async () => {
		render(update([dot, BESIDE]));
		await expectSourceOnly("Source");
	});

	it("shows its source in a closed ask", async () => {
		show({
			...review,
			status: "closed",
			waiting: false,
			prompt: { ...review.prompt, content: [dot] },
		});
		await expectSourceOnly();
	});
});

describe("a Mermaid diagram", () => {
	it("draws a source once, however often it is shown", async () => {
		const block = {
			type: "diagram",
			syntax: "mermaid",
			source: "flowchart LR\n  Once --> Drawn",
		} as const;

		const first = render(<Diagram block={block} />);
		await screen.findByRole("img", { name: "A diagram" });
		first.unmount();
		render(<Diagram block={block} />);
		await screen.findByRole("img", { name: "A diagram" });
		expect(asked.mermaid).toHaveLength(1);
	});
});
