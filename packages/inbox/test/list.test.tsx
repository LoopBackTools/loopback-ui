import type {
	Ask,
	InboxState,
	QuestionAsk,
	Reply,
	ReviewAsk,
	UpdateAsk,
} from "@loopbacktools/client";
import { ChatCircle, ChatCircleDots } from "@phosphor-icons/react";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { AskRail } from "../src/list.tsx";
import { Host, List, stamped } from "./host.tsx";

const ask = (id: string, status: Ask["status"]): QuestionAsk => ({
	kind: "question",
	prompt: { questions: [{ question: `Question ${id}?` }] },
	id,
	status,
	version: 1,
	waiting: false,
	project: "loopback",
	owner: "person-1",
	...stamped("person-1"),
	thread: [],
	createdAt: "2026-10-28T10:00:00.000Z",
	updatedAt: "2026-10-28T10:00:00.000Z",
});

const inbox = (open: Array<Ask>, recent: Array<Ask>): InboxState => ({
	status: "live",
	open,
	recent,
	heard: new Map(),
	paused: new Map(),
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.useRealTimers();
});

describe("a row's headline", () => {
	it("is three lines at most, any ask's, breaking inside a word too long for the row", () => {
		const long = {
			...ask("long", "awaiting_human"),
			prompt: { questions: [{ question: `${"Which ".repeat(40)}one?` }] },
		};

		render(<List inbox={inbox([long], [])} selected={null} />, { wrapper: Host });
		expect(screen.getByText(`${"Which ".repeat(40)}one?`)).toHaveClass(
			"line-clamp-3",
			"[overflow-wrap:anywhere]",
		);
	});
});

/** A review of `content`, open and waiting on no one. */
const review = (id: string, content: ReviewAsk["prompt"]["content"]): ReviewAsk => ({
	kind: "review",
	plan: false,
	prompt: { title: `Review ${id}`, content },
	id,
	status: "awaiting_human",
	version: 1,
	waiting: false,
	project: "loopback",
	owner: "person-1",
	...stamped("person-1"),
	thread: [],
	createdAt: "2026-10-28T10:00:00.000Z",
	updatedAt: "2026-10-28T10:00:00.000Z",
});

/** The list's row for an ask, by its title. */
const rowOf = (id: string) => {
	const row = screen.getByText(`Review ${id}`).closest("a");

	if (row === null) {
		throw new Error(`No row for ${id}.`);
	}

	return row;
};

/** A Phosphor icon's path, as it draws in the weight given. */
const pathOf = (icon: ReturnType<typeof render>) =>
	icon.container.querySelector("svg path:last-of-type")?.getAttribute("d");

