import { diagramPositions } from "@loopbacktools/client";
import type { Actor, Audience, ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WallsContext } from "../src/context.tsx";
import type { Walled } from "../src/context.tsx";
import { AskDetail } from "../src/detail.tsx";
import { patchSteps, plainArrow } from "../src/diagram/canvas/edits.ts";
import type { Step } from "../src/diagram/canvas/edits.ts";
import { PartToolbar } from "../src/diagram/canvas/toolbar.tsx";
import { read } from "../src/diagram/mermaid.ts";
import { layoutOf } from "../src/diagram/positions.ts";
import type { CanvasModel } from "../src/diagram/model.ts";
import { applyChanges } from "../src/diagram/patch.ts";
import { useWorkings } from "../src/diagram/working.ts";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { Host, stamped } from "./host.tsx";

/**
 * Editing a box-and-arrow diagram on the canvas (spec §7.3, §7.8), through diagram mode as the person
 * meets it: each edit is read back by parsing the working source it leaves.
 */

const ADA: Actor = { id: "ada", name: "Ada Lovelace" };
const PRIYA: Actor = { id: "priya", name: "Priya" };
const SEEING: Audience = { workspace: true, groups: [], canDecide: false };

const at = new Date(Date.now() - 5 * 60_000).toISOString();

/** Long enough for Mermaid to load and read the diagram, and ELK to lay it out. */
const PARSED = { timeout: 15_000 };

/** Three boxes, laid out by ELK. */
const FLOW = [
	"flowchart TD",
	'  stripe["Stripe<br>Outside"] -->|POST| webhooks["webhooks<br>Worker"]',
	'  webhooks -->|on failure| retries["RETRIES<br>Queue"]',
].join("\n");

/** The same three, each where the source puts it. */
const PLACED = [
	"---",
	"positions:",
	"  stripe: [0, 0]",
	"  webhooks: [300, 0]",
	"  retries: [300, 150]",
	"---",
	FLOW,
].join("\n");

/** Webhooks and RETRIES in a group, Stripe outside it, each where the source puts it. */
const GROUPED = [
	"---",
	"positions:",
	"  stripe: [0, 0]",
	"  webhooks: [400, 0]",
	"  retries: [400, 150]",
	"---",
	"flowchart TD",
	'  stripe["Stripe<br>Outside"]',
	"  subgraph billing[Billing]",
	'    webhooks["webhooks<br>Worker"]',
	'    retries["RETRIES<br>Queue"]',
	"  end",
	"  stripe -->|POST| webhooks",
	"  webhooks -->|on failure| retries",
].join("\n");

/** Board 1's source (plan, Fixtures). */
const BOARD = [
	"flowchart LR",
	'  stripe["Stripe<br>Outside"]',
	'  webhooks["webhooks<br>Worker"]',
	'  ledger[("LEDGER<br>D1 database")]',
	'  retries["RETRIES<br>Queue · 2s → 64s"]',
	'  retrier["retrier<br>Worker"]',
	'  dead_letters["DEAD_LETTERS<br>R2 bucket"]',
	"  stripe -->|POST| webhooks",
	"  webhooks -->|apply| ledger",
	"  webhooks -->|on failure| retries",
	"  retries --> retrier",
	"  retrier -.->|retry apply| ledger",
	"  retrier -->|after 6 attempts| dead_letters",
	"",
].join("\n");

/** A review of one diagram, Ada's own, waiting on her, under an id no other test uses. */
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
		title: "Webhook retries: proposed architecture",
		summary: "Failed webhooks go to a queue and retry with backoff.",
		content: [{ type: "diagram", syntax: "mermaid", source }],
	},
});

/** The working document diagram mode edits, as the dock and the reply read it. */
let working: WorkingDocument | undefined;

function Peek({ ask }: { readonly ask: ReviewAsk }) {
	const held = useWorkings(ask).get(1);

	useEffect(() => {
		working = held;
	}, [held]);

	return null;
}

const sourceNow = (): string => working?.source() ?? "";

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
	working = undefined;
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
	Reflect.deleteProperty(document, "elementFromPoint");
});

const page = (ask: ReviewAsk, wall: Walled | null = null) => (
	<Host reader={{ space: "acme", actor: ADA, credential: "person" }}>
		<WallsContext value={() => wall}>
			<AskDetail ask={ask} />
			<Peek ask={ask} />
		</WallsContext>
	</Host>
);

const show = (ask: ReviewAsk, wall: Walled | null = null) => render(page(ask, wall));

/** Diagram mode on a source, once its canvas is drawn and its working document is made. */
const open = async (id: string, source: string, wall: Walled | null = null) => {
	show(review(id, source), wall);
	const canvas = await screen.findByRole("application", { name: "A diagram" }, PARSED);
	await waitFor(() => expect(working).toBeDefined(), PARSED);

	return canvas;
};

/** The canvas model of the working source as it is now. */
const modelNow = async (): Promise<CanvasModel> => {
	const answer = await read(sourceNow());

	if (!answer.ok || answer.value.family !== "canvas") {
		throw new Error(`The working source doesn't parse as a canvas: ${sourceNow()}`);
	}

	return answer.value;
};

/** Waits for the working source to change from `before`, and reads it. */
const changedFrom = async (before: string): Promise<CanvasModel> => {
	await waitFor(() => expect(sourceNow()).not.toBe(before), PARSED);

	return modelNow();
};

/** A box by the start of its name: an arrow from it, named for its ends, is not it. */
const box = (canvas: HTMLElement, name: string) =>
	within(canvas).findByRole("group", { name: new RegExp(`^${name}(,|$)`) }, PARSED);

/** A key pressed with nothing focused, as a tool key is. */
const press = (key: string, init: Omit<KeyboardEventInit, "key"> = {}) =>
	fireEvent.keyDown(document.body, { key, ...init });

/** A rail tool's pressed state. */
const pressed = (name: string) =>
	screen.getByRole("button", { name }).getAttribute("aria-pressed") === "true";

/** The canvas's view, as React Flow draws it: where flow coordinates are on the screen. */
const viewport = (canvas: HTMLElement) => {
	const transform = canvas.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform;
	const found = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([\d.]+)\)/.exec(transform ?? "");

	return { x: Number(found?.[1] ?? 0), y: Number(found?.[2] ?? 0), zoom: Number(found?.[3] ?? 1) };
};

const onScreen = (canvas: HTMLElement, point: { readonly x: number; readonly y: number }) => {
	const view = viewport(canvas);

	return { clientX: point.x * view.zoom + view.x, clientY: point.y * view.zoom + view.y };
};

/** How the box Stripe is drawn: its place, its size, and whether it can be seen. */
const stripeDrawn = () => {
	const style = document.querySelector<HTMLElement>('[data-id="box:stripe"]')?.style;

	return [style?.transform, style?.width, style?.height, style?.visibility];
};

