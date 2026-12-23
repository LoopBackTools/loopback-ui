import type { Actor, ReviewAsk } from "@loopbacktools/client";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useRef, useState, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { AskDetail } from "../src/detail.tsx";
import { parsed, read } from "../src/diagram/mermaid.ts";
import type { SequenceModel } from "../src/diagram/model.ts";
import type { Tool } from "../src/diagram/rail.tsx";
import { endKey, headerKey, rowKey } from "../src/diagram/sequence/keys.ts";
import { layoutOf, rowWords } from "../src/diagram/sequence/layout.ts";
import { Sequence } from "../src/diagram/sequence/view.tsx";
import type { Part } from "../src/diagram/statements.ts";
import { workingDocument } from "../src/diagram/working.ts";
import type { WorkingDocument } from "../src/diagram/working.ts";
import { Host, stamped } from "./host.tsx";

/**
 * Board d2's sequence as the agent sends it: four participants, a reply, and an `alt` band holding
 * three messages. Its rows, from 0: POST, 200, the band's opening, send event, deliver, apply, its end.
 */
const D2 = [
	"sequenceDiagram",
	"  participant Stripe",
	"  participant webhooks",
	"  participant RETRIES",
	"  participant retrier",
	"  Stripe->>webhooks: POST /webhook",
	"  webhooks-->>Stripe: 200",
	"  alt apply failed",
	"    webhooks->>RETRIES: send event",
	"    RETRIES->>retrier: deliver, 2s → 64s",
	"    retrier->>retrier: apply, by event id",
	"  end",
	"",
].join("\n");

/** Long enough for Mermaid to load in jsdom and read a source. */
const PARSED = { timeout: 15_000 };

const parses = async (source: string): Promise<boolean> =>
	(await parsed(source, () => undefined)).ok;

const documentOf = (source = D2): WorkingDocument =>
	workingDocument({ version: 1, block: 1, source, parses, family: "sequence" });

/** A source's sequence, as Mermaid reads it. */
const modelOf = async (source: string): Promise<SequenceModel> => {
	const answer = await read(source);

	if (!answer.ok || answer.value.family !== "sequence") {
		throw new Error(`Not a sequence: ${source}`);
	}

	return answer.value;
};

/** Each row as a line of its own: a message's ends and words, a block's keyword. */
const rowsOf = async (source: string): Promise<ReadonlyArray<string>> =>
	(await modelOf(source)).rows.map((row) => {
		if (row.kind === "message") {
			return `${row.from}${row.arrow}${row.to}: ${row.text}`;
		}

		if (row.kind === "note") {
			return `note ${row.placement} ${row.over.join(",")}: ${row.text}`;
		}

		return row.kind === "close" ? "end" : `${row.block} ${row.text}`;
	});

const columnsOf = async (source: string): Promise<ReadonlyArray<string>> =>
	(await modelOf(source)).columns.map((column) => column.id);

const NONE = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The sequence editor as diagram mode holds it: its tool and its selection kept here, the source
 * it draws the working document's own, redrawn as it changes.
 */
function Harness({
	doc,
	tool: firstTool = "select",
	editable = true,
	onComment,
	phone = false,
}: {
	readonly doc: WorkingDocument;
	readonly tool?: Tool;
	readonly editable?: boolean;
	readonly onComment?: (part: Part) => void;
	readonly phone?: boolean;
}) {
	const source = useSyncExternalStore(
		(changed) => doc.subscribe(changed),
		() => doc.source(),
	);

	const [tool, setTool] = useState<Tool>(firstTool);
	const [selected, setSelected] = useState<ReadonlyArray<Part>>([]);
	const stage = useRef<HTMLDivElement>(null);

	return (
		<>
			<output data-tool={tool} />
			<Sequence
				source={source}
				onUnlaid={() => {}}
				working={doc}
				editable={editable}
				caption="Webhook retries"
				faded={false}
				insets={NONE}
				tool={tool}
				onTool={setTool}
				selected={selected}
				onSelect={setSelected}
				zoom={1}
				onDrawn={() => {}}
				stage={stage}
				dotted={false}
				phone={phone}
				{...(onComment === undefined ? {} : { onComment })}
			/>
		</>
	);
}

