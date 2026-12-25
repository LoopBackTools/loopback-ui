import { EditorView } from "@codemirror/view";
import { foldNotes, verdictProblem } from "@loopbacktools/client";
import type { Actor, Change, EditIn, ReviewAsk, Whoami } from "@loopbacktools/client";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { useEffect } from "react";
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

/** Sam's edit: line 3's arrow relabelled. */
const SAMS: Change = {
	from: FLOW.indexOf("on failure"),
	to: FLOW.indexOf("on failure") + "on failure".length,
	insert: "after a failure",
};

/** The box the person adds, as a line typed at the end. */
const ADDED = "\n  retries --> alert[Alert on-call]";

/** Board 1 with both edits: Sam's, then the person's. */
const BOTH = `${FLOW.replace("on failure", "after a failure")}${ADDED}`;

/** Board 1 with every box placed and nothing else changed: laid out only. */
const PLACED = `---\npositions:\n  stripe: [0, 170]\n---\n${FLOW}`;

/** A review of board 1, Ada's, waiting on her, under an id of its own: its own working document. */
const review = (id: string, parts: Partial<ReviewAsk> = {}): ReviewAsk => ({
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
		content: [{ type: "diagram", syntax: "mermaid", source: FLOW }],
	},
	...parts,
});

/** Long enough for Mermaid to load and say what type the diagram is. */
const PARSED = { timeout: 15_000 };

const STORED = "loopback.diagram.source";

/** Every reply the inbox sent, as its body. */
let sent: Array<unknown> = [];