/** Where React Flow draws a node, relative to its group's frame. */
const nodeAt = (element: Element) => {
	const found = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(element.getAttribute("style") ?? "");

	return { x: Number(found?.[1]), y: Number(found?.[2]) };
};

/**
 * A mouse event as a browser makes one, its window with it, which React Flow's drag reads. Testing
 * Library's events can't carry jsdom's window.
 */
const mouse = (type: string, init: MouseEventInit) => {
	const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init });
	Object.defineProperty(event, "view", { value: window });

	return event;
};

const point = (x: number, y: number) => ({ clientX: 100 + x, clientY: 100 + y });

/**
 * A mouse drag of `element` by `by`: down, past the drag threshold, then on by `by`, and up, over the
 * element, from which each goes up to the window as a browser's does. React Flow moves a node from
 * where the drag began past the threshold.
 */
const dragBy = (element: Element, by: { readonly x: number; readonly y: number }) => {
	fireEvent(element, mouse("mousedown", point(0, 0)));
	fireEvent(element, mouse("mousemove", point(9, 9)));
	fireEvent(element, mouse("mousemove", point(9 + by.x, 9 + by.y)));
	fireEvent(element, mouse("mouseup", point(9 + by.x, 9 + by.y)));
};

/**
 * A connection dragged from a handle and let go over what `to` finds once it is being drawn: a box's
 * cover only shows then (jsdom finds no element at a point).
 */
const connect = (from: Element, to: () => Element | null) => {
	Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => to() });
	fireEvent.mouseDown(from, { clientX: 10, clientY: 10, button: 0 });
	fireEvent.mouseMove(document, { clientX: 80, clientY: 80 });
	fireEvent.mouseMove(document, { clientX: 90, clientY: 90 });
	fireEvent.mouseUp(document, { clientX: 90, clientY: 90 });
};

/** The handle covering a box, which shows while an arrow is drawn, or with Connect. */
const coverOf = (node: Element) => node.querySelector('.react-flow__handle[data-handleid="all"]');

const handle = (node: Element, id: string) => {
	const found = node.querySelector(`.react-flow__handle[data-handleid="${id}"]`);

	if (found === null) {
		throw new Error(`No handle ${id}.`);
	}

	return found;
};

/** The editor that is open, and one of its fields. */
const editor = (name: string) => screen.findByRole("dialog", { name }, PARSED);

const field = (dialog: HTMLElement, name: string) =>
	within(dialog).getByRole<HTMLInputElement>("textbox", { name });

/** The polite live region's last words. */
const announced = () =>
	[...document.querySelectorAll('[aria-live="polite"]')].map((each) => each.textContent).join("|");

/** The webhooks box deleted, as a step of an edit. */
const deleteWebhooks: Step = ({ model }) => ({ kind: "delete-box", model, id: "webhooks" });