const mount = (props: Partial<Parameters<typeof Harness>[0]> = {}) => {
	const doc = props.doc ?? documentOf();
	const shown = render(<Harness {...props} doc={doc} />);

	return { doc, ...shown };
};

/** A row, by what a screen reader hears of it, once the diagram is drawn. */
const row = (name: string) => screen.findByRole("group", { name }, PARSED);

/** A participant's header, by its name. */
const header = (name: string) => screen.findByRole("group", { name }, PARSED);

const POST = "Stripe to webhooks, POST /webhook, row 1";
const REPLY = "webhooks to Stripe, 200, row 2";
const BAND = "alt, apply failed, row 3";
const SEND = "webhooks to RETRIES, send event, row 4";
const DELIVER = "RETRIES to retrier, deliver, 2s → 64s, row 5";

/** Drags `from` by its pointer from one place to another, as a mouse does. */
const drag = (
	element: Element,
	from: { readonly x: number; readonly y: number },
	to: { readonly x: number; readonly y: number },
) => {
	fireEvent.pointerDown(element, { clientX: from.x, clientY: from.y, pointerId: 1, button: 0 });
	fireEvent.pointerMove(element, {
		clientX: (from.x + to.x) / 2,
		clientY: (from.y + to.y) / 2,
		pointerId: 1,
	});
	fireEvent.pointerMove(element, { clientX: to.x, clientY: to.y, pointerId: 1 });
	fireEvent.pointerUp(element, { clientX: to.x, clientY: to.y, pointerId: 1 });
};

const gripOf = (element: HTMLElement): HTMLElement => {
	const grip = element.querySelector<HTMLElement>("[data-grip]");

	if (grip === null) {
		throw new Error("The row has no grip.");
	}

	return grip;
};

/** The stage's header row, where the participant tool adds. */
const headerRow = (): HTMLElement => {
	const found = document.querySelector<HTMLElement>("[data-sequence-headers]");

	if (found === null) {
		throw new Error("No headers drawn.");
	}

	return found;
};

/** A key pressed with the keys held with it. */
const press = (
	key: string,
	held: Partial<Record<"alt" | "meta" | "ctrl" | "shift", boolean>> = {},
) => ({
	key,
	altKey: held.alt ?? false,
	metaKey: held.meta ?? false,
	ctrlKey: held.ctrl ?? false,
	shiftKey: held.shift ?? false,
});

/** The stage's rows area, where the message and note tools draw. */
const body = (): HTMLElement => {
	const found = document.querySelector<HTMLElement>("[data-sequence-body]");

	if (found === null) {
		throw new Error("No sequence drawn.");
	}

	return found;
};

/** The buttons a toolbar holds, by their names. */
const namesIn = (tools: HTMLElement): ReadonlyArray<string> =>
	within(tools)
		.getAllByRole("button")
		.map((button) => button.getAttribute("aria-label") ?? button.textContent ?? "");

/** Waits for the working source to become what `check` wants. */
const settles = async (doc: WorkingDocument, check: (source: string) => Promise<void>) =>
	waitFor(() => check(doc.source()), PARSED);

beforeEach(() => {
	vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.unstubAllGlobals();
});

