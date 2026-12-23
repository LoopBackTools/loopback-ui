import { readFileSync } from "node:fs";
import { join } from "node:path";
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
import { read } from "../src/diagram/mermaid.ts";
import type { ChartModel } from "../src/diagram/model.ts";
import { useWorkings } from "../src/diagram/working.ts";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { Host, readBy, stamped } from "./host.tsx";

/** The sources Mermaid is asked to draw, in order. */
const drawn: Array<string> = [];

// Mermaid as the inbox loads it, but for its drawing, which jsdom can't lay out.
vi.spyOn(mermaid, "render").mockImplementation(async (_id, source) => {
	drawn.push(source);

	return {
		svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>drawn</text></svg>',
		diagramType: "chart",
	};
});

const ADA: Actor = { id: "ada", name: "Ada Lovelace" };

/** Who reads every ask here. */
const READING: Whoami = { space: "acme", actor: ADA, credential: "person" };

const at = new Date(Date.now() - 5 * 60_000).toISOString();

const corpus = (name: string): string =>
	readFileSync(join(import.meta.dirname, "diagram-corpus", name), "utf8");

/** A review of one chart, Ada's, waiting on her, under an id of its own: its own working document. */
const review = (id: string, source: string): ReviewAsk => ({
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
		title: "Webhook retries: proposed queue limit",
		summary: "Change any number and I'll redo the limit from yours.",
		content: [{ type: "diagram", syntax: "mermaid", source }],
	},
});

/** Long enough for Mermaid to load and say what type the diagram is. */
const PARSED = { timeout: 15_000 };