describe("each edit on the canvas, read back from the source it leaves", () => {
	it("adds a box where R and a click put it, its editor open on New box, its id its name's", async () => {
		const canvas = await open("e-add", BOARD);
		const before = sourceNow();

		press("r");
		expect(pressed("Add a box")).toBe(true);

		// A click on the empty stage, which Add a box takes for itself.
		const surface = canvas.querySelector(".react-flow__pane");
		expect(surface).not.toBeNull();
		const spot = onScreen(canvas, { x: 600, y: 400 });
		fireEvent.pointerDown(surface ?? canvas, { ...spot, pointerId: 1, button: 0 });
		fireEvent.pointerUp(surface ?? canvas, { ...spot, pointerId: 1, button: 0 });

		const dialog = await editor("New box");
		const name = field(dialog, "Name");
		expect(name.value).toBe("New box");
		expect(sourceNow()).toBe(before);

		fireEvent.change(name, { target: { value: "Alert on-call" } });
		fireEvent.change(field(dialog, "Second line"), { target: { value: "Slack #billing-ops" } });
		fireEvent.keyDown(name, { key: "Enter" });

		const model = await changedFrom(before);
		expect(model.boxes.find((each) => each.id === "alert_on_call")).toMatchObject({
			name: "Alert on-call",
			second: "Slack #billing-ops",
		});

		// The first edit writes every box where it is drawn, the new one centred on the click.
		const positions = diagramPositions(sourceNow());
		expect([...positions.keys()].toSorted()).toEqual(model.boxes.map((each) => each.id).toSorted());
		expect(positions.get("alert_on_call")).toEqual({ x: 500, y: 368 });

		await waitFor(() => expect(announced()).toContain("Added box Alert on-call"));
		expect(screen.queryByRole("dialog", { name: "New box" })).toBeNull();
		expect(pressed("Select")).toBe(true);
	}, 30_000);

	it("adds nothing when the new box's editor is cancelled", async () => {
		const canvas = await open("e-add-cancel", FLOW);
		const before = sourceNow();
		press("r");
		const surface = canvas.querySelector(".react-flow__pane") ?? canvas;
		fireEvent.pointerDown(surface, { clientX: 300, clientY: 300, pointerId: 1, button: 0 });
		fireEvent.pointerUp(surface, { clientX: 300, clientY: 300, pointerId: 1, button: 0 });
		const dialog = await editor("New box");
		fireEvent.keyDown(field(dialog, "Name"), { key: "Escape" });
		expect(screen.queryByRole("dialog", { name: "New box" })).toBeNull();
		expect(sourceNow()).toBe(before);
	}, 30_000);

	it("renames a box from its toolbar's Edit, and its second line with it", async () => {
		const canvas = await open("e-rename", FLOW);
		const before = sourceNow();
		fireEvent.click(await box(canvas, "webhooks, Worker"));

		const tools = await screen.findByRole("toolbar", { name: "Box tools" }, PARSED);
		fireEvent.click(within(tools).getByRole("button", { name: "Edit" }));

		const dialog = await editor("Edit box");
		expect(field(dialog, "Name").value).toBe("webhooks");
		expect(field(dialog, "Second line").value).toBe("Worker");
		fireEvent.change(field(dialog, "Name"), { target: { value: "hooks" } });
		fireEvent.change(field(dialog, "Second line"), { target: { value: "Edge worker" } });
		fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

		const model = await changedFrom(before);
		expect(model.boxes.find((each) => each.id === "webhooks")).toMatchObject({
			name: "hooks",
			second: "Edge worker",
		});
		await waitFor(() => expect(announced()).toContain("Renamed box webhooks to hooks"));
	}, 30_000);

	it("duplicates a box beside it, over no other, with a new id", async () => {
		const canvas = await open("e-duplicate", PLACED);
		const before = sourceNow();
		fireEvent.click(await box(canvas, "webhooks, Worker"));
		const tools = await screen.findByRole("toolbar", { name: "Box tools" }, PARSED);
		fireEvent.click(within(tools).getByRole("button", { name: "Duplicate" }));

		const model = await changedFrom(before);
		expect(model.boxes.find((each) => each.id === "webhooks_2")).toMatchObject({
			name: "webhooks",
			second: "Worker",
		});
		expect(diagramPositions(sourceNow()).get("webhooks_2")).toEqual({ x: 540, y: 0 });
	}, 30_000);

	it("takes the focus from Duplicate to the copy", async () => {
		const canvas = await open("e-duplicate-key", PLACED);
		const stripe = await box(canvas, "Stripe, Outside");
		act(() => stripe.focus());
		const tools = await screen.findByRole("toolbar", { name: "Box tools" }, PARSED);
		const duplicate = within(tools).getByRole("button", { name: "Duplicate" });
		act(() => duplicate.focus());
		fireEvent.click(duplicate);

		await waitFor(
			() => expect(canvas.querySelector('[data-id="box:stripe_2"]')).toHaveFocus(),
			PARSED,
		);
	}, 30_000);

	it("deletes a box and its arrows", async () => {
		const canvas = await open("e-delete", FLOW);
		const before = sourceNow();
		fireEvent.click(await box(canvas, "webhooks, Worker"));
		const tools = await screen.findByRole("toolbar", { name: "Box tools" }, PARSED);
		fireEvent.click(within(tools).getByRole("button", { name: "Delete" }));

		const model = await changedFrom(before);
		expect(model.boxes.map((each) => each.id)).toEqual(["stripe", "retries"]);
		expect(model.arrows).toEqual([]);
	}, 30_000);

	it("connects two boxes from one's dot to another's, as the type's plain line, and keeps the dots it joins", async () => {
		const canvas = await open("e-connect-drag", PLACED);
		const before = sourceNow();
		const stripe = await box(canvas, "Stripe, Outside");
		const retries = await box(canvas, "RETRIES, Queue");

		// Select's dots start a line; the Connect tool's cover isn't there.
		expect(handle(stripe, "B").classList.contains("connectable")).toBe(true);
		expect(coverOf(retries)).toBeNull();
		connect(handle(stripe, "B"), () => handle(retries, "L"));

		const model = await changedFrom(before);
		expect(model.arrows.at(-1)).toMatchObject({
			from: "stripe",
			to: "retries",
			kind: "arrow_point",
			stroke: "normal",
		});
		expect(sourceNow()).toContain("stripe --> retries");
		expect(layoutOf(sourceNow()).sides.get("stripe->retries#0")).toEqual({ from: "B", to: "L" });
	}, 30_000);

	it("keeps the person's view of the diagram when a new turn of the thread comes in", async () => {
		const ask = review("e-view-kept", PLACED);
		const shown = show(ask);
		const canvas = await screen.findByRole("application", { name: "A diagram" }, PARSED);
		const first = viewport(canvas);
		fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
		await waitFor(() => expect(viewport(canvas).zoom).toBeGreaterThan(first.zoom), PARSED);
		const left = viewport(canvas);

		shown.rerender(
			page({
				...ask,
				thread: [{ author: "agent", message: "A queue outlives a deploy; a cron doesn't.", at }],
			}),
		);

		// The new turn draws the review afresh; the diagram opens where the person left it.
		const again = await screen.findByRole("application", { name: "A diagram" }, PARSED);
		expect(again).not.toBe(canvas);
		expect(viewport(again)).toEqual(left);
	}, 30_000);

	it("connects with the Connect tool from anywhere on a box to anywhere on another", async () => {
		const canvas = await open("e-connect-tool", PLACED);
		const before = sourceNow();
		press("a");
		expect(pressed("Connect")).toBe(true);
		const stripe = await box(canvas, "Stripe, Outside");
		const retries = await box(canvas, "RETRIES, Queue");
		connect(handle(stripe, "all"), () => handle(retries, "T"));

		const model = await changedFrom(before);
		expect(model.arrows.at(-1)).toMatchObject({ from: "stripe", to: "retries" });
		expect(pressed("Select")).toBe(true);
	}, 30_000);

	it("connects by keys: A on a focused box, the arrow keys or Tab to another, then Enter; Esc cancels", async () => {
		const canvas = await open("e-connect-keys", PLACED);
		const before = sourceNow();
		const stripe = await box(canvas, "Stripe, Outside");
		const webhooks = await box(canvas, "webhooks, Worker");
		const retries = await box(canvas, "RETRIES, Queue");

		// Esc cancels: Enter on the box after it edits it, and joins nothing.
		act(() => stripe.focus());
		fireEvent.keyDown(stripe, { key: "a" });
		act(() => retries.focus());
		fireEvent.keyDown(retries, { key: "Escape" });
		fireEvent.keyDown(retries, { key: "Enter" });
		await editor("Edit box");
		fireEvent.keyDown(field(await editor("Edit box"), "Name"), { key: "Escape" });
		expect(sourceNow()).toBe(before);

		// The arrow keys go from box to box while connecting, and don't move them.
		act(() => webhooks.focus());
		fireEvent.keyDown(webhooks, { key: "a" });
		fireEvent.keyDown(webhooks, { key: "ArrowDown" });
		expect(document.activeElement).toBe(retries);
		fireEvent.keyDown(retries, { key: "Enter" });

		const model = await changedFrom(before);
		expect(
			model.arrows.filter((arrow) => arrow.from === "webhooks" && arrow.to === "retries"),
		).toHaveLength(2);
		expect(diagramPositions(sourceNow()).get("retries")).toEqual({ x: 300, y: 150 });

		// Tab, as focus moved by it.
		const after = sourceNow();
		act(() => stripe.focus());
		fireEvent.keyDown(stripe, { key: "a" });
		act(() => retries.focus());
		fireEvent.keyDown(retries, { key: "Enter" });
		const last = await changedFrom(after);
		expect(last.arrows.at(-1)).toMatchObject({ from: "stripe", to: "retries" });
	}, 30_000);

	it("relabels an arrow from the Text tool's click on it", async () => {
		const canvas = await open("e-relabel", FLOW);
		const before = sourceNow();
		press("t");
		expect(pressed("Text")).toBe(true);
		fireEvent.click(await within(canvas).findByRole("group", { name: "Stripe to webhooks, POST" }));

		const dialog = await editor("Edit label");
		expect(field(dialog, "Label").value).toBe("POST");
		fireEvent.change(field(dialog, "Label"), { target: { value: "POST /webhook" } });
		fireEvent.keyDown(field(dialog, "Label"), { key: "Enter" });

		const model = await changedFrom(before);
		expect(model.arrows[0]).toMatchObject({
			from: "stripe",
			to: "webhooks",
			label: "POST /webhook",
		});
	}, 30_000);

	it("relabels an arrow from its toolbar, and deletes one", async () => {
		const canvas = await open("e-arrow-tools", FLOW);
		const before = sourceNow();
		fireEvent.click(
			await within(canvas).findByRole("group", { name: "webhooks to RETRIES, on failure" }),
		);
		const tools = await screen.findByRole("toolbar", { name: "Arrow tools" }, PARSED);
		expect(
			within(tools)
				.getAllByRole("button")
				.map((each) => each.getAttribute("aria-label")),
		).toEqual(["Edit label", "Delete", "Comment"]);
		fireEvent.click(within(tools).getByRole("button", { name: "Delete" }));

		const model = await changedFrom(before);
		expect(model.arrows.map((arrow) => [arrow.from, arrow.to])).toEqual([["stripe", "webhooks"]]);
	}, 30_000);

	it("groups the boxes a frame drawn with G holds, its name open, named as typed", async () => {
		const canvas = await open("e-group-frame", PLACED);
		const before = sourceNow();
		press("g");
		expect(pressed("Group")).toBe(true);

		const surface = canvas.querySelector(".react-flow__pane") ?? canvas;
		const from = onScreen(canvas, { x: 280, y: -20 });
		const to = onScreen(canvas, { x: 520, y: 240 });
		fireEvent.pointerDown(surface, { ...from, pointerId: 1, button: 0 });
		fireEvent.pointerMove(surface, { ...to, pointerId: 1, button: 0 });
		fireEvent.pointerUp(surface, { ...to, pointerId: 1, button: 0 });

		const dialog = await editor("New group");
		expect(field(dialog, "Name").value).toBe("Group");
		expect(sourceNow()).toBe(before);
		fireEvent.change(field(dialog, "Name"), { target: { value: "Billing" } });
		fireEvent.keyDown(field(dialog, "Name"), { key: "Enter" });

		const model = await changedFrom(before);
		expect(model.groups).toEqual([{ id: "billing", name: "Billing" }]);
		expect(model.boxes.filter((each) => each.group === "billing").map((each) => each.id)).toEqual([
			"webhooks",
			"retries",
		]);
	}, 30_000);

	it("groups the selected boxes at once with ⌘G, and ungroups a selected group with ⇧⌘G", async () => {
		const canvas = await open("e-group-keys", PLACED);
		const before = sourceNow();
		fireEvent.click(await box(canvas, "webhooks, Worker"));
		fireEvent.keyDown(document, { key: "Shift", code: "ShiftLeft" });
		fireEvent.click(await box(canvas, "RETRIES, Queue"));
		fireEvent.keyUp(document, { key: "Shift", code: "ShiftLeft" });
		press("g", { metaKey: true });

		const grouped = await changedFrom(before);
		expect(grouped.groups).toEqual([{ id: "group", name: "Group" }]);
		expect(grouped.boxes.filter((each) => each.group === "group")).toHaveLength(2);

		const after = sourceNow();
		fireEvent.click(await within(canvas).findByRole("group", { name: "Group" }, PARSED));
		press("G", { metaKey: true, shiftKey: true });

		const ungrouped = await changedFrom(after);
		expect(ungrouped.groups).toEqual([]);
		expect(ungrouped.boxes.map((each) => each.group)).toEqual([undefined, undefined, undefined]);
	}, 30_000);

	it("ungroups from a group's toolbar, where Duplicate is Ungroup, and renames a group from its Edit", async () => {
		const canvas = await open("e-group-tools", GROUPED);
		const before = sourceNow();
		fireEvent.click(await within(canvas).findByRole("group", { name: "Billing" }, PARSED));
		const tools = await screen.findByRole("toolbar", { name: "Group tools" }, PARSED);
		expect(
			within(tools)
				.getAllByRole("button")
				.map((each) => each.getAttribute("aria-label")),
		).toEqual(["Edit", "Ungroup", "Delete", "Comment"]);

		fireEvent.click(within(tools).getByRole("button", { name: "Edit" }));
		const dialog = await editor("Edit group");
		expect(field(dialog, "Name").value).toBe("Billing");
		fireEvent.change(field(dialog, "Name"), { target: { value: "Payments" } });
		fireEvent.keyDown(field(dialog, "Name"), { key: "Enter" });
		const renamed = await changedFrom(before);
		expect(renamed.groups).toEqual([{ id: "billing", name: "Payments" }]);

		const after = sourceNow();
		fireEvent.click(await within(canvas).findByRole("group", { name: "Payments" }, PARSED));
		const again = await screen.findByRole("toolbar", { name: "Group tools" }, PARSED);
		fireEvent.click(within(again).getByRole("button", { name: "Ungroup" }));
		const ungrouped = await changedFrom(after);
		expect(ungrouped.groups).toEqual([]);
		expect(ungrouped.boxes).toHaveLength(3);
	}, 30_000);

	it("deletes a box whose statements end a source with no line break after its last", async () => {
		const source = [
			"flowchart TD",
			'  stripe["Stripe"]',
			'  webhooks["webhooks"]',
			'  retries["RETRIES"]',
			"  stripe --> webhooks",
			"  webhooks --> retries",
		].join("\n");

		const made = await patchSteps(source, [deleteWebhooks], new Map());

		if ("refused" in made) {
			throw new Error(made.refused);
		}

		expect(applyChanges(source, made.changes)).toBe(
			["flowchart TD", '  stripe["Stripe"]', '  retries["RETRIES"]'].join("\n"),
		);

		// Three lines at the end, the last unended.
		const three = `${source}\n  stripe --> webhooks`;
		const again = await patchSteps(three, [deleteWebhooks], new Map());

		if ("refused" in again) {
			throw new Error(again.refused);
		}

		expect(applyChanges(three, again.changes)).toBe(
			["flowchart TD", '  stripe["Stripe"]', '  retries["RETRIES"]'].join("\n"),
		);
	});

	it("renames a group in each type whose groups have names of their own, and not a namespace", async () => {
		const cases = [
			{ source: GROUPED, id: "billing" },
			{
				source: "stateDiagram-v2\n  state Retrying {\n    Waiting --> Trying\n  }",
				id: "Retrying",
			},
			{
				source:
					"architecture-beta\n  group api(cloud)[API]\n  service db(database)[DB] in api\n  service web(server)[Web] in api",
				id: "api",
			},
			{
				source:
					'C4Context\n  System_Boundary(billing, "Billing") {\n    System(ledger, "Ledger", "Keeps money")\n  }',
				id: "billing",
			},
		];

		for (const { source, id } of cases) {
			const made = await patchSteps(
				source,
				[({ model }) => ({ kind: "rename-group", model, id, name: "Payments" })],
				new Map(),
			);

			if ("refused" in made) {
				throw new Error(`${id}: ${made.refused}`);
			}

			const answer = await read(applyChanges(source, made.changes));
			expect(
				answer.ok && answer.value.family === "canvas" ? answer.value.groups : [],
			).toContainEqual(expect.objectContaining({ id, name: "Payments" }));
		}

		const namespace = await patchSteps(
			"classDiagram\n  namespace Billing {\n    class Ledger\n  }",
			[({ model }) => ({ kind: "rename-group", model, id: "Billing", name: "Payments" })],
			new Map(),
		);

		expect(namespace).toEqual({
			refused: "A namespace's name is its id: rename Billing in the source.",
		});
	});

	it("deletes a group and what it holds from its toolbar", async () => {
		const canvas = await open("e-group-delete", GROUPED);
		const before = sourceNow();
		fireEvent.click(await within(canvas).findByRole("group", { name: "Billing" }, PARSED));
		const tools = await screen.findByRole("toolbar", { name: "Group tools" }, PARSED);
		fireEvent.click(within(tools).getByRole("button", { name: "Delete" }));

		const model = await changedFrom(before);
		expect(model.groups).toEqual([]);
		expect(model.boxes.map((each) => each.id)).toEqual(["stripe"]);
	}, 30_000);

	it("puts a box dropped on a group's frame into the group, where it was dropped", async () => {
		const canvas = await open("e-drop-in", GROUPED);
		const before = sourceNow();
		dragBy(await box(canvas, "Stripe, Outside"), { x: 400, y: 80 });

		const model = await changedFrom(before);
		expect(model.boxes.find((each) => each.id === "stripe")?.group).toBe("billing");
		expect(diagramPositions(sourceNow()).get("stripe")).toEqual({ x: 400, y: 80 });
		expect(diagramPositions(sourceNow()).get("webhooks")).toEqual({ x: 400, y: 0 });
	}, 30_000);

	it("takes a box dragged off its group's frame out of the group", async () => {
		const canvas = await open("e-drop-out", GROUPED);
		const before = sourceNow();
		dragBy(await box(canvas, "RETRIES, Queue"), { x: -400, y: 300 });

		const model = await changedFrom(before);
		expect(model.boxes.find((each) => each.id === "retries")?.group).toBeUndefined();
		expect(model.boxes.find((each) => each.id === "webhooks")?.group).toBe("billing");
		expect(diagramPositions(sourceNow()).get("retries")).toEqual({ x: 0, y: 450 });
	}, 30_000);

	it("writes a moved box's positions line: every box's at the first move, then only its own", async () => {
		const canvas = await open("e-move-first", FLOW);
		const before = sourceNow();
		const webhooks = await box(canvas, "webhooks, Worker");
		const was = nodeAt(webhooks);
		dragBy(webhooks, { x: 30, y: -10 });

		await waitFor(() => expect(sourceNow()).not.toBe(before), PARSED);
		const first = diagramPositions(sourceNow());
		expect([...first.keys()].toSorted()).toEqual(["retries", "stripe", "webhooks"]);
		expect(first.get("webhooks")).toEqual({ x: was.x + 30, y: was.y - 10 });
		await waitFor(() => expect(announced()).toContain("Moved box webhooks"));
	}, 30_000);

	it("changes only the moved box's line once the source places every box, and keeps its lines' dots", async () => {
		const canvas = await open("e-move-placed", PLACED);
		const before = sourceNow();
		dragBy(await box(canvas, "webhooks, Worker"), { x: 30, y: -10 });

		await waitFor(() => expect(sourceNow()).not.toBe(before), PARSED);
		const was = before.split("\n");
		const now = sourceNow().split("\n");
		expect(now.filter((line) => !was.includes(line)).toSorted()).toEqual([
			'  "stripe->webhooks#0": [right, left]',
			'  "webhooks->retries#0": [bottom, top]',
			"  webhooks: [330, -10]",
		]);
		expect(was.filter((line) => !now.includes(line))).toEqual(["  webhooks: [300, 0]"]);
	}, 30_000);
});