describe("the stage's numbers", () => {
	it("sets columns 200 wide and 40 apart, rows 48 high in source order, a block's end 16", async () => {
		const laid = layoutOf(await modelOf(D2), false);

		expect(
			laid.columns.map((column) => [column.id, column.x, column.width, column.centre]),
		).toEqual([
			["Stripe", 0, 200, 100],
			["webhooks", 240, 200, 340],
			["RETRIES", 480, 200, 580],
			["retrier", 720, 200, 820],
		]);

		expect(laid.width).toBe(920);
		expect(laid.rows.map((each) => [each.top, each.height])).toEqual([
			[8, 48],
			[56, 48],
			[104, 48],
			[152, 48],
			[200, 48],
			[248, 48],
			[296, 16],
		]);

		// The band runs from 8 under its opening's top to 8 under its end's.
		expect(laid.bands).toEqual([
			expect.objectContaining({ block: "alt", text: "apply failed", top: 112, bottom: 304 }),
		]);
	}, 20_000);

	it("sets a phone's columns 160 wide, still 40 apart", async () => {
		const laid = layoutOf(await modelOf(D2), true);

		expect(laid.columns.map((column) => [column.x, column.width])).toEqual([
			[0, 160],
			[200, 160],
			[400, 160],
			[600, 160],
		]);

		expect(laid.width).toBe(760);
		expect(laid.rows[0]).toMatchObject({ top: 8, height: 48 });
	}, 20_000);

	it("gives a row a line more for each break in its words", async () => {
		const laid = layoutOf(
			await modelOf("sequenceDiagram\n  A->>B: one<br>two<br>three\n  B->>A: back\n"),
			false,
		);

		expect(laid.rows.map((each) => [each.top, each.height])).toEqual([
			[8, 88],
			[96, 48],
		]);
	}, 20_000);
});

describe("names drawn over more lines than one", () => {
	const SOURCE = [
		"sequenceDiagram",
		"  box Billing",
		"  participant S as Stripe",
		"  participant W as webhooks",
		"  end",
		"  S->>W: POST",
		"  alt the first attempt",
		"  W->>S: 500",
		"  else the second",
		"  W->>S: 200",
		"  end",
	].join("\n");

	it("make their header, their box and their block's row higher by a line each, and the drawing as wide", async () => {
		const model = await modelOf(SOURCE);
		const once = layoutOf(model, false);

		const laid = layoutOf(model, false, {
			titles: new Map([
				[1, 3],
				[3, 1],
			]),
			head: 4,
			box: 2,
			left: -60,
			right: 500,
		});

		expect([once.header, once.boxHeader]).toEqual([64, 32]);
		expect([laid.header, laid.boxHeader]).toEqual([104, 52]);
		expect(laid.rows.map((row) => row.height)).toEqual([48, 88, 48, 48, 48, 16]);
		expect([once.left, once.right]).toEqual([-8, 448]);
		expect([laid.left, laid.right]).toEqual([-60, 500]);
		expect(laid.bands[0]?.bottom).toBe((once.bands[0]?.bottom ?? 0) + 40);
	}, 20_000);

	it("take the room they always had where they are drawn over as many as that holds", async () => {
		const model = await modelOf(SOURCE);

		expect(
			layoutOf(model, false, {
				titles: new Map([
					[1, 1],
					[3, 1],
				]),
				head: 2,
				box: 1,
				left: 0,
				right: 0,
			}),
		).toEqual(layoutOf(model, false));
	}, 20_000);
});

describe("what a screen reader hears", () => {
	it("names a row by its ends, its words and its number", async () => {
		const model = await modelOf(D2);
		expect(rowWords(model, 0)).toBe(POST);
		expect(rowWords(model, 2)).toBe(BAND);
		expect(rowWords(model, 5)).toBe("retrier to retrier, apply, by event id, row 6");

		const aliased = await modelOf(
			"sequenceDiagram\n  participant S as Stripe\n  participant W as webhooks\n  S->>W: POST /webhook\n  Note over W: checks<br>the signature\n",
		);

		expect(rowWords(aliased, 0)).toBe(POST);
		expect(rowWords(aliased, 1)).toBe("Note over webhooks, checks the signature, row 2");
	}, 20_000);

	it("hears each row and each header on the stage", async () => {
		mount();
		expect(await row(POST)).toHaveAttribute("tabindex", "0");
		expect(await row(DELIVER)).toBeInTheDocument();
		expect(await header("RETRIES")).toHaveAttribute("tabindex", "0");
	}, 20_000);
});

