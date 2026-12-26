import { EditorView } from "@codemirror/view";
import { RegistryProvider } from "@effect/atom-react";
import type {
	Actor,
	Ask,
	AskRef,
	Audience,
	InboxState,
	ReviewAsk,
	UpdateAsk,
} from "@loopbacktools/client";
import {
	act,
	cleanup,
	fireEvent,
	render,
	renderHook,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { Effect, Stream } from "effect";
import mermaid from "mermaid";
import { use, useState } from "react";
import type { Context } from "react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { LANDED, WallsContext } from "../src/context.tsx";
import type { Walled } from "../src/context.tsx";
import { AskDetail } from "../src/detail.tsx";
import { restIn } from "../src/dock.tsx";
import { FoldButton, Inbox, InboxProvider } from "../src/index.ts";
import type { InboxClient } from "../src/index.ts";
import type { Sight } from "../src/sight.ts";
import { fakeRooms } from "./fake-room.ts";
import { Host, noAudience, stamped } from "./host.tsx";

/** The sources Mermaid is asked to draw, in order. */
const drawn: Array<string> = [];

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out.
vi.spyOn(mermaid, "render").mockImplementation(async (_id, source) => {
	drawn.push(source);

	return {
		svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
		diagramType: "flowchart",
	};
});

/** Priya raised the shared review; Ada reads every review here. */
const PRIYA: Actor = { id: "priya", name: "Priya" };
const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

/** Shared with the workspace, and saying nobody it is shared with may decide. */
const SEEING: Audience = { workspace: true, groups: [], canDecide: false };

const at = new Date(Date.now() - 5 * 60_000).toISOString();

const FLOW = [
	"flowchart TD",
	'  stripe["Stripe<br>Outside"] -->|POST| webhooks["webhooks<br>Worker"]',
	'  webhooks -->|on failure| retries["RETRIES<br>Queue"]',
].join("\n");

/** Board 1's review, Ada's own, waiting on her. */
const mine: ReviewAsk = {
	id: "r-flow",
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
};

/** The same review, Priya's, shared with Ada to see and ask back on. */
const shared: ReviewAsk = {
	...mine,
	id: "r-shared",
	owner: PRIYA.id,
	...stamped(PRIYA.id, SEEING, ADA.id),
	raisedBy: PRIYA,
};

/** Hosted's words for a workspace past its plan's limit. */
const LINE = "Your agents can't reach you until Monday, when this week's limit resets.";

/** Long enough for Mermaid to load and say what type the diagram is, which picks the tools. */
const PARSED = { timeout: 15_000 };

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

const show = (ask: Ask, wall: Walled | null = null) =>
	render(
		<Host reader={{ space: "acme", actor: ADA, credential: "person" }}>
			<WallsContext value={() => wall}>
				<AskDetail ask={ask} />
			</WallsContext>
		</Host>,
	);

/** A tool of the rail, once the diagram's type has named the family's tools. */
const tool = (name: string) => screen.findByRole("button", { name }, PARSED);

/** That the editing tools are greyed, each saying why. */
const greyed = async (why: string) => {
	for (const name of ["Add a box", "Connect", "Text", "Group", "Undo", "Redo"]) {
		const button = await tool(name);
		expect(button).toHaveAttribute("aria-disabled", "true");
		expect(button).toHaveAccessibleDescription(why);
	}

	// The view tools stay: what can't be changed can still be looked at.
	for (const name of ["Select", "Zoom in", "Zoom out", "Fit"]) {
		expect(await tool(name)).not.toHaveAttribute("aria-disabled");
	}
};

describe("diagram mode, in each state", () => {
	it("gives the editing tools to the person whose move it is, where they may decide", async () => {
		show(mine);

		for (const name of ["Add a box", "Connect", "Text", "Group"]) {
			const button = await tool(name);
			expect(button).not.toHaveAttribute("aria-disabled");
			expect(button).not.toHaveAccessibleDescription();
		}

		expect(screen.getByRole("button", { name: /^Approve/ })).toBeVisible();
		expect(screen.getByRole("button", { name: /^Request changes/ })).toBeVisible();
	}, 20_000);

	it("greys them for someone who can only ask back, naming the owner, and keeps the dock's box", async () => {
		show(shared);
		await greyed("Only Priya and those they let decide can change it");
		expect(screen.getByPlaceholderText("Ask Priya's agent a question")).toBeVisible();
		expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull();
	}, 20_000);

	it("greys them while it is the agent's move", async () => {
		show({ ...mine, status: "awaiting_agent", waiting: false });
		await greyed("It's the agent's move");
		expect(screen.queryByRole("textbox")).toBeNull();
	}, 20_000);

	it("greys them while the owner's asks are paused, as the dock's pause line says", async () => {
		show(mine, { line: "Paused until 15:00." });
		await greyed("Paused until 15:00.");
		expect(within(screen.getByRole("status")).getByText("Paused until 15:00.")).toBeVisible();
		expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull();
	}, 20_000);

	it("greys them while the workspace is walled, with the wall's line, its dock the wall's", async () => {
		show(mine, { line: LINE, onSubscribe: () => {} });
		await greyed(LINE);
		expect(screen.getByRole("button", { name: "Subscribe" })).toBeVisible();
		expect(screen.queryByRole("textbox")).toBeNull();
	}, 20_000);

	it("greys them once it is closed, with no dock", async () => {
		show({
			...mine,
			status: "closed",
			waiting: false,
			closedAt: at,
			thread: [{ author: "human", by: ADA, at, reply: { outcome: "approved", version: 1 } }],
		});
		await greyed("This thread is closed");
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(screen.getByRole("button", { name: "Archive" })).toBeVisible();
	}, 20_000);
});

/** A space as a client sees it: its asks, held live, with nothing sent anywhere. */
const space = (open: Array<Ask>): InboxClient => {
	const state: InboxState = {
		status: "live",
		open,
		recent: [],
		heard: new Map(),
		paused: new Map(),
	};

	return {
		...noAudience,
		baseUrl: "http://loopback.test",
		whoami: Effect.succeed({ space: "acme", actor: ADA, credential: "person" }),
		snapshot: Effect.die("unused"),
		ask: () => Effect.die("unused"),
		list: () => Effect.die("unused"),
		reply: () => Effect.die("unused"),
		snooze: () => Effect.die("unused"),
		wake: () => Effect.die("unused"),
		archive: () => Effect.die("unused"),
		unarchive: () => Effect.die("unused"),
		file: () => Effect.die("unused"),
		agentSignIn: Effect.die("unused"),
		// A room that never admits the tab, as one out of reach.
		room: fakeRooms().room,
		events: Stream.empty,
		inbox: Stream.make(state).pipe(Stream.concat(Stream.never)),
		update: Stream.make("none" as const).pipe(Stream.concat(Stream.never)),
		recheck: Effect.void,
	};
};

/** The inbox in a host that keeps which ask is open, as an app's routes would. */
function Routed({ first }: { readonly first: AskRef }) {
	const [selected, select] = useState<AskRef | null>(first);

	return (
		<div style={{ height: 800 }}>
			<Inbox
				header={<FoldButton />}
				selected={selected}
				onSelect={select}
				hrefFor={(ask) => `/asks/${ask.id}`}
			/>
		</div>
	);
}

describe("diagram mode's comments", () => {
	it("never folds the list, though Side was chosen on a review", async () => {
		localStorage.setItem("loopback.review.layout", "side");
		render(
			<RegistryProvider>
				<InboxProvider client={space([mine])}>
					<Routed first={{ id: mine.id, owner: mine.owner }} />
				</InboxProvider>
			</RegistryProvider>,
		);
		await screen.findByRole("toolbar", { name: "Diagram tools" }, PARSED);
		expect(screen.getByRole("button", { name: "Collapse the inbox list" })).toBeVisible();
		expect(screen.queryByRole("button", { name: "Expand the inbox list" })).toBeNull();
		// No Side | Inline switch, and no column of comments beside the card.
		expect(screen.queryByRole("button", { name: "Side" })).toBeNull();
		expect(screen.queryByRole("complementary", { name: "Comments" })).toBeNull();
	}, 20_000);
});

/** The same review under another id: a working document of its own, which no other test types in. */
const as = (id: string, source = FLOW): ReviewAsk => ({
	...mine,
	id,
	prompt: { ...mine.prompt, content: [{ type: "diagram", syntax: "mermaid", source }] },
});

/** A type only its source edits (spec §2.5). */
const GIT = ["gitGraph", "  commit", "  branch develop", "  checkout develop", "  commit"].join(
	"\n",
);

/** Board 1 placed, with the agent's comment: Mermaid counts neither in the lines it names. */
const PLACED = [
	"---",
	"positions:",
	"  stripe: [0, 170]",
	"  webhooks: [250, 170]",
	"---",
	"flowchart TD",
	"  %% ledger writes are idempotent on the Stripe event id",
	'  stripe["Stripe<br>Outside"] -->|POST| webhooks["webhooks<br>Worker"]',
	'  webhooks -->|on failure| retries["RETRIES<br>Queue"]',
].join("\n");

const STORED = "loopback.diagram.source";

/** The source panel's content, once it is open, and its editor. */
const sourceEditor = async () => {
	const content = await screen.findByRole("textbox", { name: "Mermaid source" }, PARSED);
	const view = EditorView.findFromDOM(content);

	if (view === null) {
		throw new Error("No editor on the source's content.");
	}

	return { content, view };
};

/** Storage that refuses, as a private window's or a blocked site's can. */
const refused = () => {
	throw new Error("The storage is off.");
};

/** S pressed with nothing focused, as a tool key is. */
const pressS = () => fireEvent.keyDown(document.body, { key: "s" });

/** Typed into the source as the browser's input gives it. */
const typeInto = (view: EditorView, at: number, text: string) =>
	act(() => {
		view.dispatch({ changes: { from: at, insert: text }, userEvent: "input.type" });
	});

describe("the source panel in diagram mode", () => {
	it("is open at first for a type only its source edits", async () => {
		show(as("r-git", GIT));
		const { view } = await sourceEditor();
		expect(view.state.doc.toString()).toBe(GIT);
		expect(screen.getByRole("button", { name: "Source" })).toHaveAttribute("aria-pressed", "true");
	}, 20_000);

	it("is open at first for a diagram that doesn't parse, its error under it", async () => {
		show(as("r-broken", "flowchart TD\n  stripe -->|POST|"));
		await sourceEditor();
		expect(await screen.findByText(/Parse error on line 2/, {}, PARSED)).toBeVisible();
	}, 20_000);

	it("is one press of S away for a type with its own editor, and keeps the choice", async () => {
		const first = show(as("r-choice"));
		await tool("Add a box");
		expect(screen.queryByRole("textbox", { name: "Mermaid source" })).toBeNull();
		expect(screen.getByRole("button", { name: "Source" })).toHaveAttribute("aria-pressed", "false");

		pressS();
		await sourceEditor();
		expect(localStorage.getItem(STORED)).toBe("open");

		// S typed into the source is a letter of it, not the key that closes it.
		const { content } = await sourceEditor();
		fireEvent.keyDown(content, { key: "s" });
		expect(screen.getByRole("textbox", { name: "Mermaid source" })).toBeVisible();

		first.unmount();
		show(as("r-choice"));
		await sourceEditor();
		fireEvent.click(screen.getByRole("button", { name: "Close the source" }));
		expect(screen.queryByRole("textbox", { name: "Mermaid source" })).toBeNull();
		expect(localStorage.getItem(STORED)).toBe("closed");
	}, 30_000);

	it("opens on S where the dock has the focus because what had it went, and not from its buttons", async () => {
		show(as("r-resting"));
		await tool("Add a box");
		const dock = document.querySelector(".surface-dock");

		if (dock === null) {
			throw new Error("No dock.");
		}

		const approve = screen.getByRole("button", { name: /^Approve/ });
		act(() => restIn(dock));
		expect(dock).toHaveFocus();
		fireEvent.keyDown(approve, { key: "s" });
		expect(screen.queryByRole("textbox", { name: "Mermaid source" })).toBeNull();

		fireEvent.keyDown(dock, { key: "s" });
		await sourceEditor();

		// Left again, it is a dock like any other.
		act(() => approve.focus());
		expect(dock).not.toHaveAttribute(LANDED);
		expect(dock).not.toHaveAttribute("tabindex");
	}, 30_000);

	it("opens and closes on S where storage refuses every read and write", async () => {
		const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(refused);
		const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(refused);

		try {
			show(as("r-no-storage"));
			await tool("Add a box");
			expect(screen.queryByRole("textbox", { name: "Mermaid source" })).toBeNull();
			pressS();
			await sourceEditor();
			pressS();
			expect(screen.queryByRole("textbox", { name: "Mermaid source" })).toBeNull();
		} finally {
			getItem.mockRestore();
			setItem.mockRestore();
		}
	}, 30_000);

	it("marks the line typing left unparsable, fades the drawing and holds its tools", async () => {
		show(as("r-break", PLACED));
		await tool("Add a box");
		pressS();
		const { content, view } = await sourceEditor();

		// Line 8 loses the box its arrow goes to.
		const line = view.state.doc.line(8);
		const cut = line.text.indexOf(' webhooks["');
		act(() => {
			view.dispatch({
				changes: { from: line.from + cut, to: line.to },
				userEvent: "delete.backward",
			});
		});

		// Mermaid counts from the diagram's own first line; the panel says the source's.
		expect(await screen.findByText(/Parse error on line 8/, {}, PARSED)).toBeVisible();

		const marked = [...content.querySelectorAll(".cm-line")].find((each) =>
			each.textContent?.includes("-->|POST|"),
		);

		expect(marked).toHaveClass("cm-error");

		for (const name of ["Add a box", "Connect", "Text", "Group"]) {
			const button = screen.getByRole("button", { name });
			expect(button).toHaveAttribute("aria-disabled", "true");
			expect(button).toHaveAccessibleDescription("Fix the source to edit the drawing");
		}

		// Undo is how the source is mended: it stays.
		expect(screen.getByRole("button", { name: "Undo" })).not.toHaveAttribute("aria-disabled");
		expect(screen.getByRole("application", { name: "A diagram" }).parentElement).toHaveClass(
			"opacity-50",
		);
	}, 30_000);

	it("draws what is typed 300 ms after the last key, and nothing typed before it", async () => {
		show(as("r-settle"));
		await tool("Add a box");
		pressS();
		const { view } = await sourceEditor();
		const canvas = await screen.findByRole("application", { name: "A diagram" }, PARSED);
		await within(canvas).findByRole("group", { name: "RETRIES, Queue, 1 arrow in" }, PARSED);

		const first = `${FLOW}\n  oncall[Alert on-call]`;
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

		try {
			typeInto(view, FLOW.length, "\n  oncall[Alert on-call]");
			await act(() => vi.advanceTimersByTimeAsync(200));
			typeInto(view, first.length, "\n  retries --> oncall");
			await act(() => vi.advanceTimersByTimeAsync(299));
			expect(within(canvas).queryByRole("group", { name: /^Alert on-call/ })).toBeNull();
			await act(() => vi.advanceTimersByTimeAsync(1));

			// Mermaid reads it, and ELK lays it out, answering on a timer of its own.
			const box = () => within(canvas).queryByRole("group", { name: /^Alert on-call/ });

			for (let step = 0; step < 300 && box() === null; step += 1) {
				await act(() => vi.advanceTimersByTimeAsync(50));
			}
		} finally {
			vi.useRealTimers();
		}

		// The box comes with its arrow: the source with the box alone was never drawn.
		await within(canvas).findByRole("group", { name: /^Alert on-call/ }, PARSED);
		expect(within(canvas).getByRole("group", { name: /^RETRIES to Alert on-call/ })).toBeVisible();
	}, 30_000);

	it("is read only, with no caret, for someone who can only ask back", async () => {
		show({ ...shared, id: "r-shared-source" });
		await tool("Add a box");
		pressS();
		const { content } = await sourceEditor();
		expect(content).toHaveAttribute("contenteditable", "false");
	}, 20_000);

	it("is read only on the agent's move", async () => {
		show({ ...as("r-agents-source"), status: "awaiting_agent", waiting: false });
		await tool("Add a box");
		pressS();
		const { content } = await sourceEditor();
		expect(content).toHaveAttribute("contenteditable", "false");
	}, 20_000);
});

/** A window whose size the test sets, and what turns it to another. */
const turning = (first: { readonly wide: boolean; readonly height: number }) => {
	const windowed = { ...first };
	const changed = new Set<(event: Event) => void>();
	vi.stubGlobal("matchMedia", (query: string) => ({
		get matches() {
			return windowed.wide;
		},
		media: query,
		addEventListener: (_type: string, heard: (event: Event) => void) => changed.add(heard),
		removeEventListener: (_type: string, heard: (event: Event) => void) => changed.delete(heard),
	}));
	vi.stubGlobal(
		"ResizeObserver",
		class {
			readonly #heard: () => void;

			constructor(heard: (entries: ReadonlyArray<never>) => void) {
				this.#heard = () => heard([]);
			}

			observe() {
				changed.add(this.#heard);
			}

			unobserve() {}

			disconnect() {
				changed.delete(this.#heard);
			}
		},
	);

	const high = vi
		.spyOn(Element.prototype, "clientHeight", "get")
		.mockImplementation(() => windowed.height);

	onTestFinished(() => high.mockRestore());

	/** The window's size, from now on: all that measures it is told. */
	return (to: typeof windowed) =>
		act(async () => {
			Object.assign(windowed, to);
			// Who hears it may take itself out and put itself in anew.
			const now = [...changed];

			for (const heard of now) {
				heard(new Event("change"));
			}
		});
};

/** The ask on its stage, in a page that scrolls. */
const staged = (id: string, source?: string) =>
	render(
		<Host reader={{ space: "acme", actor: ADA, credential: "person" }}>
			<div style={{ overflowY: "auto" }}>
				<AskDetail ask={as(id, source)} />
			</div>
		</Host>,
	);

const LOW = { wide: false, height: 120 };
const HIGH = { wide: false, height: 0 };
/** The dock's field, whether it is shown or not. */

const field = () => screen.getByRole("textbox", { name: "Comment on the review", hidden: true });

const closeSource = () =>
	act(async () => fireEvent.click(screen.getByRole("button", { name: "Close the source" })));

describe("the source panel as the window changes", () => {
	it("stays the same editor, with the focus, the caret and what was typed", async () => {
		const turn = turning({ wide: false, height: 0 });

		// The rule's own context, which the hook that tells it reads: the setup stands in for the others'.
		const { SightContext } = await vi.importActual<{ readonly SightContext: Context<Sight> }>(
			"../src/sight.ts",
		);

		const { result: sight } = renderHook(() => use(SightContext));
		const laidOut = vi.spyOn(sight.current, "onLaidOut");

		onTestFinished(() => laidOut.mockRestore());

		staged("r-turned-source");
		await tool("Add a box");
		pressS();
		const { content, view } = await sourceEditor();
		const panel = () => content.closest("section");
		view.focus();
		view.dispatch({
			changes: { from: view.state.doc.length, insert: "\n  Typed" },
			selection: { anchor: 5 },
			userEvent: "input.type",
		});
		const typed = `${FLOW}\n  Typed`;
		expect(panel()).toHaveClass("surface-sheet");

		for (const [to, look] of [
			// Too low for all of it, as with a phone on its side: the panel comes after the drawing.
			[{ wide: false, height: 120 }, "surface-card"],
			// Higher, and still too low: the drawing is as high as the window, and moves the rest.
			[{ wide: false, height: 140 }, "surface-card"],
			[{ wide: false, height: 0 }, "surface-sheet"],
			[{ wide: true, height: 0 }, "surface-card"],
			[{ wide: true, height: 120 }, "surface-card"],
			[{ wide: false, height: 0 }, "surface-sheet"],
		] as const) {
			laidOut.mockClear();
			await turn(to);
			expect(screen.getByRole("textbox", { name: "Mermaid source" })).toBe(content);
			// Once each time, for what has the focus to be brought into view.
			expect(laidOut).toHaveBeenCalledOnce();
			expect(panel()).toHaveClass(look);
			expect(document.querySelector("[data-stage]") === null).toBe(!to.wide);
			expect(content).toHaveFocus();
			expect(view.state.doc.toString()).toBe(typed);
			expect(view.state.selection.main.head).toBe(5);
		}
	}, 30_000);

	it("has the dock away on a phone while it is open, at every height, and back with its text", async () => {
		const turn = turning(HIGH);
		staged("r-dock-away");
		await tool("Add a box");
		const reply = field();
		fireEvent.change(reply, { target: { value: "Typed here" } });
		expect(reply).toBeVisible();
		pressS();
		await sourceEditor();

		for (const to of [HIGH, LOW, HIGH]) {
			await turn(to);
			expect(field()).not.toBeVisible();
		}

		await closeSource();
		expect(field()).toBe(reply);
		expect(reply).toBeVisible();
		expect(reply).toHaveValue("Typed here");
	}, 30_000);

	it("gives the dock back where it was open from the start in a low window", async () => {
		const turn = turning(LOW);
		staged("r-dock-low", GIT);
		await sourceEditor();
		await turn(LOW);
		expect(field()).not.toBeVisible();
		await closeSource();
		expect(field()).toBeVisible();
		const dock = field().closest(".shrink-0.relative");
		expect(dock).toHaveClass("mt-3");
		await turn(LOW);
		await turn(LOW);
		expect(dock).toHaveClass("mt-3");
	}, 30_000);
});

/** An update that shows a diagram in place. */
const update: UpdateAsk = {
	id: "u-diagram",
	kind: "update",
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
		title: "The retry path, as built",
		content: [{ type: "diagram", syntax: "mermaid", source: FLOW }],
	},
};

describe("a diagram in an update", () => {
	it("has Edit on its figure while it is the person's, as a review's", async () => {
		show(update);
		expect(await screen.findByRole("button", { name: /^Edit/ }, PARSED)).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "Source" })).toBeNull();
	}, 20_000);

	const come = {
		drawing: () => screen.findByRole("img", { name: "A diagram" }, PARSED),
		refusal: () => screen.findByText(/could not be drawn/, {}, PARSED),
	};

	// Each has a source of its own, which no test before it has drawn.
	it.each([
		["Edit", "drawing", "flowchart LR\n  Kept --> Edit"],
		["Source", "drawing", "flowchart LR\n  Kept --> Source"],
		["Edit", "refusal", "flowchart LR\n  Kept -- Edit"],
		["Source", "refusal", "flowchart LR\n  Kept -- Source"],
	] as const)(
		"keeps %s, and the focus on it, as its %s comes",
		async (name, what, source) => {
			if (what === "refusal") {
				vi.mocked(mermaid.render).mockRejectedValueOnce(new Error("Parse error"));
			}

			show({
				...update,
				status: name === "Edit" ? "awaiting_human" : "closed",
				waiting: name === "Edit",
				prompt: { ...update.prompt, content: [{ type: "diagram", syntax: "mermaid", source }] },
			});
			const button = screen.getByRole("button", { name });
			expect(screen.queryByRole("img", { name: "A diagram" })).toBeNull();
			expect(screen.queryByText(/could not be drawn/)).toBeNull();
			button.focus();
			await come[what]();
			expect(screen.getByRole("button", { name })).toBe(button);
			expect(button).toHaveFocus();
		},
		20_000,
	);

	it("has Source on its figure once closed, which opens its source read only", async () => {
		show({ ...update, status: "closed", waiting: false });
		const source = await screen.findByRole("button", { name: "Source" }, PARSED);
		expect(source).toHaveAttribute("aria-pressed", "false");
		fireEvent.click(source);
		const { content, view } = await sourceEditor();
		expect(content).toHaveAttribute("contenteditable", "false");
		expect(view.state.doc.toString()).toBe(FLOW);
		fireEvent.click(screen.getByRole("button", { name: "Close the source" }));
		expect(screen.queryByRole("textbox", { name: "Mermaid source" })).toBeNull();
	}, 20_000);
});