describe("a tap on a phone", () => {
	beforeEach(() => {
		// A finger, on a screen still wide enough for the wide layout.
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: query.includes("coarse") || query.includes("min-width"),
			media: query,
			addEventListener: () => {},
			removeEventListener: () => {},
		}));
	});

	it("selects a box through 5px of jitter and writes no positions line; a drag past 8px writes one", async () => {
		const canvas = await open("e-jitter", PLACED);
		const before = sourceNow();
		const stripe = await box(canvas, "Stripe, Outside");
		// A finger's wobble, never 5px from where it landed: past a mouse's 3px, a drag would start
		// and move the box with the wobble after it.
		fireEvent(stripe, mouse("mousedown", point(0, 0)));

		for (const [x, y] of [
			[2, 1],
			[4, 2],
			[3, 4],
			[1, 3],
		] as const) {
			fireEvent(stripe, mouse("mousemove", point(x, y)));
		}

		fireEvent(stripe, mouse("mouseup", point(1, 3)));
		fireEvent.click(stripe, point(1, 3));
		await waitFor(() => expect(stripe).toHaveClass("selected"));
		expect(sourceNow()).toBe(before);

		dragBy(stripe, { x: 40, y: 20 });
		await waitFor(() => expect(sourceNow()).not.toBe(before), PARSED);
		expect(diagramPositions(sourceNow()).get("stripe")).toEqual({ x: 40, y: 20 });
	}, 30_000);
});

