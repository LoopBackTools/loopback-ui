import type { Ask, QuestionAsk, Reply, ReviewAsk } from "@loopbacktools/client";
import { act, fireEvent, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { clientName } from "../src/people.tsx";
import { fakeRooms } from "./fake-room.ts";
import { Host, READER, stamped } from "./host.tsx";

const base = {
	waiting: true,
	thread: [],
	project: "loopback",
	owner: "person-1",
	...stamped("person-1"),
	createdAt: "2026-10-27T10:00:00.000Z",
	updatedAt: "2026-10-27T10:00:00.000Z",
	status: "awaiting_human" as const,
};

const question: QuestionAsk = {
	...base,
	id: "q1",
	kind: "question",
	version: 1,
	prompt: {
		questions: [
			{
				question: "Which region first?",
				options: [{ label: "Europe" }, { label: "US East", description: "Closest to most users" }],
			},
		],
	},
};

const review: ReviewAsk = {
	...base,
	id: "r1",
	kind: "review",
	plan: false,
	version: 2,
	prompt: {
		title: "Landing copy",
		content: [{ type: "markdown", text: "Ask your agent anything." }],
	},
};

let sent: Array<{ url: string; reply: Reply }> = [];

beforeEach(() => {
	sent = [];
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		sent.push({ url, reply: JSON.parse(String(init?.body)) });

		return Response.json({ ...question, status: "closed" });
	});
});

afterEach(() => {
	cleanup();
	// What the person writes is kept in this browser until sent; no test's draft is another's.
	localStorage.clear();
	vi.unstubAllGlobals();
});

const show = (ask: Ask) =>
	render(
		<Host reader={READER}>
			<AskDetail ask={ask} />
		</Host>,
	);

