import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Actor, Anchor, Entry, ReviewAsk, UpdateAsk } from "@loopbacktools/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { useWorkings } from "../src/diagram/working.ts";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { draftKey } from "../src/drafts.ts";
import { keptOnVersion } from "../src/review/draft.ts";
import { Host, stamped } from "./host.tsx";

/**
 * Notes on a diagram's parts and lines in diagram mode (spec §7.3 to §7.7): a numbered pin on what
 * each is on, every one listed in the open card under the summary, anchored as the contract takes
 * them, a diagram's lines counted in the working source the person sees.
 */

const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

const at = new Date(Date.now() - 5 * 60_000).toISOString();

/** Long enough for Mermaid to load and read the diagram, and ELK to lay it out. */
const PARSED = { timeout: 15_000 };

/** Four boxes: the arrow retrier → DEAD_LETTERS on line 3, Alert on-call alone on line 4. */
const FLOW = [
	"flowchart TD",
	'  retries["RETRIES<br>Queue"] --> retrier["retrier<br>Worker"]',
	'  retrier -->|after 6 attempts| dead_letters["DEAD_LETTERS<br>R2 bucket"]',
	'  alert["Alert on-call<br>Slack #billing-ops"]',
].join("\n");

/** Board d2's sequence, with the person's verify signature in it: deliver is row 6, on line 11. */
const D2 = [
	"sequenceDiagram",
	"  participant Stripe",
	"  participant webhooks",
	"  participant RETRIES",
	"  participant retrier",
	"  Stripe->>webhooks: POST /webhook",
	"  webhooks->>webhooks: verify signature",
	"  webhooks-->>Stripe: 200",
	"  alt apply failed",
	"    webhooks->>RETRIES: send event",
	"    RETRIES->>retrier: deliver, 2s → 64s",
	"    retrier->>retrier: apply, by event id",
	"  end",
].join("\n");

/** A plain chart: Contract on line 5. */
const GANTT = [
	"gantt",
	"  title Release C",
	"  dateFormat YYYY-MM-DD",
	"  section Server",
	"  Contract :s1, 2026-12-01, 2d",
	"  Server and agent text :s2, after s1, 2d",
].join("\n");

const corpus = (name: string): string =>
	readFileSync(join(import.meta.dirname, "diagram-corpus", name), "utf8");

/** A review of one diagram, Ada's own, waiting on her, under an id no other test uses. */
const review = (id: string, source: string, parts: Partial<ReviewAsk> = {}): ReviewAsk => ({
	id,
	kind: "review",
	plan: false,
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	client: "claude-code 2.0.31",
	owner: ADA.id,
	...stamped(ADA.id),
	raisedBy: ADA,
	thread: [],
	createdAt: at,
	updatedAt: at,
	prompt: {
		title: "Webhook retries: proposed architecture",
		summary: "Failed webhooks go to a queue and retry with backoff.",
		content: [{ type: "diagram", syntax: "mermaid", source }],
	},
	...parts,
});

/** The working document diagram mode edits. */
let working: WorkingDocument | undefined;

function Peek({ ask }: { readonly ask: ReviewAsk }) {
	const held = useWorkings(ask).get(1);

	useEffect(() => {
		working = held;
	}, [held]);

	return null;
}

const sourceNow = (): string => working?.source() ?? "";

/** Every reply the inbox sent, as its body. */
let sent: Array<{
	readonly notes?: ReadonlyArray<{ readonly on: Anchor; readonly text: string }>;
}> = [];

beforeEach(() => {
	sent = [];
	working = undefined;
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (new URL(url).pathname.endsWith("/reply")) {
			sent.push(JSON.parse(String(init?.body)));

			return Response.json({ ...review("answered", FLOW), status: "awaiting_agent" });
		}

		return new Response(null, { status: 404 });
	});
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

const show = (ask: ReviewAsk) =>
	render(
		<Host reader={{ space: "acme", actor: ADA, credential: "person" }}>
			<AskDetail ask={ask} />
			<Peek ask={ask} />
		</Host>,
	);

