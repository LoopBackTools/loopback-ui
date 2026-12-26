import type { Actor, ReviewAsk, Whoami } from "@loopbacktools/client";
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
import userEvent from "@testing-library/user-event";
import mermaid from "mermaid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { headingOf } from "../src/diagram/gantt/layout.ts";
import { useWorkings } from "../src/diagram/working.ts";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { Host, readBy, stamped } from "./host.tsx";

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out: a gantt chart is the
// gantt editor's, which never asks Mermaid to draw.
vi.spyOn(mermaid, "render").mockImplementation(async () => ({
	svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
	diagramType: "gantt",
}));

const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

/** Who reads every ask here. */
const READING: Whoami = { space: "acme", actor: ADA, credential: "person" };

const at = new Date(Date.now() - 5 * 60_000).toISOString();

/**
 * Board d3's rollout, weekends excluded, as Mermaid works its dates out (1 December 2026 is a
 * Tuesday): RETRIES 30 November to 3 December; DEAD_LETTERS from 3 December for 2 days, drawn to
 * the Saturday and ending on the Monday; Alert on-call the Monday; and so on to the milestone on
 * Monday 14 December.
 */
const D3 = [
	"gantt",
	"  title Webhook retries: proposed rollout",
	"  dateFormat YYYY-MM-DD",
	"  excludes weekends",
	"  section Build",
	"  RETRIES queue and retrier :done, b1, 2026-11-30, 3d",
	"  DEAD_LETTERS bucket :active, b2, after b1, 2d",
	"  section Ship",
	"  Alert on-call :crit, s1, after b2, 1d",
	"  On for 10% of events :s2, after s1, 2d",
	"  On for everyone :s3, after s2, 2d",
	"  Old path deleted :milestone, s4, after s3, 0d",
].join("\n");

/** The corpus's plain chart: no excluded days, every start after the one before but the first. */
const PLAIN = [
	"gantt",
	"  title Release C",
	"  dateFormat YYYY-MM-DD",
	"  section Server",
	"  Contract :s1, 2026-12-01, 2d",
	"  Server and agent text :s2, after s1, 2d",
	"  section UI",
	"  Canvas, read only :u1, after s2, 1d",
	"  Editing :u2, after u1, 2d",
].join("\n");

/** One task whose end is a date, as the source gives it. */
const DATED = [
	"gantt",
	"  dateFormat YYYY-MM-DD",
	"  section Server",
	"  Contract :s1, 2026-12-01, 2026-12-04",
].join("\n");

let made = 0;

/** A review of one gantt chart, Ada's, waiting on her, under an id of its own: its own working document. */
const review = (source: string, parts: Partial<ReviewAsk> = {}): ReviewAsk => {
	made += 1;

	return {
		id: `gantt-${made}`,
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
			title: "Webhook retries: proposed rollout",
			summary: "Two weeks from the queue to the old path gone.",
			content: [{ type: "diagram", syntax: "mermaid", source }],
		},
		...parts,
	};
};

/** Long enough for Mermaid to load and read the chart. */
const PARSED = { timeout: 15_000 };

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

/** The working document diagram mode edits: the one the tab holds for the ask's diagram. */
const workingOf = async (ask: ReviewAsk): Promise<WorkingDocument> => {
	const { result } = renderHook(() => useWorkings(ask), { wrapper: readBy(READING) });
	await waitFor(() => expect(result.current.get(1)).toBeDefined(), PARSED);
	const working = result.current.get(1);

	if (working === undefined) {
		throw new Error("No working document for the chart.");
	}

	return working;
};

/** A review of `source` in diagram mode, once its chart is drawn, and the working document it edits. */
const opened = async (source: string, parts: Partial<ReviewAsk> = {}) => {
	const ask = review(source, parts);
	const working = await workingOf(ask);

	render(
		<Host reader={READING}>
			<AskDetail ask={ask} />
		</Host>,
	);

	await screen.findAllByRole("group", { name: /, \d+ (to \d+ )?\w+/ }, PARSED);

	return working;
};

/** A task's row, by its name: what a screen reader hears of it starts with the name. */
const row = (name: string): HTMLElement =>
	screen.getByRole("group", {
		name: new RegExp(`^${name.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)},`),
	});

const part = (element: HTMLElement, selector: string): HTMLElement => {
	const found = element.querySelector<HTMLElement>(selector);

	if (found === null) {
		throw new Error(`No ${selector} in ${element.getAttribute("aria-label") ?? "the element"}.`);
	}

	return found;
};

const barOf = (name: string) => part(row(name), "[data-bar]");

/** The line of a source that declares `name`, trimmed. */
const lineOf = (source: string, name: string): string | undefined =>
	source
		.split("\n")
		.map((line) => line.trim())
		.find((line) => line.startsWith(name));

/** A pointer pressed on `element`, moved by `dx` and `dy`, and let go, as a mouse drags it. */
const drag = (element: HTMLElement, dx: number, dy = 0) => {
	const from = { clientX: 300, clientY: 300, pointerId: 1, button: 0, isPrimary: true };
	const to = { ...from, clientX: from.clientX + dx, clientY: from.clientY + dy };

	fireEvent.pointerDown(element, from);
	fireEvent.pointerMove(element, {
		...from,
		clientX: from.clientX + dx / 2,
		clientY: from.clientY + dy / 2,
	});
	fireEvent.pointerMove(element, to);
	fireEvent.pointerUp(element, to);
};