describe("keys", () => {
	it("switches tools with V, H, R, A, T and G, and opens the source with S", async () => {
		await open("k-tools", FLOW);

		for (const [key, name] of [
			["h", "Pan"],
			["r", "Add a box"],
			["a", "Connect"],
			["t", "Text"],
			["g", "Group"],
			["v", "Select"],
		] as const) {
			press(key);
			expect(pressed(name)).toBe(true);
		}

		// Esc leaves a tool for Select.
		press("r");
		press("Escape");
		expect(pressed("Select")).toBe(true);

		press("s");
		expect(await screen.findByRole("textbox", { name: "Mermaid source" }, PARSED)).toBeVisible();
		press("s");
		expect(screen.queryByRole("textbox", { name: "Mermaid source" })).toBeNull();
	}, 30_000);

	it("zooms with ⌘= and ⌘−, back to 100% with ⇧0, and fits with ⇧1", async () => {
		await open("k-zoom", FLOW);
		const level = screen.getByRole("button", { name: "Zoom to 100%" });

		press("=", { metaKey: true });
		await waitFor(() => expect(level).toHaveTextContent("125%"));
		press("-", { metaKey: true });
		press("-", { metaKey: true });
		await waitFor(() => expect(level).toHaveTextContent("75%"));
		// jsdom's stage has no size, so it leaves no room to fit to: Fit is 100%.
		press("!", { code: "Digit1", shiftKey: true });
		await waitFor(() => expect(level).toHaveTextContent("100%"));
		press("-", { metaKey: true });
		await waitFor(() => expect(level).toHaveTextContent("75%"));
		press(")", { code: "Digit0", shiftKey: true });
		await waitFor(() => expect(level).toHaveTextContent("100%"));
	}, 30_000);

	it("undoes with ⌘Z and redoes with ⇧⌘Z, the person's own steps", async () => {
		const canvas = await open("k-undo", PLACED);
		const before = sourceNow();
		const stripe = await box(canvas, "Stripe, Outside");
		act(() => stripe.focus());
		fireEvent.keyDown(stripe, { key: "d", metaKey: true });
		await waitFor(() => expect(sourceNow()).toContain("stripe_2"), PARSED);
		const duplicated = sourceNow();

		press("z", { metaKey: true });
		await waitFor(() => expect(sourceNow()).toBe(before));
		press("Z", { metaKey: true, shiftKey: true });
		await waitFor(() => expect(sourceNow()).toBe(duplicated));
	}, 30_000);

	it.each<readonly [string, (stripe: HTMLElement) => void]>([
		["moved by a key", (stripe) => void fireEvent.keyDown(stripe, { key: "ArrowRight" })],
		["dragged", (stripe) => dragBy(stripe, { x: 0, y: 200 })],
		[
			"resized",
			(stripe) => {
				const corner = stripe.closest(".react-flow__node")?.querySelector(".handle.bottom.right");
				dragBy(corner ?? stripe, { x: 80, y: 60 });
			},
		],
		["deleted", (stripe) => void fireEvent.keyDown(stripe, { key: "Delete" })],
	])(
		"draws a box as it was that is %s, where that is undone before it is drawn from the source",
		async (what, change) => {
			const canvas = await open(`k-undo-${what.replaceAll(" ", "-")}`, PLACED);
			const before = sourceNow();
			const stripe = await box(canvas, "Stripe, Outside");

			act(() => stripe.focus());
			fireEvent.click(stripe);
			const was = stripeDrawn();

			change(stripe);
			await waitFor(() => expect(sourceNow()).not.toBe(before), PARSED);
			press("z", { metaKey: true });
			await waitFor(() => expect(sourceNow()).toBe(before));

			await waitFor(() => expect(stripeDrawn()).toEqual(was), PARSED);
			expect(await box(canvas, "Stripe, Outside")).toBeVisible();
		},
		30_000,
	);

	it("edits, moves 8px or 40px with Shift, duplicates and deletes a focused box", async () => {
		const canvas = await open("k-box", PLACED);
		const stripe = await box(canvas, "Stripe, Outside");

		act(() => stripe.focus());
		fireEvent.keyDown(stripe, { key: "Enter" });
		const dialog = await editor("Edit box");
		expect(field(dialog, "Name").value).toBe("Stripe");
		fireEvent.keyDown(field(dialog, "Name"), { key: "Escape" });

		let before = sourceNow();
		act(() => stripe.focus());
		fireEvent.keyDown(stripe, { key: "ArrowRight" });
		await waitFor(() =>
			expect(diagramPositions(sourceNow()).get("stripe")).toEqual({ x: 8, y: 0 }),
		);
		expect(sourceNow()).not.toBe(before);

		const moved = await box(canvas, "Stripe, Outside");
		act(() => moved.focus());
		fireEvent.keyDown(moved, { key: "ArrowDown", shiftKey: true });
		await waitFor(() =>
			expect(diagramPositions(sourceNow()).get("stripe")).toEqual({ x: 8, y: 40 }),
		);

		before = sourceNow();
		const again = await box(canvas, "Stripe, Outside");
		act(() => again.focus());
		fireEvent.keyDown(again, { key: "d", metaKey: true });
		const copied = await changedFrom(before);
		expect(copied.boxes.map((each) => each.id)).toContain("stripe_2");
		await waitFor(
			() => expect(canvas.querySelector('[data-id="box:stripe_2"]')).toHaveFocus(),
			PARSED,
		);

		before = sourceNow();
		const last = await box(canvas, "Stripe, Outside, 1 arrow out");
		act(() => last.focus());
		fireEvent.keyDown(last, { key: "Delete" });
		const deleted = await changedFrom(before);
		expect(deleted.boxes.map((each) => each.id)).not.toContain("stripe");
		expect(deleted.boxes.map((each) => each.id)).toContain("stripe_2");
	}, 30_000);

	it("is silent while a field of the editor or the source is typed in", async () => {
		const canvas = await open("k-silent", FLOW);
		const stripe = await box(canvas, "Stripe, Outside");
		act(() => stripe.focus());
		fireEvent.keyDown(stripe, { key: "Enter" });
		const name = field(await editor("Edit box"), "Name");

		for (const key of ["r", "a", "t", "g", "h", "s"]) {
			fireEvent.keyDown(name, { key });
		}

		expect(pressed("Select")).toBe(true);
		expect(screen.queryByRole("textbox", { name: "Mermaid source" })).toBeNull();
		expect(screen.getByRole("dialog", { name: "Edit box" })).toBeVisible();
		fireEvent.keyDown(name, { key: "Escape" });

		press("s");
		const source = await screen.findByRole("textbox", { name: "Mermaid source" }, PARSED);

		for (const key of ["r", "a", "t", "g", "h"]) {
			fireEvent.keyDown(source, { key });
		}

		fireEvent.keyDown(source, { key: "=", metaKey: true });
		expect(pressed("Select")).toBe(true);
		expect(screen.getByRole("button", { name: "Zoom to 100%" })).toHaveTextContent("100%");
	}, 30_000);
});