describe("the ask list", () => {
	it("draws a closed question's kind as Paper's ChatCircle, an open one's as ChatCircleDots", async () => {
		const user = userEvent.setup();
		render(
			<List
				inbox={inbox([ask("open", "awaiting_human")], [ask("done", "closed")])}
				selected={null}
			/>,
			{ wrapper: Host },
		);
		await user.click(screen.getByRole("button", { name: /Recent/ }));
		const [open, closed] = screen.getAllByLabelText("Question");
		const circle = pathOf(render(<ChatCircle weight="regular" />));
		const dots = pathOf(render(<ChatCircleDots weight="duotone" />));
		expect(closed?.querySelector("path:last-of-type")?.getAttribute("d")).toBe(circle);
		expect(open?.querySelector("path:last-of-type")?.getAttribute("d")).toBe(dots);
	});

	it("draws a review whose only block is a Mermaid diagram with the board's flow glyph, any other with the eye", () => {
		const flow = { type: "diagram", syntax: "mermaid", source: "flowchart LR\n  a --> b" } as const;
		const words = { type: "markdown", text: "Why the queue." } as const;

		render(
			<List
				inbox={inbox(
					[
						review("diagram", [flow]),
						review("diagram-and-words", [words, flow]),
						review("dot", [{ type: "diagram", syntax: "dot", source: "digraph { a -> b }" }]),
						review("words", [words]),
					],
					[],
				)}
				selected={null}
			/>,
			{ wrapper: Host },
		);

		expect(within(rowOf("diagram")).getByRole("img", { name: "Diagram" })).toBeVisible();
		expect(within(rowOf("diagram")).queryByLabelText("Review")).toBeNull();

		for (const id of ["diagram-and-words", "dot", "words"]) {
			expect(within(rowOf(id)).getByLabelText("Review")).toBeVisible();
			expect(within(rowOf(id)).queryByRole("img", { name: "Diagram" })).toBeNull();
		}
	});

	it("keeps answered asks folded away until asked for", async () => {
		const user = userEvent.setup();

		const { rerender } = render(
			<List
				inbox={inbox([ask("mine", "awaiting_human")], [ask("done", "closed")])}
				selected={null}
			/>,
			{ wrapper: Host },
		);

		expect(screen.getByText("Question mine?")).toBeInTheDocument();
		const recent = screen.getByRole("button", { name: /Recent/ });
		expect(recent).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByText("Question done?")).toBeNull();

		await user.click(recent);
		expect(screen.getByText("Question done?")).toBeInTheDocument();

		rerender(
			<List
				inbox={inbox([ask("mine", "awaiting_human")], [ask("done", "closed")])}
				selected={null}
			/>,
		);
		expect(screen.getByRole("button", { name: /Recent/ })).toHaveAttribute("aria-expanded", "true");
	});

	it("says so when nothing needs the person", () => {
		render(<List inbox={inbox([], [ask("done", "closed")])} selected={null} />, {
			wrapper: Host,
		});
		expect(screen.getByText("Nothing needs you right now.")).toBeInTheDocument();
	});

	it("lists an ask of a kind this page doesn't know, saying it can't be shown", () => {
		const unknown: Ask = {
			kind: "unknown",
			was: "poll",
			id: "u1",
			owner: "person-1",
			...stamped("person-1"),
			status: "awaiting_human",
			waiting: false,
			createdAt: "2026-10-28T11:00:00.000Z",
			updatedAt: "2026-10-28T11:00:00.000Z",
		};

		render(<List inbox={inbox([unknown, ask("a", "awaiting_human")], [])} selected={null} />, {
			wrapper: Host,
		});
		expect(screen.getByText("A thread this page can't show")).toBeInTheDocument();
		expect(screen.getByText("Question a?")).toBeInTheDocument();
	});
});

const show = (open: Array<Ask>, recent: Array<Ask>) =>
	render(<List inbox={inbox(open, recent)} selected={null} />, { wrapper: Host });

/** The row an ask is listed in, found by its headline. */
const row = (name: string): HTMLElement => {
	const link = screen.getByText(name).closest("a");

	if (link === null) {
		throw new Error(`No row is named "${name}".`);
	}

	return link;
};

/** A section of the list, found by its heading. */
const section = (title: string): HTMLElement => {
	const found = screen.getByRole("heading", { level: 2, name: new RegExp(`^${title}`) });
	const element = found.closest("section");

	if (element === null) {
		throw new Error(`No section is headed "${title}".`);
	}

	return element;
};