beforeEach(() => {
	drawn.length = 0;
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const show = (ask: ReviewAsk) =>
	render(
		<Host reader={READING}>
			<AskDetail ask={ask} />
		</Host>,
	);

/** The working document diagram mode edits: the one the tab holds for the ask's diagram. */
const workingOf = async (ask: ReviewAsk): Promise<WorkingDocument> => {
	const { result } = renderHook(() => useWorkings(ask), { wrapper: readBy(READING) });
	await waitFor(() => expect(result.current.get(1)).toBeDefined(), PARSED);
	const working = result.current.get(1);

	if (working === undefined) {
		throw new Error("No working document for the diagram.");
	}

	return working;
};

/** The chart's numbers table, once Mermaid has read the chart. */
const numbers = () => screen.findByRole("table", { name: "Numbers" }, PARSED);

/** The table's column headers, as written. */
const headersOf = (table: HTMLElement) =>
	within(table)
		.getAllByRole("columnheader")
		.map((header) => header.textContent);

/** Each row's cells, as their fields show them. */
const rowsOf = (table: HTMLElement) =>
	[...table.querySelectorAll('[role="row"][data-row]')].map((row) =>
		[...row.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-cell]")].map(
			(cell) => cell.value,
		),
	);

/** A cell, by its column's and its row's names, once the table shows it. */
const cell = (name: string) => screen.findByLabelText(name, {}, PARSED);

/** A cell focused, what is typed into it as the browser gives a field its new value, then Enter. */
const enter = (field: HTMLElement, value: string) => {
	act(() => field.focus());
	fireEvent.change(field, { target: { value } });
	fireEvent.keyDown(field, { key: "Enter" });
};

/** The chart a source draws, as Mermaid reads it. */
const chartOf = async (source: string): Promise<ChartModel> => {
	const answer = await read(source);

	if (!answer.ok || answer.value.family !== "chart") {
		throw new Error(`Not a chart:\n${source}`);
	}

	return answer.value;
};

/** That the working source changed, and what Mermaid reads of it. */
const edited = async (working: WorkingDocument, was: string): Promise<ChartModel> => {
	await waitFor(() => expect(working.source()).not.toBe(was), PARSED);

	return chartOf(working.source());
};

interface Case {
	readonly file: string;
	readonly headers: ReadonlyArray<string>;
	readonly rows: ReadonlyArray<ReadonlyArray<string>>;
	/** A number's cell, by its column's and row's names; what is typed in it; where the model keeps it. */
	readonly cell: string;
	readonly typed: number;
	readonly at: readonly [row: number, value: number];
}

/** Each chart type's corpus source, its table as spec §7.6 lays it out, and one number changed. */
const CASES: ReadonlyArray<readonly [string, Case]> = [
	[
		"pie",
		{
			file: "pie.mmd",
			headers: ["Name", "Value"],
			rows: [
				["Applied", "86"],
				["Dead-lettered", "4"],
				["Retrying", "10"],
			],
			cell: "Value, Applied",
			typed: 90,
			at: [0, 0],
		},
	],
	[
		"xychart",
		{
			file: "xychart.mmd",
			headers: ["Name", "mon", "tue", "wed"],
			rows: [
				["", "12", "40", "33"],
				["", "10", "30", "30"],
			],
			cell: "tue, Series 1",
			typed: 41,
			at: [0, 2],
		},
	],
	[
		"quadrantChart",
		{
			file: "quadrantChart.mmd",
			headers: ["Name", "x", "y"],
			rows: [
				["Campaign A", "0.3", "0.6"],
				["Campaign B", "0.45", "0.23"],
			],
			cell: "x, Campaign B",
			typed: 0.25,
			at: [1, 0],
		},
	],
	[
		"sankey",
		{
			file: "sankey.mmd",
			headers: ["From", "To", "Value"],
			rows: [
				["Webhooks", "Applied", "86"],
				["Webhooks", "Retried", "14"],
				["Retried", "Applied", "10"],
				["Retried", "Dead letters", "4"],
			],
			cell: "Value, Retried to Dead letters",
			typed: 5,
			at: [3, 1],
		},
	],
	[
		"radar",
		{
			file: "radar.mmd",
			headers: ["Name", "Speed", "Cost", "Safety"],
			rows: [
				["Plan A", "1", "2", "3"],
				["Plan B", "3", "2", "1"],
			],
			cell: "Cost, Plan B",
			typed: 4,
			at: [1, 1],
		},
	],
	[
		"treemap",
		{
			file: "treemap.mmd",
			headers: ["Name", "Value"],
			rows: [
				["Billing / Webhooks", "30"],
				["Billing / Ledger", "50"],
				["Other / Docs", "20"],
			],
			cell: "Value, Billing / Ledger",
			typed: 55,
			at: [1, 0],
		},
	],
	[
		"packet",
		{
			file: "packet.mmd",
			headers: ["First bit", "Last bit", "Label"],
			rows: [
				["0", "15", "Source Port"],
				["16", "31", "Destination Port"],
				["32", "63", "Sequence Number"],
			],
			cell: "Last bit, Sequence Number",
			typed: 95,
			at: [2, 1],
		},
	],
	[
		"journey",
		{
			file: "journey.mmd",
			headers: ["Name", "Score", "People"],
			rows: [
				["Enter card", "3", "Customer"],
				["Confirm", "5", "Customer, Stripe"],
			],
			cell: "Score, Enter card",
			typed: 4,
			at: [0, 0],
		},
	],
	[
		"venn",
		{
			file: "venn.mmd",
			headers: ["Sets", "Size", "Label"],
			rows: [
				["A", "10", "Webhooks"],
				["B", "6", "Retries"],
				["A,B", "3", ""],
			],
			cell: "Size, Retries",
			typed: 7,
			at: [1, 0],
		},
	],
	[
		"wardley",
		{
			file: "wardley.mmd",
			headers: ["Name", "Visibility", "Evolution"],
			rows: [
				["Customer", "0.95", "0.6"],
				["Ledger", "0.4", "0.8"],
			],
			cell: "Evolution, Ledger",
			typed: 0.7,
			at: [1, 1],
		},
	],
];

describe("the numbers table", () => {
	it.each(CASES)(
		"%s: a row for each item, spec §7.6's columns, and a number changed reads back as typed",
		async (type, each) => {
			const ask = review(`chart-${type}`, corpus(each.file));
			show(ask);
			const working = await workingOf(ask);
			const table = await numbers();
			expect(headersOf(table)).toEqual(each.headers);
			expect(rowsOf(table)).toEqual(each.rows);

			const was = working.source();
			enter(await cell(each.cell), String(each.typed));
			const [row, value] = each.at;
			expect((await edited(working, was)).rows[row]?.values[value]).toBe(each.typed);
		},
		30_000,
	);

	it("has the xychart's y axis under the table, its range changed as typed", async () => {
		const ask = review("chart-range", corpus("xychart.mmd"));
		show(ask);
		const working = await workingOf(ask);
		await numbers();
		expect(await cell("Y axis from")).toHaveValue(0);
		expect(await cell("Y axis to")).toHaveValue(100);

		// Its least must stay under its most.
		const was = working.source();
		enter(await cell("Y axis to"), "0");
		expect(await screen.findByText("The y axis starts below where it ends.")).toBeVisible();
		expect(working.source()).toBe(was);

		enter(await cell("Y axis to"), "120");
		expect((await edited(working, was)).range).toEqual({ min: 0, max: 120 });
	}, 30_000);
});

describe("the bounds of a cell", () => {
	it.each([
		["quadrantChart.mmd", "x, Campaign A", "1.5", "x and y go from 0 to 1."],
		["wardley.mmd", "Visibility, Customer", "-0.1", "Visibility and evolution go from 0 to 1."],
		["journey.mmd", "Score, Enter card", "6", "A score goes from 1 to 5."],
		["journey.mmd", "Score, Confirm", "2.5", "A score is a whole number."],
		["packet.mmd", "Last bit, Sequence Number", "70.5", "Bits are whole numbers."],
		["pie.mmd", "Value, Retrying", "-3", "A slice can't be under 0."],
		["pie.mmd", "Value, Applied", "", "A number goes here."],
	])(
		"%s refuses %s at %s, and writes nothing",
		async (file, name, typed, why) => {
			const ask = review(`bounds-${file}-${name}-${typed}`, corpus(file));
			show(ask);
			const working = await workingOf(ask);
			const field = await cell(name);
			const was = working.source();
			enter(field, typed);
			expect(await screen.findByText(why)).toBeVisible();
			expect(field).toHaveAttribute("aria-invalid", "true");
			expect(field).toHaveFocus();
			expect(working.source()).toBe(was);
		},
		30_000,
	);

	it("says each number field's bounds to the browser", async () => {
		show(review("bounds-attributes", corpus("journey.mmd")));
		const score = await cell("Score, Enter card");
		expect(score).toHaveAttribute("min", "1");
		expect(score).toHaveAttribute("max", "5");
		expect(score).toHaveAttribute("step", "1");
	}, 30_000);

	it("keeps a packet's bits in order, moving the next field's first bit with a last bit", async () => {
		const ask = review("bounds-packet-order", corpus("packet.mmd"));
		show(ask);
		const working = await workingOf(ask);
		const was = working.source();

		// Past the next field's last bit would leave it none.
		enter(await cell("Last bit, Source Port"), "40");
		expect(
			await screen.findByText("Bits go in order: Source Port's last bit goes from 0 to 30."),
		).toBeVisible();
		expect(working.source()).toBe(was);

		// The first field starts at bit 0.
		enter(await cell("First bit, Source Port"), "2");
		expect(await screen.findByText("The first field starts at bit 0.")).toBeVisible();
		expect(working.source()).toBe(was);

		enter(await cell("Last bit, Source Port"), "11");
		const model = await edited(working, was);
		expect(model.rows.map((row) => row.values)).toEqual([
			[0, 11],
			[12, 31],
			[32, 63],
		]);

		// One edit, one step of the history.
		expect(screen.getByRole("button", { name: "Undo" })).not.toHaveAttribute("aria-disabled");
		act(() => {
			working.undo();
		});
		expect(working.source()).toBe(was);
	}, 30_000);
});

describe("names", () => {
	it("refuses an empty name before writing it", async () => {
		const ask = review("names-empty", corpus("pie.mmd"));
		show(ask);
		const working = await workingOf(ask);
		const name = await cell("Name, Applied");
		const was = working.source();
		enter(name, "  ");
		expect(await screen.findByText("Give it a name.")).toBeVisible();
		expect(name).toHaveAttribute("aria-invalid", "true");
		expect(working.source()).toBe(was);
	}, 30_000);

	it("renames a row as typed", async () => {
		const ask = review("names-rename", corpus("pie.mmd"));
		show(ask);
		const working = await workingOf(ask);
		const was = working.source();
		enter(await cell("Name, Retrying"), "Waiting");
		expect((await edited(working, was)).rows[2]?.label).toBe("Waiting");
	}, 30_000);
});

describe("the table's keys", () => {
	it("moves along with Tab and Shift-Tab, and down with Enter", async () => {
		const user = userEvent.setup();
		show(review("keys-tab", corpus("radar.mmd")));
		const speed = await cell("Speed, Plan A");
		act(() => speed.focus());

		await user.tab();
		expect(await cell("Cost, Plan A")).toHaveFocus();
		await user.tab();
		expect(await cell("Safety, Plan A")).toHaveFocus();
		await user.tab({ shift: true });
		expect(await cell("Cost, Plan A")).toHaveFocus();

		fireEvent.keyDown(await cell("Cost, Plan A"), { key: "Enter" });
		const below = await cell("Cost, Plan B");
		await waitFor(() => expect(below).toHaveFocus());
	}, 30_000);

	it("stays on a cell Tab would leave with a number out of bounds", async () => {
		const user = userEvent.setup();
		const ask = review("keys-tab-refused", corpus("quadrantChart.mmd"));
		show(ask);
		const working = await workingOf(ask);
		const x = await cell("x, Campaign A");
		act(() => x.focus());
		fireEvent.change(x, { target: { value: "2" } });
		await user.tab();
		expect(x).toHaveFocus();
		expect(await screen.findByText("x and y go from 0 to 1.")).toBeVisible();
		expect(working.source()).toBe(corpus("quadrantChart.mmd"));
	}, 30_000);
});

describe("rows", () => {
	it("adds a row once it has a name, and deletes one", async () => {
		const user = userEvent.setup();
		const ask = review("rows-add", corpus("pie.mmd"));
		show(ask);
		const working = await workingOf(ask);
		await numbers();
		const was = working.source();

		fireEvent.click(screen.getByRole("button", { name: "Add a row" }));
		const name = await cell("Name, New row");
		expect(name).toHaveFocus();

		// Nothing is written until it has a name.
		fireEvent.keyDown(name, { key: "Enter" });
		expect(await screen.findByText("Give it a name.")).toBeVisible();
		expect(working.source()).toBe(was);

		fireEvent.change(name, { target: { value: "Lost" } });
		await user.tab();
		const value = await cell("Value, New row");
		expect(value).toHaveFocus();
		enter(value, "3");

		const added = await edited(working, was);
		expect(added.rows.at(-1)).toEqual({ label: "Lost", values: [3] });

		const before = working.source();
		fireEvent.click(await screen.findByRole("button", { name: "Delete Retrying" }));
		const deleted = await edited(working, before);
		expect(deleted.rows.map((row) => row.label)).toEqual(["Applied", "Dead-lettered", "Lost"]);
	}, 30_000);

	it("adds a packet's field after the last, from the bit after it", async () => {
		const ask = review("rows-packet", corpus("packet.mmd"));
		show(ask);
		const working = await workingOf(ask);
		await numbers();
		const was = working.source();

		// Only the last field can go: any other would leave a gap in the bits.
		expect(screen.queryByRole("button", { name: "Delete Source Port" })).toBeNull();
		expect(screen.getByRole("button", { name: "Delete Sequence Number" })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "Add a row" }));
		expect(await cell("First bit, New row")).toHaveValue(64);
		enter(await cell("Label, New row"), "Ack");
		expect((await edited(working, was)).rows.at(-1)).toEqual({ label: "Ack", values: [64, 71] });
	}, 30_000);

	it("has no Add a row or Delete where the chart's items are fixed", async () => {
		show(review("rows-fixed", corpus("venn.mmd")));
		await numbers();
		expect(screen.queryByRole("button", { name: "Add a row" })).toBeNull();
		expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
		expect(await cell("Sets, Webhooks")).toHaveAttribute("readonly");
	}, 30_000);
});