/** Diagram mode on a review, once its working document is made. */
const opened = async (ask: ReviewAsk) => {
	show(ask);
	await waitFor(() => expect(working).toBeDefined(), PARSED);
};

/** The canvas, once drawn. */
const canvasOf = () => screen.findByRole("application", { name: "A diagram" }, PARSED);

/** A box by the start of its name. */
const boxOf = async (name: string) =>
	within(await canvasOf()).findByRole("group", { name: new RegExp(`^${name}(,|$)`) }, PARSED);

/** The card's list of the notes on the diagram, under the summary. */
const list = () => screen.getByRole("region", { name: "Comments on the diagram" });

/** The draft notes on blocks, as this browser keeps them for the ask. */
const drafted = (ask: ReviewAsk | UpdateAsk): ReadonlyArray<{ on: Anchor; text: string }> => {
	const kept = localStorage.getItem(draftKey(ADA.id, ask, "review"));
	const read: Array<{ readonly notes: ReadonlyArray<{ on: Anchor; text: string }> }> = [];

	if (kept !== null) {
		read.push(JSON.parse(kept));
	}

	return read[0]?.notes ?? [];
};

/** A line's number in the source panel. */
const numbered = (line: number) => {
	const found = [
		...document.querySelectorAll<HTMLElement>(".cm-lineNumbers .cm-gutterElement"),
	].find((each) => each.textContent === String(line));

	if (found === undefined) {
		throw new Error(`No line ${line} in the source panel.`);
	}

	return found;
};

/** Writes a comment in the composer open in the card's list, and keeps it. */
const write = async (words: string) => {
	const composer = await within(list()).findByRole("textbox", { name: "Comment" }, PARSED);
	fireEvent.change(composer, { target: { value: words } });
	fireEvent.click(within(list()).getByRole("button", { name: "Comment" }));
	await waitFor(() =>
		expect(within(list()).queryByRole("textbox", { name: "Comment" })).toBeNull(),
	);
};

/** The toolbar's Comment, once its part is selected. */
const commentFrom = async (toolbar: string) => {
	const tools = await screen.findByRole("toolbar", { name: toolbar }, PARSED);
	fireEvent.click(within(tools).getByRole("button", { name: "Comment" }));
};

describe("a box", () => {
	it("pins a note at its top right, on its id, and lists it in the open card under the summary", async () => {
		const ask = review("n-box", FLOW);
		await opened(ask);
		fireEvent.click(await boxOf("Alert on-call"));
		await commentFrom("Box tools");

		// The composer opens in the card's list, naming the part.
		expect(await within(list()).findByText("on the box Alert on-call", {}, PARSED)).toBeVisible();
		await write("Page someone after six.");

		const listed = within(list());
		expect(listed.getByText("1")).toBeVisible();
		// The person's own, as d1 and d2 name it.
		expect(listed.getByText("You")).toBeVisible();
		expect(listed.getByText("on the box Alert on-call")).toBeVisible();
		expect(listed.getByRole("button", { name: "Edit" })).toBeVisible();
		expect(listed.getByRole("button", { name: "Delete" })).toBeVisible();
		expect(listed.getByText("Page someone after six.")).toBeVisible();

		// Under the summary, in the card, which is open.
		const card = screen
			.getByText("Failed webhooks go to a queue and retry with backoff.")
			.closest("article");

		expect(card).not.toBeNull();
		expect(card?.contains(list())).toBe(true);
		expect(screen.getByRole("button", { name: "Fold" })).toHaveAttribute("aria-expanded", "true");

		// The pin, on the box.
		expect(
			within(await boxOf("Alert on-call")).getByRole("button", { name: "Comment 1" }),
		).toBeVisible();

		// No column of comments, and no Open | Resolved tabs.
		expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
		expect(screen.queryByRole("tablist")).toBeNull();

		expect(drafted(ask)).toEqual([
			{ key: "d1", on: { block: 1, region: "alert" }, text: "Page someone after six." },
		]);
	}, 30_000);

	it("scrolls the card to a pin's note and rings it, the card staying open", async () => {
		const ask = review("n-pin", FLOW);
		await opened(ask);
		fireEvent.click(await boxOf("Alert on-call"));
		await commentFrom("Box tools");
		await write("Page someone.");

		const note = list().querySelector('[data-note="d1"]');

		if (note === null) {
			throw new Error("The note isn't listed.");
		}

		const scrolled = vi.fn();
		Object.defineProperty(note, "scrollIntoView", { configurable: true, value: scrolled });
		fireEvent.click(
			within(await boxOf("Alert on-call")).getByRole("button", { name: "Comment 1" }),
		);

		await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
		expect(note?.closest("[data-ringed]")).not.toBeNull();
		expect(within(list()).getByText("Page someone.")).toBeVisible();
	}, 30_000);

	it("takes a note on a box the person added, which only the working source names", async () => {
		const ask = review("n-added-box", FLOW);
		await opened(ask);
		act(() => {
			working?.dispatch(
				working.state().update({
					changes: {
						from: FLOW.length,
						insert: '\n  dead_letters --> escalate["Escalate<br>PagerDuty"]',
					},
					userEvent: "input.type",
				}),
			);
		});

		fireEvent.click(await boxOf("Escalate"));
		await commentFrom("Box tools");
		await write("Who answers this?");
		expect(within(list()).getByText("on the box Escalate")).toBeVisible();
		expect(drafted(ask)[0]?.on).toEqual({ block: 1, region: "escalate" });
	}, 30_000);
});

