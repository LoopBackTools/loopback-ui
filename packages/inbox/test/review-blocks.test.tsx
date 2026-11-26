import type { ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Match } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { Diagram } from "../src/review/diagram.tsx";
import type { DotAnswer } from "../src/review/dot.ts";
import { Host, stamped } from "./host.tsx";
import { BIDI, COMMAND, COMMAND_SHOWN } from "./unseen.ts";

/** A PNG's signature: enough of an image for the inbox to take it as one. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The start of an MP4's first box. */
const MP4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

/** A review with one block of each kind revision 4 sends. */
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

/** A worker that starts laying a source out and never finishes, as Graphviz on a dense graph. */
class Stuck extends EventTarget {
	static made: Array<Stuck> = [];
	stopped = false;
	constructor() {
		super();
		Stuck.made.push(this);
	}
	postMessage() {
		queueMicrotask(() => this.answer({ type: "started" }));
	}
	answer(data: DotAnswer) {
		this.dispatchEvent(new MessageEvent("message", { data }));
	}
	terminate() {
		this.stopped = true;
	}
}

describe("a dot diagram", () => {
	it("is laid out away from the page, and shows its source once Graphviz takes over two seconds, stopping it", async () => {
		Stuck.made = [];
		vi.stubGlobal("Worker", Stuck);
		const source = "digraph { Dense -> Graph }";
		const { container } = render(<Diagram block={{ type: "diagram", syntax: "dot", source }} />);
		await waitFor(() => expect(Stuck.made).toHaveLength(1));
		const [worker] = Stuck.made;
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 1900);
				}),
		);
		expect(worker?.stopped).toBe(false);
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 200);
				}),
		);
		expect(worker?.stopped).toBe(true);
		// What it might still answer comes too late to be drawn.
		act(() =>
			worker?.answer({
				type: "drawn",
				svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>late</text></svg>',
			}),
		);
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 50);
				}),
		);
		expect(container.querySelector("[data-drawn]")).toBeNull();
		expect(screen.getByText(source)).toBeVisible();
	});

	it("gives Graphviz thirty seconds to load, apart from the layout's two, then stops the worker", async () => {
		const made: Array<Silent> = [];

		class Silent extends EventTarget {
			stopped = false;
			constructor() {
				super();
				made.push(this);
			}
			postMessage() {}
			terminate() {
				this.stopped = true;
			}
		}

		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

		try {
			vi.stubGlobal("Worker", Silent);
			const source = "digraph { Slowly -> Loads }";
			const { container } = render(<Diagram block={{ type: "diagram", syntax: "dot", source }} />);
			await act(async () => {});
			expect(made).toHaveLength(1);
			await act(() => vi.advanceTimersByTimeAsync(2100));
			expect(made[0]?.stopped).toBe(false);
			await act(() => vi.advanceTimersByTimeAsync(28_000));
			expect(made[0]?.stopped).toBe(true);
			expect(container.querySelector("[data-drawn]")).toBeNull();
			expect(screen.getByText(source)).toBeVisible();
		} finally {
			vi.useRealTimers();
		}
	});

	it("tries Graphviz again on the next mount after a load that failed or timed out, never keeping it", async () => {
		/** A worker whose Graphviz can't load: it says so, as `answerDot` does. */
		let made = 0;

		class Unloading extends EventTarget {
			constructor() {
				super();
				made += 1;
			}
			postMessage() {
				queueMicrotask(() =>
					this.dispatchEvent(new MessageEvent("message", { data: { type: "unloaded" } })),
				);
			}
			terminate() {}
		}

		vi.stubGlobal("Worker", Unloading);
		const block = { type: "diagram", syntax: "dot", source: "digraph { Load -> Again }" } as const;
		const first = render(<Diagram block={block} />);
		await waitFor(() => expect(made).toBe(1));
		await act(
			async () =>
				new Promise((done) => {
					setTimeout(done, 20);
				}),
		);
		expect(screen.getByText(block.source)).toBeVisible();
		first.unmount();
		render(<Diagram block={block} />);
		await waitFor(() => expect(made).toBe(2));
	});

	it("tries Graphviz again on the next mount after its load timed out", async () => {
		let made = 0;

		class Silent extends EventTarget {
			constructor() {
				super();
				made += 1;
			}
			postMessage() {}
			terminate() {}
		}

		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

		try {
			vi.stubGlobal("Worker", Silent);
			const block = { type: "diagram", syntax: "dot", source: "digraph { Timed -> Out }" } as const;
			const first = render(<Diagram block={block} />);
			await act(async () => {});
			await act(() => vi.advanceTimersByTimeAsync(30_100));
			first.unmount();
			render(<Diagram block={block} />);
			await act(async () => {});
			expect(made).toBe(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it("draws a source once, however often it is shown", async () => {
		const made = vi.fn<() => void>();
		const InPage = globalThis.Worker;
		vi.stubGlobal(
			"Worker",
			class extends InPage {
				constructor(...args: ConstructorParameters<typeof Worker>) {
					super(...args);
					made();
				}
			},
		);
		const block = { type: "diagram", syntax: "dot", source: "digraph { Once -> Drawn }" } as const;
		const first = render(<Diagram block={block} />);
		await screen.findByRole("img", { name: "A diagram" }, { timeout: 10_000 });
		first.unmount();
		render(<Diagram block={block} />);
		await screen.findByRole("img", { name: "A diagram" }, { timeout: 10_000 });
		expect(made).toHaveBeenCalledTimes(1);
	});

	it("is drawn in place of its source, and names the node the person picks", async () => {
		const user = userEvent.setup();
		const picked = vi.fn<(id: string) => void>();
		render(
			<Diagram
				block={{ type: "diagram", syntax: "dot", source: "digraph { Stripe -> Worker }" }}
				onNode={picked}
			/>,
		);
		const drawn = await screen.findByRole("img", { name: "A diagram" }, { timeout: 10_000 });
		expect(screen.queryByText(/digraph/)).toBeNull();

		// Drawn in its own shadow root, out of the page's reach and so out of Testing Library's.
		const stripe = [...(drawn.shadowRoot?.querySelectorAll("text") ?? [])].find(
			(text) => text.textContent === "Stripe",
		);

		if (stripe === undefined) {
			throw new Error("No node named Stripe was drawn.");
		}

		await user.click(stripe);
		expect(picked).toHaveBeenCalledWith("Stripe");
	});
});