/** Lets `ms` pass, as the person would wait, for an edit that would have landed by then. */
const pause = (ms: number) =>
	new Promise<void>((resolve) => {
		setTimeout(resolve, ms);
	});

/** What the live region last said. */
const said = () => screen.getByRole("status", { name: "Chart edits" });

describe("the gantt chart in diagram mode", () => {
	it("draws the axis in days, headed by its months, and each bar from Mermaid's dates", async () => {
		await opened(D3);

		// The heading names the months the axis runs over, never with a dash.
		expect(screen.getByText("Nov to Dec 2026")).toBeInTheDocument();
		const ticks = [...document.querySelectorAll("[data-tick]")].map((tick) => tick.textContent);
		expect(ticks).toEqual([
			"30",
			"1",
			"2",
			"3",
			"4",
			"5",
			"6",
			"7",
			"8",
			"9",
			"10",
			"11",
			"12",
			"13",
			"14",
		]);

		// The weekends the chart excludes are shaded.
		expect(
			[...document.querySelectorAll("[data-excluded]")].map((day) =>
				day.getAttribute("data-excluded"),
			),
		).toEqual(["2026-12-05", "2026-12-06", "2026-12-12", "2026-12-13"]);

		// 48 a day from 30 November. DEAD_LETTERS's 2 days end on the Monday, as Mermaid counts them,
		// and it is drawn to the Saturday, as Mermaid draws it.
		const placed = (name: string) => {
			const bar = barOf(name);

			return [bar.style.left, bar.style.width];
		};

		expect(placed("RETRIES queue and retrier")).toEqual(["0px", "144px"]);
		expect(placed("DEAD_LETTERS bucket")).toEqual(["144px", "96px"]);
		expect(placed("Alert on-call")).toEqual(["336px", "48px"]);
		expect(placed("On for 10% of events")).toEqual(["384px", "96px"]);
		expect(placed("On for everyone")).toEqual(["480px", "96px"]);

		expect(barOf("RETRIES queue and retrier")).toHaveAttribute("data-tags", "done");
		expect(barOf("DEAD_LETTERS bucket")).toHaveAttribute("data-tags", "active");
		expect(barOf("Alert on-call")).toHaveAttribute("data-tags", "crit");

		// A milestone is a diamond where Mermaid puts it, the Monday after the weekend.
		const milestone = part(row("Old path deleted"), "[data-milestone]");
		expect(milestone.style.left).toBe(`${14 * 48}px`);

		// Each start after another's end has its hairline.
		expect(document.querySelectorAll("[data-after]")).toHaveLength(5);
	}, 30_000);

	it("draws the axis in the source's axisFormat", async () => {
		await opened(PLAIN.replace("dateFormat YYYY-MM-DD", "dateFormat YYYY-MM-DD\n  axisFormat %a"));

		expect(screen.getByText("Dec 2026")).toBeInTheDocument();
		const ticks = [...document.querySelectorAll("[data-tick]")].map((tick) => tick.textContent);
		expect(ticks.slice(0, 4)).toEqual(["Tue", "Wed", "Thu", "Fri"]);
	}, 30_000);

	it("heads the axis with the months it runs over, the year once where it is one", () => {
		expect(headingOf("2026-11-30", "2026-12-14")).toBe("Nov to Dec 2026");
		expect(headingOf("2026-12-01", "2026-12-09")).toBe("Dec 2026");
		expect(headingOf("2026-12-28", "2027-01-04")).toBe("Dec 2026 to Jan 2027");
	});

	it("tells a screen reader each task's name, dates and length", async () => {
		await opened(PLAIN);

		expect(
			screen.getByRole("group", { name: "Contract, 1 to 2 December, 2 days" }),
		).toBeInTheDocument();
		expect(
			screen.getByRole("group", { name: "Canvas, read only, 5 December, 1 day" }),
		).toBeInTheDocument();
	}, 30_000);

	it("tells a screen reader a milestone's day, and dates over two months", async () => {
		await opened(D3);

		expect(
			screen.getByRole("group", {
				name: "RETRIES queue and retrier, 30 November to 2 December, 3 days",
			}),
		).toBeInTheDocument();
		expect(
			screen.getByRole("group", { name: "Old path deleted, 14 December, milestone" }),
		).toBeInTheDocument();
	}, 30_000);
});