describe("an arrow", () => {
	it("pins a note by its label, on its statement's lines, sent with the reply", async () => {
		const user = userEvent.setup();
		const ask = review("n-arrow", FLOW);
		await opened(ask);
		fireEvent.click(
			await within(await canvasOf()).findByRole(
				"group",
				{ name: "retrier to DEAD_LETTERS, after 6 attempts" },
				PARSED,
			),
		);
		await commentFrom("Arrow tools");

		expect(
			await within(list()).findByText("on the arrow retrier → DEAD_LETTERS", {}, PARSED),
		).toBeVisible();
		await write("Make it eight.");

		const label = screen.getByText("after 6 attempts");
		expect(within(label).getByRole("button", { name: "Comment 1" })).toBeVisible();

		await user.click(screen.getByRole("button", { name: /Request changes/ }));
		await waitFor(() => expect(sent).toHaveLength(1), PARSED);
		expect(sent[0]?.notes).toEqual([
			{ on: { block: 1, lines: { start: 3, end: 3 } }, text: "Make it eight." },
		]);
	}, 30_000);

	it("counts the lines in the working source, below a positions block the first move just wrote", async () => {
		const ask = review("n-positions", FLOW);
		await opened(ask);
		const alert = await boxOf("Alert on-call");
		act(() => alert.focus());
		fireEvent.keyDown(alert, { key: "ArrowRight" });
		await waitFor(() => expect(sourceNow()).toContain("positions:"), PARSED);

		// The arrow's line in the source the person sees: past the version's four.
		const line =
			sourceNow()
				.split("\n")
				.findIndex((each) => each.includes("after 6 attempts")) + 1;

		expect(line).toBeGreaterThan(FLOW.split("\n").length);
		// The keyboard leaves the box, as a press on the arrow takes it.
		const moved = await boxOf("Alert on-call");
		act(() => moved.blur());

		fireEvent.click(
			await within(await canvasOf()).findByRole(
				"group",
				{ name: "retrier to DEAD_LETTERS, after 6 attempts" },
				PARSED,
			),
		);
		await commentFrom("Arrow tools");
		await write("Eight.");
		expect(screen.queryByRole("alert")).toBeNull();
		expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: line, end: line } });
	}, 30_000);

	it("takes a note on an arrow the person added, on lines only the working source has", async () => {
		const ask = review("n-added-arrow", FLOW);
		await opened(ask);
		act(() => {
			working?.dispatch(
				working.state().update({
					changes: { from: FLOW.length, insert: "\n  dead_letters -->|page| alert" },
					userEvent: "input.type",
				}),
			);
		});

		fireEvent.click(
			await within(await canvasOf()).findByRole(
				"group",
				{ name: /^DEAD_LETTERS to Alert on-call, page/ },
				PARSED,
			),
		);
		await commentFrom("Arrow tools");
		await write("Only after eight.");
		expect(within(list()).getByText("on the arrow DEAD_LETTERS → Alert on-call")).toBeVisible();
		expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 5, end: 5 } });
	}, 30_000);
});