describe("reviewing work", () => {
	it("approves a review naming its version, with the comment", async () => {
		const user = userEvent.setup();
		show(review);
		await user.type(screen.getByRole("textbox"), "Ship it");
		await user.click(screen.getByRole("button", { name: "Approve" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({ outcome: "approved", version: 2, comment: "Ship it" });
	});

	it("asks for changes with the box's text", async () => {
		const user = userEvent.setup();
		show(review);
		await user.type(screen.getByRole("textbox"), "Warmer, please");
		await user.click(screen.getByRole("button", { name: "Request changes" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "changes_requested",
			version: 2,
			comment: "Warmer, please",
		});
	});

	it("approves with ⌘↵ when nothing has focus, as a review that opens by itself has", async () => {
		const user = userEvent.setup();
		show(review);
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({ outcome: "approved", version: 2 });
	});

	it("requests changes only with feedback, saying so", async () => {
		const user = userEvent.setup();
		show(review);
		await user.click(screen.getByRole("button", { name: "Request changes" }));
		expect(screen.getByRole("alert")).toHaveTextContent(
			"Say what to change: a comment, a note, a reply on a note, or an edit to a diagram.",
		);
		expect(sent).toHaveLength(0);
		await user.type(screen.getByRole("textbox"), "Warmer, please");
		await user.click(screen.getByRole("button", { name: /Request changes/ }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "changes_requested",
			version: 2,
			comment: "Warmer, please",
		});
	});

	it("dismisses without words", async () => {
		const user = userEvent.setup();
		show(review);
		await user.click(screen.getByRole("button", { name: "Dismiss" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({ outcome: "dismissed" });
	});
});

const approve = () => screen.getByRole("button", { name: /Approve/ });

const changes = () => screen.getByRole("button", { name: /Request changes/ });

/** Approve's keycaps. */
const caps = () => within(approve()).getByText("↵").parentElement;

/** What assistive technology hears while the keys make no move, as with a new comment drafted. */
const KEYLESS = /Enter sends nothing while there are words in the box/;

/** Every button's words, without the keys drawn on the main one, in the order they are drawn. */
const drawn = () =>
	screen.getAllByRole("button").map((button) => button.textContent.replaceAll(/Ctrl|[⌘↵]/g, ""));

describe("the dock on a wide screen", () => {
	it("marks the move ⌘↵ makes with its keys, on that button alone", () => {
		show(review);
		const approve = screen.getByRole("button", { name: "Approve" });
		expect(approve).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
		expect(within(approve).getByText("↵")).toBeInTheDocument();

		for (const other of ["Request changes", "Ask back", "Dismiss"]) {
			expect(screen.getByRole("button", { name: other })).not.toHaveAttribute("aria-keyshortcuts");
		}
	});

	it("leaves every move where it was, Approve the main one with ⌘↵, as words are typed in the box", async () => {
		const user = userEvent.setup();
		show(review);
		const before = drawn();
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Warmer");
		expect(drawn()).toEqual(before);
		expect(approve()).toHaveAttribute("data-tone", "primary");
		expect(changes()).toHaveAttribute("data-tone", "secondary");
		// The keys still press Approve, and only Approve.
		expect(approve()).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
		expect(changes()).not.toHaveAttribute("aria-keyshortcuts");
		expect(screen.getByRole("button", { name: "Ask back" })).not.toHaveAttribute(
			"aria-keyshortcuts",
		);
	});

	it("approves with ⌘↵ with words in the box, sending them as the approval's comment, as clicking Approve does", async () => {
		const user = userEvent.setup();
		show(review);
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Warmer");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await waitFor(() => expect(sent).toHaveLength(1));
		const keyed = sent[0];
		expect(keyed?.reply).toEqual({ outcome: "approved", version: 2, comment: "Warmer" });
		cleanup();
		localStorage.clear();
		sent = [];
		show(review);
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Warmer");
		await user.click(approve());
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]).toEqual(keyed);
	});

	it("says nothing of the keys pressing nothing while there are words in the box, as they approve", async () => {
		const user = userEvent.setup();
		show(review);
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Warmer");
		expect(screen.queryByText(KEYLESS)).toBeNull();
	});

	it("keeps Approve as it was while there are words in the box, its keycaps shown, so it is as wide", async () => {
		const user = userEvent.setup();
		show(review);
		const was = approve().outerHTML;
		const box = screen.getByRole("textbox", { name: "Comment on the review" });
		await user.type(box, "Warmer");
		expect(caps()).not.toHaveClass("invisible");
		// Drawn as it was to the letter, keycaps and all, so it is as wide as it was: jsdom lays
		// nothing out to measure.
		expect(approve().outerHTML).toBe(was);
		expect(within(changes()).queryByText("↵")).toBeNull();
		await user.clear(box);
		expect(approve().outerHTML).toBe(was);
	});

	it("approves with Ctrl↵ with words in the box from a button in focus, never pressing that button", async () => {
		const user = userEvent.setup();
		show(review);
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Warmer");
		const dismiss = screen.getByRole("button", { name: "Dismiss" });
		dismiss.focus();
		// A handler that takes the key prevents what the browser does with it.
		expect(fireEvent.keyDown(dismiss, { key: "Enter", ctrlKey: true })).toBe(false);
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent.map((each) => each.reply)).toEqual([
			{ outcome: "approved", version: 2, comment: "Warmer" },
		]);
	});

	it.each(["Request changes", "Ask back"])(
		"never presses %s with ⌘↵ with words in the box, even in focus: the keys approve",
		async (name) => {
			const user = userEvent.setup();
			show(review);
			await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Warmer");
			screen.getByRole("button", { name }).focus();
			// The keys press the focused button too unless what they make takes them.
			await user.keyboard("{Meta>}{Enter}{/Meta}");
			await waitFor(() => expect(sent).toHaveLength(1));
			await act(
				async () =>
					new Promise((done) => {
						setTimeout(done, 50);
					}),
			);
			expect(sent.map((each) => each.reply)).toEqual([
				{ outcome: "approved", version: 2, comment: "Warmer" },
			]);
		},
	);

	it("says nothing of the keys on a phone, which draws none", async () => {
		const user = userEvent.setup();
		onAPhone();
		show(review);
		await user.type(screen.getByRole("textbox", { name: "Comment on the review" }), "Warmer");
		expect(screen.queryByText(KEYLESS)).toBeNull();
	});

	it("approves with ⌘↵ with no comment once the words in the box are cleared", async () => {
		const user = userEvent.setup();
		show(review);
		const box = screen.getByRole("textbox", { name: "Comment on the review" });
		await user.type(box, "Warmer");
		await user.clear(box);
		expect(approve()).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
		await user.keyboard("{Meta>}{Enter}{/Meta}");
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({ outcome: "approved", version: 2 });
	});

	it("labels dismissing in words", () => {
		show(review);
		expect(screen.getByRole("button", { name: "Dismiss" })).toHaveTextContent("Dismiss");
	});
});

/** A screen too narrow for the list and an ask side by side, as a phone's is. */
const onAPhone = () =>
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: false,
		media: query,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));

describe("whose move it is", () => {
	it("says the agent is waiting for an answer, only while it is", () => {
		show(question);
		expect(screen.getByText("Waiting for your answer")).toBeInTheDocument();
		cleanup();
		show({ ...question, waiting: false });
		expect(screen.queryByText("Waiting for your answer")).toBeNull();
	});

	it("says when the agent has the next move, and offers no reply", () => {
		show({
			...question,
			status: "awaiting_agent",
			thread: [
				{
					author: "human",
					reply: { outcome: "follow_up", question: "Which region is cheaper?" },
					at: "2026-10-27T10:01:00.000Z",
				},
			],
		});
		expect(screen.getByText("Waiting on the agent")).toBeInTheDocument();
		expect(
			screen.getByText("The agent has your question and will answer here."),
		).toBeInTheDocument();
		expect(screen.queryByRole("textbox")).toBeNull();
	});
});

describe("who asked", () => {
	it("names the client as the person knows it, without its version", () => {
		expect(clientName("claude-code 2.0.31")).toBe("Claude Code");
		expect(clientName("cursor")).toBe("Cursor");
		expect(clientName("codex v0.4.2")).toBe("Codex");
	});

	it("says which agent asked, where, and when", () => {
		show({ ...question, client: "claude-code 2.0.31" });
		expect(screen.getByText(/^Claude Code in/)).toHaveTextContent(/Claude Code in loopback asked/);
	});
});

const corners = (element: Element) =>
	[...element.classList].filter((name) => name.startsWith("rounded"));

const moves = () =>
	[...(document.querySelector(".surface-dock")?.querySelectorAll("button") ?? [])].map(
		(button) => button.getAttribute("aria-label") ?? button.textContent,
	);

describe("which project an ask is from", () => {
	it("is named in the open ask's header in the default colour, set apart from the grey around it, on a wide screen and a phone", () => {
		show(question);
		const wide = screen.getByText("loopback");
		expect(wide).toHaveClass("font-semibold", "text-kumo-default");
		expect(wide.parentElement).toHaveClass("text-kumo-subtle");
		cleanup();

		onAPhone();
		show(question);
		expect(screen.getByText("loopback")).toHaveClass("font-semibold", "text-kumo-default");
	});
});

describe("answering on a phone", () => {
	it("replies in the same dock as a wide screen, its box and buttons cornered alike", () => {
		show(question);
		const wideBox = screen.getByRole("textbox", { name: "Your answer" });
		const wideDock = wideBox.closest(".surface-dock");
		const wideButton = screen.getByRole("button", { name: "Ask back" });
		expect(wideDock).toBeInstanceOf(HTMLElement);
		cleanup();

		onAPhone();
		show(question);
		const phoneBox = screen.getByRole("textbox", { name: "Your answer" });
		expect(phoneBox.closest(".surface-dock")).toBeInstanceOf(HTMLElement);
		expect(corners(phoneBox)).toEqual(corners(wideBox));
		expect(corners(screen.getByRole("button", { name: "Send" }))).toEqual(corners(wideButton));
	});

	it("offers the same moves as a wide screen, in the same order, without the ⌘↵ keys", () => {
		for (const ask of [question, review]) {
			show(ask);
			const wide = moves();
			cleanup();
			onAPhone();
			show(ask);
			expect(moves()).toEqual(wide.map((name) => name?.replace(/(⌘|Ctrl)↵$/, "")));
			expect(screen.queryByText("↵")).toBeNull();
			cleanup();
			vi.unstubAllGlobals();
		}
	});

	it("approves a review in one tap, from the bottom of the screen", async () => {
		const user = userEvent.setup();
		onAPhone();
		show(review);
		await user.click(screen.getByRole("button", { name: "Approve" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({ outcome: "approved", version: 2 });
	});

	it("asks for changes with what is written in the dock's box, as a wide screen does", async () => {
		const user = userEvent.setup();
		onAPhone();
		show(review);
		await user.type(
			screen.getByRole("textbox", { name: "Comment on the review" }),
			"Warmer, please",
		);
		await user.click(screen.getByRole("button", { name: "Request changes" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({
			outcome: "changes_requested",
			version: 2,
			comment: "Warmer, please",
		});
	});

	it("dismisses from the dock, with no menu at the top", async () => {
		const user = userEvent.setup();
		onAPhone();
		show(question);
		expect(screen.queryByRole("button", { name: "More" })).toBeNull();
		await user.click(screen.getByRole("button", { name: "Dismiss" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({ outcome: "dismissed" });
	});
});

describe("an ask the inbox cannot draw", () => {
	it("says so, keeps the inbox up, and lets the person dismiss it", async () => {
		const user = userEvent.setup();
		// SAFETY: not an Ask at all, deliberately: a review saved half-way, with no content, which is
		// what this test draws.
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a check would refuse the half-saved ask this test exists to draw
		const broken = { ...review, id: "r9", prompt: { title: "Saved half-way" } } as Ask;
		vi.spyOn(console, "error").mockImplementation(() => {});
		show(broken);
		expect(screen.getByText(/This thread can't be shown/)).toBeInTheDocument();
		expect(screen.getByRole("button", { name: /Inbox/ })).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Dismiss" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.url).toMatch(/\/api\/v1\/asks\/r9\/reply\?owner=person-1$/);
		expect(sent[0]?.reply).toEqual({ outcome: "dismissed" });
	});
});

describe("a message from a newer version of Loopback", () => {
	it("of a kind this page doesn't know says so, offers a reload, and can still be dismissed", async () => {
		const user = userEvent.setup();
		show({
			kind: "unknown",
			was: "poll",
			id: "u1",
			owner: "person-1",
			...stamped("person-1"),
			status: "awaiting_human",
			waiting: true,
			createdAt: "2026-10-27T10:00:00.000Z",
			updatedAt: "2026-10-27T10:00:00.000Z",
		});
		expect(screen.getByText(/This thread can't be shown/)).toBeInTheDocument();
		expect(screen.getByText(/newer version of Loopback than this page/)).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
		await user.click(screen.getByRole("button", { name: "Dismiss" }));
		await waitFor(() => expect(sent).toHaveLength(1));
		expect(sent[0]?.reply).toEqual({ outcome: "dismissed" });
	});

	it("with a block this page doesn't know notes it in place, and shows the rest", () => {
		show({
			...review,
			prompt: {
				title: "Landing copy",
				content: [
					{ type: "markdown", text: "Ask your agent anything." },
					{ type: "unknown", was: "chart" },
				],
			},
		});
		expect(screen.getByText("Ask your agent anything.")).toBeInTheDocument();
		expect(screen.getByText(/can't be shown here/)).toBeInTheDocument();
	});

	it("with a reply this page doesn't know shows it in the thread as one", () => {
		show({
			...review,
			thread: [
				{
					author: "human",
					reply: { outcome: "unknown", was: "snoozed" },
					at: "2026-10-27T10:01:00.000Z",
				},
			],
		});
		expect(screen.getByText(/replied in a way this page can't show/)).toBeInTheDocument();
	});
});

describe("the thread", () => {
	it("draws two messages from the same moment each once, under keys of their own", () => {
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const at = "2026-10-27T10:02:00.000Z";
		show({
			...review,
			thread: [
				{ author: "agent", message: "First of two.", at },
				{ author: "agent", message: "Second of two.", at },
			],
		});
		expect(screen.getByText("First of two.")).toBeVisible();
		expect(screen.getByText("Second of two.")).toBeVisible();
		expect(error.mock.calls.flat().join(" ")).not.toMatch(/same key/);
		error.mockRestore();
	});

	it("draws the agent's message in the thread", () => {
		show({
			...review,
			thread: [
				{
					author: "human",
					reply: { outcome: "follow_up", question: "Does anything still call the old routes?" },
					at: "2026-10-27T10:01:00.000Z",
				},
				{ author: "agent", message: "Two clients still do.", at: "2026-10-27T10:02:00.000Z" },
			],
		});
		expect(screen.getByText("Two clients still do.")).toBeVisible();
	});

	it("says the agent has the person's question only once they asked one back", () => {
		show({
			...review,
			status: "awaiting_agent",
			thread: [
				{
					author: "human",
					reply: { outcome: "changes_requested", version: 2, comment: "Shorter, please." },
					at: "2026-10-27T10:01:00.000Z",
				},
			],
		});
		expect(screen.getByText("Shorter, please.")).toBeVisible();
		expect(screen.queryByText(/has your question/)).toBeNull();
		cleanup();
		show({
			...base,
			id: "a1",
			kind: "action",
			version: 1,
			status: "awaiting_agent",
			prompt: { title: "Add the Stripe key", steps: "1. Open the vault." },
			thread: [
				{
					author: "human",
					reply: { outcome: "cant_do", version: 1, reason: "No access to the vault." },
					at: "2026-10-27T10:01:00.000Z",
				},
			],
		});
		expect(screen.getByText("No access to the vault.")).toBeVisible();
		expect(screen.queryByText(/has your question/)).toBeNull();
	});

	// A review's new version is a round, as B6C-0's header counts it: "sent round 2".
	it("heads what the agent said as it sent a review's next round as that round, not an answer", () => {
		show({
			...review,
			thread: [
				{
					author: "agent",
					message: "Shortened the second paragraph.",
					replaced: { kind: "review", version: 1, prompt: review.prompt },
					at: new Date(Date.now() - 3 * 60_000).toISOString(),
				},
			],
		});
		expect(screen.getByText("Shortened the second paragraph.")).toBeVisible();
		expect(screen.getByText(/^The agent sent round 2/)).toHaveTextContent(
			"The agent sent round 2 · 3 min",
		);
		expect(screen.queryByText(/The agent answered/)).toBeNull();
	});

	it("heads what the agent said as it changed any other ask as a change, not an answer", () => {
		show({
			...question,
			version: 2,
			thread: [
				{
					author: "agent",
					message: "Added a middle way.",
					replaced: { kind: "question", version: 1, prompt: question.prompt },
					at: new Date(Date.now() - 3 * 60_000).toISOString(),
				},
			],
		});
		expect(screen.getByText("Added a middle way.")).toBeVisible();
		expect(screen.getByText("Changed 3 min ago")).toBeVisible();
		expect(screen.queryByText(/The agent answered/)).toBeNull();
	});

	it("gives the agent's reason when it closed the ask", () => {
		show({
			...review,
			status: "closed",
			thread: [{ author: "agent", closed: "Shipped another way.", at: "2026-10-27T10:02:00.000Z" }],
		});
		expect(
			within(screen.getByRole("region", { name: "Your agent's reason" })).getByText(
				"Shipped another way.",
			),
		).toBeVisible();
	});
});

describe("moving on", () => {
	it("tells the inbox once a reply has been sent, and not before", async () => {
		const user = userEvent.setup();
		const replied = vi.fn<() => void>();
		render(
			<Host reader={READER}>
				<AskDetail ask={review} onReplied={replied} />
			</Host>,
		);
		await user.type(screen.getByRole("textbox"), "Not yet");
		expect(replied).not.toHaveBeenCalled();
		await user.click(screen.getByRole("button", { name: "Approve" }));
		await waitFor(() => expect(replied).toHaveBeenCalledTimes(1));
	});

	it("says loudly when a reply did not reach Loopback, and keeps the ask and its words", async () => {
		vi.stubGlobal("fetch", async () => {
			throw new TypeError("Failed to fetch");
		});
		const user = userEvent.setup();
		const replied = vi.fn<() => void>();
		render(
			<Host reader={READER}>
				<AskDetail ask={review} onReplied={replied} />
			</Host>,
		);
		await user.type(screen.getByRole("textbox"), "Ship it");
		await user.click(screen.getByRole("button", { name: "Approve" }));
		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent("Your answer may not have arrived");
		expect(alert).toHaveTextContent("Loopback couldn't be reached. Send it again.");
		expect(screen.getByRole("textbox")).toHaveValue("Ship it");
		expect(replied).not.toHaveBeenCalled();
	});
});

describe("a thread's room", () => {
	it("is opened by none of a thread's views until a part of it registers, through a new turn and another thread", async () => {
		const rooms = fakeRooms();

		const drawn = (ask: Ask) => (
			<Host reader={READER} room={rooms.room}>
				<AskDetail ask={ask} />
			</Host>
		);

		const view = render(drawn(review));
		view.rerender(
			drawn({
				...review,
				version: 3,
				thread: [
					{
						author: "human",
						reply: { outcome: "changes_requested", version: 2, comment: "Shorter." },
						at: "2026-10-27T10:01:00.000Z",
					},
				],
			}),
		);
		view.rerender(drawn(question));
		await act(
			() =>
				new Promise<void>((done) => {
					setTimeout(done, 0);
				}),
		);
		expect(rooms.opened).toEqual([]);
	});
});

describe("an ask that is not the person's move", () => {
	it("offers no reply while the agent owes an answer", () => {
		show({
			...question,
			status: "awaiting_agent",
			thread: [
				{
					author: "human",
					reply: { outcome: "follow_up", question: "Which region is cheaper?" },
					at: "2026-10-27T10:01:00.000Z",
				},
			],
		});
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(
			screen.getByText("The agent has your question and will answer here."),
		).toBeInTheDocument();
	});
});

describe("a space people share", () => {
	beforeEach(() => {
		vi.stubGlobal("fetch", async (url: string) => {
			if (url.endsWith("/api/v1/whoami")) {
				return Response.json({
					space: "acme",
					actor: { id: "person-1", name: "Ada" },
					credential: "person",
				});
			}

			return new Response(null, { status: 404 });
		});
	});

	it("says whose agent asked, and who replied, naming only other people", async () => {
		show({
			...review,
			status: "awaiting_human",
			raisedBy: { id: "person-2", name: "Bea" },
			thread: [
				{
					author: "human",
					reply: { outcome: "follow_up", question: "Which page?" },
					by: { id: "person-3", name: "Cal" },
					at: "2026-10-27T10:01:00.000Z",
				},
				{ author: "agent", message: "The pricing page.", at: "2026-10-27T10:02:00.000Z" },
				{
					author: "human",
					reply: { outcome: "changes_requested", version: 2, comment: "Shorter." },
					by: { id: "person-1", name: "Ada" },
					at: "2026-10-27T10:03:00.000Z",
				},
			],
		});
		expect(await screen.findByText(/Bea's agent/)).toBeTruthy();
		expect(screen.getByText(/Cal asked/)).toBeTruthy();
		await waitFor(() => expect(screen.getByText(/You asked for changes/)).toBeTruthy());
	});

	it("does not name the person reading as the one whose agent asked", async () => {
		show({ ...question, raisedBy: { id: "person-1", name: "Ada" } });
		await waitFor(() => expect(screen.queryByText(/Ada's agent/)).toBeNull());
	});
});

describe("who asked, for a deployment drawing asks of its own", () => {
	it("names the agent by its client, someone else's agent by their name, and one with neither as yours", async () => {
		const { asker } = await import("../src/index.ts");
		expect(asker({ ...question, client: "claude-code 2.0.31" }, "ada")).toBe("Claude Code");
		expect(asker({ ...question, raisedBy: { id: "priya", name: "Priya" } }, "ada")).toBe(
			"Priya's agent",
		);
		expect(asker({ ...question, raisedBy: { id: "ada", name: "Ada" } }, "ada")).toBe("Your agent");
		expect(asker(question, "ada")).toBe("Your agent");
	});

	it("gives each ask's headline: a question's question, anything else's title", async () => {
		const { headline } = await import("../src/index.ts");
		expect(headline(question)).toBe("Which region first?");
		expect(headline(review)).toBe("Landing copy");
	});
});

/** The rail diagram mode draws its tools on, which no other view has. */
const rail = () => screen.queryByRole("toolbar", { name: "Diagram tools" });

describe("a review of one diagram", () => {
	const FLOW = "flowchart LR\n  stripe --> webhooks";

	/** A review whose content is one Mermaid diagram, as board 1's is. */
	const drawing: ReviewAsk = {
		...review,
		id: "r-diagram",
		version: 1,
		prompt: {
			title: "Webhook retries: proposed architecture",
			content: [{ type: "diagram", syntax: "mermaid", source: FLOW }],
		},
	};

	it("opens in diagram mode whether it is the person's move or the agent's", () => {
		show(drawing);
		expect(rail()).toBeVisible();
		// The dock is the review's.
		expect(screen.getByRole("textbox", { name: "Comment on the review" })).toBeVisible();
		cleanup();
		show({ ...drawing, status: "awaiting_agent", waiting: false });
		expect(rail()).toBeVisible();
	});

	it("opens a plan of one diagram as a plan", () => {
		show({ ...drawing, plan: true });
		expect(rail()).toBeNull();
		expect(screen.getByRole("button", { name: /^Keep planning/ })).toBeVisible();
	});

	it("opens a review with other blocks, or whose one diagram is dot, as a review", () => {
		show({
			...drawing,
			prompt: {
				...drawing.prompt,
				content: [...drawing.prompt.content, { type: "markdown", text: "Retry with backoff." }],
			},
		});
		expect(rail()).toBeNull();
		expect(screen.getByText("Retry with backoff.")).toBeVisible();
		cleanup();
		show({
			...drawing,
			prompt: {
				...drawing.prompt,
				content: [{ type: "diagram", syntax: "dot", source: "digraph { stripe -> webhooks }" }],
			},
		});
		expect(rail()).toBeNull();
		expect(screen.getByText("digraph { stripe -> webhooks }")).toBeVisible();
	});
});