describe("the row toolbar", () => {
	it("holds Edit, Duplicate and Delete at a message's right end, and no Comment without notes", async () => {
		mount();
		fireEvent.click(await row(POST));
		const tools = await screen.findByRole("toolbar", { name: "Row 1" });

		expect(namesIn(tools)).toEqual(["Edit", "Duplicate", "Delete"]);
	}, 20_000);

	it("adds a divider and Comment where notes can be made, which comment on the row", async () => {
		const onComment = vi.fn();
		mount({ onComment });
		fireEvent.click(await row(SEND));
		const tools = await screen.findByRole("toolbar", { name: "Row 4" });

		expect(namesIn(tools)).toEqual(["Edit", "Duplicate", "Delete", "Comment"]);

		expect(within(tools).getByRole("separator")).toBeInTheDocument();
		fireEvent.click(within(tools).getByRole("button", { name: "Comment" }));
		expect(onComment).toHaveBeenCalledWith({ kind: "row", nth: 3 });
	}, 20_000);

	it("holds no Duplicate on a band's opening, which moves only with its block", async () => {
		mount();
		fireEvent.click(await row(BAND));
		const tools = await screen.findByRole("toolbar", { name: "Row 3" });

		expect(namesIn(tools)).toEqual(["Edit", "Delete"]);
	}, 20_000);

	it("is not drawn while the diagram can't be changed", async () => {
		mount({ editable: false });
		fireEvent.click(await row(POST));
		await waitFor(() => expect(screen.queryByRole("toolbar", { name: "Row 1" })).toBeNull());
		expect((await row(POST)).querySelector("[data-grip]")).toBeNull();
	}, 20_000);
});

describe("moves on the stage", () => {
	it("reorders the participants as a header is dragged sideways", async () => {
		const { doc } = mount();
		const stripe = await header("Stripe");

		// Stripe's middle, 100, dropped at 600: past webhooks' (340) and RETRIES' (580).
		drag(stripe, { x: 100, y: 20 }, { x: 600, y: 20 });

		await settles(doc, async (source) =>
			expect(await columnsOf(source)).toEqual(["webhooks", "RETRIES", "Stripe", "retrier"]),
		);

		expect(await rowsOf(doc.source())).toEqual(await rowsOf(D2));
	}, 20_000);

	it("drops a row into the band it lands in", async () => {
		const { doc } = mount();
		const reply = await row(REPLY);

		// The reply's middle (80) dropped between send event and deliver (224).
		drag(gripOf(reply), { x: 12, y: 80 }, { x: 12, y: 230 });

		await settles(doc, async (source) =>
			expect(await rowsOf(source)).toEqual([
				"Stripe->>webhooks: POST /webhook",
				"alt apply failed",
				"webhooks->>RETRIES: send event",
				"RETRIES->>retrier: deliver, 2s → 64s",
				"webhooks-->>Stripe: 200",
				"retrier->>retrier: apply, by event id",
				"end",
			]),
		);
	}, 20_000);

	it("takes a row out of its band only past the band's bottom line", async () => {
		const { doc } = mount();
		const deliver = await row(DELIVER);

		// The band's bottom line is at 304: dropped 2 above it, deliver stays in, after apply.
		drag(gripOf(deliver), { x: 12, y: 224 }, { x: 12, y: 302 });

		await settles(doc, async (source) =>
			expect(await rowsOf(source)).toEqual([
				"Stripe->>webhooks: POST /webhook",
				"webhooks-->>Stripe: 200",
				"alt apply failed",
				"webhooks->>RETRIES: send event",
				"retrier->>retrier: apply, by event id",
				"RETRIES->>retrier: deliver, 2s → 64s",
				"end",
			]),
		);

		// Dropped 2 under it, deliver leaves the band.
		const moved = await row("RETRIES to retrier, deliver, 2s → 64s, row 6");
		drag(gripOf(moved), { x: 12, y: 272 }, { x: 12, y: 306 });

		await settles(doc, async (source) =>
			expect(await rowsOf(source)).toEqual([
				"Stripe->>webhooks: POST /webhook",
				"webhooks-->>Stripe: 200",
				"alt apply failed",
				"webhooks->>RETRIES: send event",
				"retrier->>retrier: apply, by event id",
				"end",
				"RETRIES->>retrier: deliver, 2s → 64s",
			]),
		);
	}, 30_000);

	it("moves an arrow's end to the lifeline it is dropped on", async () => {
		const { doc } = mount();
		fireEvent.click(await row(SEND));
		const end = await screen.findByRole("button", { name: "To RETRIES" });

		drag(end, { x: 580, y: 184 }, { x: 815, y: 184 });

		await settles(doc, async (source) =>
			expect((await rowsOf(source))[3]).toBe("webhooks->>retrier: send event"),
		);
	}, 20_000);

	it("edits a row's words in place, and refuses none before writing", async () => {
		const { doc } = mount();
		fireEvent.doubleClick(await row(POST));
		const field = await screen.findByRole("textbox", { name: "Message" });
		expect(field).toHaveValue("POST /webhook");

		fireEvent.change(field, { target: { value: "  " } });
		const done = screen.getByRole("button", { name: "Done" });
		expect(done).toBeDisabled();
		fireEvent.keyDown(field, { key: "Enter" });
		fireEvent.click(done);
		expect(doc.source()).toBe(D2);
		expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();

		fireEvent.change(field, { target: { value: "POST /webhooks/stripe" } });
		expect(done).toBeEnabled();
		fireEvent.keyDown(field, { key: "Enter" });

		await settles(doc, async (source) =>
			expect((await rowsOf(source))[0]).toBe("Stripe->>webhooks: POST /webhooks/stripe"),
		);

		await waitFor(() => expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull());
	}, 20_000);

	it("renames a participant in place, refusing an empty name", async () => {
		const { doc } = mount();
		fireEvent.doubleClick(await header("RETRIES"));
		const field = await screen.findByRole("textbox", { name: "Name" });
		fireEvent.change(field, { target: { value: "" } });
		expect(screen.getByRole("button", { name: "Done" })).toBeDisabled();
		fireEvent.change(field, { target: { value: "Retry queue" } });
		fireEvent.click(screen.getByRole("button", { name: "Done" }));

		await settles(doc, async (source) =>
			expect((await modelOf(source)).columns[2]).toEqual({
				id: "RETRIES",
				alias: "Retry queue",
				kind: "participant",
			}),
		);
	}, 20_000);
});