describe("the sections", () => {
	// Dates built in local time, so the zone the tests run in doesn't matter.
	const NOW = new Date(2026, 10, 18, 14, 30); // Wed 18 Nov
	const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

	beforeEach(() => {
		vi.setSystemTime(NOW);
	});

	const common = {
		version: 1,
		waiting: false,
		project: "billing-api",
		owner: "person-1",
		...stamped("person-1"),
		thread: [],
		createdAt: ago(20),
		updatedAt: ago(20),
	} as const;

	const question = (id: string, text: string, more: Partial<QuestionAsk> = {}): QuestionAsk => ({
		...common,
		id,
		kind: "question",
		status: "awaiting_human",
		prompt: { questions: [{ question: text }] },
		...more,
	});

	const review = (id: string, title: string, more: Partial<ReviewAsk> = {}): ReviewAsk => ({
		...common,
		id,
		kind: "review",
		plan: false,
		status: "awaiting_human",
		prompt: { title, content: [] },
		...more,
	});

	const update = (id: string, title: string, more: Partial<UpdateAsk> = {}): UpdateAsk => ({
		...common,
		id,
		kind: "update",
		status: "awaiting_human",
		prompt: { title },
		...more,
	});

	/** An ask closed by the person's reply. */
	const closedBy = <A extends Ask>(ask: A, reply: Reply): A => ({
		...ask,
		status: "closed",
		closedAt: ago(30),
		thread: [{ author: "human", reply, at: ago(30) }],
	});

	const databases = question("q-db", "Which database?", {
		waiting: true,
		blocking: "creating the production database",
		prompt: {
			questions: [
				{ question: "Which database?", header: "Database" },
				{ question: "Which region?", header: "Region" },
				{ question: "Which checks?", header: "Checks" },
			],
		},
	});

	const retries = review("r-retry", "Retry failed webhooks with backoff", { waiting: true });
	const stale = question("q-stale", "Stale", { blocking: "the deploy" });
	const live = update("u-live", "Webhook retries are live");
	const routes = review("r-routes", "Keep the old /v1 routes?", { status: "awaiting_agent" });

	const postgres = question("q-pg", "Which Postgres host should billing-api use in production?", {
		waiting: true,
		blocking: "creating the production database",
		snoozedUntil: new Date(2026, 10, 19, 9, 0).toISOString(),
	});

	const shipped = closedBy(question("q-ship", "Ship the retry queue?"), {
		outcome: "answered",
		version: 1,
		answers: [{ question: "1", selected: ["Yes"] }],
	});

	const landing = closedBy(review("r-landing", "Landing copy"), {
		outcome: "approved",
		version: 1,
	});

	const oldPlan: ReviewAsk = {
		...review("r-plan", "Old plan", { plan: true }),
		status: "closed",
		closedAt: ago(40),
		thread: [{ author: "agent", closed: "Planned again from scratch", at: ago(40) }],
	};

	const deployed = closedBy(update("u-deployed", "Deployed"), { outcome: "read", version: 1 });

	it("orders the sections Your turn, Waiting on the agent, Snoozed and Recent, an update in Your turn, and hides an empty one", () => {
		const { unmount } = show(
			[question("q-a", "Which region first?"), live, routes, postgres],
			[shipped, landing],
		);

		expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
			expect.stringMatching(/^Your turn\s*2$/),
			expect.stringMatching(/^Waiting on the agent/),
			expect.stringMatching(/^Snoozed/),
			expect.stringMatching(/^Recent/),
		]);
		expect(within(section("Your turn")).getByText("Webhook retries are live")).toBeVisible();
		expect(screen.queryByRole("button", { name: "Mark all read" })).toBeNull();
		unmount();

		show([question("q-a", "Which region first?"), live, routes], [shipped, landing]);
		expect(screen.queryByRole("heading", { level: 2, name: /^Snoozed/ })).toBeNull();
	});

	it("says Blocking in orange when the waiting agent said what blocks it, and Agent waiting otherwise", () => {
		show([databases, retries], []);
		expect(within(row("Database, Region and Checks")).getByText("Blocking")).toBeVisible();
		expect(within(row("Database, Region and Checks")).queryByText("Agent waiting")).toBeNull();
		expect(
			within(row("Retry failed webhooks with backoff")).getByText("Agent waiting"),
		).toBeVisible();
	});

	it("says Agent waiting until the moment the ask says, as the page's clock reaches it, and not after", () => {
		vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
		onTestFinished(() => {
			vi.useRealTimers();
		});

		const until = new Date(NOW.getTime() + 60_000).toISOString();
		show([{ ...retries, waitingUntil: until }], []);
		expect(
			within(row("Retry failed webhooks with backoff")).getByText("Agent waiting"),
		).toBeVisible();
		act(() => {
			vi.advanceTimersByTime(61_000);
		});
		expect(
			within(row("Retry failed webhooks with backoff")).queryByText("Agent waiting"),
		).toBeNull();
	});

	it("says no agent waits on an ask whose waiting ended before it was drawn", () => {
		show([{ ...retries, waitingUntil: ago(1) }], []);
		expect(
			within(row("Retry failed webhooks with backoff")).queryByText("Agent waiting"),
		).toBeNull();
	});

	it("shows no orange for a blocking ask no agent waits on", () => {
		show([stale], []);
		expect(within(row("Stale")).queryByText("Blocking")).toBeNull();
		expect(within(row("Stale")).queryByText("Agent waiting")).toBeNull();
	});

	it("lists an update under Your turn, with no dot, never as an agent waiting", () => {
		show([{ ...live, waiting: true }], []);
		expect(within(section("Your turn")).getByText("Webhook retries are live")).toBeVisible();
		expect(
			within(row("Webhook retries are live")).queryByRole("img", { name: "Unread" }),
		).toBeNull();
		expect(within(row("Webhook retries are live")).queryByText("Agent waiting")).toBeNull();
	});

	it("doesn't say nothing needs the person while an update is theirs", () => {
		show([live], []);
		expect(screen.queryByText("Nothing needs you right now.")).toBeNull();
	});

	it("lists an update no one hears the person on, as an auto-mode block's, in Recent before what closed, every one of them", async () => {
		const user = userEvent.setup();

		const blocked = Array.from({ length: 6 }, (_, at) => ({
			...update(`u-${at}`, `Auto mode blocked: ${at}`),
			permissions: { ...update("u", "Blocked").permissions, askBack: false },
		}));

		show([...blocked], [shipped, landing]);
		expect(screen.getByText("Nothing needs you right now.")).toBeVisible();
		expect(screen.queryByRole("heading", { level: 2, name: /^Your turn/ })).toBeNull();
		await user.click(screen.getByRole("button", { name: /^Recent\s*8/ }));

		for (const at of blocked.keys()) {
			expect(row(`Auto mode blocked: ${at}`)).toBeVisible();
		}

		// What closed is after them, and Show all counts it alone, as that is what it shows.
		expect(within(section("Recent")).getByRole("button", { name: "Show all 2" })).toBeVisible();
	});

	it("offers no Show all with nothing closed, only an update that tells the person something", async () => {
		const user = userEvent.setup();
		const { permissions } = live;
		show([{ ...live, permissions: { ...permissions, askBack: false } }], []);
		await user.click(screen.getByRole("button", { name: /^Recent\s*1/ }));
		expect(row("Webhook retries are live")).toBeVisible();
		expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
	});

	it("lists an update shared with the person, who may only see it, where any update is", () => {
		const { permissions } = live;
		show([{ ...live, permissions: { ...permissions, askBack: false, dismiss: false } }], []);
		expect(within(section("Your turn")).getByText("Webhook retries are live")).toBeVisible();
	});

	it("lists a snoozed ask under Snoozed with when it wakes, and not under Your turn", () => {
		show([databases, postgres], []);
		const name = "Which Postgres host should billing-api use in production?";
		expect(row(name)).toHaveTextContent("billing-api · until Thu 09:00");
		expect(within(section("Snoozed")).getByText(name)).toBeVisible();
		expect(within(section("Your turn")).queryByText(name)).toBeNull();
	});

	it("shows Recent's first four rows open, then Show all for every one, as DXI-0 and E40-0 draw it", async () => {
		const user = userEvent.setup();

		const twelve = Array.from({ length: 12 }, (_, at) => ({
			...ask(`closed-${at + 1}`, "closed"),
			closedAt: new Date(Date.UTC(2026, 9, 28, 9, 59 - at)).toISOString(),
		}));

		show([], twelve);
		await user.click(screen.getByRole("button", { name: /Recent/ }));
		const recent = section("Recent");
		expect(within(recent).getByRole("heading", { level: 2 })).toHaveTextContent("Recent12");
		expect(
			within(recent)
				.getAllByRole("link")
				.map((link) => link.textContent),
		).toEqual([
			expect.stringMatching(/^Question closed-1\?/),
			expect.stringMatching(/^Question closed-2\?/),
			expect.stringMatching(/^Question closed-3\?/),
			expect.stringMatching(/^Question closed-4\?/),
		]);
		expect(within(recent).getByRole("button", { name: "Show all 12" })).toBeVisible();
	});

	it("gives a closed ask its outcome word", async () => {
		const user = userEvent.setup();
		show([], [shipped, landing, oldPlan, deployed]);
		await user.click(screen.getByRole("button", { name: /Recent/ }));
		expect(within(row("Ship the retry queue?")).getByText("Answered")).toBeVisible();
		expect(within(row("Landing copy")).getByText("Approved")).toBeVisible();
		// Closed by the agent.
		expect(within(row("Old plan")).getByText("Closed")).toBeVisible();
		expect(within(row("Deployed")).getByText("Read")).toBeVisible();
	});
});