describe("dragging bars", () => {
	it("moves a bar whose start is a date in whole days, its length kept", async () => {
		const working = await opened(PLAIN);

		// Less than half a day is no move.
		drag(barOf("Contract"), 20);
		await act(() => pause(50));
		expect(working.source()).toBe(PLAIN);

		drag(barOf("Contract"), 2 * 48 + 10);
		await waitFor(
			() => expect(lineOf(working.source(), "Contract")).toBe("Contract :s1, 2026-12-03, 2d"),
			PARSED,
		);

		// The chart is read again: Contract is drawn on its new days, which the axis now begins with, the
		// person's move edged white, and the task after it moves as Mermaid says, unedged.
		await waitFor(() => expect(barOf("Contract")).toHaveAttribute("data-edited", "me"), PARSED);
		expect(row("Contract")).toHaveAccessibleName("Contract, 3 to 4 December, 2 days");
		expect(barOf("Contract").style.left).toBe("0px");
		expect(row("Server and agent text")).toHaveAccessibleName(
			"Server and agent text, 5 to 6 December, 2 days",
		);
		expect(barOf("Server and agent text")).not.toHaveAttribute("data-edited");
		expect(said()).toHaveTextContent("Moved bar Contract");
	}, 30_000);

	it("doesn't move a bar by its body where it starts after another, says why, and still drags its end", async () => {
		const working = await opened(PLAIN);
		const bar = barOf("Server and agent text");

		fireEvent.pointerEnter(bar);
		expect(screen.getByText("Starts after Contract")).toBeInTheDocument();

		drag(bar, 2 * 48);
		await act(() => pause(50));
		expect(working.source()).toBe(PLAIN);

		drag(part(row("Server and agent text"), "[data-end]"), 48);
		await waitFor(
			() =>
				expect(lineOf(working.source(), "Server and agent text")).toBe(
					"Server and agent text :s2, after s1, 3d",
				),
			PARSED,
		);
	}, 30_000);

	it("changes a duration where the source gives one, and an end date where it gives that", async () => {
		const working = await opened(PLAIN);

		drag(part(row("Contract"), "[data-end]"), -48);
		await waitFor(
			() => expect(lineOf(working.source(), "Contract")).toBe("Contract :s1, 2026-12-01, 1d"),
			PARSED,
		);

		cleanup();
		const dated = await opened(DATED);

		drag(part(row("Contract"), "[data-end]"), 48);
		await waitFor(
			() => expect(lineOf(dated.source(), "Contract")).toBe("Contract :s1, 2026-12-01, 2026-12-05"),
			PARSED,
		);
	}, 30_000);

	it("shows a reason for a while only, and doesn't say it again", async () => {
		const user = userEvent.setup();
		await opened(PLAIN);
		row("Server and agent text").focus();
		await user.keyboard("{ArrowRight}");
		await waitFor(() => expect(said()).not.toHaveClass("sr-only"), PARSED);
		const { textContent: words } = said();
		await waitFor(() => expect(said()).toHaveClass("sr-only"), { timeout: 8000 });
		expect(said().textContent).toBe(words);
	}, 30_000);

	it("works the dates out as Mermaid does after each change, the excluded days included", async () => {
		const working = await opened(D3);

		// RETRIES a day later ends on the Friday; DEAD_LETTERS's 2 days then run over the weekend to
		// the Monday, and Alert on-call follows it, as Mermaid's own arithmetic has it.
		drag(barOf("RETRIES queue and retrier"), 48);
		await waitFor(
			() =>
				expect(lineOf(working.source(), "RETRIES")).toBe(
					"RETRIES queue and retrier :done, b1, 2026-12-01, 3d",
				),
			PARSED,
		);
		await waitFor(
			() =>
				expect(row("DEAD_LETTERS bucket")).toHaveAccessibleName(
					"DEAD_LETTERS bucket, 4 to 7 December, 2 days",
				),
			PARSED,
		);
		expect(row("Alert on-call")).toHaveAccessibleName("Alert on-call, 8 December, 1 day");
	}, 30_000);

	it("moves a row by its grip, into another section where it is dropped", async () => {
		const working = await opened(PLAIN);

		// Contract's line, then three more down: the first of UI's.
		drag(part(row("Contract"), "[data-grip]"), 0, 3 * 40);
		await waitFor(
			() =>
				expect(
					working
						.source()
						.split("\n")
						.map((line) => line.trim()),
				).toEqual([
					"gantt",
					"title Release C",
					"dateFormat YYYY-MM-DD",
					"section Server",
					"Server and agent text :s2, after s1, 2d",
					"section UI",
					"Contract :s1, 2026-12-01, 2d",
					"Canvas, read only :u1, after s2, 1d",
					"Editing :u2, after u1, 2d",
				]),
			PARSED,
		);
	}, 30_000);

	it("doesn't drag a bar while it is the agent's move", async () => {
		const working = await opened(PLAIN, { status: "awaiting_agent", waiting: false });

		drag(barOf("Contract"), 2 * 48);
		expect(row("Contract").querySelector("[data-end]")).toBeNull();
		expect(row("Contract").querySelector("[data-grip]")).toBeNull();
		await act(() => pause(50));

		expect(working.source()).toBe(PLAIN);
		fireEvent.click(barOf("Contract"));
		expect(screen.queryByRole("toolbar", { name: "Task" })).toBeNull();
	}, 30_000);
});