describe("the person's edits", () => {
	it("edges a changed cell in white, and an added row on its left", async () => {
		const ask = review("marks", corpus("pie.mmd"));
		show(ask);
		const working = await workingOf(ask);
		const applied = await cell("Value, Applied");
		expect(applied).not.toHaveAttribute("data-edit");

		const was = working.source();
		enter(applied, "90");
		await edited(working, was);
		await waitFor(() => expect(applied).toHaveAttribute("data-edit", "me"), PARSED);
		expect(await cell("Value, Retrying")).not.toHaveAttribute("data-edit");
		expect(await cell("Name, Applied")).not.toHaveAttribute("data-edit");

		const before = working.source();
		fireEvent.click(screen.getByRole("button", { name: "Add a row" }));
		fireEvent.change(await cell("Name, New row"), { target: { value: "Lost" } });
		enter(await cell("Value, New row"), "3");
		await edited(working, before);

		const table = await numbers();

		await waitFor(
			() =>
				expect(table.querySelector('[role="row"][data-row="3"]')).toHaveAttribute(
					"data-added",
					"me",
				),
			PARSED,
		);
		expect(table.querySelector('[role="row"][data-row="0"]')).not.toHaveAttribute("data-added");
		// An added row's cells are its own, and edged by the row.
		expect(await cell("Value, Lost")).not.toHaveAttribute("data-edit");
	}, 30_000);
});

describe("the drawing", () => {
	it("is drawn again 150 ms after a change, and not before", async () => {
		// A source no other test draws: each is drawn once a file, however often it is shown.
		const source = corpus("pie.mmd").replace("Retries by outcome", "Redrawn");
		const ask = review("redraw", source);
		show(ask);
		const working = await workingOf(ask);
		const field = await cell("Value, Applied");
		await waitFor(() => expect(drawn).toContain(source), PARSED);

		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const was = working.source();
		enter(field, "90");

		// The edit lands at once, but the drawing waits.
		for (let step = 0; step < 50 && working.source() === was; step += 1) {
			await act(() => vi.advanceTimersByTimeAsync(0));
		}

		const now = working.source();
		expect(now).not.toBe(was);
		await act(() => vi.advanceTimersByTimeAsync(149));
		expect(drawn).not.toContain(now);
		await act(() => vi.advanceTimersByTimeAsync(1));

		for (let step = 0; step < 50 && !drawn.includes(now); step += 1) {
			await act(() => vi.advanceTimersByTimeAsync(0));
		}

		expect(drawn).toContain(now);
	}, 30_000);
});
