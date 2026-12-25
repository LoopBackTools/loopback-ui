import { bytesOf, foldNotes, MAX_ASK_BYTES } from "@loopbacktools/client";
import type {
	Actor,
	Change,
	EditIn,
	EditedDiagram,
	ReviewAsk,
	Whoami,
} from "@loopbacktools/client";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { useWorkings } from "../src/diagram/working.ts";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { dockAside } from "../src/review/commenting.tsx";
import { Host, readBy, stamped } from "./host.tsx";

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out.
vi.spyOn(mermaid, "render").mockImplementation(async () => ({
	svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
	diagramType: "flowchart",
}));

const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

/** Who reads every ask here. */
const READING: Whoami = { space: "acme", actor: ADA, credential: "person" };

const at = new Date(Date.now() - 5 * 60_000).toISOString();

const FLOW = [
	"flowchart TD",
	'  stripe["Stripe<br>Outside"] -->|POST| webhooks["webhooks<br>Worker"]',
	'  webhooks -->|on failure| retries["RETRIES<br>Queue"]',
].join("\n");

const QUEUE = [
	"flowchart LR",
	'  retries["RETRIES<br>Queue"] -->|after 6 attempts| dead_letters["Dead letters<br>Queue"]',
].join("\n");

/** The box the person adds, as a line typed at the end. */
const ADDED = "\n  retries --> alert[Alert on-call]";

/** The words the person writes in the dock's box, which go with the reply. */
const WORDS = "Split the retries by tenant.";

/** A diagram's source with a comment of `pad` characters after it: as long as a test needs. */
const padded = (source: string, pad: number, mark = "a") => `${source}\n%% ${mark.repeat(pad)}`;

/**
 * The reply Request changes would send with `diagrams`, and the box's words where given: the largest
 * of the three moves' replies, its outcome the longest.
 */
const changesOf = (diagrams: ReadonlyArray<EditedDiagram>, comment?: string) =>
	comment === undefined
		? { outcome: "changes_requested", version: 1, diagrams }
		: { outcome: "changes_requested", version: 1, comment, diagrams };

/**
 * The comment that makes board 1, with the person's box added and the box's words, a reply of
 * `bytes` as Request changes would send it.
 */
const padFor = (bytes: number, comment?: string) =>
	bytes - bytesOf(changesOf([{ block: 1, source: `${padded(FLOW, 0)}${ADDED}` }], comment));

/** The box added, and a comment of 30,000 `mark`s under it: an edit near the room's insert cap. */
const noted = (mark: string) => `${ADDED}\n%% ${mark.repeat(30_000)}`;

/** The warning, for a reply of `kib` KiB; with the person's comment part of it, it offers both ways. */
const warningOf = (kib: number, commented = false) =>
	`With the edited diagrams this reply is ${kib} KiB, and a reply holds at most 256 KiB. ${commented ? "Shorten your comment or undo some edits" : "Undo some edits"} to send it.`;

/** A review of `content`, Ada's, waiting on her, under an id of its own: its own working documents. */
const review = (id: string, ...sources: ReadonlyArray<string>): ReviewAsk => ({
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
		content: sources.map((source) => ({ type: "diagram", syntax: "mermaid", source })),
	},
});

/** Long enough for Mermaid to load and say what type each diagram is. */
const PARSED = { timeout: 15_000 };

/** Every reply the inbox sent, as its body. */
let sent: Array<unknown> = [];

beforeEach(() => {
	sent = [];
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
	vi.unstubAllGlobals();
});

const show = (ask: ReviewAsk) =>
	render(
		<Host reader={READING}>
			<AskDetail ask={ask} />
		</Host>,
	);

/** The working document the tab holds for the ask's diagram `block`. */
const workingOf = async (ask: ReviewAsk, block = 1): Promise<WorkingDocument> => {
	const { result } = renderHook(() => useWorkings(ask), { wrapper: readBy(READING) });
	await waitFor(() => expect(result.current.get(block)).toBeDefined(), PARSED);
	const working = result.current.get(block);

	if (working === undefined) {
		throw new Error(`No working document for diagram ${block}.`);
	}

	return working;
};

/**
 * The room the tab is admitted to: what the tab sends is kept, and ordered only when the test says,
 * and Sam's edits come in as the room orders them.
 */
const roomFor = (working: WorkingDocument) => {
	const frames: Array<EditIn> = [];
	working.admitted("c1", ADA.id);
	working.attach((frame) => {
		frames.push(frame);
	});

	return {
		frames,
		/** The room orders the tab's next edit, and the tab hears it back. */
		confirm: () => {
			const frame = frames.shift();

			if (frame === undefined) {
				throw new Error("The tab sent nothing to order.");
			}

			act(() => {
				working.receive({
					v: 1,
					t: "edited",
					at: { ...frame.at, rev: frame.at.rev + 1 },
					changes: frame.changes,
					says: frame.says,
					by: ADA.id,
					client: "c1",
				});
			});
		},
		/** Sam's edit, ordered next. */
		sam: (change: Change) =>
			act(() => {
				working.receive({
					v: 1,
					t: "edited",
					at: { block: working.block, version: 1, rev: working.rev() + 1 },
					changes: [change],
					says: "added a note",
					by: "sam",
					client: "c2",
				});
			}),
	};
};