describe("names, tasks and the toolbar", () => {
	it("edits a task's and a section's name in place", async () => {
		const user = userEvent.setup();
		const working = await opened(PLAIN);

		await user.dblClick(within(row("Contract")).getByText("Contract"));
		const field = screen.getByRole("textbox", { name: "Task name" });
		expect(field).toHaveValue("Contract");
		await user.clear(field);
		await user.type(field, "Contract signed{Enter}");

		await waitFor(
			() =>
				expect(lineOf(working.source(), "Contract")).toBe("Contract signed :s1, 2026-12-01, 2d"),
			PARSED,
		);

		await user.dblClick(screen.getByText("UI"));
		const section = screen.getByRole("textbox", { name: "Section name" });
		await user.clear(section);
		await user.type(section, "Interface{Enter}");

		await waitFor(() => expect(working.source()).toContain("\n  section Interface\n"), PARSED);
	}, 30_000);

	it("refuses an empty name before writing: Done stays disabled and nothing is sent", async () => {
		const user = userEvent.setup();
		const working = await opened(PLAIN);

		await user.dblClick(within(row("Contract")).getByText("Contract"));
		const field = screen.getByRole("textbox", { name: "Task name" });
		await user.clear(field);
		await user.type(field, "   ");

		expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();
		await user.keyboard("{Enter}");
		expect(field).toHaveAccessibleDescription("A task needs a name.");

		await act(() => pause(50));
		expect(working.source()).toBe(PLAIN);
	}, 30_000);

	it("adds a task where a section's empty row is clicked, its name open to edit", async () => {
		const user = userEvent.setup();
		const working = await opened(PLAIN);

		await user.click(screen.getByRole("button", { name: "Add a task" }));
		const empty = screen.getByRole("button", { name: "Add a task to UI" });

		// The third day of the axis: 3 December.
		fireEvent.click(empty, { clientX: 2 * 48 + 10, detail: 1 });

		await waitFor(
			() =>
				expect(working.source().split("\n").slice(-2)).toEqual([
					"  Editing :u2, after u1, 2d",
					"  New task :t5, 2026-12-03, 1d",
				]),
			PARSED,
		);

		const field = await screen.findByRole("textbox", { name: "Task name" }, PARSED);
		expect(field).toHaveValue("New task");
		await user.clear(field);
		await user.type(field, "Ship it{Enter}");

		await waitFor(
			() => expect(working.source()).toContain("\n  Ship it :t5, 2026-12-03, 1d"),
			PARSED,
		);
		expect(row("Ship it")).toHaveAttribute("data-added", "me");
		expect(screen.getByRole("button", { name: "Select" })).toHaveAttribute("aria-pressed", "true");
	}, 30_000);

	it("holds Edit, Duplicate and Delete in the task's toolbar, then Comment, where the person may comment", async () => {
		const user = userEvent.setup();
		const working = await opened(PLAIN);

		await user.click(barOf("Editing"));
		const toolbar = screen.getByRole("toolbar", { name: "Task" });
		expect(
			within(toolbar)
				.getAllByRole("button")
				.map((button) => button.getAttribute("aria-label") ?? button.textContent),
		).toEqual(["Edit", "Duplicate", "Delete", "Comment"]);

		await user.click(within(toolbar).getByRole("button", { name: "Duplicate" }));
		await waitFor(
			() =>
				expect(working.source().split("\n").slice(-2)).toEqual([
					"  Editing :u2, after u1, 2d",
					"  Editing :t5, after u1, 2d",
				]),
			PARSED,
		);

		await user.click(barOf("Contract"));
		await user.click(
			within(screen.getByRole("toolbar", { name: "Task" })).getByRole("button", { name: "Delete" }),
		);
		await waitFor(
			() =>
				expect(said()).toHaveTextContent("Another task starts after Contract: change it first."),
			PARSED,
		);
		expect(working.source()).toContain("Contract :s1");
	}, 30_000);
});

describe("the keys on a task", () => {
	it("moves its start a day, or a week with Shift; its end with Option; its row with Option and up or down", async () => {
		const user = userEvent.setup();
		const working = await opened(PLAIN);

		row("Contract").focus();
		await user.keyboard("{ArrowRight}");
		await waitFor(
			() => expect(lineOf(working.source(), "Contract")).toBe("Contract :s1, 2026-12-02, 2d"),
			PARSED,
		);

		await user.keyboard("{Shift>}{ArrowRight}{/Shift}");
		await waitFor(
			() => expect(lineOf(working.source(), "Contract")).toBe("Contract :s1, 2026-12-09, 2d"),
			PARSED,
		);

		await user.keyboard("{Alt>}{ArrowRight}{/Alt}");
		await waitFor(
			() => expect(lineOf(working.source(), "Contract")).toBe("Contract :s1, 2026-12-09, 3d"),
			PARSED,
		);

		await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
		await waitFor(
			() =>
				expect(
					working
						.source()
						.split("\n")
						.slice(3, 6)
						.map((line) => line.trim()),
				).toEqual([
					"section Server",
					"Server and agent text :s2, after s1, 2d",
					"Contract :s1, 2026-12-09, 3d",
				]),
			PARSED,
		);

		// It keeps the focus where it went, and moves on into the next section.
		await waitFor(() => expect(row("Contract")).toHaveFocus(), PARSED);
		await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
		await waitFor(
			() =>
				expect(
					working
						.source()
						.split("\n")
						.slice(4, 7)
						.map((line) => line.trim()),
				).toEqual([
					"Server and agent text :s2, after s1, 2d",
					"section UI",
					"Contract :s1, 2026-12-09, 3d",
				]),
			PARSED,
		);

		await waitFor(() => expect(row("Contract")).toHaveFocus(), PARSED);
		await user.keyboard("{Enter}");
		expect(screen.getByRole("textbox", { name: "Task name" })).toHaveValue("Contract");
	}, 30_000);

	it("says a task that starts after another moves with it, and deletes and duplicates", async () => {
		const user = userEvent.setup();
		const working = await opened(PLAIN);

		row("Server and agent text").focus();
		await user.keyboard("{ArrowRight}");
		await waitFor(() => expect(said()).toHaveTextContent("Starts after Contract"), PARSED);
		expect(working.source()).toBe(PLAIN);

		row("Editing").focus();
		await user.keyboard("{Meta>}d{/Meta}");
		await waitFor(
			() => expect(working.source()).toContain("\n  Editing :t5, after u1, 2d"),
			PARSED,
		);

		await waitFor(
			() => expect(screen.getAllByRole("group", { name: /^Editing,/ })).toHaveLength(2),
			PARSED,
		);
		screen.getAllByRole("group", { name: /^Editing,/ })[1]?.focus();
		await user.keyboard("{Delete}");
		await waitFor(() => expect(working.source()).toBe(PLAIN), PARSED);
	}, 30_000);
});