describe("keys typed in a field on the stage", () => {
	it("are the field's, S and every tool key, whatever draws the field there", async () => {
		const canvas = await open("k-stage-field", FLOW);
		const stage = canvas.closest(".react-flow")?.parentElement ?? canvas;

		// Another editor's fields, drawn on the stage: a text field, and a text box of its own.
		const input = document.createElement("input");
		const textbox = document.createElement("div");
		textbox.setAttribute("role", "textbox");
		textbox.tabIndex = 0;
		stage.append(input, textbox);

		try {
			for (const target of [input, textbox]) {
				fireEvent.keyDown(target, { key: "s" });
				expect(screen.queryByRole("textbox", { name: "Mermaid source" })).toBeNull();

				for (const key of ["r", "a", "t", "g", "h"]) {
					fireEvent.keyDown(target, { key });
				}

				expect(pressed("Select")).toBe(true);
				fireEvent.keyDown(target, { key: "=", metaKey: true });
				expect(screen.getByRole("button", { name: "Zoom to 100%" })).toHaveTextContent("100%");
			}

			// The same keys off the field still work.
			press("s");
			expect(await screen.findByRole("textbox", { name: "Mermaid source" }, PARSED)).toBeVisible();
		} finally {
			input.remove();
			textbox.remove();
		}
	}, 30_000);
});