describe("a row, a bar and a chart's row", () => {
	it("pins a note on a sequence's row by its words, on its lines", async () => {
		const ask = review("n-row", D2);
		await opened(ask);
		fireEvent.click(
			await screen.findByRole(
				"group",
				{ name: "RETRIES to retrier, deliver, 2s → 64s, row 6" },
				PARSED,
			),
		);
		await commentFrom("Row 6");
		expect(
			await within(list()).findByText("on row 6, RETRIES → retrier", {}, PARSED),
		).toBeVisible();
		await write("Does the retrier get the event id?");

		const row = screen.getByRole("group", { name: "RETRIES to retrier, deliver, 2s → 64s, row 6" });
		expect(within(row).getByRole("button", { name: "Comment 1" })).toBeVisible();
		expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 11, end: 11 } });
	}, 30_000);

	it("pins a note on a gantt's bar, on its task's line", async () => {
		const ask = review("n-bar", GANTT);
		await opened(ask);

		const task = await screen.findByRole(
			"group",
			{ name: "Contract, 1 to 2 December, 2 days" },
			PARSED,
		);

		const bar = task.querySelector("[data-bar]");

		if (bar === null) {
			throw new Error("No bar for Contract.");
		}

		await userEvent.setup().click(bar);
		await commentFrom("Task");
		expect(await within(list()).findByText("on the task Contract", {}, PARSED)).toBeVisible();
		await write("Two days is tight.");

		expect(within(task).getByRole("button", { name: "Comment 1" })).toBeVisible();
		expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 5, end: 5 } });
	}, 30_000);

	it("takes a note on a chart's row from its Comment", async () => {
		const ask = review("n-chart", corpus("pie.mmd"));
		await opened(ask);
		fireEvent.click(await screen.findByRole("button", { name: "Comment on Applied" }, PARSED));
		expect(await within(list()).findByText("on the row Applied", {}, PARSED)).toBeVisible();
		await write("Applied is most of them.");
		expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 2, end: 2 } });
	}, 30_000);
});

describe("the source's lines", () => {
	it("starts a note on a line by its number, runs it on with Shift, and pins it right of its first line", async () => {
		const ask = review("n-lines", FLOW);
		await opened(ask);
		await canvasOf();
		fireEvent.keyDown(document.body, { key: "s" });
		const panel = await screen.findByRole("region", { name: "Source" }, PARSED);

		// Line 2 is an arrow's statement: a note on it reads as on the arrow.
		fireEvent.mouseDown(numbered(2));
		expect(
			await within(list()).findByText("on the arrow RETRIES → retrier", {}, PARSED),
		).toBeVisible();
		fireEvent.mouseDown(numbered(4), { shiftKey: true });
		expect(await within(list()).findByText("on lines 2 to 4", {}, PARSED)).toBeVisible();
		await write("These three go together.");

		const pin = within(panel).getByRole("button", { name: "Comment 1" });
		expect(pin.closest(".cm-line")?.textContent).toContain("retries");
		expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 2, end: 4 } });
	}, 30_000);
});

describe("the whole diagram", () => {
	it("takes a note on the whole of it from a button shown on focus, listed with no pin", async () => {
		const user = userEvent.setup();
		const ask = review("n-whole", FLOW);
		await opened(ask);
		await canvasOf();

		const whole = screen.getByRole("button", { name: "Comment on the diagram" });
		expect(whole).toHaveClass("sr-only", "focus:not-sr-only");
		act(() => whole.focus());
		await user.keyboard("{Enter}");
		expect(await within(list()).findByText("on the diagram", {}, PARSED)).toBeVisible();
		await write("Is a queue right at all?");

		expect(within(list()).queryByText("1")).toBeNull();
		expect(screen.queryByRole("button", { name: /^Comment \d/ })).toBeNull();
		expect(drafted(ask)[0]?.on).toEqual({ block: 1 });
	}, 30_000);
});