/** Two tasks, neither after the other, each with an id. */
const APART = [
	"gantt",
	"  dateFormat YYYY-MM-DD",
	"  section Server",
	"  Contract :s1, 2026-12-01, 2d",
	"  Release :r1, 2026-12-05, 2d",
].join("\n");

/** Three tasks with no id in the source: Mermaid numbers them in order, `task1` first. */
const UNNAMED = [
	"gantt",
	"  dateFormat YYYY-MM-DD",
	"  section Server",
	"  Contract :2026-12-01, 2d",
	"  Server text :2026-12-03, 2d",
	"  Release :2026-12-05, 2d",
].join("\n");

/** Sam's edit as the room relays it, the first here: `was`, once in the source, is `now`. */
const samMakes = (working: WorkingDocument, was: string, now: string) => {
	const from = working.source().indexOf(was);
	expect(from).not.toBe(-1);

	act(() => {
		working.admitted("c1", ADA.id);
		working.attach(() => {});
		working.receive({
			v: 1,
			t: "edited",
			at: { block: 1, version: 1, rev: working.rev() + 1 },
			changes: [{ from, to: from + was.length, insert: now }],
			says: "changed the chart",
			by: "sam",
			client: "c-sam",
		});
	});
};

const PRESSED = { clientX: 300, clientY: 300, pointerId: 1, button: 0, isPrimary: true };

/** A bar pressed and dragged two days on, still held; what comes back lets it go. */
const hold = (name: string) => {
	const bar = barOf(name);
	fireEvent.pointerDown(bar, PRESSED);
	fireEvent.pointerMove(bar, { ...PRESSED, clientX: PRESSED.clientX + 2 * 48 });

	return () => fireEvent.pointerUp(bar, { ...PRESSED, clientX: PRESSED.clientX + 2 * 48 });
};

describe("a task somebody else deletes meanwhile", () => {
	it("says and shows that it has gone where its bar is let go before the chart is drawn again", async () => {
		const working = await opened(APART);
		const letGo = hold("Release");
		samMakes(working, "\n  Release :r1, 2026-12-05, 2d", "");
		const after = working.source();
		letGo();

		await waitFor(() => expect(said()).toHaveTextContent("Release is no longer in the chart."));
		expect(said()).not.toHaveClass("sr-only");
		expect(working.source()).toBe(after);
	}, 30_000);

	it.each([
		["its start", { key: "ArrowRight" }],
		["its end", { key: "ArrowRight", altKey: true }],
		["its row", { key: "ArrowUp", altKey: true }],
		["a copy", { key: "d", metaKey: true }],
		["deleting it", { key: "Delete" }],
	])(
		"says that it has gone for a key: %s",
		async (_what, key) => {
			const working = await opened(APART);
			samMakes(working, "\n  Release :r1, 2026-12-05, 2d", "");
			const after = working.source();
			fireEvent.keyDown(row("Release"), key);

			await waitFor(() => expect(said()).toHaveTextContent("Release is no longer in the chart."));
			expect(working.source()).toBe(after);
		},
		30_000,
	);

	it("says that it has gone where the chart is drawn without it under the person's hand", async () => {
		const working = await opened(APART);
		hold("Release");
		samMakes(working, "\n  Release :r1, 2026-12-05, 2d", "");

		await waitFor(
			() => expect(said()).toHaveTextContent("Release is no longer in the chart."),
			PARSED,
		);
		expect(screen.queryByRole("group", { name: /^Release,/ })).toBeNull();

		// The drag is over: the next bar moves by its own drag.
		drag(barOf("Contract"), 48);
		await waitFor(
			() => expect(lineOf(working.source(), "Contract")).toBe("Contract :s1, 2026-12-02, 2d"),
			PARSED,
		);
	}, 30_000);

	it("says that it has gone where its name was open to edit", async () => {
		const user = userEvent.setup();
		const working = await opened(APART);
		await user.dblClick(within(row("Release")).getByText("Release"));
		await user.type(screen.getByRole("textbox", { name: "Task name" }), " two");
		samMakes(working, "\n  Release :r1, 2026-12-05, 2d", "");

		await waitFor(
			() => expect(said()).toHaveTextContent("Release is no longer in the chart."),
			PARSED,
		);
	}, 30_000);

	it("moves the bar that was dragged, not the next, where the tasks have no ids", async () => {
		const working = await opened(UNNAMED);
		const letGo = hold("Server text");
		samMakes(working, "  Contract :2026-12-01, 2d\n", "");
		letGo();

		await waitFor(
			() => expect(lineOf(working.source(), "Server text")).toBe("Server text :2026-12-05, 2d"),
			PARSED,
		);
		expect(lineOf(working.source(), "Release")).toBe("Release :2026-12-05, 2d");
	}, 30_000);

	it("goes on with a bar's drag where the chart is drawn with the task's number on the next", async () => {
		const working = await opened(UNNAMED);
		const letGo = hold("Server text");
		const { left } = barOf("Server text").style;
		samMakes(working, "  Contract :2026-12-01, 2d\n", "");
		await waitFor(() => expect(row("Server text").dataset["task"]).toBe("task1"), PARSED);

		// The chart begins with it now, and it is still drawn two days on, and the next one where it is.
		expect(left).toBe(`${4 * 48}px`);
		expect(barOf("Server text").style.left).toBe(`${2 * 48}px`);
		expect(barOf("Release").style.left).toBe(`${2 * 48}px`);
		letGo();

		await waitFor(
			() => expect(lineOf(working.source(), "Server text")).toBe("Server text :2026-12-05, 2d"),
			PARSED,
		);
		expect(lineOf(working.source(), "Release")).toBe("Release :2026-12-05, 2d");
	}, 30_000);

	it("goes on with a task the person renamed themselves, though it has no id", async () => {
		const user = userEvent.setup();
		const working = await opened(UNNAMED);
		await user.dblClick(within(row("Release")).getByText("Release"));
		const field = screen.getByRole("textbox", { name: "Task name" });
		await user.clear(field);
		await user.type(field, "Launch");
		const drawn = row("Release");

		// Both before the chart is drawn again.
		fireEvent.keyDown(field, { key: "Enter" });
		fireEvent.keyDown(drawn, { key: "ArrowRight" });

		await waitFor(
			() => expect(lineOf(working.source(), "Launch")).toBe("Launch :2026-12-06, 2d"),
			PARSED,
		);
	}, 30_000);

	it("renames the section whose name was edited, not the next", async () => {
		const user = userEvent.setup();

		const working = await opened(
			`${UNNAMED}\n  section UI\n  Colours :2026-12-01, 1d\n  section Docs`,
		);

		await user.dblClick(screen.getByText("UI"));
		const field = screen.getByRole("textbox", { name: "Section name" });
		await user.clear(field);
		await user.type(field, "Interface");

		samMakes(working, UNNAMED.slice(UNNAMED.indexOf("  section Server")) + "\n", "");
		fireEvent.keyDown(field, { key: "Enter" });

		await waitFor(() => expect(working.source()).toContain("section Interface\n"), PARSED);
		expect(working.source()).toContain("section Docs");
	}, 30_000);

	it("says so where somebody's change left a source no chart can be drawn from", async () => {
		const working = await opened(APART);
		const letGo = hold("Release");
		samMakes(working, "gantt\n", "gant\n");
		letGo();

		await waitFor(() => expect(said()).toHaveTextContent("Fix the source to edit the drawing"));
	}, 30_000);
});