describe("adding", () => {
	it("adds a message dragged from one lifeline to another, at the row it starts on, its words open", async () => {
		const { doc } = mount({ tool: "message" });
		await row(POST);

		// From Stripe's lifeline under row 1 (its middle is 32) to retrier's.
		drag(body(), { x: 102, y: 50 }, { x: 818, y: 52 });

		await settles(doc, async (source) =>
			expect((await rowsOf(source)).slice(0, 3)).toEqual([
				"Stripe->>webhooks: POST /webhook",
				"Stripe->>retrier: Message",
				"webhooks-->>Stripe: 200",
			]),
		);

		expect(await screen.findByRole("textbox", { name: "Message" }, PARSED)).toHaveValue("Message");
		expect(document.querySelector("output")).toHaveAttribute("data-tool", "select");
	}, 20_000);

	it("adds a participant, last, on a click in the header row, its name open", async () => {
		const { doc } = mount({ tool: "participant" });
		await header("Stripe");
		fireEvent.click(headerRow(), { clientX: 1000, clientY: 20 });

		// Its id is its name made an id, as every id an edit adds is (spec §4.3).
		await settles(doc, async (source) => {
			expect(await columnsOf(source)).toEqual(["Stripe", "webhooks", "RETRIES", "retrier", "new"]);
			expect(source).toContain("participant new as New\n");
		});

		expect(await screen.findByRole("textbox", { name: "Name" }, PARSED)).toHaveValue("New");

		// Its ring: the person's own white, on it alone.
		const added = await header("New, new");
		await waitFor(() => expect(added).toHaveAttribute("data-mark", "me"));
		expect(await header("Stripe")).not.toHaveAttribute("data-mark");
	}, 20_000);
});