/** Typing in the source, as the source panel hands it to the working document. */
const typeAt = (working: WorkingDocument, from: number, insert: string) =>
	act(() => {
		working.dispatch(
			working.state().update({ changes: { from, insert }, userEvent: "input.type" }),
		);
	});

/** A drawing edit at the end of the source, as the canvas makes one: applied, within the room's caps. */
const appendTo = (working: WorkingDocument, insert: string) => {
	const end = working.source().length;
	let made: string | undefined;

	act(() => {
		made = working.edit({ changes: [{ from: end, to: end, insert }], says: "added a note" });
	});

	expect(made).toBe("applied");
};

/** The person's box added and the room's answer to it: one edit, theirs. */
const addTheBox = async (working: WorkingDocument) => {
	const room = roomFor(working);
	typeAt(working, working.source().length, ADDED);
	await waitFor(() => expect(room.frames).toHaveLength(1), PARSED);
	room.confirm();

	return room;
};

/** Lets `ms` pass, as the person would wait. */
const pause = (ms: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, ms);
	});

/** One of the dock's moves, by its words: a move on its way says so before them. */
const move = (name: string) => screen.getByRole("button", { name: new RegExp(name) });

const box = () => screen.getByRole("textbox", { name: "Comment on the review" });

/** The three moves that send a reply carrying the diagrams. */
const SENDING = ["Approve", "Request changes", "Ask back"] as const;