describe("toolbars", () => {
	it("holds Edit, Duplicate and Delete on a box, and Comment after a divider only given a way to comment", () => {
		const onComment = vi.fn();

		const actions = {
			onEdit: () => {},
			onDuplicate: () => {},
			onUngroup: () => {},
			onDelete: () => {},
		};

		const { rerender } = render(<PartToolbar part={{ kind: "box", id: "a" }} {...actions} />);
		let tools = screen.getByRole("toolbar", { name: "Box tools" });
		expect(
			within(tools)
				.getAllByRole("button")
				.map((each) => each.getAttribute("aria-label")),
		).toEqual(["Edit", "Duplicate", "Delete"]);
		expect(within(tools).queryByRole("separator")).toBeNull();

		rerender(<PartToolbar part={{ kind: "box", id: "a" }} {...actions} onComment={onComment} />);
		tools = screen.getByRole("toolbar", { name: "Box tools" });
		expect(
			within(tools)
				.getAllByRole("button")
				.map((each) => each.getAttribute("aria-label")),
		).toEqual(["Edit", "Duplicate", "Delete", "Comment"]);
		expect(within(tools).getByRole("separator")).toBeInTheDocument();
		expect(within(tools).getByRole("button", { name: "Comment" })).toHaveTextContent("Comment");
		fireEvent.click(within(tools).getByRole("button", { name: "Comment" }));
		expect(onComment).toHaveBeenCalledWith({ kind: "box", id: "a" });

		rerender(<PartToolbar part={{ kind: "group", id: "g" }} {...actions} onComment={onComment} />);
		tools = screen.getByRole("toolbar", { name: "Group tools" });
		expect(
			within(tools)
				.getAllByRole("button")
				.map((each) => each.getAttribute("aria-label")),
		).toEqual(["Edit", "Ungroup", "Delete", "Comment"]);

		const arrow = { kind: "arrow", from: "a", to: "b", nth: 0 } as const;
		rerender(<PartToolbar part={arrow} {...actions} onComment={onComment} />);
		tools = screen.getByRole("toolbar", { name: "Arrow tools" });
		expect(
			within(tools)
				.getAllByRole("button")
				.map((each) => each.getAttribute("aria-label")),
		).toEqual(["Edit label", "Delete", "Comment"]);
	});

	it("draws Comment after a divider in diagram mode, where the person may comment", async () => {
		const canvas = await open("t-comment", FLOW);
		fireEvent.click(await box(canvas, "webhooks, Worker"));
		const tools = await screen.findByRole("toolbar", { name: "Box tools" }, PARSED);
		expect(within(tools).getByRole("button", { name: "Comment" })).toBeInTheDocument();
		expect(within(tools).getByRole("separator")).toBeInTheDocument();
	}, 30_000);
});

describe("each type's plain arrow", () => {
	it("is -->, ||--o{, Rel, a transition, or an architecture edge between the handles' sides", () => {
		expect(plainArrow("flowchart-v2", "a", "b")).toEqual({
			from: "a",
			to: "b",
			stroke: "normal",
			kind: "arrow_point",
		});
		expect(plainArrow("flowchart-elk", "a", "b").kind).toBe("arrow_point");
		expect(plainArrow("swimlane", "a", "b").kind).toBe("arrow_point");
		expect(plainArrow("classDiagram", "a", "b").kind).toBe("-->");
		expect(plainArrow("stateDiagram", "a", "b").kind).toBe("transition");
		expect(plainArrow("er", "a", "b").kind).toBe("||--o{");
		expect(plainArrow("c4", "a", "b").kind).toBe("rel");
		expect(plainArrow("architecture", "a", "b", { from: "B", to: "T" })).toEqual({
			from: "a",
			to: "b",
			stroke: "normal",
			kind: "--",
			sides: { from: "B", to: "T" },
		});
	});
});

describe("one edit on each other type", () => {
	it("edits a class's members", async () => {
		const canvas = await open(
			"y-class",
			"classDiagram\n  class Webhook {\n    +String id\n  }\n  class Ledger\n  Webhook --> Ledger",
		);

		const before = sourceNow();
		const webhook = await box(canvas, "Webhook");
		act(() => webhook.focus());
		fireEvent.keyDown(webhook, { key: "Enter" });
		const dialog = await editor("Edit box");
		const members = within(dialog).getByRole<HTMLTextAreaElement>("textbox", { name: "Members" });
		expect(members.value).toBe("+String id");
		fireEvent.change(members, { target: { value: "+String id\n+apply()" } });
		fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

		const model = await changedFrom(before);
		expect(model.boxes.find((each) => each.id === "Webhook")?.lines).toEqual([
			"+String id",
			"+apply()",
		]);
	}, 30_000);

	it("adds a state", async () => {
		const canvas = await open(
			"y-state",
			"stateDiagram-v2\n  [*] --> Received\n  Received --> Retrying",
		);

		const before = sourceNow();
		press("r");
		const surface = canvas.querySelector(".react-flow__pane") ?? canvas;
		fireEvent.pointerDown(surface, { clientX: 500, clientY: 500, pointerId: 1, button: 0 });
		fireEvent.pointerUp(surface, { clientX: 500, clientY: 500, pointerId: 1, button: 0 });
		const dialog = await editor("New box");
		fireEvent.change(field(dialog, "Name"), { target: { value: "Dead" } });
		fireEvent.keyDown(field(dialog, "Name"), { key: "Enter" });

		const model = await changedFrom(before);
		expect(model.boxes.find((each) => each.id === "dead")).toMatchObject({
			name: "Dead",
			// oxlint-disable-next-line anti-slop/no-shape-in-symbol-names -- the model's field for Mermaid's outline
			shape: "rect",
		});
	}, 30_000);

	it("connects two er entities as ||--o{", async () => {
		const canvas = await open(
			"y-er",
			"erDiagram\n  CUSTOMER {\n    string name\n  }\n  ORDER {\n    string id\n  }",
		);

		const before = sourceNow();
		const customer = await box(canvas, "CUSTOMER");
		const order = await box(canvas, "ORDER");
		act(() => customer.focus());
		fireEvent.keyDown(customer, { key: "a" });
		act(() => order.focus());
		fireEvent.keyDown(order, { key: "Enter" });

		const model = await changedFrom(before);
		expect(model.arrows).toEqual([
			expect.objectContaining({ from: "CUSTOMER", to: "ORDER", kind: "||--o{" }),
		]);
	}, 30_000);

	it("connects two architecture services from the grip's side to the side facing it", async () => {
		const canvas = await open(
			"y-architecture",
			[
				"---",
				"positions:",
				"  api: [0, 0]",
				"  db: [300, 0]",
				"  queue: [0, 250]",
				"---",
				"architecture-beta",
				"  service api(server)[API]",
				"  service db(database)[DB]",
				"  service queue(disk)[Queue]",
				"  api:R -- L:db",
			].join("\n"),
		);

		const before = sourceNow();
		const api = await box(canvas, "API");
		const queue = await box(canvas, "Queue");

		// Dragged from API's right dot to Queue's top dot.
		connect(handle(api, "R"), () => handle(queue, "T"));

		const model = await changedFrom(before);
		expect(model.arrows.at(-1)).toMatchObject({
			from: "api",
			to: "queue",
			kind: "--",
			sides: { from: "R", to: "T" },
		});
	}, 30_000);

	it("joins nothing when a line is let go on the body of the box it was drawn from", async () => {
		const canvas = await open("e-connect-self", PLACED);
		const before = sourceNow();
		const stripe = await box(canvas, "Stripe, Outside");
		connect(handle(stripe, "R"), () => stripe);

		await new Promise((resolve) => {
			setTimeout(resolve, 500);
		});

		expect(sourceNow()).toBe(before);
	}, 30_000);

	it("connects two c4 elements as a Rel", async () => {
		const canvas = await open(
			"y-c4",
			'C4Context\n  Person(customer, "Customer", "Pays by card")\n  System(billing, "Billing", "Charges cards")',
		);

		const before = sourceNow();
		const customer = await box(canvas, "Customer");
		const billing = await box(canvas, "Billing");
		act(() => customer.focus());
		fireEvent.keyDown(customer, { key: "a" });
		act(() => billing.focus());
		fireEvent.keyDown(billing, { key: "Enter" });

		const model = await changedFrom(before);
		expect(model.arrows).toEqual([
			expect.objectContaining({ from: "customer", to: "billing", kind: "rel" }),
		]);
		expect(sourceNow()).toContain("Rel(customer, billing");
	}, 30_000);
});