describe("deleting", () => {
	it("deletes a row from its toolbar", async () => {
		const { doc } = mount();
		fireEvent.click(await row(REPLY));
		const tools = await screen.findByRole("toolbar", { name: "Row 2" });
		fireEvent.click(within(tools).getByRole("button", { name: "Delete" }));

		await settles(doc, async (source) =>
			expect(await rowsOf(source)).toEqual([
				"Stripe->>webhooks: POST /webhook",
				"alt apply failed",
				"webhooks->>RETRIES: send event",
				"RETRIES->>retrier: deliver, 2s → 64s",
				"retrier->>retrier: apply, by event id",
				"end",
			]),
		);
	}, 20_000);

	it("deletes a participant with its messages", async () => {
		const { doc } = mount();
		const retrier = await header("retrier");
		fireEvent.click(retrier);
		fireEvent.keyDown(retrier, { key: "Delete" });

		await settles(doc, async (source) => {
			expect(await columnsOf(source)).toEqual(["Stripe", "webhooks", "RETRIES"]);
			expect(await rowsOf(source)).toEqual([
				"Stripe->>webhooks: POST /webhook",
				"webhooks-->>Stripe: 200",
				"alt apply failed",
				"webhooks->>RETRIES: send event",
				"end",
			]);
		});
	}, 20_000);
});