describe("the size warning", () => {
	it("warns at 256 KiB and a byte, measured as bytesOf measures the reply, the box's words included", async () => {
		const user = userEvent.setup();
		const source = padded(FLOW, padFor(MAX_ASK_BYTES + 1, WORDS));
		const ask = review("r-over", source);
		// The reply Request changes would send is one byte past it; the approval alone would fit.
		const changes = changesOf([{ block: 1, source: `${source}${ADDED}` }], WORDS);
		expect(new TextEncoder().encode(JSON.stringify(changes)).length).toBe(MAX_ASK_BYTES + 1);
		expect(bytesOf({ ...changes, outcome: "approved" })).toBeLessThanOrEqual(MAX_ASK_BYTES);

		show(ask);
		const working = await workingOf(ask);
		await user.type(box(), WORDS);
		await addTheBox(working);

		// In place of the hint, its KiB rounded up: 262,145 bytes are 257 KiB.
		const warning = await screen.findByText(warningOf(257, true));
		expect(warning).toBeVisible();
		expect(screen.queryByText(/1 edit/)).toBeNull();

		for (const name of SENDING) {
			expect(move(name)).toBeDisabled();
			expect(move(name)).toHaveAccessibleDescription(warningOf(257, true));
		}

		expect(move("Dismiss")).toBeEnabled();
		await user.click(move("Dismiss"));
		await waitFor(() => expect(sent).toEqual([{ outcome: "dismissed" }]));
	}, 30_000);

	it("says nothing at 256 KiB exactly, and Request changes sends the reply", async () => {
		const user = userEvent.setup();
		const source = padded(FLOW, padFor(MAX_ASK_BYTES, WORDS));
		const ask = review("r-at-limit", source);
		const changes = changesOf([{ block: 1, source: `${source}${ADDED}` }], WORDS);
		expect(bytesOf(changes)).toBe(MAX_ASK_BYTES);

		show(ask);
		const working = await workingOf(ask);
		await user.type(box(), WORDS);
		await addTheBox(working);

		expect(await screen.findByText("1 edit", {}, PARSED)).toBeVisible();
		expect(screen.queryByText(/a reply holds at most/)).toBeNull();

		for (const name of SENDING) {
			expect(move(name)).toBeEnabled();
		}

		await user.click(move("Request changes"));
		await waitFor(() => expect(sent).toEqual([changes]));
	}, 30_000);

	it("warns where two diagrams pass it only together", async () => {
		const first = padded(FLOW, 120_000);

		// The second diagram's comment, so the reply with both edited is 307,201 bytes: 301 KiB, rounded
		// up.
		const second = (pad: number) => padded(QUEUE, pad, "b");

		const both = (pad: number) =>
			changesOf([
				{ block: 1, source: `${first}${noted("c")}` },
				{ block: 2, source: `${second(pad)}${noted("d")}` },
			]);

		const pad = 300 * 1024 + 1 - bytesOf(both(0));
		expect(bytesOf(both(pad))).toBe(300 * 1024 + 1);
		// The agent's opening holds both as they were, and each edited alone fits a reply.
		expect(bytesOf([first, second(pad)])).toBeLessThan(MAX_ASK_BYTES);
		expect(bytesOf(changesOf(both(pad).diagrams.slice(0, 1)))).toBeLessThan(MAX_ASK_BYTES);
		expect(bytesOf(changesOf(both(pad).diagrams.slice(1)))).toBeLessThan(MAX_ASK_BYTES);

		const ask = review("r-two", first, second(pad));
		show(ask);
		const one = await workingOf(ask, 1);
		const two = await workingOf(ask, 2);

		// A box and a comment: two lines, two edits.
		appendTo(one, noted("c"));
		expect(await screen.findByText("2 edits", {}, PARSED)).toBeVisible();
		expect(screen.queryByText(/a reply holds at most/)).toBeNull();
		expect(move("Request changes")).toBeEnabled();

		appendTo(two, noted("d"));
		expect(await screen.findByText(warningOf(301))).toBeVisible();

		for (const name of SENDING) {
			expect(move(name)).toBeDisabled();
		}

		expect(move("Dismiss")).toBeEnabled();
	}, 30_000);

	it("measures again as a peer's edit arrives, and lifts once it is undone", async () => {
		const user = userEvent.setup();
		const ask = review("r-peer", padded(FLOW, padFor(MAX_ASK_BYTES - 1000)));
		show(ask);
		const working = await workingOf(ask);
		const room = await addTheBox(working);
		expect(await screen.findByText("1 edit", {}, PARSED)).toBeVisible();
		expect(screen.queryByText(/a reply holds at most/)).toBeNull();

		// Sam adds a note of 2,004 bytes: 1,004 past it, 257 KiB.
		const note = `\n%% ${"s".repeat(2000)}`;
		const end = working.source().length;
		expect(move("Request changes")).toHaveAttribute(
			"aria-keyshortcuts",
			"Meta+Enter Control+Enter",
		);
		room.sam({ from: end, to: end, insert: note });
		expect(await screen.findByText(warningOf(257))).toBeVisible();

		for (const name of SENDING) {
			expect(move(name)).toBeDisabled();
		}

		// ⌘↵ presses none of them, and the main move no longer says it does.
		expect(move("Request changes")).not.toHaveAttribute("aria-keyshortcuts");
		await user.click(document.body);
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await pause(300);
		expect(sent).toEqual([]);

		// Sam takes it out again.
		room.sam({ from: end, to: end + note.length, insert: "" });
		await waitFor(() => expect(screen.queryByText(/a reply holds at most/)).toBeNull());
		expect(screen.getByText("1 edit")).toBeVisible();

		for (const name of SENDING) {
			expect(move(name)).toBeEnabled();
		}

		expect(move("Request changes")).toHaveAttribute(
			"aria-keyshortcuts",
			"Meta+Enter Control+Enter",
		);
	}, 30_000);

	it("refuses a reply that grew past it while it settled, in the warning's words, and sends nothing", async () => {
		const user = userEvent.setup();
		const ask = review("r-grew", padded(FLOW, padFor(MAX_ASK_BYTES - 1000)));
		show(ask);
		const working = await workingOf(ask);
		const room = roomFor(working);

		// The person's box, which the room never orders: Send waits its 2 seconds.
		typeAt(working, working.source().length, ADDED);
		expect(await screen.findByText("1 edit", {}, PARSED)).toBeVisible();
		await user.click(move("Request changes"));
		await waitFor(() => expect(move("Request changes")).toHaveAttribute("aria-busy", "true"));

		// While it waits, Sam's note lands first in the room: the reply is now 257 KiB.
		room.sam({
			from: FLOW.indexOf("\n"),
			to: FLOW.indexOf("\n"),
			insert: `\n%% ${"s".repeat(2000)}`,
		});

		await waitFor(() => expect(move("Request changes")).not.toHaveAttribute("aria-busy"), {
			timeout: 4000,
		});

		expect(sent).toEqual([]);
		// Said once, in place of the hint, as it is while it stands.
		expect(screen.getByText(warningOf(257))).toBeVisible();
		expect(screen.queryByRole("alert")).toBeNull();

		for (const name of SENDING) {
			expect(move(name)).toBeDisabled();
		}
	}, 30_000);
});

describe("the dock's aside past the limit", () => {
	const tree = foldNotes([]);

	const asideOf = (mode: "inline" | "phone", comments: number) =>
		render(
			<>
				{
					dockAside({
						mode,
						tree,
						comments,
						onComments: () => {},
						count: 1,
						edits: 2,
						warning: "Too large.",
					}).aside
				}
			</>,
		).container;

	it("says the warning in place of the edits and the comments", () => {
		expect(asideOf("inline", 0).textContent).toBe("Too large.");
	});

	it("keeps a phone's way to the comments after it", () => {
		const aside = asideOf("phone", 2);
		expect(aside.textContent).toBe("Too large.2 comments");
		expect(aside.querySelector("[data-edits]")).toBeNull();
		expect(aside.querySelector("button")).toHaveTextContent("2 comments");
	});
});