/** Three tasks with no id in the source: Mermaid numbers them in order, `task1` first. */
const NUMBERED = [
	"gantt",
	"  dateFormat YYYY-MM-DD",
	"  section Server",
	"  Contract :2026-12-01, 2d",
	"  Server text :2026-12-03, 2d",
	"  Release :2026-12-05, 2d",
].join("\n");

const [CONTRACT = "", SERVER_TEXT = "", RELEASE = ""] = NUMBERED.split("\n")
	.slice(3)
	.map((line) => line.trim());

/** The tasks of a source of one section, a line each. */
const tasksOf = (working: WorkingDocument): ReadonlyArray<string> =>
	working
		.source()
		.split("\n")
		.slice(3)
		.map((line) => line.trim());

const UP = { key: "ArrowUp", altKey: true };

describe("tasks with no id, which Mermaid numbers anew as one goes or moves", () => {
	it("moves the same row twice, one key right after the other", async () => {
		const working = await opened(NUMBERED);
		const release = row("Release");
		fireEvent.keyDown(release, UP);
		fireEvent.keyDown(release, UP);

		await waitFor(() => expect(tasksOf(working)).toEqual([RELEASE, CONTRACT, SERVER_TEXT]), PARSED);
	}, 30_000);

	it("keeps the focus and the selection on the row that moved, for the next key", async () => {
		const user = userEvent.setup();
		const working = await opened(NUMBERED);
		row("Release").focus();
		await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
		await waitFor(() => expect(row("Release").dataset["task"]).toBe("task2"), PARSED);
		expect(row("Release")).toHaveFocus();
		expect(within(row("Release")).getByRole("toolbar", { name: "Task" })).toBeInTheDocument();

		await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
		await waitFor(() => expect(row("Release").dataset["task"]).toBe("task1"), PARSED);
		expect(tasksOf(working)).toEqual([RELEASE, CONTRACT, SERVER_TEXT]);
		expect(row("Release")).toHaveFocus();

		await user.keyboard("{Delete}");
		await waitFor(() => expect(tasksOf(working)).toEqual([CONTRACT, SERVER_TEXT]), PARSED);
	}, 30_000);

	it("brings a row that a key moved back into view, as the focus never left it", async () => {
		const brought = vi.spyOn(Element.prototype, "scrollIntoView");
		const user = userEvent.setup();
		await opened(NUMBERED);
		const moved = row("Release");
		moved.focus();
		brought.mockClear();
		await user.keyboard("{Alt>}{ArrowUp}{/Alt}");
		await waitFor(() => expect(row("Release").dataset["task"]).toBe("task2"), PARSED);

		expect(row("Release")).toBe(moved);
		expect(brought.mock.contexts).toEqual([moved]);
		brought.mockRestore();
	}, 30_000);

	it("says an edit made twice in a row twice", async () => {
		const user = userEvent.setup();
		const working = await opened(NUMBERED);
		row("Release").focus();
		await user.keyboard("{ArrowRight}");
		await waitFor(() => expect(said()).toHaveTextContent("Moved bar Release"), PARSED);
		const { textContent: once } = said();

		await waitFor(() => expect(tasksOf(working)).toContain("Release :2026-12-06, 2d"), PARSED);
		await user.keyboard("{ArrowRight}");
		await waitFor(() => expect(tasksOf(working)).toContain("Release :2026-12-07, 2d"), PARSED);
		await waitFor(() => expect(said().textContent).not.toBe(once));
		expect(said()).toHaveTextContent("Moved bar Release");
	}, 30_000);

	it("names the last day of a task, also where the source gives that day itself", async () => {
		await opened(
			[
				"gantt",
				"  dateFormat YYYY-MM-DD",
				"  inclusiveEndDates",
				"  section Server",
				"  Contract :2026-12-01, 2026-12-03",
			].join("\n"),
		);
		expect(row("Contract")).toHaveAccessibleName("Contract, 1 to 3 December, 3 days");
	}, 30_000);

	it("takes the focus from a deleted task to the one in its place, else the one before, else the chart", async () => {
		const user = userEvent.setup();
		const working = await opened(NUMBERED);
		row("Server text").focus();
		await user.keyboard("{Delete}");
		await waitFor(() => expect(row("Release")).toHaveFocus(), PARSED);
		expect(tasksOf(working)).toEqual([CONTRACT, RELEASE]);

		// The key still held down deletes no more.
		fireEvent.keyDown(row("Release"), { key: "Delete", repeat: true });
		await pause(300);
		expect(tasksOf(working)).toEqual([CONTRACT, RELEASE]);

		await user.keyboard("{Delete}");
		await waitFor(() => expect(row("Contract")).toHaveFocus(), PARSED);
		await user.keyboard("{Delete}");
		await waitFor(
			() => expect(screen.getByRole("figure", { name: "A gantt chart" })).toHaveFocus(),
			PARSED,
		);
	}, 30_000);

	it("takes the focus to the next task where Delete is pressed twice, or a task comes in above", async () => {
		const working = await opened(NUMBERED);
		const going = row("Server text");
		going.focus();
		fireEvent.keyDown(going, { key: "Delete" });
		fireEvent.keyDown(going, { key: "Delete" });
		await waitFor(() => expect(tasksOf(working)).toEqual([CONTRACT, RELEASE]), PARSED);

		act(() => {
			const at = working.source().indexOf("  Contract");

			working.edit({
				changes: [{ from: at, to: at, insert: "  Design :2026-11-30, 1d\n" }],
				says: "added task Design",
			});
		});
		await waitFor(() => expect(row("Design")).toBeVisible(), PARSED);
		await waitFor(() => expect(row("Release")).toHaveFocus(), PARSED);
		expect(said()).not.toHaveTextContent("no longer in the chart");
	}, 30_000);

	it("deletes a task that has come in where another was deleted just now", async () => {
		const working = await opened(NUMBERED);
		row("Release").focus();
		fireEvent.keyDown(row("Release"), { key: "Delete" });
		await act(async () => {
			while (tasksOf(working).includes(RELEASE)) {
				await Promise.resolve();
			}

			// Before the chart is drawn without the one, so that the other takes its row's key.
			samMakes(working, SERVER_TEXT, `${SERVER_TEXT}\n  Design :2026-12-05, 2d`);
		});
		await waitFor(() => expect(row("Design")).toBeVisible(), PARSED);

		row("Design").focus();
		fireEvent.keyDown(row("Design"), { key: "Delete" });
		await waitFor(() => expect(tasksOf(working)).toEqual([CONTRACT, SERVER_TEXT]), PARSED);
	}, 30_000);

	it("leaves the focus where it is when another task than its own is deleted", async () => {
		const working = await opened(NUMBERED);
		row("Release").focus();
		fireEvent.keyDown(row("Contract"), { key: "Delete" });
		await waitFor(() => expect(tasksOf(working)).toEqual([SERVER_TEXT, RELEASE]), PARSED);
		await waitFor(
			() => expect(screen.queryByRole("group", { name: /^Contract,/ })).toBeNull(),
			PARSED,
		);
		expect(row("Release")).toHaveFocus();
	}, 30_000);

	it("deletes two, one right after the other, and moves the one after a deleted one", async () => {
		const working = await opened(NUMBERED);
		const next = row("Server text");
		fireEvent.keyDown(row("Contract"), { key: "Delete" });
		fireEvent.keyDown(next, { key: "Delete" });
		await waitFor(() => expect(tasksOf(working)).toEqual([RELEASE]), PARSED);

		cleanup();
		const again = await opened(NUMBERED);
		const after = row("Server text");
		fireEvent.keyDown(row("Contract"), { key: "Delete" });
		fireEvent.keyDown(after, { key: "ArrowRight" });
		await waitFor(
			() => expect(tasksOf(again)).toEqual(["Server text :2026-12-04, 2d", RELEASE]),
			PARSED,
		);
	}, 60_000);

	it("changes nothing for a second key on a task that went, and says that it has gone", async () => {
		const working = await opened(NUMBERED);
		const contract = row("Contract");
		fireEvent.keyDown(contract, { key: "Delete" });
		fireEvent.keyDown(contract, { key: "Delete" });

		await waitFor(
			() => expect(said()).toHaveTextContent("Contract is no longer in the chart."),
			PARSED,
		);
		expect(tasksOf(working)).toEqual([SERVER_TEXT, RELEASE]);
	}, 30_000);

	it("edits the task with an id, not the one of its name that has none", async () => {
		const working = await opened(
			NUMBERED.replace(CONTRACT, "Review :first, 2026-12-01, 2d").replace("Release", "Review"),
		);

		fireEvent.keyDown(part(document.body, '[data-task="first"]'), { key: "Delete" });

		await waitFor(
			() => expect(tasksOf(working)).toEqual([SERVER_TEXT, "Review :2026-12-05, 2d"]),
			PARSED,
		);
	}, 30_000);

	it("moves the bar that was dragged where somebody moves the row above it below it", async () => {
		const working = await opened(NUMBERED);
		const letGo = hold("Server text");
		samMakes(working, `  ${CONTRACT}\n  ${SERVER_TEXT}\n`, `  ${SERVER_TEXT}\n  ${CONTRACT}\n`);
		letGo();

		await waitFor(
			() => expect(tasksOf(working)).toEqual(["Server text :2026-12-05, 2d", CONTRACT, RELEASE]),
			PARSED,
		);
	}, 30_000);

	it("moves the bar taken hold of before the chart was drawn anew", async () => {
		const working = await opened(NUMBERED);
		const pressed = { clientX: 300, clientY: 300, pointerId: 1, button: 0, isPrimary: true };
		const bar = barOf("Release");
		fireEvent.keyDown(row("Release"), UP);
		fireEvent.pointerDown(bar, pressed);
		fireEvent.pointerMove(bar, { ...pressed, clientX: 348 });
		await waitFor(() => expect(row("Release").dataset["task"]).toBe("task2"), PARSED);
		fireEvent.pointerUp(bar, { ...pressed, clientX: 348 });

		await waitFor(
			() => expect(tasksOf(working)).toEqual([CONTRACT, "Release :2026-12-06, 2d", SERVER_TEXT]),
			PARSED,
		);
	}, 30_000);

	it("ends a row's drag where the chart is drawn with that row moved, and says so", async () => {
		const working = await opened(NUMBERED);
		const grip = part(row("Server text"), "[data-grip]");
		fireEvent.pointerDown(grip, PRESSED);
		fireEvent.pointerMove(grip, { ...PRESSED, clientY: PRESSED.clientY + 40 });
		samMakes(working, `  ${CONTRACT}\n  ${SERVER_TEXT}\n`, `  ${SERVER_TEXT}\n  ${CONTRACT}\n`);

		await waitFor(
			() => expect(said()).toHaveTextContent("The diagram kept changing: try that again."),
			PARSED,
		);
		fireEvent.pointerUp(grip, { ...PRESSED, clientY: PRESSED.clientY + 40 });
		await act(() => pause(50));
		expect(tasksOf(working)).toEqual([SERVER_TEXT, CONTRACT, RELEASE]);
	}, 30_000);

	it.each([
		["goes", ""],
		["moves below it", `  ${SERVER_TEXT}\n  ${CONTRACT}\n`],
	])(
		"keeps an open name with its task, and what was typed, where the row above it %s",
		async (_what, sam) => {
			const user = userEvent.setup();
			const working = await opened(NUMBERED);
			await user.dblClick(within(row("Server text")).getByText("Server text"));
			const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Task name" });
			await user.clear(field);
			await user.type(field, "Server words");
			field.setSelectionRange(2, 4);

			samMakes(working, sam === "" ? `  ${CONTRACT}\n` : `  ${CONTRACT}\n  ${SERVER_TEXT}\n`, sam);
			await waitFor(() => expect(row("Server text").dataset["task"]).toBe("task1"), PARSED);

			const now = within(row("Server text")).getByRole<HTMLInputElement>("textbox");
			expect(now).toBe(field);
			expect(now).toHaveValue("Server words");
			expect(now).toHaveFocus();
			expect([now.selectionStart, now.selectionEnd]).toEqual([2, 4]);

			await user.keyboard("{Enter}");
			await waitFor(() => expect(tasksOf(working)[0]).toBe("Server words :2026-12-03, 2d"), PARSED);
		},
		30_000,
	);

	it("keeps an open section name with its section where the one before it goes", async () => {
		const user = userEvent.setup();
		const working = await opened(`${NUMBERED}\n  section UI\n  Colours :2026-12-01, 1d`);
		await user.dblClick(screen.getByText("UI"));
		const field = screen.getByRole("textbox", { name: "Section name" });
		await user.clear(field);
		await user.type(field, "Screens");
		samMakes(working, `${NUMBERED.slice(NUMBERED.indexOf("  section Server"))}\n`, "");

		await waitFor(() => expect(screen.queryByText("Server")).toBeNull(), PARSED);
		expect(screen.getByRole("textbox", { name: "Section name" })).toBe(field);
		await user.keyboard("{Enter}");
		await waitFor(() => expect(working.source()).toContain("section Screens\n"), PARSED);
	}, 30_000);
});