describe("keys", () => {
	it("reads Enter, ⌥↑ and ⌥↓, Delete and ⌘D on a row; ⌥← and ⌥→ on a header and an arrow's end", () => {
		expect(rowKey(press("Enter"))).toEqual({ kind: "edit" });
		expect(rowKey(press("ArrowUp", { alt: true }))).toEqual({ kind: "move", by: -1 });
		expect(rowKey(press("ArrowDown", { alt: true }))).toEqual({ kind: "move", by: 1 });
		expect(rowKey(press("ArrowDown"))).toBeNull();
		expect(rowKey(press("Delete"))).toEqual({ kind: "delete" });
		expect(rowKey(press("Backspace"))).toEqual({ kind: "delete" });
		expect(rowKey(press("d", { meta: true }))).toEqual({ kind: "duplicate" });
		expect(rowKey(press("d", { ctrl: true }))).toEqual({ kind: "duplicate" });
		expect(rowKey(press("d"))).toBeNull();
		expect(rowKey(press("ArrowLeft", { alt: true }))).toBeNull();

		expect(headerKey(press("Enter"))).toEqual({ kind: "edit" });
		expect(headerKey(press("ArrowLeft", { alt: true }))).toEqual({ kind: "move", by: -1 });
		expect(headerKey(press("ArrowRight", { alt: true }))).toEqual({ kind: "move", by: 1 });
		expect(headerKey(press("Delete"))).toEqual({ kind: "delete" });
		expect(headerKey(press("d", { meta: true }))).toBeNull();
		expect(headerKey(press("ArrowUp", { alt: true }))).toBeNull();

		expect(endKey(press("ArrowLeft", { alt: true }))).toEqual({ kind: "move", by: -1 });
		expect(endKey(press("ArrowRight", { alt: true }))).toEqual({ kind: "move", by: 1 });
		expect(endKey(press("ArrowRight"))).toBeNull();
		expect(endKey(press("Delete"))).toBeNull();
	});

	it("moves a focused row with ⌥↓ and ⌥↑, marking it the person's own, and keeps it focused", async () => {
		const { doc } = mount();
		const post = await row(POST);
		act(() => post.focus());
		fireEvent.keyDown(post, { key: "ArrowDown", altKey: true });

		await settles(doc, async (source) =>
			expect((await rowsOf(source)).slice(0, 2)).toEqual([
				"webhooks-->>Stripe: 200",
				"Stripe->>webhooks: POST /webhook",
			]),
		);

		const moved = await row("Stripe to webhooks, POST /webhook, row 2");
		await waitFor(() => expect(moved).toHaveFocus());
		expect(moved).toHaveAttribute("data-mark", "me");
		expect(gripOf(moved)).toBeInTheDocument();
		expect(await row("webhooks to Stripe, 200, row 1")).not.toHaveAttribute("data-mark");

		fireEvent.keyDown(moved, { key: "ArrowUp", altKey: true });

		await settles(doc, async (source) => expect(await rowsOf(source)).toEqual(await rowsOf(D2)));
	}, 30_000);

	it("edits a focused row on Enter, deletes it on Delete, duplicates it on ⌘D", async () => {
		const { doc } = mount();
		const post = await row(POST);
		act(() => post.focus());

		fireEvent.keyDown(post, { key: "Enter" });
		const field = await screen.findByRole("textbox", { name: "Message" });
		fireEvent.keyDown(field, { key: "Escape" });
		await waitFor(() => expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull());
		expect(doc.source()).toBe(D2);

		fireEvent.keyDown(post, { key: "d", metaKey: true });

		await settles(doc, async (source) =>
			expect((await rowsOf(source)).slice(0, 3)).toEqual([
				"Stripe->>webhooks: POST /webhook",
				"Stripe->>webhooks: POST /webhook",
				"webhooks-->>Stripe: 200",
			]),
		);

		const copy = await row("Stripe to webhooks, POST /webhook, row 2");
		act(() => copy.focus());
		fireEvent.keyDown(copy, { key: "Delete" });

		await settles(doc, async (source) => expect(source).toBe(D2));
	}, 30_000);

	it("moves a focused header a column with ⌥← and ⌥→", async () => {
		const { doc } = mount();
		const webhooks = await header("webhooks");
		act(() => webhooks.focus());
		fireEvent.keyDown(webhooks, { key: "ArrowLeft", altKey: true });

		await settles(doc, async (source) =>
			expect(await columnsOf(source)).toEqual(["webhooks", "Stripe", "RETRIES", "retrier"]),
		);
	}, 20_000);

	it("moves a focused arrow's end a lifeline with ⌥← and ⌥→", async () => {
		const { doc } = mount();
		fireEvent.click(await row(SEND));
		const from = await screen.findByRole("button", { name: "From webhooks" });
		act(() => from.focus());
		fireEvent.keyDown(from, { key: "ArrowLeft", altKey: true });

		await settles(doc, async (source) =>
			expect((await rowsOf(source))[3]).toBe("Stripe->>RETRIES: send event"),
		);
	}, 20_000);

	it("leaves keys typed in the editor to the editor", async () => {
		const { doc } = mount();
		const post = await row(POST);
		fireEvent.doubleClick(post);
		const field = await screen.findByRole("textbox", { name: "Message" });
		fireEvent.keyDown(field, { key: "Delete" });
		fireEvent.keyDown(field, { key: "ArrowDown", altKey: true });
		fireEvent.keyDown(field, { key: "d", metaKey: true });
		expect(doc.source()).toBe(D2);
		expect(field).toBeInTheDocument();
	}, 20_000);
});