/** The source's line the selection marks, as the panel draws it. */
const marked = () => document.querySelector(".cm-line.cm-statement")?.textContent ?? "";

describe("the canvas in diagram mode", () => {
	it("steps the zoom from the rail, fits at no more than 100%, and goes back to 100%", async () => {
		show(as("r-canvas-zoom"));
		await screen.findByRole("application", { name: "A diagram" }, PARSED);
		const level = screen.getByRole("button", { name: "Zoom to 100%" });
		expect(level).toHaveTextContent("100%");

		fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
		await waitFor(() => expect(level).toHaveTextContent("75%"));
		fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
		fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
		await waitFor(() => expect(level).toHaveTextContent("125%"));

		// jsdom's stage has no size, so it leaves no room to fit to: Fit is 100%, never above.
		fireEvent.click(screen.getByRole("button", { name: "Fit" }));
		await waitFor(() => expect(level).toHaveTextContent("100%"));
		fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
		await waitFor(() => expect(level).toHaveTextContent("75%"));
		fireEvent.click(level);
		await waitFor(() => expect(level).toHaveTextContent("100%"));
	}, 20_000);

	it("selects a box or an arrow, one at a time, and the source panel follows both ways", async () => {
		// jsdom measures no text, which the source panel does to draw its caret and scroll to a line.
		Object.defineProperty(Range.prototype, "getClientRects", {
			configurable: true,
			value: () => [],
		});

		try {
			show(as("r-canvas-select"));
			const canvas = await screen.findByRole("application", { name: "A diagram" }, PARSED);
			pressS();
			const { view } = await sourceEditor();

			const box = await within(canvas).findByRole(
				"group",
				{ name: "webhooks, Worker, 1 arrow out, 1 in" },
				PARSED,
			);

			fireEvent.click(box);
			await waitFor(() => expect(box).toHaveClass("selected"));
			await waitFor(() => expect(marked()).toContain('webhooks["webhooks<br>Worker"]'), PARSED);

			// The arrow takes the selection from the box in the same click.
			const arrow = within(canvas).getByRole("group", { name: "Stripe to webhooks, POST" });
			fireEvent.click(arrow);
			await waitFor(() => expect(arrow).toHaveClass("selected"));
			expect(box).not.toHaveClass("selected");

			// The caret in a statement selects on the canvas what it joins.
			act(() => {
				view.dispatch({
					selection: { anchor: view.state.doc.line(3).from + 4 },
					userEvent: "select.pointer",
				});
			});

			const failed = within(canvas).getByRole("group", {
				name: "webhooks to RETRIES, on failure",
			});

			await waitFor(() => expect(failed).toHaveClass("selected"));
			expect(arrow).not.toHaveClass("selected");
		} finally {
			Reflect.deleteProperty(Range.prototype, "getClientRects");
		}
	}, 20_000);
});