describe("an earlier round", () => {
	it("lists a note on a box the round before had under On round 1", async () => {
		const first = review("n-round", FLOW);
		const round2 = FLOW.split("\n").slice(0, 3).join("\n");

		const thread: Array<Entry> = [
			{
				author: "human",
				by: ADA,
				at,
				reply: {
					outcome: "changes_requested",
					version: 1,
					notes: [{ on: { block: 1, region: "alert" }, text: "Who gets paged?" }],
				},
			},
			{
				author: "agent",
				at,
				replaced: { kind: "review", version: 1, prompt: first.prompt },
			},
		];

		show({
			...first,
			version: 2,
			thread,
			prompt: {
				...first.prompt,
				content: [{ type: "diagram", syntax: "mermaid", source: round2 }],
			},
		});

		const heading = await screen.findByRole("heading", { name: "On round 1" }, PARSED);
		expect(heading).toBeVisible();
		expect(await screen.findByText("on the box Alert on-call", {}, PARSED)).toBeVisible();
		expect(screen.getByText("Who gets paged?")).toBeVisible();
	}, 30_000);
});

describe("a phone", () => {
	beforeEach(() => {
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: query.includes("coarse"),
			media: query,
			addEventListener: () => {},
			removeEventListener: () => {},
		}));
	});

	it("writes a note in the card from the toolbar, and opens the comments' sheet from its pin", async () => {
		const ask = review("n-phone", FLOW);
		await opened(ask);
		fireEvent.click(await boxOf("Alert on-call"));
		await commentFrom("Box tools");
		await write("Page someone.");

		fireEvent.click(
			within(await boxOf("Alert on-call")).getByRole("button", { name: "Comment 1" }),
		);
		const sheet = await screen.findByRole("dialog", { name: "Comments" }, PARSED);
		expect(within(sheet).getByText("Page someone.")).toBeVisible();
	}, 30_000);
});

/** An update showing the diagram, Ada's, waiting on her. */
const update = (id: string): UpdateAsk => ({
	id,
	kind: "update",
	version: 1,
	status: "awaiting_human",
	waiting: true,
	project: "billing-api",
	owner: ADA.id,
	...stamped(ADA.id),
	client: "claude-code 2.0.31",
	thread: [],
	createdAt: at,
	updatedAt: at,
	prompt: {
		title: "Webhook retries are live",
		body: "Retries run through the queue now.",
		content: [{ type: "diagram", syntax: "mermaid", source: FLOW, caption: "Where a retry goes" }],
	},
});

const showUpdate = (ask: UpdateAsk) =>
	render(
		<Host reader={{ space: "acme", actor: ADA, credential: "person" }}>
			<AskDetail ask={ask} />
		</Host>,
	);

describe("an update's diagram", () => {
	beforeEach(() => {
		vi.spyOn(mermaid, "render").mockResolvedValue({
			svg: '<svg xmlns="http://www.w3.org/2000/svg"><g id="flowchart-retrier-0" class="node"><text style="font-size: 15px">retrier</text></g></svg>',
			diagramType: "flowchart",
		});
	});

	it("takes notes on its nodes and on its source's lines", async () => {
		const user = userEvent.setup();
		const ask = update("n-update");
		showUpdate(ask);

		const drawn = await screen.findByRole("img", { name: "Where a retry goes" }, PARSED);
		await waitFor(() => expect(drawn.shadowRoot?.querySelector("svg")).toBeTruthy(), PARSED);

		const retrier = [...(drawn.shadowRoot?.querySelectorAll("text") ?? [])].find(
			(text) => text.textContent === "retrier",
		);

		if (retrier === undefined) {
			throw new Error("No node named retrier was drawn.");
		}

		await user.click(retrier);
		await user.keyboard("On the retrier.");
		await user.click(screen.getByRole("button", { name: "Comment" }));
		await waitFor(() => expect(drafted(ask)).toHaveLength(1));
		expect(drafted(ask)[0]?.on).toEqual({ block: 1, region: "retrier" });

		// Its source's lines take notes in diagram mode, as a review's do: its figure has Edit, not Source.
		expect(screen.getAllByRole("button", { name: /^Edit/ }).length).toBeGreaterThan(0);
		expect(screen.queryByRole("button", { name: "Source" })).toBeNull();
	}, 30_000);
});