const waiting = (id: string) => ask(id, "awaiting_agent");

/** Zane's ask, shared with the workspace for the reader to see and ask back: it waits on Zane. */
const zanes = (id: string, more: Partial<QuestionAsk> = {}): QuestionAsk => ({
	...ask(id, "awaiting_human"),
	owner: "zane",
	...stamped("zane", { workspace: true, groups: [], canDecide: false }, "person-1"),
	raisedBy: { id: "zane", name: "Zane" },
	project: "billing-api",
	waiting: true,
	...more,
});

describe("an ask that waits on someone else", () => {
	it("names whose agent asked, and whose answer it waits for, never that an agent waits on you", () => {
		show([zanes("s1")], []);
		const listed = row("Question s1?");
		expect(listed).toHaveTextContent(/^Question s1\?Zane's agent · billing-api · /);
		expect(within(listed).getByText("Waiting for Zane")).toBeVisible();
		expect(within(listed).queryByText("Agent waiting")).toBeNull();
	});

	it("says Blocking where the agent said what blocks it, as the owner sees it", () => {
		show([zanes("s1", { blocking: "creating the production database" })], []);
		expect(within(row("Question s1?")).getByText("Blocking")).toBeVisible();
		expect(within(row("Question s1?")).queryByText(/Waiting for|Agent waiting/)).toBeNull();
	});

	it("keeps the person's own asks as they were: no byline, and Agent waiting", () => {
		show([{ ...ask("mine", "awaiting_human"), waiting: true }], []);
		expect(row("Question mine?")).toHaveTextContent(/^Question mine\?loopback · /);
		expect(within(row("Question mine?")).getByText("Agent waiting")).toBeVisible();
	});
});

describe("which project an ask is from", () => {
	it("stands apart in each row, in the body's colour and a weight above the grey of when", () => {
		show([ask("open", "awaiting_human")], []);
		const project = within(row("Question open?")).getByText("loopback");
		expect(project).toHaveClass("font-medium", "text-(--loopback-body)");
		expect(project.parentElement).toHaveClass("text-kumo-subtle");
		expect(project.parentElement?.textContent).toMatch(/^loopback · /);
	});

	it("never breaks a long one: it keeps to one line, cut short with an ellipsis, its name whole in a title", () => {
		show([{ ...ask("open", "awaiting_human"), project: "billing-api-gateway-service" }], []);
		const project = within(row("Question open?")).getByText("billing-api-gateway-service");
		expect(project).toHaveAttribute("title", "billing-api-gateway-service");
		// One line, the end cut off with an ellipsis where the row can't hold it all.
		expect(project).toHaveClass("min-w-0", "truncate");
		// The meta is a line of its own pieces, none of which wraps.
		expect(project.parentElement).toHaveClass("flex", "min-w-0", "whitespace-nowrap");
	});

	it("names an unseen character in the title as the row draws it, by its code point", () => {
		show([{ ...ask("open", "awaiting_human"), project: "billing\u2067-api" }], []);
		expect(within(row("Question open?")).getByTitle("billingU+2067-api")).toBeVisible();
	});
});

describe("a row's meta and what it says of the agent", () => {
	it("share a line where they fit, and the chip takes the line under the meta where they don't", () => {
		show([zanes("s1")], []);
		const meta = within(row("Question s1?")).getByText("billing-api").parentElement;
		const line = meta?.parentElement;
		expect(line).toHaveClass("flex", "flex-wrap", "justify-between");
		expect(within(line ?? document.body).getByText(/^Waiting for /)).toBeVisible();
	});
});

describe("the Waiting on the agent section", () => {
	it("is folded on every visit, its count in the heading, and stays open once opened until the next", async () => {
		const user = userEvent.setup();
		const { rerender, unmount } = show([waiting("w1"), waiting("w2")], []);
		const heading = screen.getByRole("button", { name: /^Waiting on the agent\s*2/ });
		expect(heading).toHaveAttribute("aria-expanded", "false");
		expect(screen.queryByText("Question w1?")).toBeNull();

		await user.click(heading);
		expect(screen.getByText("Question w1?")).toBeInTheDocument();

		rerender(<List inbox={inbox([waiting("w1"), waiting("w2")], [])} selected={null} />);
		expect(screen.getByRole("button", { name: /^Waiting on the agent/ })).toHaveAttribute(
			"aria-expanded",
			"true",
		);

		unmount();
		show([waiting("w1"), waiting("w2")], []);
		expect(screen.getByRole("button", { name: /^Waiting on the agent/ })).toHaveAttribute(
			"aria-expanded",
			"false",
		);
	});

	it("is folded for someone whose browser kept it open from before", () => {
		localStorage.setItem("loopback.theirs", "open");
		show([waiting("w1")], []);
		expect(screen.getByRole("button", { name: /^Waiting on the agent/ })).toHaveAttribute(
			"aria-expanded",
			"false",
		);
	});

	it("still says nothing needs the person when only the agent's asks are open", () => {
		show([waiting("w1")], []);
		expect(screen.getByText("Nothing needs you right now.")).toBeInTheDocument();
	});

	it("does not say it while the person has a turn", () => {
		show([waiting("w1"), ask("mine", "awaiting_human")], []);
		expect(screen.queryByText("Nothing needs you right now.")).toBeNull();
	});
});

describe("the rail", () => {
	it("has no group for the asks waiting on the agent", () => {
		render(
			<AskRail
				inbox={inbox([ask("mine", "awaiting_human"), ask("w1", "awaiting_agent")], [])}
				selected={null}
			/>,
			{ wrapper: Host },
		);
		expect(screen.getAllByRole("link")).toHaveLength(1);
	});

	it("draws what waits on others after the person's turn, apart, and says whose answer it waits for", async () => {
		const user = userEvent.setup();

		const { container } = render(
			<AskRail
				inbox={inbox([zanes("s1"), { ...ask("mine", "awaiting_human"), waiting: true }], [])}
				selected={null}
			/>,
			{ wrapper: Host },
		);

		expect(screen.getAllByRole("link").map((link) => link.getAttribute("aria-label"))).toEqual([
			"Question mine?",
			"Question s1?",
		]);
		expect(container.querySelectorAll("nav hr")).toHaveLength(1);
		await user.hover(screen.getByRole("link", { name: "Question s1?" }));
		expect(await screen.findByText(/Zane's agent · billing-api · /)).toBeVisible();
		expect(screen.getByText("Waiting for Zane")).toBeVisible();
		expect(screen.queryByText("Agent waiting")).toBeNull();
	});

	it("draws an update in the rail's one group, with no divider", () => {
		const update: UpdateAsk = {
			...ask("u1", "awaiting_human"),
			kind: "update",
			prompt: { title: "Deployed to staging" },
		};

		const { container } = render(
			<AskRail inbox={inbox([ask("mine", "awaiting_human"), update], [])} selected={null} />,
			{ wrapper: Host },
		);

		expect(screen.getAllByRole("link").map((link) => link.getAttribute("aria-label"))).toEqual([
			"Question mine?",
			"Deployed to staging",
		]);
		expect(container.querySelector("nav hr")).toBeNull();
	});
});