beforeEach(() => {
	sent = [];
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		if (new URL(url).pathname.endsWith("/reply")) {
			sent.push(JSON.parse(String(init?.body)));

			return Response.json({ ...review("answered"), status: "awaiting_agent" });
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

/** The working document diagram mode types in: the one the tab holds for the ask's diagram. */
const workingOf = async (ask: ReviewAsk): Promise<WorkingDocument> => {
	const { result } = renderHook(() => useWorkings(ask), { wrapper: readBy(READING) });
	await waitFor(() => expect(result.current.get(1)).toBeDefined(), PARSED);
	const working = result.current.get(1);

	if (working === undefined) {
		throw new Error("No working document for the diagram.");
	}

	return working;
};

/**
 * The room the tab is admitted to, as the room client admits it: what the tab sends is kept, and
 * ordered only when the test says, and Sam's edits come in as the room orders them.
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
					at: { block: 1, version: 1, rev: working.rev() + 1 },
					changes: [change],
					says: "relabelled an arrow",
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

/** Sam's edit and the person's, each ordered by the room: two edits, everyone's. */
const bothEdits = async (working: WorkingDocument) => {
	const room = roomFor(working);
	room.sam(SAMS);
	typeAt(working, working.source().length, ADDED);
	await waitFor(() => expect(room.frames).toHaveLength(1), PARSED);
	room.confirm();
	expect(working.source()).toBe(BOTH);

	return room;
};

/** Lets `ms` pass, as the person would wait. */
const pause = (ms: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, ms);
	});

/** One of the dock's moves, by its words: a move on its way says so before them. */
const move = (name: string) => screen.getByRole("button", { name: new RegExp(name) });

/** The dock's moves in the order they are drawn, without the keys drawn on the main one. */
const moves = () =>
	screen
		.getAllByRole("button")
		.map((button) => button.textContent.replaceAll(/Ctrl|[⌘↵]/g, ""))
		.filter((words) => /^(?:Approve|Request changes|Ask back|Dismiss)$/.test(words));

/** Diagram mode's drawing tools, once Mermaid has said the diagram's type. */
const drawn = () => screen.findByRole("button", { name: "Add a box" }, PARSED);

/** The source panel's editor, once it is open. */
const sourceEditor = async () => {
	const content = await screen.findByRole("textbox", { name: "Mermaid source" }, PARSED);
	const view = EditorView.findFromDOM(content);

	if (view === null) {
		throw new Error("No editor on the source's content.");
	}

	return { content, view };
};

/** A screen too narrow for the list and an ask side by side, as a phone's is. */
const onAPhone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

describe("a verdict on an edited diagram", () => {
	it.each([
		["Approve", "approved"],
		["Request changes", "changes_requested"],
		["Ask back", "follow_up"],
	] as const)(
		"sends %s with the diagram as everyone left it, typed in the source and heard from the room",
		async (name, outcome) => {
			const user = userEvent.setup();
			localStorage.setItem(STORED, "open");
			const ask = review(`r-${outcome}`);
			show(ask);
			const working = await workingOf(ask);
			const room = roomFor(working);
			room.sam(SAMS);

			// The person types the box in the source panel, as a person does.
			const { view } = await sourceEditor();
			act(() => {
				view.dispatch({
					changes: { from: view.state.doc.length, insert: ADDED },
					userEvent: "input.type",
				});
			});

			await waitFor(() => expect(room.frames).toHaveLength(1), PARSED);
			room.confirm();
			await user.click(move(name));
			await waitFor(() => expect(sent).toHaveLength(1));

			expect(sent[0]).toEqual({
				outcome,
				version: 1,
				diagrams: [{ block: 1, source: BOTH }],
			});
		},
		30_000,
	);

	it("waits for the room to order the person's edit, then sends the source at that rev", async () => {
		const user = userEvent.setup();
		const ask = review("r-settles");
		show(ask);
		await drawn();
		const working = await workingOf(ask);
		const room = roomFor(working);
		typeAt(working, FLOW.length, ADDED);
		await waitFor(() => expect(room.frames).toHaveLength(1), PARSED);

		await user.click(move("Request changes"));
		await pause(300);
		expect(sent).toEqual([]);
		expect(move("Request changes")).toHaveAttribute("aria-busy", "true");

		room.confirm();
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(working.rev()).toBe(1);
		expect(sent[0]).toEqual({
			outcome: "changes_requested",
			version: 1,
			diagrams: [{ block: 1, source: `${FLOW}${ADDED}` }],
		});
	}, 30_000);

	it("sends the source the tab shows once 2 seconds pass with the room out of reach", async () => {
		const user = userEvent.setup();
		const ask = review("r-unreached");
		show(ask);
		await drawn();
		const working = await workingOf(ask);
		typeAt(working, FLOW.length, ADDED);
		await user.click(move("Request changes"));
		await pause(1000);
		expect(sent).toEqual([]);

		await waitFor(() => expect(sent).toHaveLength(1), { timeout: 3000 });
		expect(sent[0]).toEqual({
			outcome: "changes_requested",
			version: 1,
			diagrams: [{ block: 1, source: `${FLOW}${ADDED}` }],
		});
	}, 30_000);

	it("dismisses without the draft, and leaves the working source as it is", async () => {
		const user = userEvent.setup();
		const ask = review("r-dismiss");
		show(ask);
		await drawn();
		const working = await workingOf(ask);
		await bothEdits(working);
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Later");

		await user.click(move("Dismiss"));
		await waitFor(() => expect(sent).toEqual([{ outcome: "dismissed" }]));
		expect(screen.getByRole("textbox", { name: "Comment on the review" })).toHaveValue("");
		expect(working.source()).toBe(BOTH);
		expect(working.changed()).toBe(true);
	}, 30_000);

	it("sends no edits from someone who can only ask back, though the room holds some", async () => {
		const user = userEvent.setup();
		const priya: Actor = { id: "priya", name: "Priya" };

		const ask = review("r-sharee", {
			owner: priya.id,
			...stamped(priya.id, { workspace: true, groups: [], canDecide: false }, ADA.id),
			raisedBy: priya,
		});

		show(ask);
		await drawn();
		roomFor(await workingOf(ask)).sam(SAMS);
		expect(screen.queryByText("1 edit")).toBeNull();

		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Why?");
		await user.click(move("Ask back"));
		await waitFor(() => expect(sent).toEqual([{ outcome: "follow_up", question: "Why?" }]));
	}, 30_000);

	it("refuses a request for changes of boxes only moved, in the contract's words", async () => {
		const user = userEvent.setup();
		const ask = review("r-moved");
		show(ask);
		await drawn();
		const working = await workingOf(ask);
		const room = roomFor(working);
		typeAt(working, 0, PLACED.slice(0, PLACED.length - FLOW.length));
		await waitFor(() => expect(room.frames).toHaveLength(1), PARSED);
		room.confirm();
		expect(working.source()).toBe(PLACED);

		// Moves aren't edits: Approve stays the main move.
		await waitFor(() => expect(move("Approve")).toHaveAttribute("data-tone", "primary"));
		await user.click(move("Request changes"));

		const words = verdictProblem(ask, ask.thread, {
			outcome: "changes_requested",
			version: 1,
			diagrams: [{ block: 1, source: PLACED }],
		});

		expect(words).toBe(
			"Say what to change: a comment, a note, a reply on a note, or an edit to a diagram.",
		);
		expect(await screen.findByRole("alert")).toHaveTextContent(words ?? "");
		expect(sent).toEqual([]);

		// An approval carries them.
		await user.click(move("Approve"));
		await waitFor(() =>
			expect(sent).toEqual([
				{ outcome: "approved", version: 1, diagrams: [{ block: 1, source: PLACED }] },
			]),
		);
	}, 30_000);
});

/**
 * An edit heard the moment the diagram's working document is made, before the dock has listened to
 * it: as a room frame can land, from a part drawn before the dock.
 */
function EditsAtOnce({ ask }: { readonly ask: ReviewAsk }) {
	const working = useWorkings(ask).get(1);

	useEffect(() => {
		if (working !== undefined && !working.changed()) {
			working.edit({
				changes: [{ from: FLOW.length, to: FLOW.length, insert: ADDED }],
				says: "added a box",
			});
		}
	}, [working]);

	return null;
}

describe("the dock with edits", () => {
	it("counts an edit heard as the diagram's working document is made", async () => {
		const ask = review("r-at-once");

		render(
			<Host reader={READING}>
				<EditsAtOnce ask={ask} />
				<AskDetail ask={ask} />
			</Host>,
		);

		expect(await screen.findByText("1 edit", {}, PARSED)).toBeVisible();
	}, 30_000);

	it("counts everyone's edits, plain with a pencil, and makes Request changes the main move", async () => {
		const user = userEvent.setup();
		const ask = review("r-dock");
		show(ask);
		await drawn();
		const before = moves();
		expect(move("Approve")).toHaveAttribute("data-tone", "primary");

		await bothEdits(await workingOf(ask));

		const count = await screen.findByText("2 edits");
		expect(count.closest("[data-edits]")?.querySelector("svg")).not.toBeNull();
		expect(count.closest("[data-edits]")?.outerHTML).not.toMatch(/waiting|f6821f/);

		const changes = move("Request changes");
		expect(changes).toHaveAttribute("data-tone", "primary");
		expect(changes).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
		expect(move("Approve")).toHaveAttribute("data-tone", "secondary");
		expect(move("Approve")).not.toHaveAttribute("aria-keyshortcuts");
		// Where each move is hasn't changed: Approve still beside it.
		expect(moves()).toEqual(before);

		await user.click(document.body);
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await waitFor(() =>
			expect(sent).toEqual([
				{ outcome: "changes_requested", version: 1, diagrams: [{ block: 1, source: BOTH }] },
			]),
		);
	}, 30_000);

	it("says the edits with the comments drafted beside them", () => {
		const tree = foldNotes([]);

		// What is said: a short dock's numbers alone ("✎ 2, 1") are drawn, not said.
		const aside = (count: number, edits: number) => {
			const { container } = render(
				<>
					{
						dockAside({ mode: "inline", tree, comments: 0, onComments: () => {}, count, edits })
							.aside
					}
				</>,
			);

			for (const drawn of container.querySelectorAll('[aria-hidden="true"]')) {
				drawn.remove();
			}

			return container.textContent;
		};

		expect(aside(1, 2)).toBe("2 edits, 1 comment");
		expect(aside(0, 2)).toBe("2 edits");
		expect(aside(2, 1)).toBe("1 edit, 2 comments");
		expect(aside(1, 0)).toBe("1 comment");
	});

	it("on a phone, puts Request changes and Approve first, Ask back and Dismiss under them, with no keycaps", async () => {
		onAPhone();
		const ask = review("r-phone");
		show(ask);
		await screen.findByRole("button", { name: "Add a box" }, PARSED);
		expect(moves()).toEqual(["Approve", "Request changes", "Ask back", "Dismiss"]);

		await bothEdits(await workingOf(ask));

		await waitFor(() =>
			expect(moves()).toEqual(["Request changes", "Approve", "Ask back", "Dismiss"]),
		);
		expect(move("Request changes")).toHaveAttribute("data-tone", "primary");
		expect(screen.queryByText("⌘")).toBeNull();
		expect(screen.getByText("2 edits")).toBeVisible();
	}, 30_000);
});

describe("after the reply", () => {
	const asked = review("r-asked", {
		status: "awaiting_agent",
		waiting: false,
		thread: [
			{
				author: "human",
				by: ADA,
				at,
				reply: {
					outcome: "changes_requested",
					version: 1,
					diagrams: [{ block: 1, source: BOTH }],
				},
			},
		],
	});

	it("says what went with the request for changes, folding open to the diff", async () => {
		const user = userEvent.setup();
		show(asked);
		await drawn();
		expect(screen.getByText(/You asked for changes/)).toBeVisible();

		const edits = screen.getByRole("button", { name: "2 edits" });
		expect(edits).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByText("retries --> alert[Alert on-call]", { exact: false })).toBeNull();

		await user.click(edits);
		expect(edits).toHaveAttribute("aria-expanded", "true");
		expect(screen.getByText("retries --> alert[Alert on-call]", { exact: false })).toBeVisible();
		expect(
			screen.getByText('webhooks -->|after a failure| retries["RETRIES<br>Queue"]', {
				exact: false,
			}),
		).toBeVisible();
	}, 30_000);

	it("shows the source the reply carried while it is the agent's move, read only", async () => {
		localStorage.setItem(STORED, "open");
		show(asked);
		const { content, view } = await sourceEditor();
		expect(view.state.doc.toString()).toBe(BOTH);
		expect(content).toHaveAttribute("contenteditable", "false");
	}, 30_000);

	it("says the next round replaced edits no verdict carried", async () => {
		const first = review("r-round");
		const working = await workingOf(first);
		typeAt(working, FLOW.length, ADDED);

		show({
			...first,
			version: 2,
			prompt: {
				...first.prompt,
				content: [{ type: "diagram", syntax: "mermaid", source: `${FLOW}\n  retries --> dlq` }],
			},
			thread: [
				{
					author: "agent",
					at,
					message: "Round 2.",
					replaced: { kind: "review", version: 1, prompt: first.prompt },
				},
			],
		});

		const notice = await screen.findByText(
			"Edits to diagram 1 were on round 1. Round 2 replaces them.",
			{},
			PARSED,
		);

		expect(notice.closest("[role=status]")).not.toBeNull();
	}, 30_000);

	it("says nothing of edits a verdict carried when the next round comes", async () => {
		const first = review("r-carried");
		const working = await workingOf(first);
		typeAt(working, FLOW.length, ADDED);
		await waitFor(() => expect(working.sendable()).toBe(`${FLOW}${ADDED}`));

		show({
			...first,
			version: 2,
			prompt: {
				...first.prompt,
				content: [{ type: "diagram", syntax: "mermaid", source: `${FLOW}${ADDED}` }],
			},
			thread: [
				{
					author: "human",
					by: ADA,
					at,
					reply: {
						outcome: "changes_requested",
						version: 1,
						diagrams: [{ block: 1, source: `${FLOW}${ADDED}` }],
					},
				},
				{
					author: "agent",
					at,
					replaced: { kind: "review", version: 1, prompt: first.prompt },
				},
			],
		});

		await drawn();
		expect(screen.queryByText(/were on round 1/)).toBeNull();
	}, 30_000);
});