describe("a draft carried to a new version", () => {
	it("keeps a note on lines only the working source has, counting them there", () => {
		const shown = {
			kind: "review" as const,
			version: 2,
			thread: [],
			prompt: {
				title: "Webhook retries",
				content: [{ type: "diagram" as const, syntax: "mermaid" as const, source: FLOW }],
			},
		};

		const draft = {
			version: 1,
			comment: "",
			notes: [{ key: "d1", on: { block: 1, lines: { start: 6, end: 6 } }, text: "Here." }],
			replies: [],
		};

		const edited = `${FLOW}\n  retrier --> alert\n  alert --> retries`;

		const kept = keptOnVersion(draft, shown, shown.prompt, (block) =>
			block === 1 ? edited : undefined,
		);

		expect(kept.notes).toEqual(draft.notes);
		expect(keptOnVersion(draft, shown, shown.prompt).notes).toEqual([]);
	});
});

/** Where line `line` of `source` starts. */
const lineStart = (source: string, line: number): number =>
	source
		.split("\n")
		.slice(0, line - 1)
		.reduce((at, each) => at + each.length + 1, 0);

/** A drawing edit of the working source, one step of the person's history. */
const edit = (...changes: ReadonlyArray<{ from: number; to: number; insert: string }>) =>
	act(() => {
		expect(working?.edit({ changes, says: "changed the diagram" })).toBe("applied");
	});

/** The note on the arrow retrier → DEAD_LETTERS, from its toolbar. */
const noteOnArrow = async (words: string) => {
	fireEvent.click(
		await within(await canvasOf()).findByRole(
			"group",
			{ name: "retrier to DEAD_LETTERS, after 6 attempts" },
			PARSED,
		),
	);
	await commentFrom("Arrow tools");
	await write(words);
};

/** The note on deliver, row 6 of d2, from its toolbar. */
const noteOnDeliver = async (words: string) => {
	fireEvent.click(
		await screen.findByRole(
			"group",
			{ name: "RETRIES to retrier, deliver, 2s → 64s, row 6" },
			PARSED,
		),
	);
	await commentFrom("Row 6");
	await write(words);
};