describe("what a screen reader hears", () => {
	it("names each box with its arrows, each arrow by its ends and label, and says each edit", async () => {
		const canvas = await open("s-words", BOARD);
		expect(await box(canvas, "webhooks, Worker")).toHaveAccessibleName(
			"webhooks, Worker, 2 arrows out, 1 in",
		);
		expect(await box(canvas, "Stripe, Outside")).toHaveAccessibleName(
			"Stripe, Outside, 1 arrow out",
		);
		expect(await box(canvas, "LEDGER, D1 database")).toHaveAccessibleName(
			"LEDGER, D1 database, 2 arrows in",
		);
		expect(
			within(canvas).getByRole("group", { name: "webhooks to RETRIES, on failure" }),
		).toBeVisible();

		// Added, then joined: the box says who added it, and the live region each edit.
		const before = sourceNow();
		press("r");
		const surface = canvas.querySelector(".react-flow__pane") ?? canvas;
		fireEvent.pointerDown(surface, { clientX: 900, clientY: 600, pointerId: 1, button: 0 });
		fireEvent.pointerUp(surface, { clientX: 900, clientY: 600, pointerId: 1, button: 0 });
		const dialog = await editor("New box");
		fireEvent.change(field(dialog, "Name"), { target: { value: "Alert on-call" } });
		fireEvent.change(field(dialog, "Second line"), { target: { value: "Slack #billing-ops" } });
		fireEvent.keyDown(field(dialog, "Name"), { key: "Enter" });
		await changedFrom(before);

		const added = await box(canvas, "Alert on-call");
		await waitFor(
			() => expect(added).toHaveAccessibleName("Alert on-call, Slack #billing-ops, you added"),
			PARSED,
		);
		expect(within(added).getByText("You added")).toBeVisible();
		expect(announced()).toContain("Added box Alert on-call");

		const after = sourceNow();
		const dead = await box(canvas, "DEAD_LETTERS");
		act(() => dead.focus());
		fireEvent.keyDown(dead, { key: "a" });
		act(() => added.focus());
		fireEvent.keyDown(added, { key: "Enter" });
		await changedFrom(after);

		await waitFor(
			() =>
				expect(added).toHaveAccessibleName(
					"Alert on-call, Slack #billing-ops, 1 arrow in, you added",
				),
			PARSED,
		);
		await waitFor(() => expect(announced()).toContain("Connected DEAD_LETTERS to Alert on-call"));
	}, 30_000);
});

describe("read only", () => {
	const states: ReadonlyArray<{
		readonly name: string;
		readonly ask: (id: string) => ReviewAsk;
		readonly wall?: Walled;
		readonly why: string;
	}> = [
		{
			name: "shared to ask back on",
			ask: (id) => ({
				...review(id, PLACED),
				owner: PRIYA.id,
				...stamped(PRIYA.id, SEEING, ADA.id),
				raisedBy: PRIYA,
			}),
			why: "Only Priya and those they let decide can change it",
		},
		{
			name: "the agent's move",
			ask: (id) => ({ ...review(id, PLACED), status: "awaiting_agent", waiting: false }),
			why: "It's the agent's move",
		},
		{
			name: "paused",
			ask: (id) => review(id, PLACED),
			wall: { line: "Paused until 15:00." },
			why: "Paused until 15:00.",
		},
		{
			name: "walled",
			ask: (id) => review(id, PLACED),
			wall: { line: "Your agents can't reach you until Monday.", onSubscribe: () => {} },
			why: "Your agents can't reach you until Monday.",
		},
		{
			name: "closed",
			ask: (id) => ({
				...review(id, PLACED),
				status: "closed",
				waiting: false,
				closedAt: at,
				thread: [{ author: "human", by: ADA, at, reply: { outcome: "approved", version: 1 } }],
			}),
			why: "This thread is closed",
		},
	];

	for (const [index, state] of states.entries()) {
		it(`greys the tools with their reason and edits nothing: ${state.name}`, async () => {
			show(state.ask(`r-${index}`), state.wall ?? null);
			const canvas = await screen.findByRole("application", { name: "A diagram" }, PARSED);

			for (const name of ["Add a box", "Connect", "Text", "Group", "Undo", "Redo"]) {
				const button = await screen.findByRole("button", { name }, PARSED);
				expect(button).toHaveAttribute("aria-disabled", "true");
				expect(button).toHaveAccessibleDescription(state.why);
			}

			// The editing tools' keys do nothing; the rest still work.
			press("r");
			expect(pressed("Add a box")).toBe(false);
			press("h");
			expect(pressed("Pan")).toBe(true);
			press("v");

			const stripe = await box(canvas, "Stripe, Outside");
			fireEvent.click(stripe);
			await waitFor(() => expect(stripe).toHaveClass("selected"));
			expect(screen.queryByRole("toolbar", { name: "Box tools" })).toBeNull();
			act(() => stripe.focus());
			fireEvent.keyDown(stripe, { key: "Enter" });
			fireEvent.keyDown(stripe, { key: "ArrowRight" });
			expect(screen.queryByRole("dialog")).toBeNull();
			expect(nodeAt(stripe)).toEqual({ x: 0, y: 0 });
		}, 30_000);
	}
});