describe("in diagram mode", () => {
	const ADA: Actor = { id: "ada", name: "Ada Lovelace" };
	const at = new Date(Date.now() - 5 * 60_000).toISOString();

	const review: ReviewAsk = {
		id: "r-sequence",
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
			title: "Webhook retries: proposed sequence",
			content: [{ type: "diagram", syntax: "mermaid", source: D2 }],
		},
	};

	it("draws a sequence review's rows and deletes one through its working document", async () => {
		render(
			<Host reader={{ space: "acme", actor: ADA, credential: "person" }}>
				<AskDetail ask={review} />
			</Host>,
		);

		const reply = await row(REPLY);
		act(() => reply.focus());
		fireEvent.keyDown(reply, { key: "Delete" });

		expect(await row("alt, apply failed, row 2")).toBeInTheDocument();
		expect(screen.queryByRole("group", { name: REPLY })).toBeNull();
		// The dock counts it, as it counts every edit in the working document.
		expect(await screen.findByText("1 edit", {}, PARSED)).toBeInTheDocument();
	}, 30_000);

	it("leaves S typed in a row's words to the field, where on the row it opens the source", async () => {
		// jsdom measures no text, which the source panel does to draw its caret, in a frame that can come
		// after the test has ended.
		Object.defineProperty(Range.prototype, "getClientRects", {
			configurable: true,
			value: () => [],
		});
		onTestFinished(() => {
			Reflect.deleteProperty(Range.prototype, "getClientRects");
		});

		render(
			<Host reader={{ space: "acme", actor: ADA, credential: "person" }}>
				<AskDetail ask={{ ...review, id: "r-sequence-s" }} />
			</Host>,
		);

		const post = await row(POST);
		const source = await screen.findByRole("button", { name: "Source" }, PARSED);
		expect(source).toHaveAttribute("aria-pressed", "false");

		fireEvent.doubleClick(post);
		const field = await screen.findByRole("textbox", { name: "Message" });

		// Each alone: two presses that each toggled it would leave it as it was.
		for (const key of ["s", "S"]) {
			fireEvent.keyDown(field, { key, shiftKey: key === "S" });
			expect(source).toHaveAttribute("aria-pressed", "false");
			expect(screen.queryByRole("textbox", { name: "Mermaid source" })).toBeNull();
		}

		// On the row itself, S is the stage's: the source opens.
		fireEvent.keyDown(field, { key: "Escape" });
		await waitFor(() => expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull());
		fireEvent.keyDown(post, { key: "s" });
		await waitFor(() => expect(source).toHaveAttribute("aria-pressed", "true"));
	}, 30_000);
});

/** Sam's change, as the room orders it: the reply's words "200" made "202". */
const samChanges = (doc: WorkingDocument) => {
	const from = D2.indexOf("200");

	act(() => {
		doc.receive({
			v: 1,
			t: "edited",
			at: { block: 1, version: 1, rev: doc.rev() + 1 },
			changes: [{ from, to: from + 3, insert: "202" }],
			says: "changed the reply",
			by: "sam",
			client: "c2",
		});
	});
};

const joined = (doc: WorkingDocument) => {
	act(() => {
		doc.admitted("c1", "ada");
		doc.attach(() => {});
	});
};

describe("two people in the diagram's room", () => {
	it("keeps a row's editor and its words open while a peer's change lands, and writes them after", async () => {
		const { doc } = mount();
		joined(doc);
		fireEvent.doubleClick(await row(POST));
		const field = await screen.findByRole("textbox", { name: "Message" });
		fireEvent.change(field, { target: { value: "POST /webhooks/stripe" } });

		samChanges(doc);
		await row("webhooks to Stripe, 202, row 2");

		const still = screen.getByRole("textbox", { name: "Message" });
		expect(still).toHaveValue("POST /webhooks/stripe");
		fireEvent.keyDown(still, { key: "Enter" });

		await settles(doc, async (source) =>
			expect((await rowsOf(source)).slice(0, 2)).toEqual([
				"Stripe->>webhooks: POST /webhooks/stripe",
				"webhooks-->>Stripe: 202",
			]),
		);
	}, 30_000);

	it("says an edit made before a peer's change is drawn can't land yet, its editor and words kept", async () => {
		const { doc } = mount();
		joined(doc);
		fireEvent.doubleClick(await row(POST));
		const field = await screen.findByRole("textbox", { name: "Message" });
		fireEvent.change(field, { target: { value: "POST /webhooks/stripe" } });

		samChanges(doc);
		fireEvent.keyDown(field, { key: "Enter" });

		expect(
			screen.getAllByText("Someone just changed the diagram: try that again in a moment.").length,
		).toBeGreaterThan(0);
		expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("POST /webhooks/stripe");

		await row("webhooks to Stripe, 202, row 2");
		fireEvent.keyDown(screen.getByRole("textbox", { name: "Message" }), { key: "Enter" });

		await settles(doc, async (source) =>
			expect((await rowsOf(source))[0]).toBe("Stripe->>webhooks: POST /webhooks/stripe"),
		);
	}, 30_000);
});