describe("a note held on its part as the source changes", () => {
	it("carries an arrow's note to its new lines when a box is added above it, and sends those", async () => {
		const user = userEvent.setup();
		const ask = review("h-above", FLOW);
		await opened(ask);
		await noteOnArrow("Make it eight.");
		expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 3, end: 3 } });

		edit({
			from: lineStart(FLOW, 2),
			to: lineStart(FLOW, 2),
			insert: '  queue["Queue<br>Worker"]\n',
		});

		await waitFor(
			() => expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 4, end: 4 } }),
			PARSED,
		);

		await user.click(screen.getByRole("button", { name: /Request changes/ }));
		await waitFor(() => expect(sent).toHaveLength(1), PARSED);
		expect(sent[0]?.notes).toEqual([
			{ on: { block: 1, lines: { start: 4, end: 4 } }, text: "Make it eight." },
		]);
	}, 30_000);

	it("carries it the same when the change is a peer's, ordered by the room", async () => {
		const ask = review("h-peer", FLOW);
		await opened(ask);
		await noteOnArrow("Make it eight.");

		act(() => {
			working?.admitted("c1", ADA.id);
			working?.attach(() => {});
			working?.receive({
				v: 1,
				t: "edited",
				at: { block: 1, version: 1, rev: (working?.rev() ?? 0) + 1 },
				changes: [
					{ from: lineStart(FLOW, 2), to: lineStart(FLOW, 2), insert: '  queue["Queue"]\n' },
				],
				says: "added box Queue",
				by: "sam",
				client: "c2",
			});
		});

		await waitFor(
			() => expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 4, end: 4 } }),
			PARSED,
		);
		expect(
			await within(list()).findByText("on the arrow retrier → DEAD_LETTERS", {}, PARSED),
		).toBeVisible();
	}, 30_000);

	it("keeps a sequence row's note on its row when a row is added above it", async () => {
		const ask = review("h-row", D2);
		await opened(ask);
		await noteOnDeliver("Does the retrier get the event id?");

		edit({
			from: lineStart(D2, 9),
			to: lineStart(D2, 9),
			insert: "  webhooks->>webhooks: log it\n",
		});

		await waitFor(
			() => expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 12, end: 12 } }),
			PARSED,
		);
		expect(
			await within(list()).findByText("on row 7, RETRIES → retrier", {}, PARSED),
		).toBeVisible();
	}, 30_000);

	it("takes the note back with its row when that edit is undone", async () => {
		const ask = review("h-undo", D2);
		await opened(ask);
		await noteOnDeliver("Does the retrier get the event id?");
		edit({
			from: lineStart(D2, 9),
			to: lineStart(D2, 9),
			insert: "  webhooks->>webhooks: log it\n",
		});
		await waitFor(
			() => expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 12, end: 12 } }),
			PARSED,
		);

		act(() => {
			expect(working?.undo()).toBe("undone");
		});

		await waitFor(
			() => expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 11, end: 11 } }),
			PARSED,
		);
		expect(
			await within(list()).findByText("on row 6, RETRIES → retrier", {}, PARSED),
		).toBeVisible();
	}, 30_000);

	it("lets a note fall to the whole diagram once its arrow is deleted, and says so", async () => {
		const ask = review("h-deleted", FLOW);
		await opened(ask);
		await noteOnArrow("Make it eight.");

		edit({ from: lineStart(FLOW, 3), to: lineStart(FLOW, 4), insert: "" });

		await waitFor(() => expect(drafted(ask)[0]?.on).toEqual({ block: 1 }), PARSED);
		expect(drafted(ask)[0]).toMatchObject({ fell: "lines", text: "Make it eight." });
		expect(
			within(list()).getByText(
				"The lines you commented on changed, so this comment now covers all of part 1.",
			),
		).toBeVisible();
		expect(within(list()).getByText("on the diagram")).toBeVisible();
	}, 30_000);

	it("keeps a sequence row's note on its row as the row is moved, and as Undo moves it back", async () => {
		const ask = review("h-row-moved", D2);
		await opened(ask);
		await noteOnDeliver("Does the retrier get the event id?");

		fireEvent.keyDown(
			screen.getByRole("group", { name: "RETRIES to retrier, deliver, 2s → 64s, row 6" }),
			{ key: "ArrowUp", altKey: true },
		);

		await waitFor(
			() => expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 10, end: 10 } }),
			PARSED,
		);
		expect(sourceNow().split("\n")[9]?.trim()).toBe("RETRIES->>retrier: deliver, 2s → 64s");
		expect(
			await within(list()).findByText("on row 5, RETRIES → retrier", {}, PARSED),
		).toBeVisible();

		act(() => {
			expect(working?.undo()).toBe("undone");
		});

		await waitFor(
			() => expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 11, end: 11 } }),
			PARSED,
		);
		expect(
			await within(list()).findByText("on row 6, RETRIES → retrier", {}, PARSED),
		).toBeVisible();
		expect(drafted(ask)[0]).not.toHaveProperty("fell");
	}, 30_000);

	it("keeps a task's note on its task as the task is moved into another section", async () => {
		const chart = [...GANTT.split("\n"), "  section UI", "  Screens :u1, 2026-12-03, 1d"].join(
			"\n",
		);

		const ask = review("h-task-moved", chart);
		await opened(ask);

		const task = () =>
			screen.findByRole(
				"group",
				{ name: "Server and agent text, 3 to 4 December, 2 days" },
				PARSED,
			);

		const bar = (await task()).querySelector("[data-bar]");

		if (bar === null) {
			throw new Error("No bar for Server and agent text.");
		}

		await userEvent.setup().click(bar);
		await commentFrom("Task");
		await write("Two days is tight.");
		expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 6, end: 6 } });

		fireEvent.keyDown(await task(), { key: "ArrowDown", altKey: true });

		await waitFor(
			() => expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 7, end: 7 } }),
			PARSED,
		);
		expect(
			sourceNow()
				.split("\n")
				.slice(5, 7)
				.map((line) => line.trim()),
		).toEqual(["section UI", "Server and agent text :s2, after s1, 2d"]);
		expect(
			await within(list()).findByText("on the task Server and agent text", {}, PARSED),
		).toBeVisible();
	}, 30_000);

	it("keeps it the same when a peer moved the row", async () => {
		const ask = review("h-peer-moved", D2);
		await opened(ask);
		await noteOnDeliver("Does the retrier get the event id?");

		act(() => {
			working?.admitted("c1", ADA.id);
			working?.attach(() => {});
			working?.receive({
				v: 1,
				t: "edited",
				at: { block: 1, version: 1, rev: (working?.rev() ?? 0) + 1 },
				changes: [
					{
						from: lineStart(D2, 6),
						to: lineStart(D2, 6),
						insert: "  RETRIES->>retrier: deliver, 2s → 64s\n",
					},
					{ from: lineStart(D2, 11), to: lineStart(D2, 12), insert: "" },
				],
				says: "moved row 6 to row 1",
				by: "sam",
				client: "c2",
			});
		});

		await waitFor(
			() => expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 6, end: 6 } }),
			PARSED,
		);
		expect(
			await within(list()).findByText("on row 1, RETRIES → retrier", {}, PARSED),
		).toBeVisible();
	}, 30_000);

	it.each([
		{
			what: "its row is deleted while another says the same",
			id: "h-twin",
			source: `${D2}\n  RETRIES->>retrier: deliver, 2s → 64s`,
			put: [],
		},
		{
			what: "its row is deleted and its words are written into a longer one",
			id: "h-longer",
			source: D2,
			put: ["  RETRIES->>retrier: deliver, 2s → 64s, then give up\n"],
		},
		{
			what: "its row is deleted and two that say the same are written",
			id: "h-two",
			source: D2,
			put: ["  RETRIES->>retrier: deliver, 2s → 64s\n", "  RETRIES->>retrier: deliver, 2s → 64s\n"],
		},
	])(
		"lets a note fall when $what",
		async ({ id, source, put }) => {
			const ask = review(id, source);
			await opened(ask);
			await noteOnDeliver("Does the retrier get the event id?");

			edit(
				...put.map((insert, nth) => ({
					from: lineStart(source, 6 + nth),
					to: lineStart(source, 6 + nth),
					insert,
				})),
				{ from: lineStart(source, 11), to: lineStart(source, 12), insert: "" },
			);

			await waitFor(() => expect(drafted(ask)[0]?.on).toEqual({ block: 1 }), PARSED);
			expect(drafted(ask)[0]).toMatchObject({ fell: "lines" });
		},
		30_000,
	);

	it("finds an arrow's note by its arrow in a working source that moved while the tab was closed", async () => {
		const ask = review("h-loaded", FLOW);

		// Kept when the working source had a positions block above the arrow: it was on line 10 then.
		localStorage.setItem(
			draftKey(ADA.id, ask, "review"),
			JSON.stringify({
				version: 1,
				comment: "",
				notes: [
					{
						key: "d1",
						on: { block: 1, lines: { start: 10, end: 10 } },
						text: "Make it eight.",
						held: {
							counted: "a source this tab never had",
							part: { kind: "arrow", from: "retrier", to: "dead_letters", nth: 0 },
						},
					},
				],
				replies: [],
			}),
		);

		await opened(ask);

		await waitFor(
			() => expect(drafted(ask)[0]?.on).toEqual({ block: 1, lines: { start: 3, end: 3 } }),
			PARSED,
		);
		expect(
			await within(list()).findByText("on the arrow retrier → DEAD_LETTERS", {}, PARSED),
		).toBeVisible();
	}, 30_000);
});
